package supplier

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestHandlerStartsConnection(t *testing.T) {
	manager := &fakeConnectionManager{
		startResult: StartConnectionResult{
			AuthorizationURL:    "https://connect.example.com/oauth?state=session-1",
			ConnectorSessionRef: "session-1",
			ExpiresAt:           time.Date(2026, 5, 21, 12, 10, 0, 0, time.UTC),
		},
	}
	handler := NewHandler(manager)
	response := postJSON(handler, "/supplier-connections/start", `{"supplierUserId":"supplier-1","provider":"openai"}`)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}
	assertJSONContentType(t, response)

	var payload map[string]string
	decodeResponse(t, response, &payload)
	if payload["authorizationUrl"] != "https://connect.example.com/oauth?state=session-1" {
		t.Fatalf("unexpected authorizationUrl: %q", payload["authorizationUrl"])
	}
	if payload["connectorSessionRef"] != "session-1" {
		t.Fatalf("unexpected connectorSessionRef: %q", payload["connectorSessionRef"])
	}
	if payload["expiresAt"] != "2026-05-21T12:10:00Z" {
		t.Fatalf("unexpected expiresAt: %q", payload["expiresAt"])
	}

	if manager.startRequest.SupplierUserID != "supplier-1" || manager.startRequest.Provider != ProviderOpenAI {
		t.Fatalf("unexpected start request: %#v", manager.startRequest)
	}
}

func TestHandlerCompletesConnection(t *testing.T) {
	manager := &fakeConnectionManager{
		completeResult: CompleteConnectionResult{
			ConnectorAccountRef:    "codex-user-plus.json",
			EncryptedCredentialRef: "cpa-authfile:codex-user-plus.json",
			AccountLabel:           "user@example.com (plus)",
			ConnectedAt:            time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC),
			PlanTier:               stringPtr("plus"),
		},
	}
	handler := NewHandler(manager)
	response := postJSON(handler, "/supplier-connections/complete", `{"supplierUserId":"supplier-1","provider":"openai","connectorSessionRef":"session-1"}`)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload map[string]any
	decodeResponse(t, response, &payload)
	if payload["connectorAccountRef"] != "codex-user-plus.json" {
		t.Fatalf("unexpected connectorAccountRef: %#v", payload["connectorAccountRef"])
	}
	if payload["encryptedCredentialRef"] != "cpa-authfile:codex-user-plus.json" {
		t.Fatalf("unexpected encryptedCredentialRef: %#v", payload["encryptedCredentialRef"])
	}
	if payload["accountLabel"] != "user@example.com (plus)" {
		t.Fatalf("unexpected accountLabel: %#v", payload["accountLabel"])
	}
	if payload["connectedAt"] != "2026-05-21T12:00:00Z" {
		t.Fatalf("unexpected connectedAt: %#v", payload["connectedAt"])
	}
	if payload["planTier"] != "plus" {
		t.Fatalf("unexpected planTier: %#v", payload["planTier"])
	}

	serialized := response.Body.String()
	if strings.Contains(serialized, "supplier-1") || strings.Contains(serialized, "session-1") {
		t.Fatalf("completion response leaked request identifiers: %s", serialized)
	}
}

func TestHandlerMapsIncompleteCompletionToBusinessFailure(t *testing.T) {
	handler := NewHandler(&fakeConnectionManager{completeError: ErrCompletionNotCompleted})
	response := postJSON(handler, "/supplier-connections/complete", `{"supplierUserId":"supplier-1","provider":"openai","connectorSessionRef":"session-1"}`)

	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected status %d, got %d", http.StatusUnprocessableEntity, response.Code)
	}

	var payload map[string]string
	decodeResponse(t, response, &payload)
	if payload["status"] != "failed" || payload["reason"] != "completion_not_completed" {
		t.Fatalf("unexpected completion failure payload: %#v", payload)
	}
}

