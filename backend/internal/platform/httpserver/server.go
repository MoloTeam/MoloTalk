// Package httpserver собирает эксплуатационные HTTP-маршруты процесса и
// связывает их с идентификатором операции и журналом.
package httpserver

import (
	"bufio"
	"context"
	"errors"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/MoloTeam/MoloTalk/backend/internal/platform/idgen"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/logging"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/metrics"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/requestid"
)

// ReadinessCheck проверяет готовность зависимости. Метод получает общий
// контекст запроса, поэтому отмена распространяется на адаптер.
type ReadinessCheck interface {
	Check(ctx context.Context) error
}

// NamedCheck — необязательное расширение ReadinessCheck. Имя зависимости
// становится значением метки dependency в метриках готовности. Проверка без
// допустимого имени получает check_<индекс>.
type NamedCheck interface {
	Name() string
}

// Dependency adapts a named infrastructure check at a composition root.
type Dependency struct {
	Label string
	Ping  func(context.Context) error
}

func (c Dependency) Name() string                    { return c.Label }
func (c Dependency) Check(ctx context.Context) error { return c.Ping(ctx) }

// dependencyName допускает короткие имена из строчных букв, цифр и подчёркивания.
var dependencyName = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)

// Options задаёт зависимости HTTP-сервера процесса.
type Options struct {
	Service string
	Checks  []ReadinessCheck
	Timeout time.Duration
	IDs     idgen.IDGenerator
	Logger  *logging.Logger
	// Metrics — реестр процесса. При nil сервер создаёт собственный реестр.
	Metrics *metrics.Registry
}

// Server обслуживает эксплуатационные маршруты процесса.
type Server struct {
	service string
	checks  []ReadinessCheck
	timeout time.Duration
	ids     idgen.IDGenerator
	logger  *logging.Logger

	registry     *metrics.Registry
	requests     *metrics.Counter
	duration     *metrics.Histogram
	dependencyUp *metrics.Gauge
	checksTotal  *metrics.Counter
}

// New создаёт сервер эксплуатационных маршрутов.
func New(options Options) *Server {
	timeout := options.Timeout
	if timeout <= 0 {
		timeout = time.Second
	}
	registry := options.Metrics
	if registry == nil {
		registry = metrics.NewRegistry()
	}
	registry.Gauge("molotalk_process_info", "Process identity; the value is always 1.", "service").Set(1, options.Service)
	return &Server{
		service: options.Service,
		checks:  options.Checks,
		timeout: timeout,
		ids:     options.IDs,
		logger:  options.Logger,

		registry: registry,
		requests: registry.Counter("molotalk_http_requests_total",
			"HTTP operations by registered route and result class.", "operation", "result"),
		duration: registry.Histogram("molotalk_http_request_duration_seconds",
			"HTTP operation duration by registered route and result class. For /ws it is the connection lifetime.",
			metrics.DurationBuckets, "operation", "result"),
		dependencyUp: registry.Gauge("molotalk_dependency_up",
			"Result of the last readiness check of a dependency: 1 is available, 0 is not.", "dependency"),
		checksTotal: registry.Counter("molotalk_dependency_checks_total",
			"Readiness checks of a dependency by result.", "dependency", "result"),
	}
}

// Metrics возвращает реестр процесса, который обслуживает /metrics.
func (s *Server) Metrics() *metrics.Registry {
	return s.registry
}

// Handler возвращает служебные маршруты с общим middleware.
func (s *Server) Handler() http.Handler {
	handler, _ := s.HandlerWithRoutes(nil)
	return handler
}

// HandlerWithRoutes добавляет прикладные маршруты к служебным до запуска HTTP.
func (s *Server) HandlerWithRoutes(register func(*Routes) error) (http.Handler, error) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+healthPath, s.health)
	mux.HandleFunc("GET "+readyPath, s.ready)
	mux.HandleFunc(metricsPath, http.NotFound)
	if register != nil {
		routes := &Routes{mux: mux}
		if err := register(routes); err != nil {
			return nil, err
		}
		if routes.err != nil {
			return nil, routes.err
		}
	}
	return s.withRequestID(s.withLogging(mux)), nil
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	writeStatus(w, http.StatusOK)
}

func (s *Server) ready(w http.ResponseWriter, r *http.Request) {
	if len(s.checks) == 0 {
		writeStatus(w, http.StatusServiceUnavailable)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), s.timeout)
	defer cancel()

	results := s.startChecks(ctx)

	for range s.checks {
		select {
		case err := <-results:
			if err != nil {
				writeStatus(w, http.StatusServiceUnavailable)
				return
			}
		case <-ctx.Done():
			writeStatus(w, http.StatusServiceUnavailable)
			return
		}
	}

	writeStatus(w, http.StatusOK)
}

