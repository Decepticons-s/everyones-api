package upstream

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/everyones-api/cpa-router/internal/supplier"
	coreauth "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy/auth"
)

func TestCLIProxyStreamingBackendMapsPinnedStreamToConnectorEvents(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	captured := struct {
		handlerType string
		model       string
		rawJSON     []byte
		alt         string
	}{}
	executor := func(_ context.Context, handlerType string, model string, rawJSON []byte, alt string) (<-chan []byte, <-chan error) {
		captured.handlerType = handlerType
		captured.model = model
		captured.rawJSON = append([]byte(nil), rawJSON...)
		captured.alt = alt
		data := make(chan []byte, 3)
		data <- []byte("data: {\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}\n\n")
		data <- []byte("data: {\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":2,\"total_tokens\":5}}\n\n")
		data <- []byte("data: [DONE]\n\n")
		close(data)
		errs := make(chan error)
		close(errs)
		return data, errs
	}
	backend := NewCLIProxyStreamingBackend(executor, CLIProxyStreamingBackendOptions{Now: func() time.Time { return now }})
	parallelToolCalls := false

	eventChan, err := backend.StreamChatCompletions(context.Background(), supplier.StreamChatCompletionsRequest{
		SupplierAccountID:   "supplier-account-1",
		ConnectorAccountRef: "connector-account-1",
		AuthID:              "auth-pinned-1",
		ExecutionSessionID:  "execution-session-1",
		Provider:            supplier.ProviderOpenAI,
		Model:               "gpt-5.5",
		Messages:            []supplier.ChatMessage{{Role: "user", Content: "hello"}},
		Tools:               json.RawMessage(`[{"type":"function","function":{"name":"exec_command"}}]`),
		ToolChoice:          json.RawMessage(`{"type":"function","function":{"name":"exec_command"}}`),
		ParallelToolCalls:   &parallelToolCalls,
	})
	if err != nil {
		t.Fatalf("StreamChatCompletions returned error: %v", err)
	}

	events := collectStreamEvents(eventChan)
	if got := eventTypes(events); strings.Join(got, ",") != "first_token,chunk,usage_received,completed" {
		t.Fatalf("unexpected event types: %v", got)
	}
	if events[1].Delta != "hello" {
		t.Fatalf("unexpected delta: %#v", events[1])
	}
	if !strings.HasPrefix(events[0].UpstreamRequestID, "cliproxy-stream-") || events[0].UpstreamRequestID == "cliproxy-stream" || strings.Contains(events[0].UpstreamRequestID, "execution-session-1") {
		t.Fatalf("unexpected first token upstream request id: %#v", events[0])
	}
	if events[2].Usage == nil || events[2].Usage.InputTokens != 3 || events[2].Usage.OutputTokens != 2 || events[2].Usage.BillableUnits != 5 {
		t.Fatalf("unexpected usage event: %#v", events[2])
	}
	if captured.handlerType != "openai" || captured.model != "gpt-5.5" || captured.alt != "" {
		t.Fatalf("unexpected executor call: %#v", captured)
	}

	var forwardedBody map[string]any
	if errDecode := json.Unmarshal(captured.rawJSON, &forwardedBody); errDecode != nil {
		t.Fatalf("decode forwarded body: %v", errDecode)
	}
	if forwardedBody["model"] != "gpt-5.5" || forwardedBody["stream"] != true {
		t.Fatalf("unexpected forwarded body: %#v", forwardedBody)
	}
	if store, ok := forwardedBody["store"].(bool); !ok || store {
		t.Fatalf("expected forwarded body to force store=false, got %#v", forwardedBody["store"])
	}
	if parallel, ok := forwardedBody["parallel_tool_calls"].(bool); !ok || parallel {
		t.Fatalf("expected forwarded body to preserve parallel_tool_calls=false, got %#v", forwardedBody["parallel_tool_calls"])
	}
	if _, ok := forwardedBody["tools"].([]any); !ok {
		t.Fatalf("expected forwarded body to include tools, got %#v", forwardedBody["tools"])
	}
	toolChoice, ok := forwardedBody["tool_choice"].(map[string]any)
	if !ok || toolChoice["type"] != "function" {
		t.Fatalf("expected forwarded body to include function tool_choice, got %#v", forwardedBody["tool_choice"])
	}
	serializedBody := string(captured.rawJSON)
	if strings.Contains(serializedBody, "auth-pinned-1") || strings.Contains(serializedBody, "execution-session-1") || strings.Contains(serializedBody, "connector-account-1") {
		t.Fatalf("forwarded upstream body leaked internal identifiers: %s", serializedBody)
	}
}

