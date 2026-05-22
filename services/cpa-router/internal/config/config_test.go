package config

import "testing"

func TestLoadUsesDefaults(t *testing.T) {
	config := Load(func(string) string {
		return ""
	})

	if config.Port != "8080" {
		t.Fatalf("expected default port 8080, got %q", config.Port)
	}
	if config.AuthFilesDir != "/var/lib/everyones-cpa/auth" {
		t.Fatalf("expected default auth dir, got %q", config.AuthFilesDir)
	}
	if config.CLIProxyConfigPath != "/var/lib/everyones-cpa/auth/config.yaml" {
		t.Fatalf("expected default config path, got %q", config.CLIProxyConfigPath)
	}
	if config.InternalBearerToken != "" {
		t.Fatalf("expected empty default internal bearer token, got %q", config.InternalBearerToken)
	}
}

func TestLoadUsesProcessEnvironment(t *testing.T) {
	t.Setenv("CPA_ROUTER_PORT", "7070")
	t.Setenv("CPA_ROUTER_INTERNAL_BEARER_TOKEN", "internal-token")

	config := Load(nil)

	if config.Port != "7070" {
		t.Fatalf("expected environment port 7070, got %q", config.Port)
	}
	if config.InternalBearerToken != "internal-token" {
		t.Fatalf("expected environment internal bearer token, got %q", config.InternalBearerToken)
	}
}

func TestLoadDoesNotFallbackToSidecarBearerToken(t *testing.T) {
	t.Setenv("CLIPROXY_SIDECAR_BEARER_TOKEN", "shared-token")

	config := Load(nil)

	if config.InternalBearerToken != "" {
		t.Fatalf("expected empty internal bearer token without CPA_ROUTER_INTERNAL_BEARER_TOKEN, got %q", config.InternalBearerToken)
	}
}

func TestLoadUsesProvidedValues(t *testing.T) {
	config := Load(func(key string) string {
		switch key {
		case "CPA_ROUTER_PORT":
			return "9091"
		case "CPA_AUTH_FILES_DIR":
			return "/tmp/cpa-auth"
		case "CPA_ROUTER_CONFIG_PATH":
			return "/tmp/cpa-config.yaml"
		case "CPA_ROUTER_INTERNAL_BEARER_TOKEN":
			return "internal-token"
		default:
			return ""
		}
	})

	if config.Port != "9091" {
		t.Fatalf("expected configured port 9091, got %q", config.Port)
	}
	if config.AuthFilesDir != "/tmp/cpa-auth" {
		t.Fatalf("expected configured auth dir, got %q", config.AuthFilesDir)
	}
	if config.CLIProxyConfigPath != "/tmp/cpa-config.yaml" {
		t.Fatalf("expected configured config path, got %q", config.CLIProxyConfigPath)
	}
	if config.InternalBearerToken != "internal-token" {
		t.Fatalf("expected configured internal bearer token, got %q", config.InternalBearerToken)
	}
}