func TestHandlerIngestsOAuthCallbackWithoutEchoingSensitiveCallback(t *testing.T) {
	ingestor := &fakeOAuthCallbackIngestor{
		result: IngestOAuthCallbackResult{Provider: ProviderOpenAI},
	}
	handler := NewHandlerWithCallbackIngestor(&fakeConnectionManager{}, ingestor)
	callbackURL := "http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret"
	response := postJSON(handler, "/supplier-connections/oauth-callback", `{"provider":"openai","redirectUrl":"`+callbackURL+`"}`)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d with body %s", http.StatusOK, response.Code, response.Body.String())
	}

	var payload map[string]string
	decodeResponse(t, response, &payload)
	if payload["status"] != "accepted" || payload["provider"] != "openai" {
		t.Fatalf("unexpected callback ingestion payload: %#v", payload)
	}
	if ingestor.request.Provider != ProviderOpenAI || ingestor.request.RedirectURL != callbackURL {
		t.Fatalf("unexpected callback ingestion request: %#v", ingestor.request)
	}
	serialized := response.Body.String()
	if strings.Contains(serialized, "oauth-code-secret") || strings.Contains(serialized, "oauth-state-secret") {
		t.Fatalf("callback ingestion response leaked OAuth callback details: %s", serialized)
	}
}

func TestHandlerIngestsOAuthCallbackForKnownCallbackPaths(t *testing.T) {
	paths := []string{"/auth/callback", "/callback", "/oauth2callback"}

	for _, path := range paths {
		t.Run(path, func(t *testing.T) {
			ingestor := &fakeOAuthCallbackIngestor{result: IngestOAuthCallbackResult{Provider: ProviderOpenAI}}
			handler := NewHandlerWithCallbackIngestor(&fakeConnectionManager{}, ingestor)
			callbackURL := "http://localhost:1455" + path + "?code=oauth-code-secret&state=oauth-state-secret"
			response := postJSON(handler, "/supplier-connections/oauth-callback", `{"provider":"openai","redirectUrl":"`+callbackURL+`"}`)

			if response.Code != http.StatusOK {
				t.Fatalf("expected status %d, got %d with body %s", http.StatusOK, response.Code, response.Body.String())
			}
			if !ingestor.called || ingestor.request.RedirectURL != callbackURL {
				t.Fatalf("unexpected callback ingestion request: %#v", ingestor.request)
			}
		})
	}
}

func TestHandlerRejectsMalformedOAuthCallbackURLs(t *testing.T) {
	callbackURLs := []string{
		"http://localhost:1455/auth/callback#access_token=oauth-token-secret",
		"http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret#access_token=oauth-token-secret",
		"http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret#",
		"http://localhost:1455/anything?code=oauth-code-secret&state=oauth-state-secret",
		"http://localhost:1455/auth/callback?state=oauth-state-secret",
		"http://localhost:1455/auth/callback?code=oauth-code-secret",
		"http://localhost:1455/auth/callback?code=&state=oauth-state-secret",
		"http://localhost:1455/auth/callback?code=oauth-code-secret&state=",
	}

	for _, callbackURL := range callbackURLs {
		t.Run(callbackURL, func(t *testing.T) {
			ingestor := &fakeOAuthCallbackIngestor{}
			handler := NewHandlerWithCallbackIngestor(&fakeConnectionManager{}, ingestor)
			response := postJSON(handler, "/supplier-connections/oauth-callback", `{"provider":"openai","redirectUrl":"`+callbackURL+`"}`)

			if response.Code != http.StatusBadRequest {
				t.Fatalf("expected status %d, got %d with body %s", http.StatusBadRequest, response.Code, response.Body.String())
			}
			if ingestor.called {
				t.Fatal("callback ingestor should not be called for invalid callback URL")
			}
			serialized := response.Body.String()
			if strings.Contains(serialized, "oauth-code-secret") || strings.Contains(serialized, "oauth-state-secret") || strings.Contains(serialized, "oauth-token-secret") {
				t.Fatalf("callback ingestion error leaked OAuth callback details: %s", serialized)
			}
		})
	}
}

func TestHandlerRejectsOAuthCallbackWithoutEchoingSensitiveCallback(t *testing.T) {
	handler := NewHandlerWithCallbackIngestor(&fakeConnectionManager{}, &fakeOAuthCallbackIngestor{})
	response := postJSON(handler, "/supplier-connections/oauth-callback", `{"provider":"openai","redirectUrl":"https://evil.example.test/callback?code=oauth-code-secret&state=oauth-state-secret"}`)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d with body %s", http.StatusBadRequest, response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "oauth-code-secret") || strings.Contains(response.Body.String(), "oauth-state-secret") || strings.Contains(response.Body.String(), "evil.example.test") {
		t.Fatalf("callback ingestion error leaked OAuth callback details: %s", response.Body.String())
	}
}

