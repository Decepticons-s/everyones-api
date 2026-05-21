package httpserver

import (
	"net/http"
	"net/http/httptest"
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
