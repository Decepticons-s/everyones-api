package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/everyones-api/cpa-router/internal/config"
)

func TestNewServerUsesConfigAndRouter(t *testing.T) {
	server := newServer(config.Config{Port: "9091"})

	if server.Addr != ":9091" {
		t.Fatalf("expected addr :9091, got %q", server.Addr)
	}
	if server.ReadHeaderTimeout != readHeaderTimeout {
		t.Fatalf("expected read header timeout %s, got %s", readHeaderTimeout, server.ReadHeaderTimeout)
	}
	if server.ReadTimeout != readTimeout {
		t.Fatalf("expected read timeout %s, got %s", readTimeout, server.ReadTimeout)
	}
	if server.WriteTimeout != writeTimeout {
		t.Fatalf("expected write timeout %s, got %s", writeTimeout, server.WriteTimeout)
	}
	if server.IdleTimeout != idleTimeout {
		t.Fatalf("expected idle timeout %s, got %s", idleTimeout, server.IdleTimeout)
	}

	request := httptest.NewRequest(http.MethodGet, "/health", nil)
	response := httptest.NewRecorder()
	server.Handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
}