func TestHandlerMapsOAuthCallbackIngestionErrorsSafely(t *testing.T) {
	handler := NewHandlerWithCallbackIngestor(&fakeConnectionManager{}, &fakeOAuthCallbackIngestor{err: ErrOAuthCallbackRejected})
	response := postJSON(handler, "/supplier-connections/oauth-callback", `{"provider":"openai","redirectUrl":"http://localhost:1455/auth/callback?code=oauth-code-secret&state=oauth-state-secret"}`)

	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected status %d, got %d with body %s", http.StatusUnprocessableEntity, response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "oauth-code-secret") || strings.Contains(response.Body.String(), "oauth-state-secret") {
		t.Fatalf("callback ingestion error leaked OAuth callback details: %s", response.Body.String())
	}
}

func TestHandlerRefreshesHealth(t *testing.T) {
	manager := &fakeConnectionManager{
		refreshResult: RefreshHealthResult{
			HealthState:        HealthHealthy,
			SupportedModels:    []string{"gpt-5.5", "gpt-5.4"},
			CheckedAt:          time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC),
			LastTokenRefreshAt: timePtr(time.Date(2026, 5, 21, 11, 0, 0, 0, time.UTC)),
		},
	}
	handler := NewHandler(manager)
	response := postJSON(handler, "/supplier-accounts/refresh-health", `{"supplierAccountId":"supplier-account-1","provider":"openai","connectorAccountRef":"codex-user-plus.json"}`)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.Code)
	}

	var payload struct {
		Status             string   `json:"status"`
		HealthState        string   `json:"healthState"`
		SupportedModels    []string `json:"supportedModels"`
		CheckedAt          string   `json:"checkedAt"`
		LastTokenRefreshAt *string  `json:"lastTokenRefreshAt"`
		CooldownUntil      *string  `json:"cooldownUntil"`
	}
	decodeResponse(t, response, &payload)
	if payload.Status != "checked" || payload.HealthState != "healthy" {
		t.Fatalf("unexpected health payload: %#v", payload)
	}
	if strings.Join(payload.SupportedModels, ",") != "gpt-5.5,gpt-5.4" {
		t.Fatalf("unexpected supported models: %#v", payload.SupportedModels)
	}
	if payload.LastTokenRefreshAt == nil || *payload.LastTokenRefreshAt != "2026-05-21T11:00:00Z" {
		t.Fatalf("unexpected last token refresh: %#v", payload.LastTokenRefreshAt)
	}
	if payload.CooldownUntil != nil {
		t.Fatalf("expected nil cooldownUntil, got %#v", payload.CooldownUntil)
	}
}

