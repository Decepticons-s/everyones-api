package config

import (
	"os"
	"path/filepath"
)

const (
	defaultPort         = "8080"
	defaultAuthFilesDir = "/var/lib/everyones-cpa/auth"
)

type Config struct {
	Port                string
	AuthFilesDir        string
	CLIProxyConfigPath  string
	InternalBearerToken string
}

type EnvGetter func(string) string

func Load(getenv EnvGetter) Config {
	if getenv == nil {
		getenv = os.Getenv
	}

	port := firstNonEmpty(getenv("CPA_ROUTER_PORT"), defaultPort)
	authFilesDir := firstNonEmpty(getenv("CPA_AUTH_FILES_DIR"), defaultAuthFilesDir)
	configPath := firstNonEmpty(getenv("CPA_ROUTER_CONFIG_PATH"), filepath.Join(authFilesDir, "config.yaml"))
	internalBearerToken := firstNonEmpty(getenv("CPA_ROUTER_INTERNAL_BEARER_TOKEN"), getenv("CLIPROXY_SIDECAR_BEARER_TOKEN"))

	return Config{Port: port, AuthFilesDir: authFilesDir, CLIProxyConfigPath: configPath, InternalBearerToken: internalBearerToken}
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}
