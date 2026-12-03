package metrics_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/MoloTeam/MoloTalk/backend/internal/platform/metrics"
)

func mustPanic(t *testing.T, name string, run func()) {
	t.Helper()
	defer func() {
		if recover() == nil {
			t.Errorf("%s: expected a registration panic", name)
		}
	}()
	run()
}

func TestExpositionFormatIsDeterministic(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	requests := registry.Counter("molotalk_requests_total", "Requests.", "operation", "result")
	requests.Inc("ready", "error")
	requests.Inc("health", "ok")
	requests.Add(2, "health", "ok")
	connections := registry.Gauge("molotalk_connections", "Open connections.")
	connections.Set(3)
	connections.Add(-1)
	age := registry.Histogram("molotalk_age_seconds", "Age.", []float64{0.1, 0.25}, "kind")
	age.Observe(0.0625, "message")
	age.Observe(0.25, "message")
	age.Observe(1, "message")
	registry.GaugeFunc("molotalk_up", "Process is up.", func() float64 { return 1 })

	var got strings.Builder
	if _, err := registry.WriteTo(&got); err != nil {
		t.Fatal(err)
	}
	want := strings.Join([]string{
		"# HELP molotalk_age_seconds Age.",
		"# TYPE molotalk_age_seconds histogram",
		`molotalk_age_seconds_bucket{kind="message",le="0.1"} 1`,
		`molotalk_age_seconds_bucket{kind="message",le="0.25"} 2`,
		`molotalk_age_seconds_bucket{kind="message",le="+Inf"} 3`,
		`molotalk_age_seconds_sum{kind="message"} 1.3125`,
		`molotalk_age_seconds_count{kind="message"} 3`,
		"# HELP molotalk_connections Open connections.",
		"# TYPE molotalk_connections gauge",
		"molotalk_connections 2",
		"# HELP molotalk_requests_total Requests.",
		"# TYPE molotalk_requests_total counter",
		`molotalk_requests_total{operation="health",result="ok"} 3`,
		`molotalk_requests_total{operation="ready",result="error"} 1`,
		"# HELP molotalk_up Process is up.",
		"# TYPE molotalk_up gauge",
		"molotalk_up 1",
		"",
	}, "\n")
	if got.String() != want {
		t.Errorf("exposition mismatch\ngot:\n%s\nwant:\n%s", got.String(), want)
	}
}

func TestBucketBoundaryIsInclusive(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	histogram := registry.Histogram("molotalk_edge_seconds", "Edge.", []float64{0.25})
	histogram.Observe(0.25)
	histogram.Observe(0.2500001)

	within, ok := registry.Lookup("molotalk_edge_seconds_bucket", map[string]string{"le": "0.25"})
	if !ok || within != 1 {
		t.Errorf("bucket le=0.25 = %v (found %v), want 1: the boundary value belongs to the bucket", within, ok)
	}
	total, ok := registry.Lookup("molotalk_edge_seconds_bucket", map[string]string{"le": "+Inf"})
	if !ok || total != 2 {
		t.Errorf("bucket le=+Inf = %v (found %v), want 2", total, ok)
	}
}

func TestHistogramClampsNegativeAndIgnoresNaN(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	histogram := registry.Histogram("molotalk_clamp_seconds", "Clamp.", []float64{0.1})
	histogram.Observe(-5)
	histogram.Observe(nan())

	count, _ := registry.Lookup("molotalk_clamp_seconds_count", map[string]string{})
	sum, _ := registry.Lookup("molotalk_clamp_seconds_sum", map[string]string{})
	if count != 1 || sum != 0 {
		t.Errorf("count = %v, sum = %v, want 1 and 0", count, sum)
	}
}

func nan() float64 {
	zero := 0.0
	return zero / zero
}

func TestRegistrationRulesRejectUnsafeFamilies(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	registry.Counter("molotalk_known_total", "Known.")
	buckets := []float64{1, 2}

	mustPanic(t, "name without prefix", func() { registry.Counter("requests_total", "x") })
	mustPanic(t, "uppercase name", func() { registry.Counter("molotalk_Requests", "x") })
	mustPanic(t, "duplicate name", func() { registry.Counter("molotalk_known_total", "x") })
	mustPanic(t, "uppercase label", func() { registry.Counter("molotalk_a_total", "x", "Kind") })
	mustPanic(t, "duplicate label", func() { registry.Counter("molotalk_b_total", "x", "kind", "kind") })
	for _, forbidden := range []string{
		"user_id", "chat_id", "message_id", "session_id", "request_id", "event_id",
		"token", "email", "username", "ip", "path", "url", "le",
	} {
		mustPanic(t, "forbidden label "+forbidden, func() {
			registry.Counter("molotalk_c_"+forbidden+"_total", "x", forbidden)
		})
	}
	mustPanic(t, "histogram without buckets", func() { registry.Histogram("molotalk_h1_seconds", "x", nil) })
	mustPanic(t, "unsorted buckets", func() { registry.Histogram("molotalk_h2_seconds", "x", []float64{2, 1}) })
	mustPanic(t, "repeated bucket", func() { registry.Histogram("molotalk_h3_seconds", "x", []float64{1, 1}) })
	mustPanic(t, "nil gauge function", func() { registry.GaugeFunc("molotalk_f_up", "x", nil) })

	// Допустимые семейства не вызывают panic, а исходные границы не изменяются.
	registry.Histogram("molotalk_ok_seconds", "ok", buckets, "kind")
	if buckets[0] != 1 || buckets[1] != 2 {
		t.Errorf("registration changed the caller's buckets: %v", buckets)
	}
}

