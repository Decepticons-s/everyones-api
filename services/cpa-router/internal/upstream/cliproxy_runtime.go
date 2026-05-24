package upstream

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strings"

	"github.com/everyones-api/cpa-router/internal/supplier"
	"github.com/gin-gonic/gin"
	clipmanagement "github.com/router-for-me/CLIProxyAPI/v7/sdk/api"
	cliphandlers "github.com/router-for-me/CLIProxyAPI/v7/sdk/api/handlers"
	cliproxy "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy"
	clipconfig "github.com/router-for-me/CLIProxyAPI/v7/sdk/config"
)

const (
	managementStatusOK    = "ok"
	managementStatusWait  = "wait"
	managementStatusError = "error"
)

type CLIProxyRuntimeBackendOptions struct {
	AuthFilesDir            string
	WebUICallbackTargetPort int
}

type CLIProxyRuntimeBackend struct {
	handler                       *cliphandlers.BaseAPIHandler
	streaming                     *CLIProxyStreamingBackend
	managementRequester           clipmanagement.ManagementTokenRequester
	webUICallbackForwarderEnabled bool
}

func NewCLIProxyRuntimeBackend(handler *cliphandlers.BaseAPIHandler) *CLIProxyRuntimeBackend {
	return NewCLIProxyRuntimeBackendWithOptions(handler, CLIProxyRuntimeBackendOptions{})
}

func NewCLIProxyRuntimeBackendWithOptions(handler *cliphandlers.BaseAPIHandler, options CLIProxyRuntimeBackendOptions) *CLIProxyRuntimeBackend {
	return &CLIProxyRuntimeBackend{
		handler:                       handler,
		streaming:                     NewCLIProxyStreamingBackend(BaseHandlerStreamExecutor(handler), CLIProxyStreamingBackendOptions{}),
		managementRequester:           newManagementRequester(handler, options),
		webUICallbackForwarderEnabled: options.WebUICallbackTargetPort > 0,
	}
}

func (backend *CLIProxyRuntimeBackend) RequestAuthURL(ctx context.Context, provider supplier.Provider) (supplier.AuthURL, error) {
	if backend == nil || backend.managementRequester == nil {
		return supplier.AuthURL{}, supplier.ErrConnectorUnavailable
	}

	response, err := invokeManagementEndpoint(ctx, backend.managementAuthRequestPath(), func(c *gin.Context) {
		switch provider {
		case supplier.ProviderOpenAI:
			backend.managementRequester.RequestCodexToken(c)
		case supplier.ProviderAnthropic:
			backend.managementRequester.RequestAnthropicToken(c)
		case supplier.ProviderGemini:
			backend.managementRequester.RequestGeminiCLIToken(c)
		default:
			c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported_provider"})
		}
	})
	if err != nil {
		return supplier.AuthURL{}, err
	}

	var body managementAuthURLResponse
	if errDecode := decodeManagementResponse(response, &body); errDecode != nil {
		return supplier.AuthURL{}, errDecode
	}
	if strings.TrimSpace(body.Status) != managementStatusOK {
		return supplier.AuthURL{}, fmt.Errorf("management auth url status: %s", strings.TrimSpace(body.Status))
	}

	authURL := strings.TrimSpace(body.URL)
	state := strings.TrimSpace(body.State)
	if authURL == "" || state == "" {
		return supplier.AuthURL{}, fmt.Errorf("management auth url response missing url or state")
	}
	if errValidate := validateManagementOAuthState(state); errValidate != nil {
		return supplier.AuthURL{}, errValidate
	}
	if errValidate := validateManagementAuthURL(provider, authURL); errValidate != nil {
		return supplier.AuthURL{}, errValidate
	}
	return supplier.AuthURL{URL: authURL, State: state}, nil
}

func (backend *CLIProxyRuntimeBackend) IngestOAuthCallback(ctx context.Context, request supplier.IngestOAuthCallbackRequest) (supplier.IngestOAuthCallbackResult, error) {
	if backend == nil || backend.managementRequester == nil {
		return supplier.IngestOAuthCallbackResult{}, supplier.ErrConnectorUnavailable
	}

	payload := managementOAuthCallbackRequest{Provider: string(request.Provider), RedirectURL: strings.TrimSpace(request.RedirectURL)}
	response, err := invokeManagementJSONEndpoint(ctx, "/oauth-callback", payload, backend.managementRequester.PostOAuthCallback)
	if err != nil {
		return supplier.IngestOAuthCallbackResult{}, err
	}
	if response.Code < http.StatusOK || response.Code >= http.StatusMultipleChoices {
		return supplier.IngestOAuthCallbackResult{}, supplier.ErrOAuthCallbackRejected
	}

	var body managementOAuthCallbackResponse
	if errDecode := decodeManagementResponse(response, &body); errDecode != nil {
		return supplier.IngestOAuthCallbackResult{}, supplier.ErrOAuthCallbackRejected
	}
	if strings.TrimSpace(body.Status) != managementStatusOK {
		return supplier.IngestOAuthCallbackResult{}, supplier.ErrOAuthCallbackRejected
	}

	return supplier.IngestOAuthCallbackResult{Status: "accepted", Provider: request.Provider}, nil
}

