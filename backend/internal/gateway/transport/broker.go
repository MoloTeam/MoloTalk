package transport

import (
	"context"
	"errors"
	"time"

	"github.com/nats-io/nats.go"
	"google.golang.org/protobuf/proto"

	"github.com/MoloTeam/MoloTalk/backend/internal/gateway"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/events"
	"github.com/MoloTeam/MoloTalk/backend/internal/platform/requestid"
)

type Broker struct {
	conn *nats.Conn
	sub  *nats.Subscription
}

func OpenBroker(address string, publish func(gateway.Event)) (*Broker, error) {
	return OpenObservedBroker(address, publish, nil)
}

func OpenObservedBroker(address string, publish func(gateway.Event), observe func(context.Context, string, string, time.Duration)) (*Broker, error) {
	brokerState := func(outcome string) {
		if observe != nil {
			observe(context.Background(), "broker_connection", outcome, 0)
		}
	}
	conn, err := nats.Connect(address, nats.Name("molotalk-gateway"), nats.RetryOnFailedConnect(true), nats.MaxReconnects(-1),
		nats.DisconnectErrHandler(func(_ *nats.Conn, err error) {
			if err != nil {
				brokerState("unavailable")
			}
		}),
		nats.ReconnectHandler(func(*nats.Conn) { brokerState("recovered") }))
	if err != nil {
		return nil, errors.New("gateway: cannot open NATS connection")
	}
	sub, err := conn.Subscribe(events.Subject, func(message *nats.Msg) {
		ctx := requestid.WithContext(context.Background(), events.RequestID(message))
		started := time.Now()
		publication, err := events.Decode(message.Data)
		if err != nil {
			if observe != nil {
				observe(ctx, "broker_receive", "error", time.Since(started))
			}
			return
		}
		event, err := proto.Marshal(publication.Event)
		if err != nil {
			if observe != nil {
				observe(ctx, "broker_receive", "error", time.Since(started))
			}
			return
		}
		if observe != nil {
			observe(ctx, "broker_receive", "ok", time.Since(started))
		}
		publish(gateway.Event{
			Observation: ctx,
			ChatID:      publication.Audience.ChatID, RecipientID: publication.Audience.RecipientID,
			FormerMemberID: publication.Audience.FormerMemberID, ProfileOwnerID: publication.Audience.ProfileOwnerID,
			PresenceUserID: publication.Audience.PresenceUserID, Payload: event,
		})
	})
	if err != nil {
		conn.Close()
		return nil, errors.New("gateway: cannot subscribe to NATS events")
	}
	if err := sub.SetPendingLimits(256, 8*1024*1024); err != nil {
		conn.Close()
		return nil, errors.New("gateway: cannot limit pending NATS events")
	}
	return &Broker{conn: conn, sub: sub}, nil
}

func (*Broker) Name() string { return "nats" }

func (b *Broker) Check(ctx context.Context) error {
	if !b.conn.IsConnected() {
		return errors.New("gateway: NATS is unavailable")
	}
	return b.conn.FlushWithContext(ctx)
}

func (b *Broker) Close() {
	_ = b.sub.Unsubscribe()
	b.conn.Close()
}
