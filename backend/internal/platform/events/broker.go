package events

import (
	"context"
	"strings"

	"github.com/nats-io/nats.go"

	"github.com/MoloTeam/MoloTalk/backend/internal/platform/requestid"
)

func BrokerMessage(ctx context.Context, publication Publication) (*nats.Msg, error) {
	body, err := Encode(publication)
	if err != nil {
		return nil, err
	}
	message := nats.NewMsg(Subject)
	message.Data = body
	if id, ok := requestid.FromContext(ctx); ok && requestid.Valid(id) {
		message.Header.Set(requestid.Header, id)
	}
	return message, nil
}

func RequestID(message *nats.Msg) string {
	var id string
	for name, values := range message.Header {
		if !strings.EqualFold(name, requestid.Header) {
			continue
		}
		if id != "" || len(values) != 1 || !requestid.Valid(values[0]) {
			return ""
		}
		id = values[0]
	}
	return id
}
