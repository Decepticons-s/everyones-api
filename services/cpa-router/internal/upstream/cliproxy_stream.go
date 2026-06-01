package upstream

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/everyones-api/cpa-router/internal/supplier"
	cliphandlers "github.com/router-for-me/CLIProxyAPI/v7/sdk/api/handlers"
	coreauth "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy/auth"
)

type CLIProxyStreamExecutor func(context.Context, string, string, []byte, string) (<-chan []byte, <-chan error)

type CLIProxyStreamingBackendOptions struct {
	Now func() time.Time
}

type CLIProxyStreamingBackend struct {
	executor CLIProxyStreamExecutor
	now      func() time.Time
}

type selectedAuthGuard struct {
	expectedAuthID string
	mismatch       chan struct{}
	once           sync.Once
}

func newSelectedAuthGuard(expectedAuthID string) *selectedAuthGuard {
	return &selectedAuthGuard{expectedAuthID: strings.TrimSpace(expectedAuthID), mismatch: make(chan struct{})}
}

func (guard *selectedAuthGuard) callback(selectedAuthID string) {
	if guard == nil || strings.TrimSpace(selectedAuthID) == guard.expectedAuthID {
		return
	}
	guard.once.Do(func() { close(guard.mismatch) })
}

func (guard *selectedAuthGuard) mismatchSignal() <-chan struct{} {
	if guard == nil {
		return nil
	}
	return guard.mismatch
}

func NewCLIProxyStreamingBackend(executor CLIProxyStreamExecutor, options CLIProxyStreamingBackendOptions) *CLIProxyStreamingBackend {
	now := options.Now
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	return &CLIProxyStreamingBackend{executor: executor, now: now}
}

func BaseHandlerStreamExecutor(handler *cliphandlers.BaseAPIHandler) CLIProxyStreamExecutor {
	if handler == nil {
		return nil
	}
	return func(ctx context.Context, handlerType string, modelName string, rawJSON []byte, alt string) (<-chan []byte, <-chan error) {
		dataChan, _, errChan := handler.ExecuteStreamWithAuthManager(ctx, handlerType, modelName, rawJSON, alt)
		errorChan := make(chan error, 1)
		go func() {
			defer close(errorChan)
			for errorMessage := range errChan {
				if errorMessage == nil || errorMessage.Error == nil {
					continue
				}
				errorChan <- cliProxyExecutorError{statusCode: errorMessage.StatusCode, err: errorMessage.Error}
			}
		}()
		return dataChan, errorChan
	}
}

func (backend *CLIProxyStreamingBackend) StreamChatCompletions(ctx context.Context, request supplier.StreamChatCompletionsRequest) (<-chan supplier.StreamEvent, error) {
	if backend == nil || backend.executor == nil {
		return nil, supplier.ErrConnectorUnavailable
	}

	rawJSON, err := json.Marshal(openAIChatCompletionsRequest{
		Model:             request.Model,
		Messages:          copyMessages(request.Messages),
		Tools:             copyRawJSON(request.Tools),
		ToolChoice:        copyRawJSON(request.ToolChoice),
		ParallelToolCalls: request.ParallelToolCalls,
		Stream:            true,
		Store:             false,
	})
	if err != nil {
		return nil, err
	}

	selectedAuthGuard := newSelectedAuthGuard(request.AuthID)
	streamCtx := cliphandlers.WithPinnedAuthID(ctx, request.AuthID)
	streamCtx = cliphandlers.WithSelectedAuthIDCallback(streamCtx, selectedAuthGuard.callback)
	streamCtx = cliphandlers.WithExecutionSessionID(streamCtx, request.ExecutionSessionID)
	dataChan, errChan := backend.executor(streamCtx, "openai", request.Model, rawJSON, "")
	if dataChan == nil && errChan == nil {
		return nil, supplier.ErrConnectorUnavailable
	}

	events := make(chan supplier.StreamEvent)
	go backend.forwardStreamEvents(streamCtx, dataChan, errChan, selectedAuthGuard.mismatchSignal(), syntheticUpstreamRequestID(request.ExecutionSessionID), events)
	return events, nil
}

