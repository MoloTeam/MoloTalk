// Package metrics собирает закрытые служебные метрики процесса и отдаёт их в
// текстовом формате Prometheus 0.0.4. Пакет использует только стандартную
// библиотеку: нужны счётчик, gauge и гистограмма с фиксированными корзинами.
//
// Правила кардинальности действуют при регистрации и при измерении: имя
// начинается с molotalk_, метки с идентификаторами пользователей, чатов,
// сообщений, сеансов и токенов запрещены, а число сочетаний значений меток
// одного семейства ограничено MaxSeries.
package metrics

import (
	"fmt"
	"io"
	"math"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
)

const (
	// MaxSeries — предел различных сочетаний значений меток одного семейства.
	MaxSeries = 64
	// OverflowValue — значение каждой метки в серии, куда сворачиваются
	// сочетания сверх предела и измерения с неверным числом значений.
	OverflowValue = "overflow"
	// ContentType — тип ответа текстового формата Prometheus 0.0.4.
	ContentType = "text/plain; version=0.0.4; charset=utf-8"
)

// DurationBuckets — границы корзин длительности в секундах. Они включают
// пороги нефункциональных требований (0.2, 0.25, 0.5, 1, 30 и 60 с), поэтому
// долю измерений в пределе FS можно прочитать из корзины без интерполяции.
var DurationBuckets = []float64{
	0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.2, 0.25, 0.35, 0.5, 0.75, 1, 2.5, 5, 10, 30, 60,
}

// CountBuckets — границы корзин для небольших целых величин, например глубины очереди.
var CountBuckets = []float64{0, 1, 2, 4, 8, 16, 32, 64, 128, 256}

var (
	namePattern  = regexp.MustCompile(`^molotalk_[a-z][a-z0-9_]*$`)
	labelPattern = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

	// forbiddenLabels — имена меток, значения которых неограниченны или
	// содержат персональные данные и секреты. Метка le зарезервирована
	// для корзин гистограммы.
	forbiddenLabels = map[string]struct{}{
		"user_id": {}, "userid": {}, "account_id": {}, "chat_id": {}, "message_id": {},
		"session_id": {}, "request_id": {}, "event_id": {}, "token": {}, "email": {},
		"username": {}, "ip": {}, "path": {}, "url": {}, "le": {},
	}
)

type kind int

const (
	kindCounter kind = iota
	kindGauge
	kindHistogram
)

func (k kind) String() string {
	switch k {
	case kindCounter:
		return "counter"
	case kindHistogram:
		return "histogram"
	default:
		return "gauge"
	}
}

type series struct {
	values []string
	value  float64
	counts []uint64 // некумулятивные счётчики корзин, последняя — +Inf
	sum    float64
	count  uint64
}

type family struct {
	name    string
	help    string
	kind    kind
	labels  []string
	buckets []float64
	fn      func() float64

	mu     sync.Mutex
	series map[string]*series
}

func overflowValues(n int) []string {
	values := make([]string, n)
	for i := range values {
		values[i] = OverflowValue
	}
	return values
}

// get возвращает серию для значений меток. Вызывающий держит f.mu.
func (f *family) get(values []string) *series {
	if len(values) != len(f.labels) {
		values = overflowValues(len(f.labels))
	}
	key := strings.Join(values, "\xff")
	if found, ok := f.series[key]; ok {
		return found
	}
	if len(f.series) >= MaxSeries {
		values = overflowValues(len(f.labels))
		key = strings.Join(values, "\xff")
		if found, ok := f.series[key]; ok {
			return found
		}
	}
	created := &series{values: slices.Clone(values)}
	if f.kind == kindHistogram {
		created.counts = make([]uint64, len(f.buckets)+1)
	}
	f.series[key] = created
	return created
}

type label struct {
	name  string
	value string
}

type sample struct {
	name   string
	labels []label
	value  float64
}