func (backend *CLIProxyRuntimeBackend) GetAuthStatus(ctx context.Context, state string) (supplier.AuthStatus, error) {
	if backend == nil || backend.managementRequester == nil {
		return supplier.AuthStatusUnreachable, nil
	}

	trimmedState := strings.TrimSpace(state)
	if errValidate := validateManagementOAuthState(trimmedState); errValidate != nil {
		return supplier.AuthStatusUnreachable, errValidate
	}

	path := "/auth/status?state=" + url.QueryEscape(trimmedState)
	response, err := invokeManagementEndpoint(ctx, path, backend.managementRequester.GetAuthStatus)
	if err != nil {
		return supplier.AuthStatusUnreachable, err
	}

	var body managementAuthStatusResponse
	if errDecode := decodeManagementResponse(response, &body); errDecode != nil {
		return supplier.AuthStatusUnreachable, errDecode
	}

	switch strings.TrimSpace(body.Status) {
	case managementStatusOK:
		return supplier.AuthStatusOK, nil
	case managementStatusWait:
		return supplier.AuthStatusWait, nil
	case managementStatusError:
		return supplier.AuthStatusError, nil
	default:
		return supplier.AuthStatusUnreachable, fmt.Errorf("management auth status unavailable: %s", strings.TrimSpace(body.Status))
	}
}

type managementAuthURLResponse struct {
	Status string `json:"status"`
	URL    string `json:"url"`
	State  string `json:"state"`
}

func validateManagementOAuthState(state string) error {
	if err := clipmanagement.ValidateOAuthState(state); err != nil {
		return fmt.Errorf("management oauth state not allowed")
	}
	return nil
}

func validateManagementAuthURL(provider supplier.Provider, rawURL string) error {
	parsedURL, err := url.Parse(rawURL)
	if err != nil {
		return fmt.Errorf("management auth url not allowed")
	}
	if parsedURL.Scheme != "https" || parsedURL.User != nil {
		return fmt.Errorf("management auth url not allowed")
	}

	hostname := strings.ToLower(parsedURL.Hostname())
	switch provider {
	case supplier.ProviderOpenAI:
		if hostname == "auth.openai.com" {
			return nil
		}
	case supplier.ProviderAnthropic:
		if hostname == "claude.ai" {
			return nil
		}
	case supplier.ProviderGemini:
		if hostname == "accounts.google.com" {
			return nil
		}
	}
	return fmt.Errorf("management auth url not allowed")
}

type managementAuthStatusResponse struct {
	Status string `json:"status"`
}

type managementOAuthCallbackRequest struct {
	Provider    string `json:"provider"`
	RedirectURL string `json:"redirect_url"`
}

type managementOAuthCallbackResponse struct {
	Status string `json:"status"`
}

func (backend *CLIProxyRuntimeBackend) managementAuthRequestPath() string {
	if backend.webUICallbackForwarderEnabled {
		return "/oauth/request?is_webui=1"
	}
	return "/oauth/request"
}

func newManagementRequester(handler *cliphandlers.BaseAPIHandler, options CLIProxyRuntimeBackendOptions) clipmanagement.ManagementTokenRequester {
	if handler == nil || handler.AuthManager == nil {
		return nil
	}

	return clipmanagement.NewManagementTokenRequester(newManagementConfig(handler, options), handler.AuthManager)
}

func newManagementConfig(handler *cliphandlers.BaseAPIHandler, options CLIProxyRuntimeBackendOptions) *clipconfig.Config {
	cfg := &clipconfig.Config{AuthDir: strings.TrimSpace(options.AuthFilesDir), Port: options.WebUICallbackTargetPort}
	if handler != nil && handler.Cfg != nil {
		cfg.SDKConfig = *handler.Cfg
	}
	return cfg
}

func invokeManagementEndpoint(ctx context.Context, path string, handler func(*gin.Context)) (*httptest.ResponseRecorder, error) {
	return invokeManagementRequest(ctx, http.MethodGet, path, nil, handler)
}

func invokeManagementJSONEndpoint(ctx context.Context, path string, payload any, handler func(*gin.Context)) (*httptest.ResponseRecorder, error) {
	rawJSON, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("encode management request: %w", err)
	}
	return invokeManagementRequest(ctx, http.MethodPost, path, rawJSON, handler)
}

func invokeManagementRequest(ctx context.Context, method string, path string, rawBody []byte, handler func(*gin.Context)) (*httptest.ResponseRecorder, error) {
	if ctx == nil {
		ctx = context.Background()
	}

	response := httptest.NewRecorder()
	ginContext, _ := gin.CreateTestContext(response)
	request, err := http.NewRequestWithContext(ctx, method, path, bytes.NewReader(rawBody))
	if err != nil {
		return nil, fmt.Errorf("create management request: %w", err)
	}
	if len(rawBody) > 0 {
		request.Header.Set("Content-Type", "application/json")
	}
	ginContext.Request = request
	handler(ginContext)
	return response, nil
}

func decodeManagementResponse(response *httptest.ResponseRecorder, target any) error {
	if response.Code < http.StatusOK || response.Code >= http.StatusMultipleChoices {
		return fmt.Errorf("management request failed with status %d", response.Code)
	}
	if err := json.NewDecoder(response.Body).Decode(target); err != nil {
		return fmt.Errorf("decode management response: %w", err)
	}
	return nil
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