func TestCLIProxyStreamingBackendMapsOpenAIToolCallDeltas(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	executor := func(context.Context, string, string, []byte, string) (<-chan []byte, <-chan error) {
		data := make(chan []byte, 3)
		data <- []byte(`data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_123","type":"function","function":{"name":"exec_command","arguments":"{\"cmd\":\""}}]}}]}` + "\n\n")
		data <- []byte(`data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"pwd\"}"}}]}}]}` + "\n\n")
		data <- []byte("data: [DONE]\n\n")
		close(data)
		errs := make(chan error)
		close(errs)
		return data, errs
	}
	backend := NewCLIProxyStreamingBackend(executor, CLIProxyStreamingBackendOptions{Now: func() time.Time { return now }})

	eventChan, err := backend.StreamChatCompletions(context.Background(), supplier.StreamChatCompletionsRequest{
		AuthID:             "auth-pinned-1",
		ExecutionSessionID: "execution-session-1",
		Model:              "gpt-5.5",
		Messages:           []supplier.ChatMessage{{Role: "user", Content: "call tool"}},
	})
	if err != nil {
		t.Fatalf("StreamChatCompletions returned error: %v", err)
	}

	events := collectStreamEvents(eventChan)
	if got := eventTypes(events); strings.Join(got, ",") != "first_token,tool_call_delta,tool_call_delta,completed" {
		t.Fatalf("unexpected event types: %v", got)
	}
	if events[1].ToolCallDelta == nil || events[1].ToolCallDelta.ID != "call_123" || events[1].ToolCallDelta.Type != "function" {
		t.Fatalf("unexpected first tool call delta: %#v", events[1])
	}
	if events[1].ToolCallDelta.Function == nil || events[1].ToolCallDelta.Function.Name != "exec_command" || events[1].ToolCallDelta.Function.Arguments != `{"cmd":"` {
		t.Fatalf("unexpected first tool call function delta: %#v", events[1].ToolCallDelta.Function)
	}
	if events[2].ToolCallDelta == nil || events[2].ToolCallDelta.Function == nil || events[2].ToolCallDelta.Function.Arguments != `pwd"}` {
		t.Fatalf("unexpected second tool call delta: %#v", events[2])
	}
}

func TestCLIProxyStreamingBackendDerivesNonLeakingSyntheticUpstreamRequestIDs(t *testing.T) {
	firstID := syntheticUpstreamRequestID("execution-session-1")
	secondID := syntheticUpstreamRequestID("execution-session-2")

	if firstID == secondID {
		t.Fatalf("expected distinct synthetic upstream request ids, got %q", firstID)
	}
	if !strings.HasPrefix(firstID, "cliproxy-stream-") || firstID == "cliproxy-stream" {
		t.Fatalf("unexpected synthetic upstream request id: %q", firstID)
	}
	if strings.Contains(firstID, "execution-session-1") || strings.Contains(secondID, "execution-session-2") {
		t.Fatalf("synthetic upstream request id leaked execution session id: %q %q", firstID, secondID)
	}
}

func TestCLIProxyStreamingBackendFailsClosedOnMalformedStreamPayload(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	executor := func(context.Context, string, string, []byte, string) (<-chan []byte, <-chan error) {
		data := make(chan []byte, 1)
		data <- []byte("data: this-is-not-json\n\n")
		close(data)
		errs := make(chan error)
		close(errs)
		return data, errs
	}
	backend := NewCLIProxyStreamingBackend(executor, CLIProxyStreamingBackendOptions{Now: func() time.Time { return now }})

	eventChan, err := backend.StreamChatCompletions(context.Background(), supplier.StreamChatCompletionsRequest{
		AuthID:             "auth-pinned-1",
		ExecutionSessionID: "execution-session-1",
		Model:              "gpt-5.5",
		Messages:           []supplier.ChatMessage{{Role: "user", Content: "hello"}},
	})
	if err != nil {
		t.Fatalf("StreamChatCompletions returned error: %v", err)
	}

	events := collectStreamEvents(eventChan)
	if len(events) != 1 || events[0].Type != "upstream_failed" {
		t.Fatalf("expected one upstream_failed event, got %#v", events)
	}
	if events[0].SafeMessage != "Upstream stream failed." || events[0].FailureCode != "upstream_stream_failed" {
		t.Fatalf("unexpected safe failure event: %#v", events[0])
	}
}

func TestCLIProxyStreamingBackendParsesRawOpenAIStreamPayload(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	executor := func(context.Context, string, string, []byte, string) (<-chan []byte, <-chan error) {
		data := make(chan []byte, 2)
		data <- []byte("{\"choices\":[{\"delta\":{\"content\":\"hello\"}}]}")
		data <- []byte("{\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":2,\"total_tokens\":5}}")
		close(data)
		errs := make(chan error)
		close(errs)
		return data, errs
	}
	backend := NewCLIProxyStreamingBackend(executor, CLIProxyStreamingBackendOptions{Now: func() time.Time { return now }})

	eventChan, err := backend.StreamChatCompletions(context.Background(), supplier.StreamChatCompletionsRequest{
		AuthID:             "auth-pinned-1",
		ExecutionSessionID: "execution-session-1",
		Model:              "gpt-5.5",
		Messages:           []supplier.ChatMessage{{Role: "user", Content: "hello"}},
	})
	if err != nil {
		t.Fatalf("StreamChatCompletions returned error: %v", err)
	}

	events := collectStreamEvents(eventChan)
	if got := eventTypes(events); strings.Join(got, ",") != "first_token,chunk,usage_received,completed" {
		t.Fatalf("unexpected event types: %v", got)
	}
	if events[1].Delta != "hello" {
		t.Fatalf("unexpected delta: %#v", events[1])
	}
	if events[2].Usage == nil || events[2].Usage.BillableUnits != 5 {
		t.Fatalf("unexpected usage event: %#v", events[2])
	}
}

