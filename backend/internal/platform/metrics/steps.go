package metrics

import (
	"context"
	"time"

	"github.com/MoloTeam/MoloTalk/backend/internal/platform/logging"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/requestid"
)

type Steps struct {
	counters *Counter
	duration *Histogram
	active   *Gauge
	queues   *Histogram
	logger   *logging.Logger
}

func NewSteps(ctx context.Context, logger *logging.Logger) *Steps {
	registry := FromContext(ctx)
	if registry == nil {
		return nil
	}
	return &Steps{
		counters: registry.Counter("molotalk_steps_total", "Completed processing steps by outcome.", "step", "outcome"),
		duration: registry.Histogram("molotalk_step_duration_seconds", "Duration of processing steps.", DurationBuckets, "step", "outcome"),
		active:   registry.Gauge("molotalk_ws_connections", "Open WebSocket connections."),
		queues: registry.Histogram("molotalk_ws_queue_utilization", "Fraction of a socket queue occupied after enqueue.",
			[]float64{0, .25, .5, .75, .9, 1}),
		logger: logger,
	}
}

func (s *Steps) Event(ctx context.Context, step, outcome string, elapsed time.Duration) {
	if s == nil {
		return
	}
	switch step {
	case "message_save", "attachment_link", "publish", "broker_receive", "broker_connection", "fanout", "ws_delivery":
	default:
		return
	}
	switch outcome {
	case "ok", "error", "recovered", "stale", "denied", "full", "unavailable":
	default:
		return
	}
	s.counters.Inc(step, outcome)
	s.duration.Observe(max(0, elapsed.Seconds()), step, outcome)
	if id, ok := requestid.FromContext(ctx); ok && requestid.Valid(id) && s.logger != nil {
		result := logging.ResultError
		if outcome == "ok" {
			result = logging.ResultOK
		}
		s.logger.Write(logging.Record{RequestID: id, Operation: step + "_" + outcome, Duration: elapsed, Result: result})
	}
}

func (s *Steps) Connections(delta float64) {
	if s != nil {
		s.active.Add(delta)
	}
}

func (s *Steps) Queue(depth, capacity int) {
	if s != nil && capacity > 0 {
		s.queues.Observe(float64(depth) / float64(capacity))
	}
}
