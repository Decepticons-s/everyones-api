package supplier

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

const maxJSONBodyBytes = 64 * 1024

type Handler struct {
	manager ConnectionManager
}

func NewHandler(manager ConnectionManager) http.Handler {
	if manager == nil {
		manager = NewUnavailableManager()
	}
	return &Handler{manager: manager}
}

func (handler *Handler) ServeHTTP(response http.ResponseWriter, request *http.Request) {
	switch request.URL.Path {
	case "/supplier-connections/start":
		handler.handleStart(response, request)
	case "/supplier-connections/complete":
		handler.handleComplete(response, request)
	case "/supplier-accounts/refresh-health":
		handler.handleRefreshHealth(response, request)
	default:
		http.NotFound(response, request)
	}
}

func (handler *Handler) handleStart(response http.ResponseWriter, request *http.Request) {
	if !validatePostJSON(response, request) {
		return
	}

	var body startConnectionBody
	if !decodeJSONBody(response, request, &body) {
		return
	}
	provider, ok := ParseProvider(body.Provider)
	if !ok || strings.TrimSpace(body.SupplierUserID) == "" {
		writeError(response, http.StatusBadRequest, "invalid_request")
		return
	}

	result, err := handler.manager.StartConnection(request.Context(), StartConnectionRequest{SupplierUserID: body.SupplierUserID, Provider: provider})
	if err != nil {
		writeManagerError(response, err)
		return
	}

	writeJSON(response, http.StatusOK, startConnectionResponse{
		AuthorizationURL:    result.AuthorizationURL,
		ConnectorSessionRef: result.ConnectorSessionRef,
		ExpiresAt:           formatTime(result.ExpiresAt),
	})
}

func (handler *Handler) handleComplete(response http.ResponseWriter, request *http.Request) {
	if !validatePostJSON(response, request) {
		return
	}

	var body completeConnectionBody
	if !decodeJSONBody(response, request, &body) {
		return
	}
	provider, ok := ParseProvider(body.Provider)
	if !ok || strings.TrimSpace(body.SupplierUserID) == "" || strings.TrimSpace(body.ConnectorSessionRef) == "" {
		writeError(response, http.StatusBadRequest, "invalid_request")
		return
	}

	result, err := handler.manager.CompleteConnection(request.Context(), CompleteConnectionRequest{
		SupplierUserID:      body.SupplierUserID,
		Provider:            provider,
		ConnectorSessionRef: body.ConnectorSessionRef,
	})
	if err != nil {
		writeManagerError(response, err)
		return
	}

	writeJSON(response, http.StatusOK, completeConnectionResponse{
		ConnectorAccountRef:    result.ConnectorAccountRef,
		EncryptedCredentialRef: result.EncryptedCredentialRef,
		AccountLabel:           result.AccountLabel,
		ConnectedAt:            formatTime(result.ConnectedAt),
		PlanTier:               result.PlanTier,
	})
}

func (handler *Handler) handleRefreshHealth(response http.ResponseWriter, request *http.Request) {
	if !validatePostJSON(response, request) {
		return
	}

	var body refreshHealthBody
	if !decodeJSONBody(response, request, &body) {
		return
	}
	provider, ok := ParseProvider(body.Provider)
	if !ok || strings.TrimSpace(body.SupplierAccountID) == "" || strings.TrimSpace(body.ConnectorAccountRef) == "" {
		writeError(response, http.StatusBadRequest, "invalid_request")
		return
	}

	result, err := handler.manager.RefreshHealth(request.Context(), RefreshHealthRequest{
		SupplierAccountID:   body.SupplierAccountID,
		Provider:            provider,
		ConnectorAccountRef: body.ConnectorAccountRef,
	})
	if err != nil {
		writeManagerError(response, err)
		return
	}

	responseBody := refreshHealthResponse{
		Status:             "checked",
		HealthState:        string(result.HealthState),
		SupportedModels:    append([]string(nil), result.SupportedModels...),
		CheckedAt:          formatTime(result.CheckedAt),
		LastTokenRefreshAt: formatOptionalTime(result.LastTokenRefreshAt),
		CooldownUntil:      formatOptionalTime(result.CooldownUntil),
	}
	if strings.TrimSpace(result.SafeMessage) != "" {
		responseBody.SafeMessage = strings.TrimSpace(result.SafeMessage)
	}
	writeJSON(response, http.StatusOK, responseBody)
}

