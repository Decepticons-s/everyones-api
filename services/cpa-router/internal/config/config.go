package config

import "os"

const defaultPort = "8080"

type Config struct {
	Port string
}

type EnvGetter func(string) string

func Load(getenv EnvGetter) Config {
	if getenv == nil {
		getenv = os.Getenv
	}

	port := getenv("CPA_ROUTER_PORT")
	if port == "" {
		return Config{Port: defaultPort}
	}

	return Config{Port: port}
}