// startChecks запускает все проверки готовности параллельно. Результат каждой
// записывается в метрики сразу после её завершения, даже если ответ уже отправлен.
func (s *Server) startChecks(ctx context.Context) <-chan error {
	results := make(chan error, len(s.checks))
	for index, check := range s.checks {
		go func(index int, c ReadinessCheck) {
			err := c.Check(ctx)
			s.recordDependency(ctx, index, c, err)
			results <- err
		}(index, check)
	}
	return results
}

// recordDependency сохраняет результат проверки. Отмена контекста обработчиком
// после раннего ответа не говорит о состоянии зависимости и не записывается,
// а истёкший бюджет проверки считается отказом.
func (s *Server) recordDependency(ctx context.Context, index int, check ReadinessCheck, err error) {
	if err != nil && errors.Is(ctx.Err(), context.Canceled) {
		return
	}
	name := "check_" + strconv.Itoa(index)
	if named, ok := check.(NamedCheck); ok && dependencyName.MatchString(named.Name()) {
		name = named.Name()
	}
	result, up := "ok", 1.0
	if err != nil {
		result, up = "error", 0
	}
	s.dependencyUp.Set(up, name)
	s.checksTotal.Inc(name, result)
}

// metricsHandler обновляет состояние зависимостей и отдаёт метрики. Docker
// healthcheck вызывает только /healthz, поэтому без проверки при снятии метрик
// отказ и восстановление зависимости не были бы видны.
func (s *Server) metricsHandler(w http.ResponseWriter, r *http.Request) {
	if len(s.checks) > 0 {
		ctx, cancel := context.WithTimeout(r.Context(), s.timeout)
		results := s.startChecks(ctx)
	wait:
		for range s.checks {
			select {
			case <-results:
			case <-ctx.Done():
				break wait
			}
		}
		cancel()
	}
	s.registry.Handler().ServeHTTP(w, r)
}

// MetricsHandler belongs to the administrative listener only.
func (s *Server) MetricsHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+metricsPath, s.metricsHandler)
	return mux
}

// withRequestID выбирает итоговый идентификатор до запуска обработчика и
// переносит его в контекст операции и заголовок ответа.
func (s *Server) withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, err := requestid.Resolve(r.Header.Values(requestid.Header), s.ids)
		if err != nil {
			id = ""
		}
		w.Header().Set(requestid.Header, id)
		next.ServeHTTP(w, r.WithContext(requestid.WithContext(r.Context(), id)))
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	if w.status == 0 && (status >= 200 || status == http.StatusSwitchingProtocols) {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Write(data []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(data)
}

func (w *statusWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	conn, stream, err := http.NewResponseController(w.ResponseWriter).Hijack()
	if err == nil && w.status == 0 {
		w.status = http.StatusSwitchingProtocols
	}
	return conn, stream, err
}

func (w *statusWriter) Flush() {
	_ = w.FlushError()
}

func (w *statusWriter) FlushError() error {
	err := http.NewResponseController(w.ResponseWriter).Flush()
	if err == nil && w.status == 0 {
		w.status = http.StatusOK
	}
	return err
}

// withLogging записывает результат операции после обработки запроса.
func (s *Server) withLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		tracked := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(tracked, r)

		elapsed := time.Since(started)
		operation := s.operation(r)
		class := resultClass(tracked.status)
		s.requests.Inc(operation, class)
		s.duration.Observe(elapsed.Seconds(), operation, class)

		id, _ := requestid.FromContext(r.Context())
		result := logging.ResultOK
		if tracked.status >= http.StatusBadRequest {
			result = logging.ResultError
		}
		s.logger.Write(logging.Record{
			RequestID: id,
			Service:   s.service,
			Operation: operationName(r.URL.Path),
			Result:    result,
			Duration:  elapsed,
		})
	})
}

// operation возвращает ограниченное значение метки operation. Для прикладных
// маршрутов это зарегистрированный шаблон без метода, для неизвестного пути —
// unmatched, поэтому произвольные пути клиента не создают новые серии.
func (s *Server) operation(r *http.Request) string {
	switch r.URL.Path {
	case healthPath:
		return "health"
	case readyPath:
		return "readiness"
	}
	pattern := r.Pattern
	if pattern == "" {
		return "unmatched"
	}
	if _, rest, found := strings.Cut(pattern, " "); found {
		pattern = rest
	}
	return pattern
}

func resultClass(status int) string {
	switch {
	case status >= http.StatusInternalServerError:
		return "server_error"
	case status >= http.StatusBadRequest:
		return "client_error"
	default:
		return "ok"
	}
}

func operationName(path string) string {
	switch path {
	case healthPath:
		return "health"
	case readyPath:
		return "readiness"
	default:
		return "http"
	}
}

func writeStatus(w http.ResponseWriter, status int) {
	w.WriteHeader(status)
}
