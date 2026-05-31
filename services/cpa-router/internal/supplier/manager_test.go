package supplier

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestConnectionManagerCompletesNewAuthFile(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	backend := &fakeOAuthBackend{
		authURL: AuthURL{URL: "https://connect.example.com/oauth?state=session-1", State: "session-1"},
		status:  AuthStatusOK,
		filesByCall: [][]AuthFile{
			{{Name: "codex-old.json", Provider: "codex", UpdatedAt: time.Date(2026, 5, 20, 12, 0, 0, 0, time.UTC)}},
			{
				{Name: "codex-old.json", Provider: "codex", UpdatedAt: time.Date(2026, 5, 20, 12, 0, 0, 0, time.UTC)},
				{Name: "codex-new-plus.json", Provider: "codex", Email: "user@example.com", PlanType: "PLUS", UpdatedAt: now},
			},
		},
	}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{
		Now:           func() time.Time { return now },
		NewSessionRef: func() (string, error) { return "connector-session-1", nil },
	})

	started, err := manager.StartConnection(context.Background(), StartConnectionRequest{SupplierUserID: "supplier-1", Provider: ProviderOpenAI})
	if err != nil {
		t.Fatalf("start connection: %v", err)
	}
	if started.ConnectorSessionRef != "connector-session-1" {
		t.Fatalf("unexpected session ref: %q", started.ConnectorSessionRef)
	}

	completed, err := manager.CompleteConnection(context.Background(), CompleteConnectionRequest{
		SupplierUserID:      "supplier-1",
		Provider:            ProviderOpenAI,
		ConnectorSessionRef: started.ConnectorSessionRef,
	})
	if err != nil {
		t.Fatalf("complete connection: %v", err)
	}

	if completed.ConnectorAccountRef != "codex-new-plus.json" {
		t.Fatalf("unexpected account ref: %q", completed.ConnectorAccountRef)
	}
	if completed.EncryptedCredentialRef != "cpa-authfile:codex-new-plus.json" {
		t.Fatalf("unexpected credential ref: %q", completed.EncryptedCredentialRef)
	}
	if completed.AccountLabel != "user@example.com (PLUS)" {
		t.Fatalf("unexpected account label: %q", completed.AccountLabel)
	}
	if completed.PlanTier == nil || *completed.PlanTier != "plus" {
		t.Fatalf("unexpected plan tier: %#v", completed.PlanTier)
	}

	repeated, err := manager.CompleteConnection(context.Background(), CompleteConnectionRequest{
		SupplierUserID:      "supplier-1",
		Provider:            ProviderOpenAI,
		ConnectorSessionRef: started.ConnectorSessionRef,
	})
	if err != nil {
		t.Fatalf("repeat complete connection: %v", err)
	}
	if repeated != completed {
		t.Fatalf("expected idempotent completion, got %#v and %#v", completed, repeated)
	}

	now = now.Add(defaultSessionTTL + time.Minute)
	_, err = manager.CompleteConnection(context.Background(), CompleteConnectionRequest{
		SupplierUserID:      "supplier-1",
		Provider:            ProviderOpenAI,
		ConnectorSessionRef: started.ConnectorSessionRef,
	})
	if !errors.Is(err, ErrCompletionNotCompleted) {
		t.Fatalf("expected expired completed session error, got %v", err)
	}
}

func TestConnectionManagerCompletesUpdatedExistingAuthFile(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	beforeOAuth := now.Add(-time.Hour)
	backend := &fakeOAuthBackend{
		authURL: AuthURL{URL: "https://connect.example.com/oauth?state=session-1", State: "session-1"},
		status:  AuthStatusOK,
		filesByCall: [][]AuthFile{
			{{Name: "codex-existing-plus.json", Provider: "codex", Email: "user@example.com", PlanType: "PLUS", UpdatedAt: beforeOAuth}},
			{{Name: "codex-existing-plus.json", Provider: "codex", Email: "user@example.com", PlanType: "PLUS", UpdatedAt: now}},
		},
	}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{
		Now:           func() time.Time { return now },
		NewSessionRef: func() (string, error) { return "connector-session-1", nil },
	})

	started, err := manager.StartConnection(context.Background(), StartConnectionRequest{SupplierUserID: "supplier-1", Provider: ProviderOpenAI})
	if err != nil {
		t.Fatalf("start connection: %v", err)
	}

	completed, err := manager.CompleteConnection(context.Background(), CompleteConnectionRequest{
		SupplierUserID:      "supplier-1",
		Provider:            ProviderOpenAI,
		ConnectorSessionRef: started.ConnectorSessionRef,
	})
	if err != nil {
		t.Fatalf("complete connection: %v", err)
	}

	if completed.ConnectorAccountRef != "codex-existing-plus.json" {
		t.Fatalf("unexpected account ref: %q", completed.ConnectorAccountRef)
	}
}

