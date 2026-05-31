package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/everyones-api/cpa-router/internal/config"
	"github.com/gin-gonic/gin"
	cliphandlers "github.com/router-for-me/CLIProxyAPI/v7/sdk/api/handlers"
	coreauth "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy/auth"
	clipconfig "github.com/router-for-me/CLIProxyAPI/v7/sdk/config"
	sdktranslator "github.com/router-for-me/CLIProxyAPI/v7/sdk/translator"
)

func TestApplyCLIProxyConfigUsesRouterConfig(t *testing.T) {
	cliproxyConfig := &clipconfig.Config{}

	err := applyCLIProxyConfig(cliproxyConfig, config.Config{Port: "9091", AuthFilesDir: "/tmp/cpa-auth"})
	if err != nil {
		t.Fatalf("applyCLIProxyConfig returned error: %v", err)
	}

	if cliproxyConfig.Port != 9091 {
		t.Fatalf("expected port 9091, got %d", cliproxyConfig.Port)
	}
	if cliproxyConfig.AuthDir != "/tmp/cpa-auth" {
		t.Fatalf("expected auth dir /tmp/cpa-auth, got %q", cliproxyConfig.AuthDir)
	}
}

func TestValidateInternalBearerTokenRequiresSafeToken(t *testing.T) {
	if err := validateInternalBearerToken("internal-token"); err != nil {
		t.Fatalf("expected configured token to be valid: %v", err)
	}
	if err := validateInternalBearerToken(""); err == nil {
		t.Fatal("expected empty token to be invalid")
	}
	if err := validateInternalBearerToken(" internal-token "); err == nil {
		t.Fatal("expected token with surrounding whitespace to be invalid")
	}
}

func TestCPARouterLoadsBuiltInTranslators(t *testing.T) {
	rawRequest := []byte(`{"model":"gpt-5.3-codex","messages":[{"role":"user","content":"hello"}],"stream":true}`)

	translated := sdktranslator.TranslateRequest(
		sdktranslator.FormatOpenAI,
		sdktranslator.FormatCodex,
		"gpt-5.3-codex",
		rawRequest,
		true,
	)

	var body map[string]any
	if err := json.Unmarshal(translated, &body); err != nil {
		t.Fatalf("translated request is not valid JSON: %v", err)
	}

	if _, exists := body["messages"]; exists {
		t.Fatalf("translated Codex request must not retain chat messages: %s", string(translated))
	}

	if input, ok := body["input"].([]any); !ok || len(input) == 0 {
		t.Fatalf("translated Codex request must include non-empty input: %s", string(translated))
	}

	if body["store"] != false {
		t.Fatalf("translated Codex request must set store=false: %s", string(translated))
	}
}

func TestRegisterCPARouterEndpointsMountsHealthAndStreaming(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	authManager := coreauth.NewManager(nil, nil, nil)
	if _, err := authManager.Register(context.Background(), &coreauth.Auth{ID: "auth-1", FileName: "account-1", Provider: "codex", Status: coreauth.StatusActive}); err != nil {
		t.Fatalf("register auth fixture: %v", err)
	}
	baseHandler := cliphandlers.NewBaseAPIHandlers(&clipconfig.SDKConfig{}, authManager)
	registerCPARouterEndpoints(engine, baseHandler, config.Config{AuthFilesDir: t.TempDir(), InternalBearerToken: "internal-token"})

	healthRequest := httptest.NewRequest(http.MethodGet, "/health", nil)
	healthResponse := httptest.NewRecorder()
	engine.ServeHTTP(healthResponse, healthRequest)

	if healthResponse.Code != http.StatusOK {
		t.Fatalf("expected health status %d, got %d", http.StatusOK, healthResponse.Code)
	}

	streamBody := `{"supplierAccountId":"supplier-account-1","connectorAccountRef":"account-1","authId":"auth-1","executionSessionId":"execution-session-1","provider":"openai","model":"gpt-5.5","messages":[{"role":"user","content":"hello"}],"stream":true}`
	unauthorizedRequest := httptest.NewRequest(http.MethodPost, "/supplier-chat/completions/stream", strings.NewReader(streamBody))
	unauthorizedRequest.Header.Set("Content-Type", "application/json")
	unauthorizedResponse := httptest.NewRecorder()
	engine.ServeHTTP(unauthorizedResponse, unauthorizedRequest)

	if unauthorizedResponse.Code != http.StatusUnauthorized {
		t.Fatalf("expected unauthorized stream status %d, got %d", http.StatusUnauthorized, unauthorizedResponse.Code)
	}

	streamRequest := httptest.NewRequest(http.MethodPost, "/supplier-chat/completions/stream", strings.NewReader(streamBody))
	streamRequest.Header.Set("Content-Type", "application/json")
	streamRequest.Header.Set("Authorization", "Bearer internal-token")
	streamResponse := httptest.NewRecorder()
	engine.ServeHTTP(streamResponse, streamRequest)

	if streamResponse.Code != http.StatusOK {
		t.Fatalf("expected stream status %d, got %d with body %s", http.StatusOK, streamResponse.Code, streamResponse.Body.String())
	}
	if !strings.Contains(streamResponse.Body.String(), "upstream_failed") {
		t.Fatalf("expected safe upstream failure event, got %s", streamResponse.Body.String())
	}

	callbackBody := `{"provider":"openai","redirectUrl":"http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret"}`
	unauthorizedCallbackRequest := httptest.NewRequest(http.MethodPost, "/supplier-connections/oauth-callback", strings.NewReader(callbackBody))
	unauthorizedCallbackRequest.Header.Set("Content-Type", "application/json")
	unauthorizedCallbackResponse := httptest.NewRecorder()
	engine.ServeHTTP(unauthorizedCallbackResponse, unauthorizedCallbackRequest)

	if unauthorizedCallbackResponse.Code != http.StatusUnauthorized {
		t.Fatalf("expected unauthorized callback status %d, got %d", http.StatusUnauthorized, unauthorizedCallbackResponse.Code)
	}

	callbackRequest := httptest.NewRequest(http.MethodPost, "/supplier-connections/oauth-callback", strings.NewReader(callbackBody))
	callbackRequest.Header.Set("Content-Type", "application/json")
	callbackRequest.Header.Set("Authorization", "Bearer internal-token")
	callbackResponse := httptest.NewRecorder()
	engine.ServeHTTP(callbackResponse, callbackRequest)

	if callbackResponse.Code == http.StatusUnauthorized || callbackResponse.Code == http.StatusNotFound {
		t.Fatalf("expected authenticated callback request to reach internal handler, got %d with body %s", callbackResponse.Code, callbackResponse.Body.String())
	}
	if strings.Contains(callbackResponse.Body.String(), "oauth-code-secret") || strings.Contains(callbackResponse.Body.String(), "oauth-state-secret") {
		t.Fatalf("callback response leaked OAuth callback details: %s", callbackResponse.Body.String())
	}
}
