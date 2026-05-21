package httpserver

import (
	"net/http"

	"github.com/everyones-api/cpa-router/internal/health"
)

func NewRouter() http.Handler {
	router := http.NewServeMux()
	router.Handle("/health", health.NewHandler())
	return router
}
