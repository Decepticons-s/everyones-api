package upstream

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/everyones-api/cpa-router/internal/supplier"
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
}
