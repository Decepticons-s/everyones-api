package supplier

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	defaultSessionTTL = 10 * time.Minute
	sessionRefBytes   = 16
)

type OAuthBackend interface {
	RequestAuthURL(context.Context, Provider) (AuthURL, error)
	GetAuthStatus(context.Context, string) (AuthStatus, error)
	ListAuthFiles(context.Context) ([]AuthFile, error)
	ListInferenceModels(context.Context) ([]string, error)
}

type StreamingBackend interface {
	StreamChatCompletions(context.Context, StreamChatCompletionsRequest) (<-chan StreamEvent, error)
}

type ConnectionManager interface {
	StartConnection(context.Context, StartConnectionRequest) (StartConnectionResult, error)
	CompleteConnection(context.Context, CompleteConnectionRequest) (CompleteConnectionResult, error)
	RefreshHealth(context.Context, RefreshHealthRequest) (RefreshHealthResult, error)
	StreamChatCompletions(context.Context, StreamChatCompletionsRequest) (<-chan StreamEvent, error)
}

type ConnectionManagerOptions struct {
	Now           func() time.Time
	SessionTTL    time.Duration
	NewSessionRef func() (string, error)
}

type connectionManager struct {
	backend       OAuthBackend
	now           func() time.Time
	newSessionRef func() (string, error)
	ttl           time.Duration
	mutex         sync.Mutex
	sessions      map[string]pendingSession
	completed     map[string]completedSession
}

type pendingSession struct {
	supplierUserID string
	provider       Provider
	state          string
	knownFiles     map[string]time.Time
	createdAt      time.Time
}

type completedSession struct {
	supplierUserID string
	provider       Provider
	result         CompleteConnectionResult
	completedAt    time.Time
}

func NewConnectionManager(backend OAuthBackend, options ConnectionManagerOptions) ConnectionManager {
	now := options.Now
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	ttl := options.SessionTTL
	if ttl <= 0 {
		ttl = defaultSessionTTL
	}
	newSessionRef := options.NewSessionRef
	if newSessionRef == nil {
		newSessionRef = randomSessionRef
	}

	return &connectionManager{
		backend:       backend,
		now:           now,
		newSessionRef: newSessionRef,
		ttl:           ttl,
		sessions:      map[string]pendingSession{},
		completed:     map[string]completedSession{},
	}
}

func NewUnavailableManager() ConnectionManager {
	return unavailableManager{}
}

func (manager *connectionManager) StartConnection(ctx context.Context, request StartConnectionRequest) (StartConnectionResult, error) {
	if manager.backend == nil {
		return StartConnectionResult{}, ErrConnectorUnavailable
	}

	files, err := manager.backend.ListAuthFiles(ctx)
	if err != nil {
		return StartConnectionResult{}, fmt.Errorf("list auth files: %w", err)
	}
	authURL, err := manager.backend.RequestAuthURL(ctx, request.Provider)
	if err != nil {
		return StartConnectionResult{}, fmt.Errorf("request auth url: %w", err)
	}
	if strings.TrimSpace(authURL.URL) == "" || strings.TrimSpace(authURL.State) == "" {
		return StartConnectionResult{}, fmt.Errorf("request auth url: empty url or state")
	}

	knownFiles := make(map[string]time.Time, len(files))
	for _, file := range files {
		if file.Name != "" {
			knownFiles[file.Name] = file.UpdatedAt
		}
	}

	connectorSessionRef, err := manager.newSessionRef()
	if err != nil {
		return StartConnectionResult{}, fmt.Errorf("create connector session ref: %w", err)
	}
	connectorSessionRef = strings.TrimSpace(connectorSessionRef)
	if connectorSessionRef == "" {
		return StartConnectionResult{}, fmt.Errorf("create connector session ref: empty ref")
	}

	now := manager.now()
	session := pendingSession{
		supplierUserID: request.SupplierUserID,
		provider:       request.Provider,
		state:          authURL.State,
		knownFiles:     knownFiles,
		createdAt:      now,
	}

	manager.mutex.Lock()
	manager.pruneExpiredSessionsLocked(now)
	manager.pruneExpiredCompletedLocked(now)
	manager.sessions[connectorSessionRef] = session
	manager.mutex.Unlock()

	return StartConnectionResult{
		AuthorizationURL:    authURL.URL,
		ConnectorSessionRef: connectorSessionRef,
		ExpiresAt:           now.Add(manager.ttl),
	}, nil
}