func TestConnectionManagerReturnsBusinessFailureWhenStatusIsWaiting(t *testing.T) {
	backend := &fakeOAuthBackend{
		authURL:     AuthURL{URL: "https://connect.example.com/oauth?state=session-1", State: "session-1"},
		status:      AuthStatusWait,
		filesByCall: [][]AuthFile{{}},
	}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{})
	started, err := manager.StartConnection(context.Background(), StartConnectionRequest{SupplierUserID: "supplier-1", Provider: ProviderOpenAI})
	if err != nil {
		t.Fatalf("start connection: %v", err)
	}

	_, err = manager.CompleteConnection(context.Background(), CompleteConnectionRequest{SupplierUserID: "supplier-1", Provider: ProviderOpenAI, ConnectorSessionRef: started.ConnectorSessionRef})
	if !errors.Is(err, ErrCompletionNotCompleted) {
		t.Fatalf("expected incomplete completion error, got %v", err)
	}
}

func TestConnectionManagerRejectsMismatchedCompletionScope(t *testing.T) {
	backend := &fakeOAuthBackend{
		authURL:     AuthURL{URL: "https://connect.example.com/oauth?state=session-1", State: "session-1"},
		filesByCall: [][]AuthFile{{}},
	}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{})
	started, err := manager.StartConnection(context.Background(), StartConnectionRequest{SupplierUserID: "supplier-1", Provider: ProviderOpenAI})
	if err != nil {
		t.Fatalf("start connection: %v", err)
	}

	_, err = manager.CompleteConnection(context.Background(), CompleteConnectionRequest{SupplierUserID: "supplier-2", Provider: ProviderOpenAI, ConnectorSessionRef: started.ConnectorSessionRef})
	if !errors.Is(err, ErrCompletionNotCompleted) {
		t.Fatalf("expected incomplete completion error, got %v", err)
	}
}

func TestConnectionManagerRejectsExpiredCompletionSession(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	backend := &fakeOAuthBackend{
		authURL:     AuthURL{URL: "https://connect.example.com/oauth?state=session-1", State: "session-1"},
		status:      AuthStatusOK,
		filesByCall: [][]AuthFile{{}},
	}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{Now: func() time.Time { return now }, SessionTTL: time.Minute})
	started, err := manager.StartConnection(context.Background(), StartConnectionRequest{SupplierUserID: "supplier-1", Provider: ProviderOpenAI})
	if err != nil {
		t.Fatalf("start connection: %v", err)
	}

	now = now.Add(2 * time.Minute)
	_, err = manager.CompleteConnection(context.Background(), CompleteConnectionRequest{SupplierUserID: "supplier-1", Provider: ProviderOpenAI, ConnectorSessionRef: started.ConnectorSessionRef})
	if !errors.Is(err, ErrCompletionNotCompleted) {
		t.Fatalf("expected incomplete completion error, got %v", err)
	}
	if backend.listCalls != 1 {
		t.Fatalf("expected expired completion to skip auth file polling, got %d list calls", backend.listCalls)
	}
}

func TestConnectionManagerRefreshesHealthFromAuthFile(t *testing.T) {
	now := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	lastRefresh := time.Date(2026, 5, 21, 11, 0, 0, 0, time.UTC)
	backend := &fakeOAuthBackend{
		models: []string{"gpt-5.5", "gpt-5.4"},
		filesByCall: [][]AuthFile{{
			{Name: "codex-user-plus.json", Provider: "codex", Status: "active", LastRefresh: &lastRefresh},
		}},
	}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{Now: func() time.Time { return now }})

	result, err := manager.RefreshHealth(context.Background(), RefreshHealthRequest{
		SupplierAccountID:   "supplier-account-1",
		Provider:            ProviderOpenAI,
		ConnectorAccountRef: "codex-user-plus.json",
	})
	if err != nil {
		t.Fatalf("refresh health: %v", err)
	}
	if result.HealthState != HealthHealthy {
		t.Fatalf("unexpected health state: %q", result.HealthState)
	}
	if strings.Join(result.SupportedModels, ",") != "gpt-5.5,gpt-5.4" {
		t.Fatalf("unexpected models: %#v", result.SupportedModels)
	}
	if result.LastTokenRefreshAt == nil || !result.LastTokenRefreshAt.Equal(lastRefresh) {
		t.Fatalf("unexpected last refresh: %#v", result.LastTokenRefreshAt)
	}
}

