package upstream

import (
	"testing"
	"time"

	coreauth "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy/auth"
)

func TestAuthToAuthFileMapsMetadataWithoutMutation(t *testing.T) {
	updatedAt := time.Date(2026, 5, 21, 12, 0, 0, 0, time.UTC)
	refreshedAt := time.Date(2026, 5, 21, 11, 0, 0, 0, time.UTC)
	attributes := map[string]string{"email": "user@example.com", "plan_type": "plus"}

	file, ok := AuthToAuthFile(&coreauth.Auth{
		ID:              "codex-user-plus",
		FileName:        "codex-user-plus.json",
		Provider:        "codex",
		Label:           "fallback@example.com",
		Unavailable:     true,
		Status:          coreauth.StatusActive,
		Attributes:      attributes,
		UpdatedAt:       updatedAt,
		LastRefreshedAt: refreshedAt,
	})

	if !ok {
		t.Fatal("expected auth record to map to auth file")
	}
	if file.Name != "codex-user-plus.json" || file.Provider != "codex" {
		t.Fatalf("unexpected auth file identity: %#v", file)
	}
	if file.Email != "user@example.com" || file.PlanType != "plus" {
		t.Fatalf("unexpected auth file metadata: %#v", file)
	}
	if !file.Disabled {
		t.Fatal("expected unavailable record to map to disabled auth file")
	}
	if file.LastRefresh == nil || !file.LastRefresh.Equal(refreshedAt) {
		t.Fatalf("unexpected last refresh: %#v", file.LastRefresh)
	}

	attributes["email"] = "changed@example.com"
	if file.Email != "user@example.com" {
		t.Fatalf("auth file changed after source metadata mutation: %#v", file)
	}
}

func TestAuthsToAuthFilesSkipsUnusableRecords(t *testing.T) {
	files := AuthsToAuthFiles([]*coreauth.Auth{
		nil,
		{Provider: "codex"},
		{ID: "codex-user-plus", Provider: "codex"},
	})

	if len(files) != 1 {
		t.Fatalf("expected one mapped auth file, got %#v", files)
	}
	if files[0].Name != "codex-user-plus" {
		t.Fatalf("unexpected mapped auth file: %#v", files[0])
	}
}
