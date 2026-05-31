package upstream

import (
	"strings"
	"time"

	"github.com/everyones-api/cpa-router/internal/supplier"
	coreauth "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy/auth"
)

type AuthLister interface {
	List() []*coreauth.Auth
}

func AuthListerToAuthFiles(lister AuthLister) []supplier.AuthFile {
	if lister == nil {
		return nil
	}
	return AuthsToAuthFiles(lister.List())
}

func AuthsToAuthFiles(records []*coreauth.Auth) []supplier.AuthFile {
	files := make([]supplier.AuthFile, 0, len(records))
	for _, record := range records {
		file, ok := AuthToAuthFile(record)
		if ok {
			files = append(files, file)
		}
	}
	return files
}

func AuthToAuthFile(record *coreauth.Auth) (supplier.AuthFile, bool) {
	if record == nil {
		return supplier.AuthFile{}, false
	}

	name := firstNonEmpty(record.FileName, record.ID)
	if name == "" {
		return supplier.AuthFile{}, false
	}

	return supplier.AuthFile{
		ID:          record.ID,
		Name:        name,
		Provider:    record.Provider,
		Email:       firstNonEmpty(metadataString(record.Metadata, "email"), record.Attributes["email"], record.Attributes["account_email"], record.Label),
		PlanType:    firstNonEmpty(record.Attributes["plan_type"], record.Attributes["planTier"], metadataString(record.Metadata, "plan_type"), metadataString(record.Metadata, "planTier")),
		Disabled:    record.Disabled || record.Unavailable || record.Status == coreauth.StatusDisabled,
		Status:      string(record.Status),
		LastRefresh: nonZeroTimePtr(record.LastRefreshedAt),
		UpdatedAt:   record.UpdatedAt,
	}, true
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		trimmed := strings.TrimSpace(value)
		if trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func metadataString(metadata map[string]any, key string) string {
	if metadata == nil {
		return ""
	}
	value, ok := metadata[key].(string)
	if !ok {
		return ""
	}
	return value
}

func nonZeroTimePtr(value time.Time) *time.Time {
	if value.IsZero() {
		return nil
	}
	cloned := value
	return &cloned
}