func TestConnectionManagerMarksDisabledAuthFileUnhealthy(t *testing.T) {
	backend := &fakeOAuthBackend{filesByCall: [][]AuthFile{{{Name: "codex-user.json", Provider: "codex", Disabled: true}}}}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{})

	result, err := manager.RefreshHealth(context.Background(), RefreshHealthRequest{SupplierAccountID: "supplier-account-1", Provider: ProviderOpenAI, ConnectorAccountRef: "codex-user.json"})
	if err != nil {
		t.Fatalf("refresh health: %v", err)
	}
	if result.HealthState != HealthUnhealthy {
		t.Fatalf("expected unhealthy, got %q", result.HealthState)
	}
}

func TestConnectionManagerRejectsRefreshHealthProviderMismatch(t *testing.T) {
	backend := &fakeOAuthBackend{filesByCall: [][]AuthFile{{{Name: "claude-user.json", Provider: "anthropic"}}}}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{})

	_, err := manager.RefreshHealth(context.Background(), RefreshHealthRequest{SupplierAccountID: "supplier-account-1", Provider: ProviderOpenAI, ConnectorAccountRef: "claude-user.json"})
	if !errors.Is(err, ErrAccountNotFound) {
		t.Fatalf("expected account not found error, got %v", err)
	}
}

func TestConnectionManagerStreamsWithRuntimeAuthIDForConnectorAccountRef(t *testing.T) {
	backend := &fakeOAuthBackend{
		filesByCall: [][]AuthFile{{
			{ID: "runtime-auth-id-1", Name: "codex-user-plus.json", Provider: "codex", Status: "active"},
		}},
	}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{})

	events, err := manager.StreamChatCompletions(context.Background(), StreamChatCompletionsRequest{
		SupplierAccountID:   "supplier-account-1",
		ConnectorAccountRef: "codex-user-plus.json",
		AuthID:              "codex-user-plus.json",
		ExecutionSessionID:  "execution-session-1",
		Provider:            ProviderOpenAI,
		Model:               "gpt-5.3-codex",
		Messages:            []ChatMessage{{Role: "user", Content: "hello"}},
	})
	if err != nil {
		t.Fatalf("stream chat completions: %v", err)
	}
	for range events {
	}

	if backend.streamRequest.AuthID != "runtime-auth-id-1" {
		t.Fatalf("expected runtime auth ID, got %q", backend.streamRequest.AuthID)
	}
}

func TestConnectionManagerRejectsStreamWhenConnectorAccountRefDoesNotMatchAuthFile(t *testing.T) {
	backend := &fakeOAuthBackend{filesByCall: [][]AuthFile{{{ID: "runtime-auth-id-1", Name: "codex-user-plus.json", Provider: "codex"}}}}
	manager := NewConnectionManager(backend, ConnectionManagerOptions{})

	_, err := manager.StreamChatCompletions(context.Background(), StreamChatCompletionsRequest{
		SupplierAccountID:   "supplier-account-1",
		ConnectorAccountRef: "missing.json",
		AuthID:              "missing.json",
		ExecutionSessionID:  "execution-session-1",
		Provider:            ProviderOpenAI,
		Model:               "gpt-5.3-codex",
		Messages:            []ChatMessage{{Role: "user", Content: "hello"}},
	})
	if !errors.Is(err, ErrAccountNotFound) {
		t.Fatalf("expected account not found error, got %v", err)
	}
}

type fakeOAuthBackend struct {
	authURL       AuthURL
	status        AuthStatus
	models        []string
	filesByCall   [][]AuthFile
	listCalls     int
	streamRequest StreamChatCompletionsRequest
}

func (backend *fakeOAuthBackend) RequestAuthURL(context.Context, Provider) (AuthURL, error) {
	return backend.authURL, nil
}

func (backend *fakeOAuthBackend) GetAuthStatus(context.Context, string) (AuthStatus, error) {
	return backend.status, nil
}

func (backend *fakeOAuthBackend) ListAuthFiles(context.Context) ([]AuthFile, error) {
	if backend.listCalls >= len(backend.filesByCall) {
		return []AuthFile{}, nil
	}
	files := backend.filesByCall[backend.listCalls]
	backend.listCalls += 1
	return files, nil
}

func (backend *fakeOAuthBackend) ListInferenceModels(context.Context) ([]string, error) {
	return append([]string(nil), backend.models...), nil
}

func (backend *fakeOAuthBackend) StreamChatCompletions(_ context.Context, request StreamChatCompletionsRequest) (<-chan StreamEvent, error) {
	backend.streamRequest = request
	events := make(chan StreamEvent)
	close(events)
	return events, nil
}