func TestCLIProxyStreamingBackendClassifiesHTTPStatusStreamErrorsSafely(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	executor := func(context.Context, string, string, []byte, string) (<-chan []byte, <-chan error) {
		data := make(chan []byte)
		close(data)
		errs := make(chan error, 1)
		errs <- statusCodeError{statusCode: 401, err: errors.New("secret upstream body auth-pinned-1")}
		close(errs)
		return data, errs
	}
	backend := NewCLIProxyStreamingBackend(executor, CLIProxyStreamingBackendOptions{Now: func() time.Time { return now }})

	eventChan, err := backend.StreamChatCompletions(context.Background(), supplier.StreamChatCompletionsRequest{
		AuthID:             "auth-pinned-1",
		ExecutionSessionID: "execution-session-1",
		Model:              "gpt-5.5",
		Messages:           []supplier.ChatMessage{{Role: "user", Content: "hello"}},
	})
	if err != nil {
		t.Fatalf("StreamChatCompletions returned error: %v", err)
	}

	events := collectStreamEvents(eventChan)
	if len(events) != 1 || events[0].Type != "upstream_failed" {
		t.Fatalf("expected one upstream_failed event, got %#v", events)
	}
	if events[0].FailureCode != "upstream_http_401" || events[0].SafeMessage != "Upstream stream failed." {
		t.Fatalf("unexpected safe failure event: %#v", events[0])
	}
	serialized := events[0].FailureCode + events[0].SafeMessage
	if strings.Contains(serialized, "secret upstream body") || strings.Contains(serialized, "auth-pinned-1") {
		t.Fatalf("stream failure leaked upstream details: %#v", events[0])
	}
}

func TestCLIProxyStreamingBackendClassifiesAuthCodeStreamErrorsSafely(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	executor := func(context.Context, string, string, []byte, string) (<-chan []byte, <-chan error) {
		data := make(chan []byte)
		close(data)
		errs := make(chan error, 1)
		errs <- &coreauth.Error{Code: "auth_not_found", Message: "secret upstream body auth-pinned-1"}
		close(errs)
		return data, errs
	}
	backend := NewCLIProxyStreamingBackend(executor, CLIProxyStreamingBackendOptions{Now: func() time.Time { return now }})

	eventChan, err := backend.StreamChatCompletions(context.Background(), supplier.StreamChatCompletionsRequest{
		AuthID:             "auth-pinned-1",
		ExecutionSessionID: "execution-session-1",
		Model:              "gpt-5.5",
		Messages:           []supplier.ChatMessage{{Role: "user", Content: "hello"}},
	})
	if err != nil {
		t.Fatalf("StreamChatCompletions returned error: %v", err)
	}

	events := collectStreamEvents(eventChan)
	if len(events) != 1 || events[0].Type != "upstream_failed" {
		t.Fatalf("expected one upstream_failed event, got %#v", events)
	}
	if events[0].FailureCode != "upstream_auth_auth_not_found" || events[0].SafeMessage != "Upstream stream failed." {
		t.Fatalf("unexpected safe failure event: %#v", events[0])
	}
	serialized := events[0].FailureCode + events[0].SafeMessage
	if strings.Contains(serialized, "secret upstream body") || strings.Contains(serialized, "auth-pinned-1") {
		t.Fatalf("stream failure leaked upstream details: %#v", events[0])
	}
}

func TestSelectedAuthGuardFailsClosedOnSelectedAuthMismatch(t *testing.T) {
	guard := newSelectedAuthGuard("auth-pinned-1")

	guard.callback("other-auth")

	select {
	case <-guard.mismatchSignal():
	default:
		t.Fatal("expected selected auth mismatch signal")
	}
}

func TestSelectedAuthGuardAllowsMatchingSelectedAuth(t *testing.T) {
	guard := newSelectedAuthGuard("auth-pinned-1")

	guard.callback("auth-pinned-1")

	select {
	case <-guard.mismatchSignal():
		t.Fatal("did not expect selected auth mismatch signal")
	default:
	}
}

type statusCodeError struct {
	statusCode int
	err        error
}

func (err statusCodeError) Error() string {
	if err.err == nil {
		return ""
	}
	return err.err.Error()
}

func (err statusCodeError) Unwrap() error {
	return err.err
}

func (err statusCodeError) StatusCode() int {
	return err.statusCode
}

func collectStreamEvents(eventChan <-chan supplier.StreamEvent) []supplier.StreamEvent {
	events := []supplier.StreamEvent{}
	for event := range eventChan {
		events = append(events, event)
	}
	return events
}

func eventTypes(events []supplier.StreamEvent) []string {
	types := make([]string, 0, len(events))
	for _, event := range events {
		types = append(types, event.Type)
	}
	return types
}
