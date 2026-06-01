package supplier

import (
	"encoding/json"
	"errors"
	"time"
)

type Provider string

const (
	ProviderOpenAI    Provider = "openai"
	ProviderAnthropic Provider = "anthropic"
	ProviderGemini    Provider = "gemini"
)

type HealthState string

const (
	HealthUnknown   HealthState = "unknown"
	HealthHealthy   HealthState = "healthy"
	HealthDegraded  HealthState = "degraded"
	HealthUnhealthy HealthState = "unhealthy"
	HealthCooldown  HealthState = "cooldown"
)

type AuthStatus string

const (
	AuthStatusOK          AuthStatus = "ok"
	AuthStatusWait        AuthStatus = "wait"
	AuthStatusError       AuthStatus = "error"
	AuthStatusUnreachable AuthStatus = "unreachable"
)

var (
	ErrConnectorUnavailable   = errors.New("supplier connector unavailable")
	ErrCompletionNotCompleted = errors.New("supplier connector completion not completed")
	ErrAccountNotFound        = errors.New("supplier connector account not found")
	ErrOAuthCallbackRejected  = errors.New("supplier oauth callback rejected")
)

type StartConnectionRequest struct {
	SupplierUserID string
	Provider       Provider
}

type StartConnectionResult struct {
	AuthorizationURL    string
	ConnectorSessionRef string
	ExpiresAt           time.Time
}

type CompleteConnectionRequest struct {
	SupplierUserID      string
	Provider            Provider
	ConnectorSessionRef string
}

type CompleteConnectionResult struct {
	ConnectorAccountRef    string
	EncryptedCredentialRef string
	AccountLabel           string
	ConnectedAt            time.Time
	PlanTier               *string
}

type RefreshHealthRequest struct {
	SupplierAccountID   string
	ConnectorAccountRef string
	Provider            Provider
}

type RefreshHealthResult struct {
	HealthState        HealthState
	SupportedModels    []string
	CheckedAt          time.Time
	LastTokenRefreshAt *time.Time
	CooldownUntil      *time.Time
	SafeMessage        string
}

type IngestOAuthCallbackRequest struct {
	Provider    Provider
	RedirectURL string
}

type IngestOAuthCallbackResult struct {
	Status   string
	Provider Provider
}

type ChatMessage struct {
	Role    string
	Content string
}

type StreamChatCompletionsRequest struct {
	SupplierAccountID   string
	ConnectorAccountRef string
	AuthID              string
	ExecutionSessionID  string
	Provider            Provider
	Model               string
	Messages            []ChatMessage
	Tools               json.RawMessage
	ToolChoice          json.RawMessage
	ParallelToolCalls   *bool
}

type StreamUsage struct {
	InputTokens   int
	OutputTokens  int
	BillableUnits int
}

type StreamEvent struct {
	Type              string
	OccurredAt        time.Time
	UpstreamRequestID string
	Delta             string
	ToolCallDelta     *ToolCallDelta
	Usage             *StreamUsage
	Retryable         bool
	AfterFirstToken   bool
	FailureCode       string
	SafeMessage       string
}

type ToolCallDelta struct {
	Index    int                    `json:"index"`
	ID       string                 `json:"id,omitempty"`
	Type     string                 `json:"type,omitempty"`
	Function *ToolCallFunctionDelta `json:"function,omitempty"`
}

type ToolCallFunctionDelta struct {
	Name      string `json:"name,omitempty"`
	Arguments string `json:"arguments,omitempty"`
}

type AuthURL struct {
	URL   string
	State string
}

type AuthFile struct {
	ID          string
	Name        string
	Provider    string
	Email       string
	PlanType    string
	Disabled    bool
	Status      string
	LastRefresh *time.Time
	UpdatedAt   time.Time
}

func ParseProvider(value string) (Provider, bool) {
	switch Provider(value) {
	case ProviderOpenAI, ProviderAnthropic, ProviderGemini:
		return Provider(value), true
	default:
		return "", false
	}
}