func TestSeriesLimitFoldsExtraCombinations(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	counter := registry.Counter("molotalk_limited_total", "Limited.", "kind")
	for i := range 100 {
		counter.Inc(fmt.Sprintf("kind-%03d", i))
	}

	samples := registry.Gather()
	if want := metrics.MaxSeries + 1; len(samples) != want {
		t.Errorf("series = %d, want %d (limit plus overflow)", len(samples), want)
	}
	folded, ok := registry.Lookup("molotalk_limited_total", map[string]string{"kind": metrics.OverflowValue})
	if !ok || folded != float64(100-metrics.MaxSeries) {
		t.Errorf("overflow = %v (found %v), want %d", folded, ok, 100-metrics.MaxSeries)
	}
	first, ok := registry.Lookup("molotalk_limited_total", map[string]string{"kind": "kind-000"})
	if !ok || first != 1 {
		t.Errorf("series registered before the limit = %v (found %v), want 1", first, ok)
	}

	counter.Inc("kind-000")
	again, _ := registry.Lookup("molotalk_limited_total", map[string]string{"kind": "kind-000"})
	if again != 2 {
		t.Errorf("known series after the limit = %v, want 2", again)
	}
	if len(registry.Gather()) != metrics.MaxSeries+1 {
		t.Error("an existing series changed the number of series")
	}
}

func TestWrongNumberOfLabelValuesDoesNotFail(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	counter := registry.Counter("molotalk_pair_total", "Pair.", "operation", "result")
	counter.Inc("only-one")
	counter.Inc("a", "b", "c")

	folded, ok := registry.Lookup("molotalk_pair_total", map[string]string{
		"operation": metrics.OverflowValue, "result": metrics.OverflowValue,
	})
	if !ok || folded != 2 {
		t.Errorf("overflow = %v (found %v), want 2", folded, ok)
	}
}

func TestCounterIgnoresNegativeDelta(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	counter := registry.Counter("molotalk_monotonic_total", "Monotonic.")
	counter.Add(2)
	counter.Add(-1)
	if got, _ := registry.Lookup("molotalk_monotonic_total", map[string]string{}); got != 2 {
		t.Errorf("counter = %v, want 2", got)
	}
}

func TestNilRegistryAndInstrumentsAreNoOps(t *testing.T) {
	t.Parallel()

	var registry *metrics.Registry
	counter := registry.Counter("molotalk_nil_total", "Nil.", "kind")
	gauge := registry.Gauge("molotalk_nil_gauge", "Nil.")
	histogram := registry.Histogram("molotalk_nil_seconds", "Nil.", metrics.DurationBuckets)
	registry.GaugeFunc("molotalk_nil_up", "Nil.", func() float64 { return 1 })
	counter.Inc("x")
	gauge.Set(1)
	gauge.Add(1)
	histogram.Observe(1)

	var out strings.Builder
	if n, err := registry.WriteTo(&out); err != nil || n != 0 || out.Len() != 0 {
		t.Errorf("WriteTo = (%d, %v) with %d bytes, want an empty result", n, err, out.Len())
	}
	if len(registry.Gather()) != 0 {
		t.Error("nil registry produced samples")
	}
}

func TestLabelValuesAreEscaped(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	registry.Counter("molotalk_escape_total", "Help with \\ and\nnewline.", "kind").Inc("a\"b\\c\nd")

	var out strings.Builder
	if _, err := registry.WriteTo(&out); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`# HELP molotalk_escape_total Help with \\ and\nnewline.`,
		`molotalk_escape_total{kind="a\"b\\c\nd"} 1`,
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("output does not contain %q:\n%s", want, out.String())
		}
	}
}

func TestConcurrentMeasurementsAreNotLost(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	counter := registry.Counter("molotalk_parallel_total", "Parallel.", "kind")
	histogram := registry.Histogram("molotalk_parallel_seconds", "Parallel.", metrics.DurationBuckets)

	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for range 1000 {
				counter.Inc("same")
				histogram.Observe(0.01)
			}
		})
	}
	wg.Wait()

	if got, _ := registry.Lookup("molotalk_parallel_total", map[string]string{"kind": "same"}); got != 8000 {
		t.Errorf("counter = %v, want 8000", got)
	}
	if got, _ := registry.Lookup("molotalk_parallel_seconds_count", map[string]string{}); got != 8000 {
		t.Errorf("histogram count = %v, want 8000", got)
	}
}

func TestHandlerServesTextFormat(t *testing.T) {
	t.Parallel()

	registry := metrics.NewRegistry()
	registry.Counter("molotalk_served_total", "Served.").Inc()

	recorder := httptest.NewRecorder()
	registry.Handler().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/metrics", nil))

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", recorder.Code)
	}
	if got := recorder.Header().Get("Content-Type"); got != metrics.ContentType {
		t.Errorf("Content-Type = %q, want %q", got, metrics.ContentType)
	}
	if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", got)
	}
	if !strings.Contains(recorder.Body.String(), "molotalk_served_total 1\n") {
		t.Errorf("body does not contain the counter:\n%s", recorder.Body.String())
	}
}

func TestDurationBucketsContainFSThresholds(t *testing.T) {
	t.Parallel()

	for _, threshold := range []float64{0.2, 0.25, 0.5, 1, 30, 60} {
		found := false
		for _, bound := range metrics.DurationBuckets {
			if bound == threshold {
				found = true
			}
		}
		if !found {
			t.Errorf("DurationBuckets has no boundary at the FS threshold %v s", threshold)
		}
	}
}
