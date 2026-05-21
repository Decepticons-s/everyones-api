package httpserver

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestNewRouterMountsHealthEndpoint(t *testing.T) {
	router := NewRouter()
	request := httptest.NewRequest(http.MethodGet, "/health", nil)
	response := httptest.NewRecorder()

	router.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
}

func TestNewRouterMountsSupplierEndpoints(t *testing.T) {
	router := NewRouter()
	request := httptest.NewRequest(http.MethodPost, "/supplier-connections/start", strings.NewReader(`{"supplierUserId":"supplier-1","provider":"openai"}`))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()

	router.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
}

func TestNewRouterMountsSupplierStreamingEndpoint(t *testing.T) {
	router := NewRouter()
	request := httptest.NewRequest(http.MethodPost, "/supplier-chat/completions/stream", strings.NewReader(`{"supplierAccountId":"supplier-account-1","connectorAccountRef":"account-1","authId":"auth-1","executionSessionId":"execution-session-1","provider":"openai","model":"gpt-5.5","messages":[{"role":"user","content":"hello"}],"stream":true}`))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()

	router.ServeHTTP(response, request)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
}