func validatePostJSON(response http.ResponseWriter, request *http.Request) bool {
	if request.Method != http.MethodPost {
		response.Header().Set("Allow", http.MethodPost)
		writeError(response, http.StatusMethodNotAllowed, "method_not_allowed")
		return false
	}
	contentType := strings.ToLower(strings.TrimSpace(request.Header.Get("Content-Type")))
	if !strings.HasPrefix(contentType, "application/json") {
		writeError(response, http.StatusUnsupportedMediaType, "unsupported_media_type")
		return false
	}
	return true
}

func decodeJSONBody(response http.ResponseWriter, request *http.Request, target any) bool {
	reader := http.MaxBytesReader(response, request.Body, maxJSONBodyBytes)
	decoder := json.NewDecoder(reader)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeError(response, http.StatusBadRequest, "invalid_json")
		return false
	}
	if decoder.Decode(&struct{}{}) == nil {
		writeError(response, http.StatusBadRequest, "invalid_json")
		return false
	}
	return true
}

func writeManagerError(response http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrCompletionNotCompleted):
		writeJSON(response, http.StatusUnprocessableEntity, completeBusinessFailureResponse{Status: "failed", Reason: "completion_not_completed"})
	case errors.Is(err, ErrAccountNotFound):
		writeError(response, http.StatusNotFound, "account_not_found")
	case errors.Is(err, ErrConnectorUnavailable):
		writeError(response, http.StatusServiceUnavailable, "supplier_connector_not_configured")
	default:
		writeError(response, http.StatusBadGateway, "cliproxy_management_unreachable")
	}
}

func writeError(response http.ResponseWriter, status int, code string) {
	writeJSON(response, status, errorResponse{Error: code})
}

func writeJSON(response http.ResponseWriter, status int, body any) {
	response.Header().Set("Content-Type", "application/json")
	response.WriteHeader(status)
	if err := json.NewEncoder(response).Encode(body); err != nil {
		return
	}
}

func formatTime(value time.Time) string {
	return value.UTC().Format(time.RFC3339)
}

func formatOptionalTime(value *time.Time) *string {
	if value == nil {
		return nil
	}
	formatted := formatTime(*value)
	return &formatted
}

type startConnectionBody struct {
	SupplierUserID string `json:"supplierUserId"`
	Provider       string `json:"provider"`
}

type completeConnectionBody struct {
	SupplierUserID      string `json:"supplierUserId"`
	Provider            string `json:"provider"`
	ConnectorSessionRef string `json:"connectorSessionRef"`
}

type refreshHealthBody struct {
	SupplierAccountID   string `json:"supplierAccountId"`
	Provider            string `json:"provider"`
	ConnectorAccountRef string `json:"connectorAccountRef"`
}

type startConnectionResponse struct {
	AuthorizationURL    string `json:"authorizationUrl"`
	ConnectorSessionRef string `json:"connectorSessionRef"`
	ExpiresAt           string `json:"expiresAt"`
}

type completeConnectionResponse struct {
	ConnectorAccountRef    string  `json:"connectorAccountRef"`
	EncryptedCredentialRef string  `json:"encryptedCredentialRef"`
	AccountLabel           string  `json:"accountLabel"`
	ConnectedAt            string  `json:"connectedAt"`
	PlanTier               *string `json:"planTier"`
}

type completeBusinessFailureResponse struct {
	Status string `json:"status"`
	Reason string `json:"reason"`
}

type refreshHealthResponse struct {
	Status             string   `json:"status"`
	HealthState        string   `json:"healthState"`
	SupportedModels    []string `json:"supportedModels"`
	CheckedAt          string   `json:"checkedAt"`
	LastTokenRefreshAt *string  `json:"lastTokenRefreshAt"`
	CooldownUntil      *string  `json:"cooldownUntil"`
	SafeMessage        string   `json:"safeMessage,omitempty"`
}

type errorResponse struct {
	Error string `json:"error"`
}
