package config

import "testing"

func TestLoadUsesDefaultPort(t *testing.T) {
	config := Load(func(string) string {
		return ""
	})

	if config.Port != "8080" {
		t.Fatalf("expected default port 8080, got %q", config.Port)
	}
}

func TestLoadUsesProcessEnvironment(t *testing.T) {
	t.Setenv("CPA_ROUTER_PORT", "7070")

	config := Load(nil)

	if config.Port != "7070" {
		t.Fatalf("expected environment port 7070, got %q", config.Port)
	}
}

func TestLoadUsesProvidedPort(t *testing.T) {
	config := Load(func(key string) string {
		if key == "CPA_ROUTER_PORT" {
			return "9091"
		}
		return ""
	})

	if config.Port != "9091" {
		t.Fatalf("expected configured port 9091, got %q", config.Port)
	}
}
