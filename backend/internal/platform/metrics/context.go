package metrics

import "context"

type contextKey struct{}

func WithRegistry(ctx context.Context, registry *Registry) context.Context {
	return context.WithValue(ctx, contextKey{}, registry)
}

func FromContext(ctx context.Context) *Registry {
	registry, _ := ctx.Value(contextKey{}).(*Registry)
	return registry
}