func (f *family) collect() []sample {
	if f.fn != nil {
		return []sample{{name: f.name, value: f.fn()}}
	}
	f.mu.Lock()
	defer f.mu.Unlock()

	keys := make([]string, 0, len(f.series))
	for key := range f.series {
		keys = append(keys, key)
	}
	sort.Strings(keys)

	var out []sample
	for _, key := range keys {
		item := f.series[key]
		base := make([]label, len(f.labels))
		for i, name := range f.labels {
			base[i] = label{name: name, value: item.values[i]}
		}
		if f.kind != kindHistogram {
			out = append(out, sample{name: f.name, labels: base, value: item.value})
			continue
		}
		var cumulative uint64
		for i, bound := range f.buckets {
			cumulative += item.counts[i]
			labels := append(slices.Clone(base), label{name: "le", value: formatFloat(bound)})
			out = append(out, sample{name: f.name + "_bucket", labels: labels, value: float64(cumulative)})
		}
		cumulative += item.counts[len(f.buckets)]
		labels := append(slices.Clone(base), label{name: "le", value: "+Inf"})
		out = append(out, sample{name: f.name + "_bucket", labels: labels, value: float64(cumulative)})
		out = append(out,
			sample{name: f.name + "_sum", labels: base, value: item.sum},
			sample{name: f.name + "_count", labels: base, value: float64(item.count)},
		)
	}
	return out
}

// Registry хранит семейства метрик одного процесса. Нулевой *Registry
// допустим: регистрация возвращает инструменты, которые ничего не делают.
type Registry struct {
	mu       sync.Mutex
	families map[string]*family
}

// NewRegistry создаёт пустой реестр.
func NewRegistry() *Registry {
	return &Registry{families: make(map[string]*family)}
}

// register проверяет правила и добавляет семейство. Нарушение правил —
// ошибка программирования, поэтому оно приводит к panic при сборке процесса,
// до начала обслуживания.
func (r *Registry) register(name, help string, k kind, labels []string, buckets []float64, fn func() float64) *family {
	if !namePattern.MatchString(name) {
		panic("metrics: invalid metric name " + strconv.Quote(name))
	}
	seen := make(map[string]struct{}, len(labels))
	for _, item := range labels {
		if !labelPattern.MatchString(item) {
			panic("metrics: invalid label name in " + name)
		}
		if _, bad := forbiddenLabels[item]; bad {
			panic("metrics: forbidden label " + strconv.Quote(item) + " in " + name)
		}
		if _, dup := seen[item]; dup {
			panic("metrics: duplicate label in " + name)
		}
		seen[item] = struct{}{}
	}
	if k == kindHistogram {
		if len(buckets) == 0 {
			panic("metrics: histogram without buckets " + name)
		}
		for i, bound := range buckets {
			if math.IsNaN(bound) || math.IsInf(bound, 0) || (i > 0 && bound <= buckets[i-1]) {
				panic("metrics: buckets must be finite and strictly ascending in " + name)
			}
		}
	}
	f := &family{
		name: name, help: help, kind: k,
		labels:  slices.Clone(labels),
		buckets: slices.Clone(buckets),
		fn:      fn,
		series:  make(map[string]*series),
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.families[name]; exists {
		panic("metrics: duplicate metric " + name)
	}
	r.families[name] = f
	return f
}

// Counter — монотонно растущее значение.
type Counter struct{ f *family }

// Counter регистрирует семейство счётчиков.
func (r *Registry) Counter(name, help string, labels ...string) *Counter {
	if r == nil {
		return nil
	}
	return &Counter{f: r.register(name, help, kindCounter, labels, nil, nil)}
}

// Inc увеличивает счётчик на единицу.
func (c *Counter) Inc(values ...string) { c.Add(1, values...) }

// Add увеличивает счётчик. Отрицательные и нечисловые значения игнорируются.
func (c *Counter) Add(delta float64, values ...string) {
	if c == nil || c.f == nil || delta < 0 || math.IsNaN(delta) {
		return
	}
	c.f.mu.Lock()
	defer c.f.mu.Unlock()
	c.f.get(values).value += delta
}

// Gauge — значение, которое может расти и убывать.
type Gauge struct{ f *family }

// Gauge регистрирует семейство gauge.
func (r *Registry) Gauge(name, help string, labels ...string) *Gauge {
	if r == nil {
		return nil
	}
	return &Gauge{f: r.register(name, help, kindGauge, labels, nil, nil)}
}

// Set задаёт значение.
func (g *Gauge) Set(value float64, values ...string) {
	if g == nil || g.f == nil || math.IsNaN(value) {
		return
	}
	g.f.mu.Lock()
	defer g.f.mu.Unlock()
	g.f.get(values).value = value
}

// Add изменяет значение на delta, которое может быть отрицательным.
func (g *Gauge) Add(delta float64, values ...string) {
	if g == nil || g.f == nil || math.IsNaN(delta) {
		return
	}
	g.f.mu.Lock()
	defer g.f.mu.Unlock()
	g.f.get(values).value += delta
}

// GaugeFunc регистрирует gauge без меток, значение которого читается при
// каждом снятии метрик. Функция не должна блокироваться надолго.
func (r *Registry) GaugeFunc(name, help string, fn func() float64) {
	if r == nil {
		return
	}
	if fn == nil {
		panic("metrics: nil function for " + name)
	}
	r.register(name, help, kindGauge, nil, nil, fn)
}

// Histogram — распределение измерений по фиксированным корзинам.
type Histogram struct{ f *family }

// Histogram регистрирует семейство гистограмм. Границы корзин задаются по
// возрастанию без +Inf, который добавляется автоматически.
func (r *Registry) Histogram(name, help string, buckets []float64, labels ...string) *Histogram {
	if r == nil {
		return nil
	}
	return &Histogram{f: r.register(name, help, kindHistogram, labels, buckets, nil)}
}

// Observe учитывает измерение. Отрицательное значение считается нулём,
// нечисловое игнорируется.
func (h *Histogram) Observe(value float64, values ...string) {
	if h == nil || h.f == nil || math.IsNaN(value) {
		return
	}
	if value < 0 {
		value = 0
	}
	h.f.mu.Lock()
	defer h.f.mu.Unlock()
	item := h.f.get(values)
	index := sort.SearchFloat64s(h.f.buckets, value) // первая граница >= value
	item.counts[index]++
	item.sum += value
	item.count++
}

// Sample — одно значение для проверок и отчётов.
type Sample struct {
	Name   string
	Labels map[string]string
	Value  float64
}

func (r *Registry) sorted() []*family {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	out := make([]*family, 0, len(r.families))
	for _, f := range r.families {
		out = append(out, f)
	}
	r.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].name < out[j].name })
	return out
}