func (backend *CLIProxyStreamingBackend) forwardStreamEvents(ctx context.Context, dataChan <-chan []byte, errChan <-chan error, selectedAuthMismatch <-chan struct{}, upstreamRequestID string, events chan<- supplier.StreamEvent) {
	defer close(events)
	afterFirstToken := false
	completed := false

	emit := func(event supplier.StreamEvent) bool {
		select {
		case <-ctx.Done():
			return false
		case events <- event:
			return true
		}
	}

	for dataChan != nil || errChan != nil {
		select {
		case <-ctx.Done():
			return
		case <-selectedAuthMismatch:
			_ = emit(backend.upstreamFailedEventWithCode("upstream_auth_selection_mismatch", afterFirstToken))
			return
		default:
		}

		select {
		case <-ctx.Done():
			return
		case <-selectedAuthMismatch:
			_ = emit(backend.upstreamFailedEventWithCode("upstream_auth_selection_mismatch", afterFirstToken))
			return
		case chunk, ok := <-dataChan:
			if !ok {
				dataChan = nil
				continue
			}
			streamEvents, failed := backend.eventsFromChunk(chunk, afterFirstToken, upstreamRequestID)
			for _, event := range streamEvents {
				if event.Type == "first_token" {
					afterFirstToken = true
				}
				if event.Type == "completed" {
					completed = true
				}
				if !emit(event) {
					return
				}
			}
			if failed {
				return
			}
		case errValue, ok := <-errChan:
			if !ok {
				errChan = nil
				continue
			}
			if errValue == nil {
				continue
			}
			_ = emit(backend.upstreamFailedEventForError(errValue, afterFirstToken))
			return
		}
	}

	if !completed {
		_ = emit(supplier.StreamEvent{Type: "completed", OccurredAt: backend.now()})
	}
}

func (backend *CLIProxyStreamingBackend) eventsFromChunk(chunk []byte, afterFirstToken bool, upstreamRequestID string) ([]supplier.StreamEvent, bool) {
	payloads := parseSSEPayloads(chunk)
	if len(payloads) == 0 && len(strings.TrimSpace(string(chunk))) > 0 {
		return []supplier.StreamEvent{backend.upstreamFailedEvent(afterFirstToken)}, true
	}

	events := make([]supplier.StreamEvent, 0, len(payloads)+1)
	firstTokenEmitted := afterFirstToken
	for _, payload := range payloads {
		if payload == "[DONE]" {
			events = append(events, supplier.StreamEvent{Type: "completed", OccurredAt: backend.now()})
			continue
		}

		delta, toolCallDeltas, usage, err := parseOpenAIStreamPayload(payload)
		if err != nil {
			return []supplier.StreamEvent{backend.upstreamFailedEvent(firstTokenEmitted)}, true
		}
		if delta != "" || len(toolCallDeltas) > 0 {
			if !firstTokenEmitted {
				events = append(events, supplier.StreamEvent{Type: "first_token", OccurredAt: backend.now(), UpstreamRequestID: upstreamRequestID})
				firstTokenEmitted = true
			}
		}
		if delta != "" {
			events = append(events, supplier.StreamEvent{Type: "chunk", OccurredAt: backend.now(), Delta: delta})
		}
		for _, toolCallDelta := range toolCallDeltas {
			deltaCopy := toolCallDelta
			events = append(events, supplier.StreamEvent{Type: "tool_call_delta", OccurredAt: backend.now(), ToolCallDelta: &deltaCopy})
		}
		if usage != nil {
			events = append(events, supplier.StreamEvent{Type: "usage_received", OccurredAt: backend.now(), Usage: usage})
		}
	}

	return events, false
}

func syntheticUpstreamRequestID(executionSessionID string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(executionSessionID)))
	return "cliproxy-stream-" + hex.EncodeToString(sum[:16])
}

func (backend *CLIProxyStreamingBackend) upstreamFailedEvent(afterFirstToken bool) supplier.StreamEvent {
	return backend.upstreamFailedEventForError(nil, afterFirstToken)
}

func (backend *CLIProxyStreamingBackend) upstreamFailedEventForError(err error, afterFirstToken bool) supplier.StreamEvent {
	return backend.upstreamFailedEventWithCode(failureCodeFromError(err), afterFirstToken)
}

func (backend *CLIProxyStreamingBackend) upstreamFailedEventWithCode(failureCode string, afterFirstToken bool) supplier.StreamEvent {
	if strings.TrimSpace(failureCode) == "" {
		failureCode = "upstream_stream_failed"
	}
	return supplier.StreamEvent{
		Type:            "upstream_failed",
		OccurredAt:      backend.now(),
		Retryable:       !afterFirstToken,
		AfterFirstToken: afterFirstToken,
		FailureCode:     failureCode,
		SafeMessage:     "Upstream stream failed.",
	}
}

func failureCodeFromError(err error) string {
	if statusCode := statusCodeFromError(err); statusCode > 0 {
		return "upstream_http_" + strconv.Itoa(statusCode)
	}

	var authErr *coreauth.Error
	if errors.As(err, &authErr) && authErr != nil {
		if code := safeFailureCodePart(authErr.Code); code != "" {
			return "upstream_auth_" + code
		}
	}

	return "upstream_stream_failed"
}

func safeFailureCodePart(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "" {
		return ""
	}
	var builder strings.Builder
	for _, char := range value {
		switch {
		case char >= 'a' && char <= 'z':
			builder.WriteRune(char)
		case char >= '0' && char <= '9':
			builder.WriteRune(char)
		case char == '_' || char == '-':
			builder.WriteByte('_')
		}
	}
	return strings.Trim(builder.String(), "_")
}

