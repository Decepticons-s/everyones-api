package upstream

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/everyones-api/cpa-router/internal/supplier"
	"github.com/gin-gonic/gin"
	cliphandlers "github.com/router-for-me/CLIProxyAPI/v7/sdk/api/handlers"
	coreauth "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy/auth"
	clipconfig "github.com/router-for-me/CLIProxyAPI/v7/sdk/config"
)

func TestCLIProxyRuntimeBackendListsAuthFilesFromBaseHandlerManager(t *testing.T) {
	manager := coreauth.NewManager(nil, nil, nil)
	updatedAt := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	if _, err := manager.Register(context.Background(), &coreauth.Auth{
		ID:        "auth-1",
		Provider:  "codex",
		FileName:  "codex-plus.json",
		Status:    coreauth.StatusActive,
		UpdatedAt: updatedAt,
		Attributes: map[string]string{
			"email":     "user@example.com",
			"plan_type": "plus",
		},
	}); err != nil {
		t.Fatalf("register auth: %v", err)
	}
	backend := NewCLIProxyRuntimeBackend(cliphandlers.NewBaseAPIHandlers(&clipconfig.SDKConfig{}, manager))

	files, err := backend.ListAuthFiles(context.Background())
	if err != nil {
		t.Fatalf("ListAuthFiles returned error: %v", err)
	}

	if len(files) != 1 {
		t.Fatalf("expected one auth file, got %#v", files)
	}
	if files[0].Name != "codex-plus.json" || files[0].Email != "user@example.com" || files[0].PlanType != "plus" {
		t.Fatalf("unexpected auth file: %#v", files[0])
	}
}

func TestCLIProxyRuntimeBackendRequestsAuthURLThroughManagementRequester(t *testing.T) {
	tests := []struct {
		name         string
		provider     supplier.Provider
		expectedCall string
		authURL      string
	}{
		{name: "openai", provider: supplier.ProviderOpenAI, expectedCall: "codex", authURL: "https://auth.openai.com/oauth/authorize"},
		{name: "anthropic", provider: supplier.ProviderAnthropic, expectedCall: "anthropic", authURL: "https://claude.ai/oauth/authorize"},
		{name: "gemini", provider: supplier.ProviderGemini, expectedCall: "gemini", authURL: "https://accounts.google.com/o/oauth2/auth"},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			requester := &fakeManagementTokenRequester{
				authURL: testCase.authURL,
				state:   "state-" + testCase.name,
			}
			backend := &CLIProxyRuntimeBackend{managementRequester: requester}

			result, err := backend.RequestAuthURL(context.Background(), testCase.provider)
			if err != nil {
				t.Fatalf("RequestAuthURL returned error: %v", err)
			}

			if result.URL != requester.authURL || result.State != requester.state {
				t.Fatalf("unexpected auth URL result: %#v", result)
			}
			if requester.called != testCase.expectedCall {
				t.Fatalf("expected %s requester call, got %s", testCase.expectedCall, requester.called)
			}
		})
	}
}

func TestCLIProxyRuntimeBackendRequestsAuthURLWithWebUICallbackForwarder(t *testing.T) {
	requester := &fakeManagementTokenRequester{
		authURL: "https://auth.openai.com/oauth/authorize",
		state:   "state-webui",
	}
	backend := &CLIProxyRuntimeBackend{managementRequester: requester, webUICallbackForwarderEnabled: true}

	_, err := backend.RequestAuthURL(context.Background(), supplier.ProviderOpenAI)
	if err != nil {
		t.Fatalf("RequestAuthURL returned error: %v", err)
	}

	if requester.isWebUI != "1" {
		t.Fatalf("expected web UI callback forwarder request, got is_webui=%q", requester.isWebUI)
	}
}

func TestCLIProxyRuntimeBackendRejectsUnexpectedManagementAuthURL(t *testing.T) {
	requester := &fakeManagementTokenRequester{
		authURL: "http://evil.example.test/authorize",
		state:   "state-1",
	}
	backend := &CLIProxyRuntimeBackend{managementRequester: requester}

	_, err := backend.RequestAuthURL(context.Background(), supplier.ProviderOpenAI)
	if err == nil {
		t.Fatal("expected unexpected auth URL to be rejected")
	}
}

func TestCLIProxyRuntimeBackendRejectsUnexpectedManagementAuthResponses(t *testing.T) {
	tests := []struct {
		name      string
		requester *fakeManagementTokenRequester
	}{
		{
			name:      "non 2xx",
			requester: &fakeManagementTokenRequester{authHTTPStatus: http.StatusBadGateway, authURL: "https://auth.openai.com/oauth/authorize", state: "state-1"},
		},
		{
			name:      "missing url",
			requester: &fakeManagementTokenRequester{authURL: "", state: "state-1"},
		},
		{
			name:      "missing state",
			requester: &fakeManagementTokenRequester{authURL: "https://auth.openai.com/oauth/authorize", state: ""},
		},
		{
			name:      "invalid state",
			requester: &fakeManagementTokenRequester{authURL: "https://auth.openai.com/oauth/authorize", state: "../state"},
		},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			backend := &CLIProxyRuntimeBackend{managementRequester: testCase.requester}

			_, err := backend.RequestAuthURL(context.Background(), supplier.ProviderOpenAI)
			if err == nil {
				t.Fatal("expected auth response to be rejected")
			}
		})
	}
}

