package httpserver

import (
	"net/http"

	"github.com/everyones-api/cpa-router/internal/health"
	"github.com/everyones-api/cpa-router/internal/supplier"
)

func NewRouter() http.Handler {
	return NewRouterWithSupplierManager(nil)
}

func NewRouterWithSupplierManager(manager supplier.ConnectionManager) http.Handler {
	router := http.NewServeMux()
	supplierHandler := supplier.NewHandler(manager)
	router.Handle("/health", health.NewHandler())
	router.Handle("/supplier-connections/start", supplierHandler)
	router.Handle("/supplier-connections/complete", supplierHandler)
	router.Handle("/supplier-connections/oauth-callback", supplierHandler)
	router.Handle("/supplier-accounts/refresh-health", supplierHandler)
	router.Handle("/supplier-chat/completions/stream", supplierHandler)
	return router
}
