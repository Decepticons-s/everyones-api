package health

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHandlerReturnsHealthPayload(t *testing.T) {
	handler := NewHandler()
	request := httptest.NewRequest(http.MethodGet, "/health", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	if contentType := response.Header().Get("Content-Type"); contentType != "application/json" {
		t.Fatalf("expected application/json content type, got %q", contentType)
	}

	var payload struct {
		OK      bool   `json:"ok"`
		Service string `json:"service"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode health response: %v", err)
	}

	if !payload.OK {
		t.Fatal("expected ok to be true")
	}
	if payload.Service != "cpa-router" {
		t.Fatalf("expected service cpa-router, got %q", payload.Service)
	}
}

func TestHandlerRejectsUnsupportedMethods(t *testing.T) {
	handler := NewHandler()
	request := httptest.NewRequest(http.MethodPost, "/health", nil)
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected status %d, got %d", http.StatusMethodNotAllowed, response.Code)
	}
}

func TestHandlerHandlesWriteFailure(t *testing.T) {
	handler := NewHandler()
	request := httptest.NewRequest(http.MethodGet, "/health", nil)
	response := &failingResponseWriter{headers: http.Header{}}

	handler.ServeHTTP(response, request)

	if contentType := response.headers.Get("Content-Type"); contentType != "application/json" {
		t.Fatalf("expected application/json content type, got %q", contentType)
	}
}

type failingResponseWriter struct {
	headers http.Header
}

func (writer *failingResponseWriter) Header() http.Header {
	return writer.headers
}

func (writer *failingResponseWriter) Write([]byte) (int, error) {
	return 0, errors.New("write failed")
}

func (writer *failingResponseWriter) WriteHeader(int) {}