func (manager *connectionManager) CompleteConnection(ctx context.Context, request CompleteConnectionRequest) (CompleteConnectionResult, error) {
	if manager.backend == nil {
		return CompleteConnectionResult{}, ErrConnectorUnavailable
	}

	now := manager.now()
	manager.mutex.Lock()
	if completed, ok := manager.completed[request.ConnectorSessionRef]; ok {
		if now.Sub(completed.completedAt) > manager.ttl {
			delete(manager.completed, request.ConnectorSessionRef)
		} else {
			manager.mutex.Unlock()
			if completed.supplierUserID == request.SupplierUserID && completed.provider == request.Provider {
				return completed.result, nil
			}
			return CompleteConnectionResult{}, ErrCompletionNotCompleted
		}
	}
	session, ok := manager.sessions[request.ConnectorSessionRef]
	if ok && now.Sub(session.createdAt) > manager.ttl {
		delete(manager.sessions, request.ConnectorSessionRef)
		ok = false
	}
	manager.mutex.Unlock()

	if !ok || session.supplierUserID != request.SupplierUserID || session.provider != request.Provider {
		return CompleteConnectionResult{}, ErrCompletionNotCompleted
	}

	status, err := manager.backend.GetAuthStatus(ctx, session.state)
	if err != nil {
		return CompleteConnectionResult{}, fmt.Errorf("get auth status: %w", err)
	}
	if status != AuthStatusOK {
		return CompleteConnectionResult{}, ErrCompletionNotCompleted
	}

	files, err := manager.backend.ListAuthFiles(ctx)
	if err != nil {
		return CompleteConnectionResult{}, fmt.Errorf("list auth files: %w", err)
	}
	newFile := pickNewlyConnectedAuthFile(files, session)
	if newFile == nil {
		return CompleteConnectionResult{}, ErrCompletionNotCompleted
	}

	result := completeResultFromAuthFile(*newFile, now)

	manager.mutex.Lock()
	delete(manager.sessions, request.ConnectorSessionRef)
	manager.completed[request.ConnectorSessionRef] = completedSession{supplierUserID: session.supplierUserID, provider: session.provider, result: result, completedAt: now}
	manager.mutex.Unlock()

	return result, nil
}

func (manager *connectionManager) RefreshHealth(ctx context.Context, request RefreshHealthRequest) (RefreshHealthResult, error) {
	if manager.backend == nil {
		return RefreshHealthResult{}, ErrConnectorUnavailable
	}

	files, err := manager.backend.ListAuthFiles(ctx)
	if err != nil {
		return RefreshHealthResult{}, fmt.Errorf("list auth files: %w", err)
	}

	var matched *AuthFile
	for index := range files {
		if files[index].Name == request.ConnectorAccountRef && authFileMatchesProvider(files[index], request.Provider) {
			matched = &files[index]
			break
		}
	}
	if matched == nil {
		return RefreshHealthResult{}, ErrAccountNotFound
	}

	models, err := manager.backend.ListInferenceModels(ctx)
	if err != nil {
		models = []string{}
	}

	return RefreshHealthResult{
		HealthState:        healthStateForAuthFile(*matched),
		SupportedModels:    append([]string(nil), models...),
		CheckedAt:          manager.now(),
		LastTokenRefreshAt: cloneTimePtr(matched.LastRefresh),
		CooldownUntil:      nil,
	}, nil
}

func (manager *connectionManager) StreamChatCompletions(ctx context.Context, request StreamChatCompletionsRequest) (<-chan StreamEvent, error) {
	backend, ok := manager.backend.(StreamingBackend)
	if !ok || backend == nil {
		return nil, ErrConnectorUnavailable
	}

	files, err := manager.backend.ListAuthFiles(ctx)
	if err != nil {
		return nil, fmt.Errorf("list auth files: %w", err)
	}

	var matched *AuthFile
	for index := range files {
		if files[index].Name == request.ConnectorAccountRef && authFileMatchesProvider(files[index], request.Provider) {
			matched = &files[index]
			break
		}
	}
	if matched == nil {
		return nil, ErrAccountNotFound
	}

	runtimeAuthID := strings.TrimSpace(matched.ID)
	if runtimeAuthID == "" {
		runtimeAuthID = request.AuthID
	}
	routedRequest := request
	routedRequest.AuthID = runtimeAuthID

	return backend.StreamChatCompletions(ctx, routedRequest)
}