type cliProxyExecutorError struct {
	statusCode int
	err        error
}

func (err cliProxyExecutorError) Error() string {
	if err.err == nil {
		return ""
	}
	return err.err.Error()
}

func (err cliProxyExecutorError) Unwrap() error {
	return err.err
}

func (err cliProxyExecutorError) StatusCode() int {
	return err.statusCode
}

func statusCodeFromError(err error) int {
	if err == nil {
		return 0
	}
	var statusProvider interface{ StatusCode() int }
	if errors.As(err, &statusProvider) && statusProvider != nil {
		return statusProvider.StatusCode()
	}
	return 0
}

type openAIChatCompletionsRequest struct {
	Model             string              `json:"model"`
	Messages          []openAIChatMessage `json:"messages"`
	Tools             json.RawMessage     `json:"tools,omitempty"`
	ToolChoice        json.RawMessage     `json:"tool_choice,omitempty"`
	ParallelToolCalls *bool               `json:"parallel_tool_calls,omitempty"`
	Stream            bool                `json:"stream"`
	Store             bool                `json:"store"`
}

type openAIChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type openAIStreamPayload struct {
	Type    string `json:"type"`
	Delta   string `json:"delta"`
	Choices []struct {
		Delta struct {
			Content   string                      `json:"content"`
			ToolCalls []openAIStreamToolCallDelta `json:"tool_calls"`
		} `json:"delta"`
		Text string `json:"text"`
	} `json:"choices"`
	Usage *struct {
		PromptTokens     int `json:"prompt_tokens"`
		CompletionTokens int `json:"completion_tokens"`
		TotalTokens      int `json:"total_tokens"`
		InputTokens      int `json:"input_tokens"`
		OutputTokens     int `json:"output_tokens"`
	} `json:"usage"`
}

type openAIStreamToolCallDelta struct {
	Index    int    `json:"index"`
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function *struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

func copyMessages(messages []supplier.ChatMessage) []openAIChatMessage {
	copied := make([]openAIChatMessage, 0, len(messages))
	for _, message := range messages {
		copied = append(copied, openAIChatMessage{Role: message.Role, Content: message.Content})
	}
	return copied
}

func copyRawJSON(value json.RawMessage) json.RawMessage {
	if len(value) == 0 {
		return nil
	}
	return append(json.RawMessage(nil), value...)
}

func parseSSEPayloads(chunk []byte) []string {
	trimmedChunk := strings.TrimSpace(string(chunk))
	if trimmedChunk == "" {
		return nil
	}
	if strings.HasPrefix(trimmedChunk, "{") || trimmedChunk == "[DONE]" {
		return []string{trimmedChunk}
	}

	lines := strings.Split(trimmedChunk, "\n")
	payloads := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
		if payload != "" {
			payloads = append(payloads, payload)
		}
	}
	return payloads
}

func parseOpenAIStreamPayload(payload string) (string, []supplier.ToolCallDelta, *supplier.StreamUsage, error) {
	var parsed openAIStreamPayload
	if err := json.Unmarshal([]byte(payload), &parsed); err != nil {
		return "", nil, nil, err
	}

	delta := parsed.Delta
	toolCallDeltas := []supplier.ToolCallDelta{}
	if len(parsed.Choices) > 0 {
		choice := parsed.Choices[0]
		if choice.Delta.Content != "" {
			delta = choice.Delta.Content
		} else if choice.Text != "" {
			delta = choice.Text
		}
		for _, rawToolCallDelta := range choice.Delta.ToolCalls {
			toolCallDeltas = append(toolCallDeltas, normalizeToolCallDelta(rawToolCallDelta))
		}
	}

	if parsed.Usage == nil {
		return delta, toolCallDeltas, nil, nil
	}
	inputTokens := parsed.Usage.PromptTokens
	if inputTokens == 0 {
		inputTokens = parsed.Usage.InputTokens
	}
	outputTokens := parsed.Usage.CompletionTokens
	if outputTokens == 0 {
		outputTokens = parsed.Usage.OutputTokens
	}
	billableUnits := parsed.Usage.TotalTokens
	if billableUnits == 0 {
		billableUnits = inputTokens + outputTokens
	}
	if inputTokens < 0 || outputTokens < 0 || billableUnits < 0 {
		return "", nil, nil, errors.New("negative usage")
	}
	return delta, toolCallDeltas, &supplier.StreamUsage{InputTokens: inputTokens, OutputTokens: outputTokens, BillableUnits: billableUnits}, nil
}

func normalizeToolCallDelta(raw openAIStreamToolCallDelta) supplier.ToolCallDelta {
	delta := supplier.ToolCallDelta{Index: raw.Index, ID: raw.ID, Type: raw.Type}
	if raw.Function != nil {
		delta.Function = &supplier.ToolCallFunctionDelta{Name: raw.Function.Name, Arguments: raw.Function.Arguments}
	}
	return delta
}
