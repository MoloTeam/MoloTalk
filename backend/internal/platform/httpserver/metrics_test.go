package httpserver_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/MoloTeam/MoloTalk/backend/internal/platform/httpserver"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/idgen"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/logging"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/metrics"
)

type namedCheck struct {
	name string
	stub *stubCheck
}

func (c namedCheck) Check(ctx context.Context) error { return c.stub.Check(ctx) }
func (c namedCheck) Name() string                    { return c.name }

func newMeteredServer(t *testing.T, checks []httpserver.ReadinessCheck) (*httpserver.Server, *metrics.Registry, *strings.Builder) {
	t.Helper()

	registry := metrics.NewRegistry()
	records := &strings.Builder{}
	server := httpserver.New(httpserver.Options{
		Service: "chat",
		Checks:  checks,
		Timeout: time.Second,
		IDs:     idgen.NewSystem(nil),
		Logger:  logging.New(records, "chat"),
		Metrics: registry,
	})
	return server, registry, records
}

func value(t *testing.T, registry *metrics.Registry, name string, labels map[string]string) float64 {
	t.Helper()
	got, ok := registry.Lookup(name, labels)
	if !ok {
		t.Fatalf("metric %s%v is absent", name, labels)
	}
	return got
}

func TestMetricsRouteServesTextFormat(t *testing.T) {
	t.Parallel()

	server, _, _ := newMeteredServer(t, nil)
	recorder := scrape(server, http.MethodGet)

	if recorder.Code != http.StatusOK {
		t.Fatalf("/metrics = %d, want 200", recorder.Code)
	}
	if got := recorder.Header().Get("Content-Type"); got != metrics.ContentType {
		t.Errorf("Content-Type = %q, want %q", got, metrics.ContentType)
	}
	for _, want := range []string{
		"# TYPE molotalk_http_requests_total counter",
		"# TYPE molotalk_http_request_duration_seconds histogram",
		`molotalk_process_info{service="chat"} 1`,
	} {
		if !strings.Contains(recorder.Body.String(), want) {
			t.Errorf("/metrics does not contain %q", want)
		}
	}
	if got := scrape(server, http.MethodPost).Code; got != http.StatusMethodNotAllowed {
		t.Errorf("POST /metrics = %d, want 405", got)
	}
}

func TestMetricsPathIsReservedForApplicationRoutes(t *testing.T) {
	t.Parallel()

	server, _, _ := newMeteredServer(t, nil)
	_, err := server.HandlerWithRoutes(func(routes *httpserver.Routes) error {
		routes.Handle("/metrics", http.NotFoundHandler())
		return nil
	})
	if err == nil {
		t.Fatal("an application route shadowed /metrics")
	}
}

func TestRequestMetricsSplitByResultClass(t *testing.T) {
	t.Parallel()

	server, registry, _ := newMeteredServer(t, nil)
	handler, err := server.HandlerWithRoutes(func(routes *httpserver.Routes) error {
		for path, status := range map[string]int{"/ok": 200, "/bad": 400, "/boom": 500} {
			routes.Handle("GET "+path, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(status)
			}))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/ok", "/bad", "/boom", "/boom", "/missing", "/healthz"} {
		handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, path, nil))
	}

	for _, tc := range []struct {
		operation, result string
		want              float64
	}{
		{"/ok", "ok", 1},
		{"/bad", "client_error", 1},
		{"/boom", "server_error", 2},
		{"unmatched", "client_error", 1},
		{"health", "ok", 1},
	} {
		labels := map[string]string{"operation": tc.operation, "result": tc.result}
		if got := value(t, registry, "molotalk_http_requests_total", labels); got != tc.want {
			t.Errorf("requests{%s,%s} = %v, want %v", tc.operation, tc.result, got, tc.want)
		}
		if got := value(t, registry, "molotalk_http_request_duration_seconds_count", labels); got != tc.want {
			t.Errorf("duration count{%s,%s} = %v, want %v", tc.operation, tc.result, got, tc.want)
		}
	}
}