// Gather возвращает текущие значения всех семейств. Для гистограмм это
// отдельные образцы _bucket, _sum и _count.
func (r *Registry) Gather() []Sample {
	var out []Sample
	for _, f := range r.sorted() {
		for _, item := range f.collect() {
			labels := make(map[string]string, len(item.labels))
			for _, l := range item.labels {
				labels[l.name] = l.value
			}
			out = append(out, Sample{Name: item.name, Labels: labels, Value: item.value})
		}
	}
	return out
}

// Lookup возвращает значение образца с точным набором меток.
func (r *Registry) Lookup(name string, labels map[string]string) (float64, bool) {
	for _, item := range r.Gather() {
		if item.Name != name || len(item.Labels) != len(labels) {
			continue
		}
		match := true
		for key, value := range labels {
			if item.Labels[key] != value {
				match = false
				break
			}
		}
		if match {
			return item.Value, true
		}
	}
	return 0, false
}

// WriteTo пишет все семейства в текстовом формате Prometheus 0.0.4.
func (r *Registry) WriteTo(w io.Writer) (int64, error) {
	var b strings.Builder
	for _, f := range r.sorted() {
		fmt.Fprintf(&b, "# HELP %s %s\n", f.name, escapeHelp(f.help))
		fmt.Fprintf(&b, "# TYPE %s %s\n", f.name, f.kind)
		for _, item := range f.collect() {
			writeSample(&b, item)
		}
	}
	n, err := io.WriteString(w, b.String())
	return int64(n), err
}

// Handler возвращает обработчик служебного маршрута /metrics.
func (r *Registry) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", ContentType)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = r.WriteTo(w)
	})
}

var (
	helpEscaper  = strings.NewReplacer(`\`, `\\`, "\n", `\n`)
	labelEscaper = strings.NewReplacer(`\`, `\\`, "\n", `\n`, `"`, `\"`)
)

func escapeHelp(value string) string { return helpEscaper.Replace(value) }

func writeSample(b *strings.Builder, item sample) {
	b.WriteString(item.name)
	if len(item.labels) > 0 {
		b.WriteByte('{')
		for i, l := range item.labels {
			if i > 0 {
				b.WriteByte(',')
			}
			b.WriteString(l.name)
			b.WriteString(`="`)
			b.WriteString(labelEscaper.Replace(l.value))
			b.WriteByte('"')
		}
		b.WriteByte('}')
	}
	b.WriteByte(' ')
	b.WriteString(formatFloat(item.value))
	b.WriteByte('\n')
}

func formatFloat(value float64) string {
	switch {
	case math.IsInf(value, 1):
		return "+Inf"
	case math.IsInf(value, -1):
		return "-Inf"
	case math.IsNaN(value):
		return "NaN"
	}
	return strconv.FormatFloat(value, 'f', -1, 64)
}