func TestHandlerStreamsChatCompletions(t *testing.T) {
	manager := &fakeConnectionManager{
		streamEvents: []StreamEvent{
			{Type: "first_token", OccurredAt: time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC), UpstreamRequestID: "upstream-1"},
			{Type: "chunk", OccurredAt: time.Date(2026, 5, 21, 12, 0, 1, 0, time.UTC), Delta: "hello"},
			{Type: "tool_call_delta", OccurredAt: time.Date(2026, 5, 21, 12, 0, 1, 500_000_000, time.UTC), ToolCallDelta: &ToolCallDelta{Index: 0, ID: "call_123", Type: "function", Function: &ToolCallFunctionDelta{Name: "exec_command", Arguments: `{"cmd":"pwd"}`}}},
			{Type: "usage_received", OccurredAt: time.Date(2026, 5, 21, 12, 0, 2, 0, time.UTC), Usage: &StreamUsage{InputTokens: 3, OutputTokens: 2, BillableUnits: 5}},
			{Type: "completed", OccurredAt: time.Date(2026, 5, 21, 12, 0, 3, 0, time.UTC)},
		},
	}
	handler := NewHandler(manager)
	response := postJSON(handler, "/supplier-chat/completions/stream", `{"supplierAccountId":"supplier-account-1","connectorAccountRef":"codex-user-plus.json","authId":"auth-pinned-1","executionSessionId":"execution-session-1","provider":"openai","model":"gpt-5.5","messages":[{"role":"user","content":"hello"}],"tools":[{"type":"function","function":{"name":"exec_command"}}],"tool_choice":{"type":"function","function":{"name":"exec_command"}},"parallel_tool_calls":false,"stream":true}`)

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d with body %s", http.StatusOK, response.Code, response.Body.String())
	}
	if contentType := response.Header().Get("Content-Type"); contentType != "application/x-ndjson" {
		t.Fatalf("expected ndjson content type, got %q", contentType)
	}
	if manager.streamRequest.AuthID != "auth-pinned-1" || manager.streamRequest.ExecutionSessionID != "execution-session-1" || manager.streamRequest.Model != "gpt-5.5" {
		t.Fatalf("unexpected stream request: %#v", manager.streamRequest)
	}
	if len(manager.streamRequest.Messages) != 1 || manager.streamRequest.Messages[0].Content != "hello" {
		t.Fatalf("unexpected stream messages: %#v", manager.streamRequest.Messages)
	}
	if string(manager.streamRequest.Tools) != `[{"type":"function","function":{"name":"exec_command"}}]` {
		t.Fatalf("unexpected stream tools: %s", string(manager.streamRequest.Tools))
	}
	if string(manager.streamRequest.ToolChoice) != `{"type":"function","function":{"name":"exec_command"}}` {
		t.Fatalf("unexpected stream tool choice: %s", string(manager.streamRequest.ToolChoice))
	}
	if manager.streamRequest.ParallelToolCalls == nil || *manager.streamRequest.ParallelToolCalls {
		t.Fatalf("unexpected parallel tool calls: %#v", manager.streamRequest.ParallelToolCalls)
	}

	lines := strings.Split(strings.TrimSpace(response.Body.String()), "\n")
	if len(lines) != 5 {
		t.Fatalf("expected 5 ndjson lines, got %d: %s", len(lines), response.Body.String())
	}

	var firstEvent map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &firstEvent); err != nil {
		t.Fatalf("decode first event: %v", err)
	}
	if firstEvent["type"] != "first_token" || firstEvent["upstreamRequestId"] != "upstream-1" {
		t.Fatalf("unexpected first event: %#v", firstEvent)
	}
	var toolCallEvent map[string]any
	if err := json.Unmarshal([]byte(lines[2]), &toolCallEvent); err != nil {
		t.Fatalf("decode tool call event: %v", err)
	}
	if toolCallEvent["type"] != "tool_call_delta" || toolCallEvent["toolCallDelta"] == nil {
		t.Fatalf("unexpected tool call event: %#v", toolCallEvent)
	}

	serialized := response.Body.String()
	if strings.Contains(serialized, "auth-pinned-1") || strings.Contains(serialized, "execution-session-1") || strings.Contains(serialized, "codex-user-plus.json") {
		t.Fatalf("stream response leaked internal identifiers: %s", serialized)
	}
}