func (manager *connectionManager) pruneExpiredSessionsLocked(now time.Time) {
	for state, session := range manager.sessions {
		if now.Sub(session.createdAt) > manager.ttl {
			delete(manager.sessions, state)
		}
	}
}

func (manager *connectionManager) pruneExpiredCompletedLocked(now time.Time) {
	for sessionRef, completed := range manager.completed {
		if now.Sub(completed.completedAt) > manager.ttl {
			delete(manager.completed, sessionRef)
		}
	}
}

func pickNewlyConnectedAuthFile(files []AuthFile, session pendingSession) *AuthFile {
	candidates := make([]AuthFile, 0, len(files))
	for _, file := range files {
		if !authFileMatchesProvider(file, session.provider) {
			continue
		}
		knownUpdatedAt, existed := session.knownFiles[file.Name]
		if existed && !file.UpdatedAt.After(knownUpdatedAt) {
			continue
		}
		candidates = append(candidates, file)
	}

	sort.Slice(candidates, func(left int, right int) bool {
		return candidates[left].UpdatedAt.After(candidates[right].UpdatedAt)
	})
	if len(candidates) == 0 {
		return nil
	}
	return &candidates[0]
}

func authFileMatchesProvider(file AuthFile, provider Provider) bool {
	haystack := strings.ToLower(file.Provider + " " + file.Name)
	needles := map[Provider][]string{
		ProviderOpenAI:    {"codex", "openai"},
		ProviderAnthropic: {"claude", "anthropic"},
		ProviderGemini:    {"gemini"},
	}
	for _, needle := range needles[provider] {
		if strings.Contains(haystack, needle) {
			return true
		}
	}
	return false
}

func completeResultFromAuthFile(file AuthFile, connectedAt time.Time) CompleteConnectionResult {
	var planTier *string
	if strings.TrimSpace(file.PlanType) != "" {
		normalizedTier := strings.ToLower(strings.TrimSpace(file.PlanType))
		planTier = &normalizedTier
	}

	label := file.Name
	if strings.TrimSpace(file.Email) != "" {
		label = strings.TrimSpace(file.Email)
		if strings.TrimSpace(file.PlanType) != "" {
			label += " (" + strings.TrimSpace(file.PlanType) + ")"
		}
	}

	return CompleteConnectionResult{
		ConnectorAccountRef:    file.Name,
		EncryptedCredentialRef: "cpa-authfile:" + file.Name,
		AccountLabel:           label,
		ConnectedAt:            connectedAt,
		PlanTier:               planTier,
	}
}

func healthStateForAuthFile(file AuthFile) HealthState {
	status := strings.ToLower(strings.TrimSpace(file.Status))
	if file.Disabled || status == "error" || status == "failed" {
		return HealthUnhealthy
	}
	if status == "degraded" || status == "expiring" {
		return HealthDegraded
	}
	return HealthHealthy
}

func cloneTimePtr(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	cloned := *value
	return &cloned
}

func randomSessionRef() (string, error) {
	bytes := make([]byte, sessionRefBytes)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

type unavailableManager struct{}

func (unavailableManager) StartConnection(context.Context, StartConnectionRequest) (StartConnectionResult, error) {
	return StartConnectionResult{}, ErrConnectorUnavailable
}

func (unavailableManager) CompleteConnection(context.Context, CompleteConnectionRequest) (CompleteConnectionResult, error) {
	return CompleteConnectionResult{}, ErrConnectorUnavailable
}

func (unavailableManager) RefreshHealth(context.Context, RefreshHealthRequest) (RefreshHealthResult, error) {
	return RefreshHealthResult{}, ErrConnectorUnavailable
}

func (unavailableManager) StreamChatCompletions(context.Context, StreamChatCompletionsRequest) (<-chan StreamEvent, error) {
	return nil, ErrConnectorUnavailable
}
