package upstream

import (
	"context"
	"sort"
	"strings"

	"github.com/everyones-api/cpa-router/internal/supplier"
	cliphandlers "github.com/router-for-me/CLIProxyAPI/v7/sdk/api/handlers"
	cliproxy "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy"
)

type CLIProxyRuntimeBackend struct {
	handler   *cliphandlers.BaseAPIHandler
	streaming *CLIProxyStreamingBackend
}

func NewCLIProxyRuntimeBackend(handler *cliphandlers.BaseAPIHandler) *CLIProxyRuntimeBackend {
	return &CLIProxyRuntimeBackend{
		handler:   handler,
		streaming: NewCLIProxyStreamingBackend(BaseHandlerStreamExecutor(handler), CLIProxyStreamingBackendOptions{}),
	}
}

func (backend *CLIProxyRuntimeBackend) RequestAuthURL(context.Context, supplier.Provider) (supplier.AuthURL, error) {
	return supplier.AuthURL{}, supplier.ErrConnectorUnavailable
}

func (backend *CLIProxyRuntimeBackend) GetAuthStatus(context.Context, string) (supplier.AuthStatus, error) {
	return supplier.AuthStatusUnreachable, nil
}

func (backend *CLIProxyRuntimeBackend) ListAuthFiles(context.Context) ([]supplier.AuthFile, error) {
	if backend == nil || backend.handler == nil || backend.handler.AuthManager == nil {
		return nil, supplier.ErrConnectorUnavailable
	}
	return AuthsToAuthFiles(backend.handler.AuthManager.List()), nil
}

func (backend *CLIProxyRuntimeBackend) ListInferenceModels(context.Context) ([]string, error) {
	models := cliproxy.GlobalModelRegistry().GetAvailableModels("openai")
	seen := make(map[string]struct{}, len(models))
	ids := make([]string, 0, len(models))
	for _, model := range models {
		rawID, ok := model["id"].(string)
		if !ok {
			continue
		}
		id := strings.TrimSpace(rawID)
		if id == "" {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids, nil
}

func (backend *CLIProxyRuntimeBackend) StreamChatCompletions(ctx context.Context, request supplier.StreamChatCompletionsRequest) (<-chan supplier.StreamEvent, error) {
	if backend == nil || backend.streaming == nil {
		return nil, supplier.ErrConnectorUnavailable
	}
	return backend.streaming.StreamChatCompletions(ctx, request)
}
