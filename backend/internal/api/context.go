package api

import (
	"context"

	"easytier-shadow/internal/auth"
)

type ctxKey int

const userKey ctxKey = 1

func withUser(ctx context.Context, u auth.User) context.Context {
	return context.WithValue(ctx, userKey, u)
}

func userOf(ctx context.Context) (auth.User, bool) {
	u, ok := ctx.Value(userKey).(auth.User)
	return u, ok
}