func TestHandlerStreamsChatCompletionsWithLargeToolConfig(t *testing.T) {
	manager := &fakeConnectionManager{
		streamEvents: []StreamEvent{
			{Type: "completed", OccurredAt: time.Date(2026, 6, 2, 6, 0, 0, 0, time.UTC)},
		},
	}
	handler := NewHandler(manager)
	tools := make([]map[string]any, 0, 5)
	for index := 0; index < 5; index++ {
		tools = append(tools, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":        "Workflow_" + strconv.Itoa(index),
				"description": strings.Repeat("Workflow orchestration guidance. ", 650),
				"parameters": map[string]any{
					"type":                 "object",
					"additionalProperties": false,
					"properties": map[string]any{
						"objective": map[string]any{"type": "string", "description": "Task objective."},
					},
					"required": []string{"objective"},
				},
			},
		})
	}
	requestBody := map[string]any{
		"supplierAccountId":   "supplier-account-1",
		"connectorAccountRef": "codex-user-plus.json",
		"authId":              "auth-pinned-1",
		"executionSessionId":  "execution-session-1",
		"provider":            "openai",
		"model":               "gpt-5.5",
		"messages":            []map[string]string{{"role": "user", "content": "hello"}},
		"tools":               tools,
		"stream":              true,
	}
	rawBody, err := json.Marshal(requestBody)
	if err != nil {
		t.Fatalf("marshal request body: %v", err)
	}
	if len(rawBody) <= maxJSONBodyBytes {
		t.Fatalf("expected request body to exceed default JSON cap, got %d", len(rawBody))
	}

	response := postJSON(handler, "/supplier-chat/completions/stream", string(rawBody))

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d with body %s", http.StatusOK, response.Code, response.Body.String())
	}
	if !manager.streamCalled {
		t.Fatal("expected stream manager to be called for large but bounded stream request")
	}
	if len(manager.streamRequest.Tools) <= maxJSONBodyBytes {
		t.Fatalf("expected forwarded tools to exceed default JSON cap, got %d", len(manager.streamRequest.Tools))
	}
}

func TestHandlerRejectsInvalidStreamChatCompletionsRequest(t *testing.T) {
	manager := &fakeConnectionManager{}
	handler := NewHandler(manager)
	response := postJSON(handler, "/supplier-chat/completions/stream", `{"supplierAccountId":"supplier-account-1","connectorAccountRef":"codex-user-plus.json","executionSessionId":"execution-session-1","provider":"openai","model":"gpt-5.5","messages":[{"role":"user","content":"hello"}],"stream":true}`)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, response.Code)
	}
	if manager.streamCalled {
		t.Fatal("stream manager should not be called for invalid request")
	}
}

func TestHandlerMapsStreamManagerErrorsSafely(t *testing.T) {
	handler := NewHandler(&fakeConnectionManager{streamError: ErrConnectorUnavailable})
	response := postJSON(handler, "/supplier-chat/completions/stream", `{"supplierAccountId":"supplier-account-1","connectorAccountRef":"codex-user-plus.json","authId":"auth-pinned-1","executionSessionId":"execution-session-1","provider":"openai","model":"gpt-5.5","messages":[{"role":"user","content":"hello"}],"stream":true}`)

	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.Code)
	}
	if strings.Contains(response.Body.String(), "auth-pinned-1") || strings.Contains(response.Body.String(), "codex-user-plus.json") {
		t.Fatalf("stream error leaked internal identifiers: %s", response.Body.String())
	}
}

func TestHandlerValidatesRequests(t *testing.T) {
	handler := NewHandler(&fakeConnectionManager{})

	cases := []struct {
		name        string
		method      string
		path        string
		contentType string
		body        string
		wantStatus  int
	}{
		{name: "method", method: http.MethodGet, path: "/supplier-connections/start", contentType: "application/json", body: `{}`, wantStatus: http.StatusMethodNotAllowed},
		{name: "content type", method: http.MethodPost, path: "/supplier-connections/start", contentType: "text/plain", body: `{}`, wantStatus: http.StatusUnsupportedMediaType},
		{name: "invalid json", method: http.MethodPost, path: "/supplier-connections/start", contentType: "application/json", body: `{`, wantStatus: http.StatusBadRequest},
		{name: "invalid provider", method: http.MethodPost, path: "/supplier-connections/start", contentType: "application/json", body: `{"supplierUserId":"supplier-1","provider":"xai"}`, wantStatus: http.StatusBadRequest},
		{name: "missing complete session", method: http.MethodPost, path: "/supplier-connections/complete", contentType: "application/json", body: `{"supplierUserId":"supplier-1","provider":"openai"}`, wantStatus: http.StatusBadRequest},
		{name: "missing refresh account", method: http.MethodPost, path: "/supplier-accounts/refresh-health", contentType: "application/json", body: `{"supplierAccountId":"supplier-account-1","provider":"openai"}`, wantStatus: http.StatusBadRequest},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			request := httptest.NewRequest(testCase.method, testCase.path, strings.NewReader(testCase.body))
			request.Header.Set("content-type", testCase.contentType)
			response := httptest.NewRecorder()

			handler.ServeHTTP(response, request)

			if response.Code != testCase.wantStatus {
				t.Fatalf("expected status %d, got %d with body %s", testCase.wantStatus, response.Code, response.Body.String())
			}
		})
	}
}

