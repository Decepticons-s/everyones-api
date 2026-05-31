package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"

	"github.com/everyones-api/cpa-router/internal/config"
	"github.com/everyones-api/cpa-router/internal/health"
	"github.com/everyones-api/cpa-router/internal/supplier"
	"github.com/everyones-api/cpa-router/internal/upstream"
	"github.com/gin-gonic/gin"
	clipapi "github.com/router-for-me/CLIProxyAPI/v7/sdk/api"
	cliphandlers "github.com/router-for-me/CLIProxyAPI/v7/sdk/api/handlers"
	cliproxy "github.com/router-for-me/CLIProxyAPI/v7/sdk/cliproxy"
	clipconfig "github.com/router-for-me/CLIProxyAPI/v7/sdk/config"
	_ "github.com/router-for-me/CLIProxyAPI/v7/sdk/translator/builtin"
)

func main() {
	service, err := newCLIProxyService(config.Load(nil))
	if err != nil {
		log.Printf("cpa-router configure: %v", err)
		os.Exit(1)
	}

	if errRun := service.Run(context.Background()); errRun != nil && !errors.Is(errRun, context.Canceled) {
		log.Printf("cpa-router listen: %v", errRun)
		os.Exit(1)
	}
}

func newCLIProxyService(cfg config.Config) (*cliproxy.Service, error) {
	if errValidate := validateInternalBearerToken(cfg.InternalBearerToken); errValidate != nil {
		return nil, errValidate
	}

	cliproxyConfig, err := clipconfig.LoadConfigOptional(cfg.CLIProxyConfigPath, true)
	if err != nil {
		return nil, err
	}
	if errApply := applyCLIProxyConfig(cliproxyConfig, cfg); errApply != nil {
		return nil, errApply
	}
	return cliproxy.NewBuilder().
		WithConfig(cliproxyConfig).
		WithConfigPath(cfg.CLIProxyConfigPath).
		WithServerOptions(clipapi.WithRouterConfigurator(func(engine *gin.Engine, baseHandler *cliphandlers.BaseAPIHandler, _ *clipconfig.Config) {
			registerCPARouterEndpoints(engine, baseHandler, cfg)
		})).
		Build()
}

func applyCLIProxyConfig(cliproxyConfig *clipconfig.Config, cfg config.Config) error {
	if cliproxyConfig == nil {
		return fmt.Errorf("cliproxy config is nil")
	}
	port, err := strconv.Atoi(cfg.Port)
	if err != nil || port <= 0 {
		return fmt.Errorf("invalid CPA_ROUTER_PORT %q", cfg.Port)
	}
	cliproxyConfig.Port = port
	cliproxyConfig.AuthDir = cfg.AuthFilesDir
	return nil
}

func validateInternalBearerToken(token string) error {
	if strings.TrimSpace(token) == "" {
		return fmt.Errorf("CPA_ROUTER_INTERNAL_BEARER_TOKEN is required")
	}
	if token != strings.TrimSpace(token) || strings.ContainsAny(token, "\r\n") {
		return fmt.Errorf("invalid CPA_ROUTER_INTERNAL_BEARER_TOKEN")
	}
	return nil
}

func parseRouterPort(value string) int {
	port, err := strconv.Atoi(value)
	if err != nil || port <= 0 {
		return 0
	}
	return port
}

func registerCPARouterEndpoints(engine *gin.Engine, baseHandler *cliphandlers.BaseAPIHandler, cfg config.Config) {
	backend := upstream.NewCLIProxyRuntimeBackendWithOptions(baseHandler, upstream.CLIProxyRuntimeBackendOptions{
		AuthFilesDir:            cfg.AuthFilesDir,
		WebUICallbackTargetPort: parseRouterPort(cfg.Port),
	})
	manager := supplier.NewConnectionManager(backend, supplier.ConnectionManagerOptions{})
	supplierHandler := gin.WrapH(requireInternalBearerToken(cfg.InternalBearerToken, supplier.NewHandlerWithCallbackIngestor(manager, backend)))
	engine.GET("/health", gin.WrapH(health.NewHandler()))
	engine.POST("/supplier-connections/start", supplierHandler)
	engine.POST("/supplier-connections/complete", supplierHandler)
	engine.POST("/supplier-connections/oauth-callback", supplierHandler)
	engine.POST("/supplier-accounts/refresh-health", supplierHandler)
	engine.POST("/supplier-chat/completions/stream", supplierHandler)
}

func requireInternalBearerToken(expectedToken string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		authorization := request.Header.Get("Authorization")
		if !strings.HasPrefix(authorization, "Bearer ") {
			writeUnauthorized(response)
			return
		}

		actualToken := strings.TrimSpace(strings.TrimPrefix(authorization, "Bearer "))
		if actualToken == "" || subtle.ConstantTimeCompare([]byte(actualToken), []byte(expectedToken)) != 1 {
			writeUnauthorized(response)
			return
		}
		next.ServeHTTP(response, request)
	})
}

func writeUnauthorized(response http.ResponseWriter) {
	response.Header().Set("Content-Type", "application/json")
	response.WriteHeader(http.StatusUnauthorized)
	_, _ = response.Write([]byte(`{"error":"unauthorized"}`))
}