func TestCLIProxyRuntimeBackendIngestsOAuthCallbackThroughManagementRequester(t *testing.T) {
	requester := &fakeManagementTokenRequester{oauthCallbackStatus: "ok"}
	backend := &CLIProxyRuntimeBackend{managementRequester: requester}
	callbackURL := "http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret"

	result, err := backend.IngestOAuthCallback(context.Background(), supplier.IngestOAuthCallbackRequest{Provider: supplier.ProviderOpenAI, RedirectURL: callbackURL})
	if err != nil {
		t.Fatalf("IngestOAuthCallback returned error: %v", err)
	}

	if result.Status != "accepted" || result.Provider != supplier.ProviderOpenAI {
		t.Fatalf("unexpected callback ingestion result: %#v", result)
	}
	if requester.callbackProvider != "openai" || requester.callbackRedirectURL != callbackURL {
		t.Fatalf("unexpected callback ingestion request: provider=%q redirectURL=%q", requester.callbackProvider, requester.callbackRedirectURL)
	}
}

func TestCLIProxyRuntimeBackendRejectsOAuthCallbackFailuresSafely(t *testing.T) {
	requester := &fakeManagementTokenRequester{oauthCallbackHTTPStatus: http.StatusNotFound, oauthCallbackStatus: "error", oauthCallbackError: "unknown state oauth-code-secret"}
	backend := &CLIProxyRuntimeBackend{managementRequester: requester}

	_, err := backend.IngestOAuthCallback(context.Background(), supplier.IngestOAuthCallbackRequest{Provider: supplier.ProviderOpenAI, RedirectURL: "http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret"})
	if err == nil {
		t.Fatal("expected callback ingestion failure")
	}
	if !errors.Is(err, supplier.ErrOAuthCallbackRejected) {
		t.Fatalf("expected callback rejection error, got %v", err)
	}
	if strings.Contains(err.Error(), "oauth-code-secret") || strings.Contains(err.Error(), "oauth-state-secret") {
		t.Fatalf("callback ingestion error leaked OAuth callback details: %v", err)
	}
}

func TestCLIProxyRuntimeBackendMapsAuthStatusFromManagementRequester(t *testing.T) {
	tests := []struct {
		name     string
		raw      string
		expected supplier.AuthStatus
	}{
		{name: "completed", raw: "ok", expected: supplier.AuthStatusOK},
		{name: "pending", raw: "wait", expected: supplier.AuthStatusWait},
		{name: "failed", raw: "error", expected: supplier.AuthStatusError},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			requester := &fakeManagementTokenRequester{authStatus: testCase.raw}
			backend := &CLIProxyRuntimeBackend{managementRequester: requester}

			status, err := backend.GetAuthStatus(context.Background(), "state-1")
			if err != nil {
				t.Fatalf("GetAuthStatus returned error: %v", err)
			}

			if status != testCase.expected {
				t.Fatalf("expected %s, got %s", testCase.expected, status)
			}
			if requester.statusState != "state-1" {
				t.Fatalf("expected state-1 query, got %s", requester.statusState)
			}
		})
	}
}

func TestCLIProxyRuntimeBackendRejectsUnexpectedManagementAuthStatus(t *testing.T) {
	tests := []struct {
		name      string
		state     string
		requester *fakeManagementTokenRequester
	}{
		{name: "non 2xx", state: "state-1", requester: &fakeManagementTokenRequester{statusHTTPStatus: http.StatusBadGateway}},
		{name: "unknown status", state: "state-1", requester: &fakeManagementTokenRequester{authStatus: "surprise"}},
		{name: "invalid state", state: "../state", requester: &fakeManagementTokenRequester{authStatus: "ok"}},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			backend := &CLIProxyRuntimeBackend{managementRequester: testCase.requester}

			status, err := backend.GetAuthStatus(context.Background(), testCase.state)
			if err == nil {
				t.Fatal("expected auth status response to be rejected")
			}
			if status != supplier.AuthStatusUnreachable {
				t.Fatalf("expected unreachable status, got %s", status)
			}
			if testCase.name == "invalid state" && testCase.requester.statusState != "" {
				t.Fatalf("expected invalid state to fail before requester call, got %s", testCase.requester.statusState)
			}
		})
	}
}

func TestCLIProxyRuntimeBackendWiresManagementRequesterFromBaseHandler(t *testing.T) {
	manager := coreauth.NewManager(nil, nil, nil)
	backend := NewCLIProxyRuntimeBackend(cliphandlers.NewBaseAPIHandlers(&clipconfig.SDKConfig{}, manager))

	if backend.managementRequester == nil {
		t.Fatal("expected management requester to be wired")
	}
}