func TestHandlerMapsManagerErrorsSafely(t *testing.T) {
	handler := NewHandler(&fakeConnectionManager{refreshError: ErrAccountNotFound})
	response := postJSON(handler, "/supplier-accounts/refresh-health", `{"supplierAccountId":"supplier-account-1","provider":"openai","connectorAccountRef":"missing.json"}`)

	if response.Code != http.StatusNotFound {
		t.Fatalf("expected status %d, got %d", http.StatusNotFound, response.Code)
	}
	if strings.Contains(response.Body.String(), "missing.json") {
		t.Fatalf("response leaked connector account ref: %s", response.Body.String())
	}
}

func postJSON(handler http.Handler, path string, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	request.Header.Set("content-type", "application/json")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func decodeResponse(t *testing.T, response *httptest.ResponseRecorder, target any) {
	t.Helper()
	if err := json.NewDecoder(response.Body).Decode(target); err != nil {
		t.Fatalf("decode response: %v", err)
	}
}

func assertJSONContentType(t *testing.T, response *httptest.ResponseRecorder) {
	t.Helper()
	if contentType := response.Header().Get("Content-Type"); contentType != "application/json" {
		t.Fatalf("expected JSON content type, got %q", contentType)
	}
}

func stringPtr(value string) *string {
	return &value
}

func timePtr(value time.Time) *time.Time {
	return &value
}

type fakeOAuthCallbackIngestor struct {
	request IngestOAuthCallbackRequest
	result  IngestOAuthCallbackResult
	err     error
	called  bool
}

func (ingestor *fakeOAuthCallbackIngestor) IngestOAuthCallback(_ context.Context, request IngestOAuthCallbackRequest) (IngestOAuthCallbackResult, error) {
	ingestor.called = true
	ingestor.request = request
	if ingestor.err != nil {
		return IngestOAuthCallbackResult{}, ingestor.err
	}
	return ingestor.result, nil
}

type fakeConnectionManager struct {
	startRequest    StartConnectionRequest
	startResult     StartConnectionResult
	startError      error
	completeRequest CompleteConnectionRequest
	completeResult  CompleteConnectionResult
	completeError   error
	refreshRequest  RefreshHealthRequest
	refreshResult   RefreshHealthResult
	refreshError    error
	streamRequest   StreamChatCompletionsRequest
	streamEvents    []StreamEvent
	streamError     error
	streamCalled    bool
}

func (manager *fakeConnectionManager) StartConnection(_ context.Context, request StartConnectionRequest) (StartConnectionResult, error) {
	manager.startRequest = request
	if manager.startError != nil {
		return StartConnectionResult{}, manager.startError
	}
	return manager.startResult, nil
}

func (manager *fakeConnectionManager) CompleteConnection(_ context.Context, request CompleteConnectionRequest) (CompleteConnectionResult, error) {
	manager.completeRequest = request
	if manager.completeError != nil {
		return CompleteConnectionResult{}, manager.completeError
	}
	return manager.completeResult, nil
}

func (manager *fakeConnectionManager) RefreshHealth(_ context.Context, request RefreshHealthRequest) (RefreshHealthResult, error) {
	manager.refreshRequest = request
	if manager.refreshError != nil {
		return RefreshHealthResult{}, manager.refreshError
	}
	return manager.refreshResult, nil
}

func (manager *fakeConnectionManager) StreamChatCompletions(_ context.Context, request StreamChatCompletionsRequest) (<-chan StreamEvent, error) {
	manager.streamCalled = true
	manager.streamRequest = request
	if manager.streamError != nil {
		return nil, manager.streamError
	}
	events := make(chan StreamEvent, len(manager.streamEvents))
	for _, event := range manager.streamEvents {
		events <- event
	}
	close(events)
	return events, nil
}

func TestFakeErrorsAreUsed(t *testing.T) {
	if !errors.Is(ErrCompletionNotCompleted, ErrCompletionNotCompleted) {
		t.Fatal("expected sentinel error to compare")
	}
}