func TestArbitraryPathsDoNotCreateSeries(t *testing.T) {
	t.Parallel()

	server, registry, _ := newMeteredServer(t, nil)
	for i := range 200 {
		do(t, server, http.MethodGet, "/probe/"+strings.Repeat("x", i%7)+string(rune('a'+i%26)), nil)
	}
	got := value(t, registry, "molotalk_http_requests_total", map[string]string{"operation": "unmatched", "result": "client_error"})
	if got != 200 {
		t.Errorf("unmatched requests = %v, want 200 in one series", got)
	}
}

func TestDependencyMetricsShowFailureAndRecovery(t *testing.T) {
	t.Parallel()

	database := &stubCheck{}
	broker := &stubCheck{}
	server, registry, _ := newMeteredServer(t, []httpserver.ReadinessCheck{
		namedCheck{name: "postgres", stub: database},
		namedCheck{name: "nats", stub: broker},
	})
	up := func(name string) float64 {
		return value(t, registry, "molotalk_dependency_up", map[string]string{"dependency": name})
	}

	if got := scrape(server, http.MethodGet).Code; got != http.StatusOK {
		t.Fatalf("/metrics = %d", got)
	}
	if up("postgres") != 1 || up("nats") != 1 {
		t.Fatalf("healthy dependencies: postgres=%v nats=%v, want 1 and 1", up("postgres"), up("nats"))
	}

	broker.fail(errors.New("nats unavailable"))
	scrape(server, http.MethodGet)
	if up("nats") != 0 || up("postgres") != 1 {
		t.Errorf("after NATS failure: nats=%v postgres=%v, want 0 and 1", up("nats"), up("postgres"))
	}

	broker.fail(nil)
	scrape(server, http.MethodGet)
	if up("nats") != 1 {
		t.Errorf("after recovery nats = %v, want 1", up("nats"))
	}
	failed := value(t, registry, "molotalk_dependency_checks_total", map[string]string{"dependency": "nats", "result": "error"})
	healthy := value(t, registry, "molotalk_dependency_checks_total", map[string]string{"dependency": "nats", "result": "ok"})
	if failed != 1 || healthy != 2 {
		t.Errorf("NATS checks: error=%v ok=%v, want 1 and 2", failed, healthy)
	}
}

func TestUnnamedChecksUseTheirPosition(t *testing.T) {
	t.Parallel()

	server, registry, _ := newMeteredServer(t, []httpserver.ReadinessCheck{&stubCheck{err: errors.New("down")}})
	do(t, server, http.MethodGet, "/readyz", nil)

	// Результат записывается до того, как /readyz получает его от проверки.
	if got := value(t, registry, "molotalk_dependency_up", map[string]string{"dependency": "check_0"}); got != 0 {
		t.Errorf("check_0 = %v, want 0", got)
	}
}

func TestMetricScrapesStayOutOfOperationLog(t *testing.T) {
	t.Parallel()

	server, _, records := newMeteredServer(t, nil)
	scrape(server, http.MethodGet)
	do(t, server, http.MethodGet, "/healthz", nil)

	lines := decodeRecords(t, records.String())
	if len(lines) != 1 || lines[0]["operation"] != "health" {
		t.Errorf("records = %v, want only the health operation", lines)
	}
}

func TestMetricsAndLogCarryNoSecrets(t *testing.T) {
	t.Parallel()

	const secret = "database-password-marker"
	const token = "bearer-token-marker"
	server, _, records := newMeteredServer(t, []httpserver.ReadinessCheck{
		namedCheck{name: "postgres", stub: &stubCheck{err: errors.New("connection failed for " + secret)}},
	})
	do(t, server, http.MethodGet, "/readyz", map[string][]string{"Authorization": {"Bearer " + token}})
	exposition := scrape(server, http.MethodGet).Body.String()

	for _, output := range []string{exposition, records.String()} {
		if strings.Contains(output, secret) || strings.Contains(output, token) {
			t.Errorf("output exposes a secret:\n%s", output)
		}
	}
}

func scrape(server *httpserver.Server, method string) *httptest.ResponseRecorder {
	response := httptest.NewRecorder()
	server.MetricsHandler().ServeHTTP(response, httptest.NewRequest(method, "/metrics", nil))
	return response
}