func TestNewManagementConfigIncludesWebUICallbackTargetPort(t *testing.T) {
	manager := coreauth.NewManager(nil, nil, nil)
	baseHandler := cliphandlers.NewBaseAPIHandlers(&clipconfig.SDKConfig{}, manager)
	cfg := newManagementConfig(baseHandler, CLIProxyRuntimeBackendOptions{AuthFilesDir: "/tmp/cpa-auth", WebUICallbackTargetPort: 8080})

	if cfg.AuthDir != "/tmp/cpa-auth" {
		t.Fatalf("expected auth dir to be propagated, got %q", cfg.AuthDir)
	}
	if cfg.Port != 8080 {
		t.Fatalf("expected callback target port 8080, got %d", cfg.Port)
	}
}

func TestCLIProxyRuntimeBackendFailsClosedWithoutBaseHandler(t *testing.T) {
	backend := NewCLIProxyRuntimeBackend(nil)

	_, err := backend.StreamChatCompletions(context.Background(), supplier.StreamChatCompletionsRequest{
		AuthID:             "auth-1",
		ExecutionSessionID: "execution-session-1",
		Model:              "gpt-5.5",
		Messages:           []supplier.ChatMessage{{Role: "user", Content: "hello"}},
	})

	if !errors.Is(err, supplier.ErrConnectorUnavailable) {
		t.Fatalf("expected connector unavailable, got %v", err)
	}

	_, err = backend.RequestAuthURL(context.Background(), supplier.ProviderOpenAI)
	if !errors.Is(err, supplier.ErrConnectorUnavailable) {
		t.Fatalf("expected auth URL connector unavailable, got %v", err)
	}

	status, err := backend.GetAuthStatus(context.Background(), "state-1")
	if err != nil {
		t.Fatalf("GetAuthStatus returned error: %v", err)
	}
	if status != supplier.AuthStatusUnreachable {
		t.Fatalf("expected unreachable status, got %s", status)
	}
}

type fakeManagementTokenRequester struct {
	called                  string
	authURL                 string
	state                   string
	isWebUI                 string
	authStatus              string
	statusState             string
	callbackProvider        string
	callbackRedirectURL     string
	oauthCallbackStatus     string
	oauthCallbackError      string
	authHTTPStatus          int
	statusHTTPStatus        int
	oauthCallbackHTTPStatus int
}

func (requester *fakeManagementTokenRequester) RequestAnthropicToken(c *gin.Context) {
	requester.called = "anthropic"
	requester.writeAuthURL(c)
}

func (requester *fakeManagementTokenRequester) RequestGeminiCLIToken(c *gin.Context) {
	requester.called = "gemini"
	requester.writeAuthURL(c)
}

func (requester *fakeManagementTokenRequester) RequestCodexToken(c *gin.Context) {
	requester.called = "codex"
	requester.writeAuthURL(c)
}

func (requester *fakeManagementTokenRequester) RequestAntigravityToken(c *gin.Context) {
	c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported"})
}

func (requester *fakeManagementTokenRequester) RequestKimiToken(c *gin.Context) {
	c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported"})
}

func (requester *fakeManagementTokenRequester) GetAuthStatus(c *gin.Context) {
	requester.statusState = c.Query("state")
	c.JSON(requester.statusHTTPResponseCode(), gin.H{"status": requester.authStatus})
}

func (requester *fakeManagementTokenRequester) PostOAuthCallback(c *gin.Context) {
	var body struct {
		Provider    string `json:"provider"`
		RedirectURL string `json:"redirect_url"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"status": "error", "error": "invalid body"})
		return
	}
	requester.callbackProvider = body.Provider
	requester.callbackRedirectURL = body.RedirectURL
	responseBody := gin.H{"status": requester.oauthCallbackStatus}
	if requester.oauthCallbackError != "" {
		responseBody["error"] = requester.oauthCallbackError
	}
	c.JSON(requester.oauthCallbackHTTPResponseCode(), responseBody)
}

func (requester *fakeManagementTokenRequester) writeAuthURL(c *gin.Context) {
	requester.isWebUI = c.Query("is_webui")
	c.JSON(requester.authHTTPResponseCode(), gin.H{"status": "ok", "url": requester.authURL, "state": requester.state})
}

func (requester *fakeManagementTokenRequester) authHTTPResponseCode() int {
	if requester.authHTTPStatus != 0 {
		return requester.authHTTPStatus
	}
	return http.StatusOK
}

func (requester *fakeManagementTokenRequester) statusHTTPResponseCode() int {
	if requester.statusHTTPStatus != 0 {
		return requester.statusHTTPStatus
	}
	return http.StatusOK
}

func (requester *fakeManagementTokenRequester) oauthCallbackHTTPResponseCode() int {
	if requester.oauthCallbackHTTPStatus != 0 {
		return requester.oauthCallbackHTTPStatus
	}
	return http.StatusOK
}
