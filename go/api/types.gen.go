package api

import "encoding/json"

const CapabilityAutomation = "automation"
const CapabilityCodemode = "codemode"
const CapabilityEvents = "events"
const CapabilityHarnessSetup = "harnessSetup"
const CapabilityHeapDump = "heapDump"
const CapabilityHttp = "http"
const CapabilityMcp = "mcp"
const CapabilityProjects = "projects"
const CapabilityRequests = "requests"
const CapabilityStop = "stop"
const CapabilityWatch = "watch"

type Endpoint struct {
	ID     string
	Method string
	Path   string
	SSE    bool
}

var EndpointAgentList = Endpoint{ID: "agent.list", Method: "GET", Path: "/api/agent", SSE: false}
var EndpointAgentOutdated = Endpoint{ID: "agent.outdated", Method: "GET", Path: "/api/agent/outdated", SSE: false}
var EndpointAgentRestart = Endpoint{ID: "agent.restart", Method: "POST", Path: "/api/agent/restart", SSE: false}
var EndpointAttentionList = Endpoint{ID: "attention.list", Method: "GET", Path: "/api/attention", SSE: false}
var EndpointAttentionOpen = Endpoint{ID: "attention.open", Method: "POST", Path: "/api/attention", SSE: false}
var EndpointAttentionResolve = Endpoint{ID: "attention.resolve", Method: "POST", Path: "/api/attention/resolve", SSE: false}
var EndpointAttentionReply = Endpoint{ID: "attention.reply", Method: "POST", Path: "/api/attention/{attentionId}/reply", SSE: false}
var EndpointAutomationList = Endpoint{ID: "automation.list", Method: "GET", Path: "/api/automation", SSE: false}
var EndpointAutomationCreate = Endpoint{ID: "automation.create", Method: "POST", Path: "/api/automation", SSE: false}
var EndpointAutomationTick = Endpoint{ID: "automation.tick", Method: "POST", Path: "/api/automation/tick", SSE: false}
var EndpointAutomationGet = Endpoint{ID: "automation.get", Method: "GET", Path: "/api/automation/{automationId}", SSE: false}
var EndpointAutomationUpdate = Endpoint{ID: "automation.update", Method: "PATCH", Path: "/api/automation/{automationId}", SSE: false}
var EndpointAutomationRemove = Endpoint{ID: "automation.remove", Method: "DELETE", Path: "/api/automation/{automationId}", SSE: false}
var EndpointAutomationPause = Endpoint{ID: "automation.pause", Method: "POST", Path: "/api/automation/{automationId}/pause", SSE: false}
var EndpointAutomationResume = Endpoint{ID: "automation.resume", Method: "POST", Path: "/api/automation/{automationId}/resume", SSE: false}
var EndpointAutomationRunNow = Endpoint{ID: "automation.runNow", Method: "POST", Path: "/api/automation/{automationId}/run-now", SSE: false}
var EndpointCodemodeDeclarations = Endpoint{ID: "codemode.declarations", Method: "GET", Path: "/api/codemode/declarations", SSE: false}
var EndpointCodemodeExecute = Endpoint{ID: "codemode.execute", Method: "POST", Path: "/api/codemode/execute", SSE: false}
var EndpointCredentialList = Endpoint{ID: "credential.list", Method: "GET", Path: "/api/credential", SSE: false}
var EndpointCredentialRemove = Endpoint{ID: "credential.remove", Method: "DELETE", Path: "/api/credential/{credentialId}", SSE: false}
var EndpointCredentialActivate = Endpoint{ID: "credential.activate", Method: "POST", Path: "/api/credential/{credentialId}/activate", SSE: false}
var EndpointDebugHeapDump = Endpoint{ID: "debug.heapDump", Method: "POST", Path: "/api/debug/heap-dump", SSE: false}
var EndpointEventSubscribe = Endpoint{ID: "event.subscribe", Method: "GET", Path: "/api/event", SSE: true}
var EndpointExperimentalGenerateDecisions = Endpoint{ID: "experimental.generate.decisions", Method: "POST", Path: "/api/experimental/generate/decisions", SSE: false}
var EndpointExperimentalSessionLog = Endpoint{ID: "experimental.session.log", Method: "GET", Path: "/api/experimental/session/{sessionId}/log", SSE: false}
var EndpointHarnessList = Endpoint{ID: "harness.list", Method: "GET", Path: "/api/harness", SSE: false}
var EndpointHarnessGet = Endpoint{ID: "harness.get", Method: "GET", Path: "/api/harness/{harness}", SSE: false}
var EndpointHarnessModels = Endpoint{ID: "harness.models", Method: "GET", Path: "/api/harness/{harness}/model", SSE: false}
var EndpointHarnessSetup = Endpoint{ID: "harness.setup", Method: "GET", Path: "/api/harness/{harness}/setup", SSE: false}
var EndpointHarnessInstall = Endpoint{ID: "harness.install", Method: "POST", Path: "/api/harness/{harness}/setup", SSE: false}
var EndpointHookExecutionEnd = Endpoint{ID: "hook.executionEnd", Method: "POST", Path: "/api/hook/{harness}/execution-end", SSE: false}
var EndpointHookGuard = Endpoint{ID: "hook.guard", Method: "POST", Path: "/api/hook/{harness}/guard", SSE: false}
var EndpointHookPrompt = Endpoint{ID: "hook.prompt", Method: "POST", Path: "/api/hook/{harness}/prompt", SSE: false}
var EndpointHookReady = Endpoint{ID: "hook.ready", Method: "POST", Path: "/api/hook/{harness}/ready", SSE: false}
var EndpointInboxSubscribe = Endpoint{ID: "inbox.subscribe", Method: "GET", Path: "/api/inbox/subscribe", SSE: true}
var EndpointInboxTake = Endpoint{ID: "inbox.take", Method: "POST", Path: "/api/inbox/take", SSE: false}
var EndpointInboxWait = Endpoint{ID: "inbox.wait", Method: "POST", Path: "/api/inbox/wait", SSE: false}
var EndpointIntegrationList = Endpoint{ID: "integration.list", Method: "GET", Path: "/api/integration", SSE: false}
var EndpointIntegrationConnectKey = Endpoint{ID: "integration.connectKey", Method: "POST", Path: "/api/integration/{integrationId}/connect/key", SSE: false}
var EndpointIntegrationConnectOAuth = Endpoint{ID: "integration.connectOAuth", Method: "POST", Path: "/api/integration/{integrationId}/connect/oauth", SSE: false}
var EndpointIntegrationOauthStatus = Endpoint{ID: "integration.oauthStatus", Method: "GET", Path: "/api/integration/{integrationId}/connect/oauth/{attemptId}", SSE: false}
var EndpointIntegrationOauthCancel = Endpoint{ID: "integration.oauthCancel", Method: "DELETE", Path: "/api/integration/{integrationId}/connect/oauth/{attemptId}", SSE: false}
var EndpointIntegrationOauthComplete = Endpoint{ID: "integration.oauthComplete", Method: "POST", Path: "/api/integration/{integrationId}/connect/oauth/{attemptId}/complete", SSE: false}
var EndpointIssueList = Endpoint{ID: "issue.list", Method: "GET", Path: "/api/issue", SSE: false}
var EndpointIssueCreate = Endpoint{ID: "issue.create", Method: "POST", Path: "/api/issue", SSE: false}
var EndpointIssueGet = Endpoint{ID: "issue.get", Method: "GET", Path: "/api/issue/{issueId}", SSE: false}
var EndpointIssueUpdate = Endpoint{ID: "issue.update", Method: "PATCH", Path: "/api/issue/{issueId}", SSE: false}
var EndpointMachineList = Endpoint{ID: "machine.list", Method: "GET", Path: "/api/machine", SSE: false}
var EndpointMachineAdd = Endpoint{ID: "machine.add", Method: "POST", Path: "/api/machine", SSE: false}
var EndpointMachineLoad = Endpoint{ID: "machine.load", Method: "GET", Path: "/api/machine/load", SSE: false}
var EndpointMachineRemove = Endpoint{ID: "machine.remove", Method: "DELETE", Path: "/api/machine/{machine}", SSE: false}
var EndpointMachineConnect = Endpoint{ID: "machine.connect", Method: "POST", Path: "/api/machine/{machine}/connect", SSE: false}
var EndpointMcpList = Endpoint{ID: "mcp.list", Method: "GET", Path: "/api/mcp", SSE: false}
var EndpointMcpAdd = Endpoint{ID: "mcp.add", Method: "PUT", Path: "/api/mcp/server/{server}", SSE: false}
var EndpointMcpRemove = Endpoint{ID: "mcp.remove", Method: "DELETE", Path: "/api/mcp/server/{server}", SSE: false}
var EndpointMcpConnect = Endpoint{ID: "mcp.connect", Method: "POST", Path: "/api/mcp/server/{server}/connect", SSE: false}
var EndpointMcpDisconnect = Endpoint{ID: "mcp.disconnect", Method: "POST", Path: "/api/mcp/server/{server}/disconnect", SSE: false}
var EndpointMcpEvents = Endpoint{ID: "mcp.events", Method: "GET", Path: "/api/mcp/server/{server}/event", SSE: false}
var EndpointMcpRead = Endpoint{ID: "mcp.read", Method: "POST", Path: "/api/mcp/server/{server}/resource/read", SSE: false}
var EndpointMcpSkills = Endpoint{ID: "mcp.skills", Method: "GET", Path: "/api/mcp/server/{server}/skill", SSE: false}
var EndpointMcpDescribe = Endpoint{ID: "mcp.describe", Method: "GET", Path: "/api/mcp/server/{server}/tool/{tool}", SSE: false}
var EndpointMcpCall = Endpoint{ID: "mcp.call", Method: "POST", Path: "/api/mcp/server/{server}/tool/{tool}/call", SSE: false}
var EndpointMcpTools = Endpoint{ID: "mcp.tools", Method: "GET", Path: "/api/mcp/tool", SSE: false}
var EndpointMcpSearch = Endpoint{ID: "mcp.search", Method: "GET", Path: "/api/mcp/tool/search", SSE: false}
var EndpointPluginList = Endpoint{ID: "plugin.list", Method: "GET", Path: "/api/plugin", SSE: false}
var EndpointProjectList = Endpoint{ID: "project.list", Method: "GET", Path: "/api/project", SSE: false}
var EndpointProjectCreate = Endpoint{ID: "project.create", Method: "POST", Path: "/api/project", SSE: false}
var EndpointProjectClone = Endpoint{ID: "project.clone", Method: "POST", Path: "/api/project/clone", SSE: true}
var EndpointProjectCurrent = Endpoint{ID: "project.current", Method: "GET", Path: "/api/project/current", SSE: false}
var EndpointProjectSearch = Endpoint{ID: "project.search", Method: "GET", Path: "/api/project/current/search", SSE: false}
var EndpointProjectLocate = Endpoint{ID: "project.locate", Method: "GET", Path: "/api/project/location", SSE: false}
var EndpointProjectAdd = Endpoint{ID: "project.add", Method: "POST", Path: "/api/project/location", SSE: false}
var EndpointProjectMove = Endpoint{ID: "project.move", Method: "PATCH", Path: "/api/project/location", SSE: false}
var EndpointProjectArchive = Endpoint{ID: "project.archive", Method: "POST", Path: "/api/project/{projectId}/archive", SSE: false}
var EndpointRemoteAck = Endpoint{ID: "remote.ack", Method: "POST", Path: "/api/remote/ack", SSE: false}
var EndpointRemoteHello = Endpoint{ID: "remote.hello", Method: "POST", Path: "/api/remote/hello", SSE: false}
var EndpointRemoteLink = Endpoint{ID: "remote.link", Method: "POST", Path: "/api/remote/link", SSE: false}
var EndpointRemoteOutbox = Endpoint{ID: "remote.outbox", Method: "GET", Path: "/api/remote/outbox", SSE: true}
var EndpointRemoteRun = Endpoint{ID: "remote.run", Method: "POST", Path: "/api/remote/run", SSE: false}
var EndpointRemoteUnlink = Endpoint{ID: "remote.unlink", Method: "POST", Path: "/api/remote/unlink", SSE: false}
var EndpointRuntimeDoctor = Endpoint{ID: "runtime.doctor", Method: "POST", Path: "/api/runtime/doctor", SSE: false}
var EndpointSecretList = Endpoint{ID: "secret.list", Method: "GET", Path: "/api/secret", SSE: false}
var EndpointSecretReadFile = Endpoint{ID: "secret.readFile", Method: "POST", Path: "/api/secret/file/read", SSE: false}
var EndpointSecretWriteFile = Endpoint{ID: "secret.writeFile", Method: "POST", Path: "/api/secret/file/write", SSE: false}
var EndpointSecretSet = Endpoint{ID: "secret.set", Method: "PUT", Path: "/api/secret/{secret}", SSE: false}
var EndpointSecretRemove = Endpoint{ID: "secret.remove", Method: "DELETE", Path: "/api/secret/{secret}", SSE: false}
var EndpointSecretReveal = Endpoint{ID: "secret.reveal", Method: "GET", Path: "/api/secret/{secret}/value", SSE: false}
var EndpointServerConcurrency = Endpoint{ID: "server.concurrency", Method: "GET", Path: "/api/server/concurrency", SSE: false}
var EndpointServerPing = Endpoint{ID: "server.ping", Method: "GET", Path: "/api/server/ping", SSE: false}
var EndpointServerRequests = Endpoint{ID: "server.requests", Method: "GET", Path: "/api/server/requests", SSE: false}
var EndpointServerStop = Endpoint{ID: "server.stop", Method: "POST", Path: "/api/server/stop", SSE: false}
var EndpointSessionList = Endpoint{ID: "session.list", Method: "GET", Path: "/api/session", SSE: false}
var EndpointSessionAttach = Endpoint{ID: "session.attach", Method: "POST", Path: "/api/session/attach", SSE: false}
var EndpointSessionClaim = Endpoint{ID: "session.claim", Method: "POST", Path: "/api/session/claim", SSE: false}
var EndpointSessionLaunch = Endpoint{ID: "session.launch", Method: "POST", Path: "/api/session/launch", SSE: false}
var EndpointSessionLink = Endpoint{ID: "session.link", Method: "POST", Path: "/api/session/link", SSE: false}
var EndpointSessionRun = Endpoint{ID: "session.run", Method: "POST", Path: "/api/session/run", SSE: false}
var EndpointSessionUnlink = Endpoint{ID: "session.unlink", Method: "POST", Path: "/api/session/unlink", SSE: false}
var EndpointSessionGet = Endpoint{ID: "session.get", Method: "GET", Path: "/api/session/{sessionId}", SSE: false}
var EndpointSessionArchive = Endpoint{ID: "session.archive", Method: "POST", Path: "/api/session/{sessionId}/archive", SSE: false}
var EndpointSessionHandoff = Endpoint{ID: "session.handoff", Method: "POST", Path: "/api/session/{sessionId}/handoff", SSE: false}
var EndpointSessionInterrupt = Endpoint{ID: "session.interrupt", Method: "POST", Path: "/api/session/{sessionId}/interrupt", SSE: false}
var EndpointSessionRead = Endpoint{ID: "session.read", Method: "GET", Path: "/api/session/{sessionId}/read", SSE: false}
var EndpointSessionSeen = Endpoint{ID: "session.seen", Method: "POST", Path: "/api/session/{sessionId}/seen", SSE: false}
var EndpointSessionSend = Endpoint{ID: "session.send", Method: "POST", Path: "/api/session/{sessionId}/send", SSE: false}
var EndpointSessionStop = Endpoint{ID: "session.stop", Method: "POST", Path: "/api/session/{sessionId}/stop", SSE: false}
var EndpointUsageList = Endpoint{ID: "usage.list", Method: "GET", Path: "/api/usage", SSE: false}
var EndpointWorktreeList = Endpoint{ID: "worktree.list", Method: "GET", Path: "/api/worktree", SSE: false}

var AllEndpoints = []Endpoint{
	EndpointAgentList,
	EndpointAgentOutdated,
	EndpointAgentRestart,
	EndpointAttentionList,
	EndpointAttentionOpen,
	EndpointAttentionResolve,
	EndpointAttentionReply,
	EndpointAutomationList,
	EndpointAutomationCreate,
	EndpointAutomationTick,
	EndpointAutomationGet,
	EndpointAutomationUpdate,
	EndpointAutomationRemove,
	EndpointAutomationPause,
	EndpointAutomationResume,
	EndpointAutomationRunNow,
	EndpointCodemodeDeclarations,
	EndpointCodemodeExecute,
	EndpointCredentialList,
	EndpointCredentialRemove,
	EndpointCredentialActivate,
	EndpointDebugHeapDump,
	EndpointEventSubscribe,
	EndpointExperimentalGenerateDecisions,
	EndpointExperimentalSessionLog,
	EndpointHarnessList,
	EndpointHarnessGet,
	EndpointHarnessModels,
	EndpointHarnessSetup,
	EndpointHarnessInstall,
	EndpointHookExecutionEnd,
	EndpointHookGuard,
	EndpointHookPrompt,
	EndpointHookReady,
	EndpointInboxSubscribe,
	EndpointInboxTake,
	EndpointInboxWait,
	EndpointIntegrationList,
	EndpointIntegrationConnectKey,
	EndpointIntegrationConnectOAuth,
	EndpointIntegrationOauthStatus,
	EndpointIntegrationOauthCancel,
	EndpointIntegrationOauthComplete,
	EndpointIssueList,
	EndpointIssueCreate,
	EndpointIssueGet,
	EndpointIssueUpdate,
	EndpointMachineList,
	EndpointMachineAdd,
	EndpointMachineLoad,
	EndpointMachineRemove,
	EndpointMachineConnect,
	EndpointMcpList,
	EndpointMcpAdd,
	EndpointMcpRemove,
	EndpointMcpConnect,
	EndpointMcpDisconnect,
	EndpointMcpEvents,
	EndpointMcpRead,
	EndpointMcpSkills,
	EndpointMcpDescribe,
	EndpointMcpCall,
	EndpointMcpTools,
	EndpointMcpSearch,
	EndpointPluginList,
	EndpointProjectList,
	EndpointProjectCreate,
	EndpointProjectClone,
	EndpointProjectCurrent,
	EndpointProjectSearch,
	EndpointProjectLocate,
	EndpointProjectAdd,
	EndpointProjectMove,
	EndpointProjectArchive,
	EndpointRemoteAck,
	EndpointRemoteHello,
	EndpointRemoteLink,
	EndpointRemoteOutbox,
	EndpointRemoteRun,
	EndpointRemoteUnlink,
	EndpointRuntimeDoctor,
	EndpointSecretList,
	EndpointSecretReadFile,
	EndpointSecretWriteFile,
	EndpointSecretSet,
	EndpointSecretRemove,
	EndpointSecretReveal,
	EndpointServerConcurrency,
	EndpointServerPing,
	EndpointServerRequests,
	EndpointServerStop,
	EndpointSessionList,
	EndpointSessionAttach,
	EndpointSessionClaim,
	EndpointSessionLaunch,
	EndpointSessionLink,
	EndpointSessionRun,
	EndpointSessionUnlink,
	EndpointSessionGet,
	EndpointSessionArchive,
	EndpointSessionHandoff,
	EndpointSessionInterrupt,
	EndpointSessionRead,
	EndpointSessionSeen,
	EndpointSessionSend,
	EndpointSessionStop,
	EndpointUsageList,
	EndpointWorktreeList,
}

type AgentNotFoundEncodedKnownItem struct {
	AgentId     string `json:"agentId"`
	Description string `json:"description"`
}

func (v AgentNotFoundEncodedKnownItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentNotFoundEncodedKnownItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AgentNotFoundEncoded struct {
	Tag      string                          `json:"_tag"`
	Message  *string                         `json:"message,omitzero"`
	Action   *string                         `json:"action,omitzero"`
	ActionBy *ErrorActionBy                  `json:"actionBy,omitzero"`
	Agent    string                          `json:"agent"`
	Known    []AgentNotFoundEncodedKnownItem `json:"known"`
	Invalid  *string                         `json:"invalid,omitzero"`
}

func (v AgentNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AgentPageDataItem struct {
	AgentId     string   `json:"agentId"`
	Description string   `json:"description"`
	Plugin      string   `json:"plugin"`
	Harness     *string  `json:"harness,omitzero"`
	Provider    *string  `json:"provider,omitzero"`
	Model       *string  `json:"model,omitzero"`
	McpServers  []string `json:"mcpServers,omitzero"`
	Warnings    []string `json:"warnings,omitzero"`
	System      string   `json:"system"`
}

func (v AgentPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AgentPageInvalidItem struct {
	AgentId *string `json:"agentId,omitzero"`
	Source  string  `json:"source"`
	Error   string  `json:"error"`
	Plugin  string  `json:"plugin"`
}

func (v AgentPageInvalidItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentPageInvalidItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AgentPage struct {
	Data    []AgentPageDataItem    `json:"data"`
	Cursor  PageCursor             `json:"cursor"`
	Invalid []AgentPageInvalidItem `json:"invalid"`
}

func (v AgentPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AmbiguousAttentionEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Prefix   string         `json:"prefix"`
	Matches  []string       `json:"matches"`
}

func (v AmbiguousAttentionEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AmbiguousAttentionEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AmbiguousIssueEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Prefix   string         `json:"prefix"`
	Matches  []string       `json:"matches"`
}

func (v AmbiguousIssueEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AmbiguousIssueEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AmbiguousSessionEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Prefix   string         `json:"prefix"`
	Matches  []string       `json:"matches"`
}

func (v AmbiguousSessionEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AmbiguousSessionEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionId = string

type AttentionInfo struct {
	AttentionId AttentionId `json:"attentionId"`
	ProjectId   string      `json:"projectId"`
	SessionId   *string     `json:"sessionId" vibest:"nullable"`
	IssueId     *IssueId    `json:"issueId" vibest:"nullable"`
	Summary     string      `json:"summary"`
	CreatedAt   Float       `json:"createdAt"`
	UpdatedAt   Float       `json:"updatedAt"`
	ResolvedAt  *Float      `json:"resolvedAt" vibest:"nullable"`
}

func (v AttentionInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionNotFoundEncoded struct {
	Tag         string         `json:"_tag"`
	Message     *string        `json:"message,omitzero"`
	Action      *string        `json:"action,omitzero"`
	ActionBy    *ErrorActionBy `json:"actionBy,omitzero"`
	AttentionId string         `json:"attentionId"`
}

func (v AttentionNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionOpenInput struct {
	Summary string  `json:"summary"`
	IssueId *string `json:"issueId,omitzero"`
}

func (v AttentionOpenInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionOpenInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionPage struct {
	Data   []AttentionInfo `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v AttentionPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionResolveInput struct {
	AttentionId *string `json:"attentionId,omitzero"`
	All         *bool   `json:"all,omitzero"`
}

func (v AttentionResolveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionResolveInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionResolvePage struct {
	Data   []AttentionInfo `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v AttentionResolvePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionResolvePage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationActionPromptVariant struct {
	Prompt string `json:"prompt"`
}

func (v AutomationActionPromptVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationActionPromptVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationActionCodeVariant struct {
	CodeFile CodeFile        `json:"codeFile"`
	CodeArgs json.RawMessage `json:"codeArgs,omitzero"`
}

func (v AutomationActionCodeVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationActionCodeVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationAction struct {
	Prompt *AutomationActionPromptVariant
	Code   *AutomationActionCodeVariant
}

func (v AutomationAction) MarshalJSON() ([]byte, error) {
	switch {
	case v.Prompt != nil:
		return marshalTagged("type", "prompt", v.Prompt)
	case v.Code != nil:
		return marshalTagged("type", "code", v.Code)
	}
	return nil, emptyEnum("AutomationAction")
}

func (v AutomationAction) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationAction", tag: "type", variants: []string{"prompt", "code"}}
}

func (v *AutomationAction) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationActionCode struct {
	Type     string          `json:"type"`
	CodeFile CodeFile        `json:"codeFile"`
	CodeArgs json.RawMessage `json:"codeArgs,omitzero"`
}

func (v AutomationActionCode) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationActionCode) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationActionPrompt struct {
	Type   string `json:"type"`
	Prompt string `json:"prompt"`
}

func (v AutomationActionPrompt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationActionPrompt) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationActorSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v AutomationActorSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationActorSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationActorUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v AutomationActorUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationActorUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationActor struct {
	Session *AutomationActorSession
	User    *AutomationActorUser
}

func (v AutomationActor) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("AutomationActor")
}

func (v AutomationActor) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationActor", tag: "type", variants: []string{"session", "user"}}
}

func (v *AutomationActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationCreateInput struct {
	Name      string            `json:"name"`
	Trigger   AutomationTrigger `json:"trigger"`
	Action    AutomationAction  `json:"action"`
	Target    *AutomationTarget `json:"target,omitzero"`
	ExpiresAt *string           `json:"expiresAt,omitzero"`
}

func (v AutomationCreateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationCreateInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationDuration = string

type AutomationEventPosition struct {
	Cursor  *string `json:"cursor,omitzero"`
	EventId *string `json:"eventId,omitzero"`
}

func (v AutomationEventPosition) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationEventPosition) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationId = string

type AutomationInfo struct {
	AutomationId  AutomationId             `json:"automationId"`
	Name          string                   `json:"name"`
	ProjectId     string                   `json:"projectId"`
	Actor         AutomationActor          `json:"actor"`
	Trigger       AutomationTrigger        `json:"trigger"`
	TimeZone      string                   `json:"timeZone"`
	Action        AutomationStoredAction   `json:"action"`
	Target        *AutomationTarget        `json:"target,omitzero"`
	ExpiresAt     *Float                   `json:"expiresAt,omitzero"`
	Status        AutomationStatus         `json:"status"`
	NextDueAt     *Float                   `json:"nextDueAt,omitzero"`
	RunCount      int64                    `json:"runCount"`
	Failures      int64                    `json:"failures"`
	LastRunAt     *Float                   `json:"lastRunAt,omitzero"`
	LastOutcome   *AutomationOutcome       `json:"lastOutcome,omitzero"`
	LastOutput    *string                  `json:"lastOutput,omitzero"`
	RetryAt       *Float                   `json:"retryAt,omitzero"`
	State         json.RawMessage          `json:"state,omitzero"`
	EventPosition *AutomationEventPosition `json:"eventPosition,omitzero"`
	CreatedAt     Float                    `json:"createdAt"`
	UpdatedAt     Float                    `json:"updatedAt"`
}

func (v AutomationInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationNotFoundEncoded struct {
	Tag          string         `json:"_tag"`
	Message      string         `json:"message"`
	Action       *string        `json:"action,omitzero"`
	ActionBy     *ErrorActionBy `json:"actionBy,omitzero"`
	AutomationId string         `json:"automationId"`
}

func (v AutomationNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationOutcome string

const AutomationOutcomeFired AutomationOutcome = "fired"
const AutomationOutcomeLate AutomationOutcome = "late"
const AutomationOutcomeSkipped AutomationOutcome = "skipped"
const AutomationOutcomeDisabled AutomationOutcome = "disabled"
const AutomationOutcomeFailed AutomationOutcome = "failed"
const AutomationOutcomeExpired AutomationOutcome = "expired"

func (v AutomationOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationOutcome", variants: []string{"fired", "late", "skipped", "disabled", "failed", "expired"}}
}

func (v *AutomationOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationPage struct {
	Data   []AutomationInfo `json:"data"`
	Cursor PageCursor       `json:"cursor"`
}

func (v AutomationPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationScheduleTriggerAt struct {
	At       string  `json:"at"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationScheduleTriggerAt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationScheduleTriggerAt) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationScheduleTriggerEvery struct {
	Every    AutomationDuration `json:"every"`
	TimeZone *string            `json:"timeZone,omitzero"`
}

func (v AutomationScheduleTriggerEvery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationScheduleTriggerEvery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationScheduleTriggerCron struct {
	Cron     string  `json:"cron"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationScheduleTriggerCron) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationScheduleTriggerCron) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationScheduleTrigger struct {
	At    *AutomationScheduleTriggerAt
	Every *AutomationScheduleTriggerEvery
	Cron  *AutomationScheduleTriggerCron
}

func (v AutomationScheduleTrigger) MarshalJSON() ([]byte, error) {
	switch {
	case v.At != nil:
		return marshalTagged("type", "at", v.At)
	case v.Every != nil:
		return marshalTagged("type", "every", v.Every)
	case v.Cron != nil:
		return marshalTagged("type", "cron", v.Cron)
	}
	return nil, emptyEnum("AutomationScheduleTrigger")
}

func (v AutomationScheduleTrigger) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationScheduleTrigger", tag: "type", variants: []string{"at", "every", "cron"}}
}

func (v *AutomationScheduleTrigger) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationStatus string

const AutomationStatusActive AutomationStatus = "active"
const AutomationStatusPaused AutomationStatus = "paused"
const AutomationStatusDone AutomationStatus = "done"

func (v AutomationStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationStatus", variants: []string{"active", "paused", "done"}}
}

func (v *AutomationStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationStoredActionPrompt struct {
	Prompt string `json:"prompt"`
}

func (v AutomationStoredActionPrompt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationStoredActionPrompt) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationStoredActionCodeVariant struct {
	CodeFile *CodeFile       `json:"codeFile,omitzero"`
	Code     string          `json:"code"`
	CodeArgs json.RawMessage `json:"codeArgs,omitzero"`
}

func (v AutomationStoredActionCodeVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationStoredActionCodeVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationStoredAction struct {
	Prompt *AutomationStoredActionPrompt
	Code   *AutomationStoredActionCodeVariant
}

func (v AutomationStoredAction) MarshalJSON() ([]byte, error) {
	switch {
	case v.Prompt != nil:
		return marshalTagged("type", "prompt", v.Prompt)
	case v.Code != nil:
		return marshalTagged("type", "code", v.Code)
	}
	return nil, emptyEnum("AutomationStoredAction")
}

func (v AutomationStoredAction) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationStoredAction", tag: "type", variants: []string{"prompt", "code"}}
}

func (v *AutomationStoredAction) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationStoredActionCode struct {
	Type     string          `json:"type"`
	CodeFile *CodeFile       `json:"codeFile,omitzero"`
	Code     string          `json:"code"`
	CodeArgs json.RawMessage `json:"codeArgs,omitzero"`
}

func (v AutomationStoredActionCode) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationStoredActionCode) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTargetSendVariant struct {
	SessionId string `json:"sessionId"`
}

func (v AutomationTargetSendVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTargetSendVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTargetRunVariant struct {
	Agent string `json:"agent"`
}

func (v AutomationTargetRunVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTargetRunVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTarget struct {
	Send *AutomationTargetSendVariant
	Run  *AutomationTargetRunVariant
}

func (v AutomationTarget) MarshalJSON() ([]byte, error) {
	switch {
	case v.Send != nil:
		return marshalTagged("type", "send", v.Send)
	case v.Run != nil:
		return marshalTagged("type", "run", v.Run)
	}
	return nil, emptyEnum("AutomationTarget")
}

func (v AutomationTarget) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationTarget", tag: "type", variants: []string{"send", "run"}}
}

func (v *AutomationTarget) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTargetRun struct {
	Type  string `json:"type"`
	Agent string `json:"agent"`
}

func (v AutomationTargetRun) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTargetRun) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTargetSend struct {
	Type      string `json:"type"`
	SessionId string `json:"sessionId"`
}

func (v AutomationTargetSend) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTargetSend) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerAtVariant struct {
	At       string  `json:"at"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerAtVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerAtVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerEveryVariant struct {
	Every    AutomationDuration `json:"every"`
	TimeZone *string            `json:"timeZone,omitzero"`
}

func (v AutomationTriggerEveryVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerEveryVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerCronVariant struct {
	Cron     string  `json:"cron"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerCronVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerCronVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerEventVariant struct {
	Server string                     `json:"server"`
	Event  string                     `json:"event"`
	Args   map[string]json.RawMessage `json:"args,omitzero"`
}

func (v AutomationTriggerEventVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerEventVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTrigger struct {
	At    *AutomationTriggerAtVariant
	Every *AutomationTriggerEveryVariant
	Cron  *AutomationTriggerCronVariant
	Event *AutomationTriggerEventVariant
}

func (v AutomationTrigger) MarshalJSON() ([]byte, error) {
	switch {
	case v.At != nil:
		return marshalTagged("type", "at", v.At)
	case v.Every != nil:
		return marshalTagged("type", "every", v.Every)
	case v.Cron != nil:
		return marshalTagged("type", "cron", v.Cron)
	case v.Event != nil:
		return marshalTagged("type", "event", v.Event)
	}
	return nil, emptyEnum("AutomationTrigger")
}

func (v AutomationTrigger) serdeEnum() serdeEnum {
	return serdeEnum{name: "AutomationTrigger", tag: "type", variants: []string{"at", "every", "cron", "event"}}
}

func (v *AutomationTrigger) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerAt struct {
	Type     string  `json:"type"`
	At       string  `json:"at"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerAt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerAt) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerCron struct {
	Type     string  `json:"type"`
	Cron     string  `json:"cron"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerCron) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerCron) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerEvent struct {
	Type   string                     `json:"type"`
	Server string                     `json:"server"`
	Event  string                     `json:"event"`
	Args   map[string]json.RawMessage `json:"args,omitzero"`
}

func (v AutomationTriggerEvent) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerEvent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationTriggerEvery struct {
	Type     string             `json:"type"`
	Every    AutomationDuration `json:"every"`
	TimeZone *string            `json:"timeZone,omitzero"`
}

func (v AutomationTriggerEvery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationTriggerEvery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationUpdateInput struct {
	Trigger  *AutomationScheduleTrigger `json:"trigger,omitzero"`
	CodeFile *CodeFile                  `json:"codeFile,omitzero"`
	CodeArgs json.RawMessage            `json:"codeArgs,omitzero"`
	Prompt   *string                    `json:"prompt,omitzero"`
	Target   *AutomationTarget          `json:"target,omitzero"`
}

func (v AutomationUpdateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationUpdateInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeFile = string

type CodeFileNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	CodeFile  string         `json:"codeFile"`
	Directory string         `json:"directory"`
}

func (v CodeFileNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeFileNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeDeclarationsResult struct {
	Declarations string   `json:"declarations"`
	Servers      []string `json:"servers"`
	ToolCount    Float    `json:"toolCount"`
	Problems     []string `json:"problems"`
}

func (v CodeModeDeclarationsResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeDeclarationsResult) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeErrorKind string

const CodeModeErrorKindParseError CodeModeErrorKind = "parse_error"
const CodeModeErrorKindScriptError CodeModeErrorKind = "script_error"
const CodeModeErrorKindTimeout CodeModeErrorKind = "timeout"
const CodeModeErrorKindMemoryLimit CodeModeErrorKind = "memory_limit"
const CodeModeErrorKindAborted CodeModeErrorKind = "aborted"
const CodeModeErrorKindToolLimit CodeModeErrorKind = "tool_limit"
const CodeModeErrorKindToolDenied CodeModeErrorKind = "tool_denied"
const CodeModeErrorKindSandboxError CodeModeErrorKind = "sandbox_error"

func (v CodeModeErrorKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "CodeModeErrorKind", variants: []string{"parse_error", "script_error", "timeout", "memory_limit", "aborted", "tool_limit", "tool_denied", "sandbox_error"}}
}

func (v *CodeModeErrorKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecuteBody struct {
	Code     *string                    `json:"code,omitzero"`
	Servers  []string                   `json:"servers,omitzero"`
	Bindings map[string]json.RawMessage `json:"bindings,omitzero"`
	State    map[string]json.RawMessage `json:"state,omitzero"`
	Limits   *CodeModeExecutionLimits   `json:"limits,omitzero"`
	CodeFile *CodeFile                  `json:"codeFile,omitzero"`
}

func (v CodeModeExecuteBody) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecuteBody) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionError struct {
	Kind    CodeModeErrorKind `json:"kind"`
	Name    *string           `json:"name,omitzero"`
	Message string            `json:"message"`
	Stack   *string           `json:"stack,omitzero"`
}

func (v CodeModeExecutionError) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecutionError) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionFailure struct {
	Ok         bool                     `json:"ok"`
	Error      CodeModeExecutionError   `json:"error"`
	Logs       []string                 `json:"logs"`
	Calls      []CodeModeToolCallRecord `json:"calls"`
	Truncated  *bool                    `json:"truncated,omitzero"`
	OutputFile *string                  `json:"outputFile,omitzero"`
}

func (v CodeModeExecutionFailure) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecutionFailure) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionLimits struct {
	TimeoutMs    *int64 `json:"timeoutMs,omitzero"`
	MaxToolCalls *int64 `json:"maxToolCalls,omitzero"`
	MaxLogBytes  *int64 `json:"maxLogBytes,omitzero"`
}

func (v CodeModeExecutionLimits) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecutionLimits) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionResult struct {
	CodeModeExecutionSuccess *CodeModeExecutionSuccess
	CodeModeExecutionFailure *CodeModeExecutionFailure
}

func (v CodeModeExecutionResult) MarshalJSON() ([]byte, error) {
	switch {
	case v.CodeModeExecutionSuccess != nil:
		return json.Marshal(v.CodeModeExecutionSuccess)
	case v.CodeModeExecutionFailure != nil:
		return json.Marshal(v.CodeModeExecutionFailure)
	}
	return nil, emptyEnum("CodeModeExecutionResult")
}

func (v CodeModeExecutionResult) serdeEnum() serdeEnum {
	return serdeEnum{name: "CodeModeExecutionResult", untagged: true}
}

func (v *CodeModeExecutionResult) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionSuccess struct {
	Ok          bool                     `json:"ok"`
	Value       json.RawMessage          `json:"value,omitzero"`
	Logs        []string                 `json:"logs"`
	Calls       []CodeModeToolCallRecord `json:"calls"`
	StoreWrites CodeModeStoreWrites      `json:"storeWrites"`
	Truncated   *bool                    `json:"truncated,omitzero"`
	OutputFile  *string                  `json:"outputFile,omitzero"`
}

func (v CodeModeExecutionSuccess) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecutionSuccess) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeStoreWrites struct {
	Set    map[string]json.RawMessage `json:"set"`
	Delete []string                   `json:"delete"`
}

func (v CodeModeStoreWrites) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeStoreWrites) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeToolCallRecord struct {
	Server     string                 `json:"server"`
	Tool       string                 `json:"tool"`
	Path       string                 `json:"path"`
	Status     CodeModeToolCallStatus `json:"status"`
	DurationMs Float                  `json:"durationMs"`
}

func (v CodeModeToolCallRecord) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeToolCallRecord) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeToolCallStatus string

const CodeModeToolCallStatusOk CodeModeToolCallStatus = "ok"
const CodeModeToolCallStatusError CodeModeToolCallStatus = "error"
const CodeModeToolCallStatusCancelled CodeModeToolCallStatus = "cancelled"

func (v CodeModeToolCallStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "CodeModeToolCallStatus", variants: []string{"ok", "error", "cancelled"}}
}

func (v *CodeModeToolCallStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionCredentialInfoMethod string

const ConnectionCredentialInfoMethodKey ConnectionCredentialInfoMethod = "key"
const ConnectionCredentialInfoMethodOauth ConnectionCredentialInfoMethod = "oauth"
const ConnectionCredentialInfoMethodExternal ConnectionCredentialInfoMethod = "external"

func (v ConnectionCredentialInfoMethod) serdeEnum() serdeEnum {
	return serdeEnum{name: "ConnectionCredentialInfoMethod", variants: []string{"key", "oauth", "external"}}
}

func (v *ConnectionCredentialInfoMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionCredentialInfo struct {
	Type   string                         `json:"type"`
	Id     CredentialID                   `json:"id"`
	Label  string                         `json:"label"`
	Method ConnectionCredentialInfoMethod `json:"method"`
	Status *ConnectionStatus              `json:"status,omitzero"`
}

func (v ConnectionCredentialInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConnectionCredentialInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionEnvInfo struct {
	Type   string            `json:"type"`
	Name   string            `json:"name"`
	Status *ConnectionStatus `json:"status,omitzero"`
}

func (v ConnectionEnvInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConnectionEnvInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionInfoCredentialMethod string

const ConnectionInfoCredentialMethodKey ConnectionInfoCredentialMethod = "key"
const ConnectionInfoCredentialMethodOauth ConnectionInfoCredentialMethod = "oauth"
const ConnectionInfoCredentialMethodExternal ConnectionInfoCredentialMethod = "external"

func (v ConnectionInfoCredentialMethod) serdeEnum() serdeEnum {
	return serdeEnum{name: "ConnectionInfoCredentialMethod", variants: []string{"key", "oauth", "external"}}
}

func (v *ConnectionInfoCredentialMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionInfoCredential struct {
	Id     CredentialID                   `json:"id"`
	Label  string                         `json:"label"`
	Method ConnectionInfoCredentialMethod `json:"method"`
	Status *ConnectionStatus              `json:"status,omitzero"`
}

func (v ConnectionInfoCredential) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConnectionInfoCredential) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionInfoEnv struct {
	Name   string            `json:"name"`
	Status *ConnectionStatus `json:"status,omitzero"`
}

func (v ConnectionInfoEnv) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConnectionInfoEnv) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionInfo struct {
	Credential *ConnectionInfoCredential
	Env        *ConnectionInfoEnv
}

func (v ConnectionInfo) MarshalJSON() ([]byte, error) {
	switch {
	case v.Credential != nil:
		return marshalTagged("type", "credential", v.Credential)
	case v.Env != nil:
		return marshalTagged("type", "env", v.Env)
	}
	return nil, emptyEnum("ConnectionInfo")
}

func (v ConnectionInfo) serdeEnum() serdeEnum {
	return serdeEnum{name: "ConnectionInfo", tag: "type", variants: []string{"credential", "env"}}
}

func (v *ConnectionInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionStatus struct {
	Status  string  `json:"status"`
	Message string  `json:"message"`
	Url     *string `json:"url,omitzero"`
}

func (v ConnectionStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConnectionStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CredentialID = string

type CredentialSummary struct {
	Id            CredentialID  `json:"id"`
	IntegrationId IntegrationID `json:"integrationID"`
	Label         string        `json:"label"`
	Active        bool          `json:"active"`
}

func (v CredentialSummary) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CredentialSummary) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CredentialPage struct {
	Data   []CredentialSummary `json:"data"`
	Cursor PageCursor          `json:"cursor"`
}

func (v CredentialPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CredentialPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EndpointNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Method   string         `json:"method"`
	Path     string         `json:"path"`
}

func (v EndpointNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EndpointNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ErrorActionBy string

const ErrorActionByCaller ErrorActionBy = "caller"
const ErrorActionByUser ErrorActionBy = "user"

func (v ErrorActionBy) serdeEnum() serdeEnum {
	return serdeEnum{name: "ErrorActionBy", variants: []string{"caller", "user"}}
}

func (v *ErrorActionBy) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventDeliveryFailedEncodedReason string

const EventDeliveryFailedEncodedReasonLagged EventDeliveryFailedEncodedReason = "lagged"
const EventDeliveryFailedEncodedReasonUnreadable EventDeliveryFailedEncodedReason = "unreadable"

func (v EventDeliveryFailedEncodedReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventDeliveryFailedEncodedReason", variants: []string{"lagged", "unreadable"}}
}

func (v *EventDeliveryFailedEncodedReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventDeliveryFailedEncoded struct {
	Tag      string                           `json:"_tag"`
	Message  string                           `json:"message"`
	Action   *string                          `json:"action,omitzero"`
	ActionBy *ErrorActionBy                   `json:"actionBy,omitzero"`
	Reason   EventDeliveryFailedEncodedReason `json:"reason"`
}

func (v EventDeliveryFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventDeliveryFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExecutionAllocationFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v ExecutionAllocationFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExecutionAllocationFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ForbiddenEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Method   string         `json:"method"`
}

func (v ForbiddenEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ForbiddenEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormBooleanField struct {
	Key         string     `json:"key"`
	Title       *string    `json:"title,omitzero"`
	Description *string    `json:"description,omitzero"`
	Required    *bool      `json:"required,omitzero"`
	Hidden      *bool      `json:"hidden,omitzero"`
	When        []FormWhen `json:"when,omitzero"`
	Type        string     `json:"type"`
	Default     *bool      `json:"default,omitzero"`
}

func (v FormBooleanField) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormBooleanField) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormExternalField struct {
	Key         string  `json:"key"`
	Type        string  `json:"type"`
	Url         string  `json:"url"`
	Title       *string `json:"title,omitzero"`
	Description *string `json:"description,omitzero"`
}

func (v FormExternalField) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormExternalField) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFieldStringFormat string

const FormFieldStringFormatEmail FormFieldStringFormat = "email"
const FormFieldStringFormatUri FormFieldStringFormat = "uri"
const FormFieldStringFormatDate FormFieldStringFormat = "date"
const FormFieldStringFormatDateTime FormFieldStringFormat = "date-time"

func (v FormFieldStringFormat) serdeEnum() serdeEnum {
	return serdeEnum{name: "FormFieldStringFormat", variants: []string{"email", "uri", "date", "date-time"}}
}

func (v *FormFieldStringFormat) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFieldString struct {
	Key         string                 `json:"key"`
	Title       *string                `json:"title,omitzero"`
	Description *string                `json:"description,omitzero"`
	Required    *bool                  `json:"required,omitzero"`
	Hidden      *bool                  `json:"hidden,omitzero"`
	When        []FormWhen             `json:"when,omitzero"`
	Format      *FormFieldStringFormat `json:"format,omitzero"`
	MinLength   *int64                 `json:"minLength,omitzero"`
	MaxLength   *int64                 `json:"maxLength,omitzero"`
	Pattern     *string                `json:"pattern,omitzero"`
	Placeholder *string                `json:"placeholder,omitzero"`
	Default     *string                `json:"default,omitzero"`
	Options     []FormOption           `json:"options,omitzero"`
	Custom      *bool                  `json:"custom,omitzero"`
}

func (v FormFieldString) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormFieldString) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFieldNumber struct {
	Key         string     `json:"key"`
	Title       *string    `json:"title,omitzero"`
	Description *string    `json:"description,omitzero"`
	Required    *bool      `json:"required,omitzero"`
	Hidden      *bool      `json:"hidden,omitzero"`
	When        []FormWhen `json:"when,omitzero"`
	Minimum     *Float     `json:"minimum,omitzero"`
	Maximum     *Float     `json:"maximum,omitzero"`
	Default     *Float     `json:"default,omitzero"`
}

func (v FormFieldNumber) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormFieldNumber) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFieldInteger struct {
	Key         string     `json:"key"`
	Title       *string    `json:"title,omitzero"`
	Description *string    `json:"description,omitzero"`
	Required    *bool      `json:"required,omitzero"`
	Hidden      *bool      `json:"hidden,omitzero"`
	When        []FormWhen `json:"when,omitzero"`
	Minimum     *Float     `json:"minimum,omitzero"`
	Maximum     *Float     `json:"maximum,omitzero"`
	Default     *Float     `json:"default,omitzero"`
}

func (v FormFieldInteger) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormFieldInteger) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFieldBoolean struct {
	Key         string     `json:"key"`
	Title       *string    `json:"title,omitzero"`
	Description *string    `json:"description,omitzero"`
	Required    *bool      `json:"required,omitzero"`
	Hidden      *bool      `json:"hidden,omitzero"`
	When        []FormWhen `json:"when,omitzero"`
	Default     *bool      `json:"default,omitzero"`
}

func (v FormFieldBoolean) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormFieldBoolean) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFieldMultiselect struct {
	Key         string       `json:"key"`
	Title       *string      `json:"title,omitzero"`
	Description *string      `json:"description,omitzero"`
	Required    *bool        `json:"required,omitzero"`
	Hidden      *bool        `json:"hidden,omitzero"`
	When        []FormWhen   `json:"when,omitzero"`
	Options     []FormOption `json:"options"`
	MinItems    *int64       `json:"minItems,omitzero"`
	MaxItems    *int64       `json:"maxItems,omitzero"`
	Custom      *bool        `json:"custom,omitzero"`
	Default     []string     `json:"default,omitzero"`
}

func (v FormFieldMultiselect) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormFieldMultiselect) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFieldExternal struct {
	Key         string  `json:"key"`
	Url         string  `json:"url"`
	Title       *string `json:"title,omitzero"`
	Description *string `json:"description,omitzero"`
}

func (v FormFieldExternal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormFieldExternal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormField struct {
	String      *FormFieldString
	Number      *FormFieldNumber
	Integer     *FormFieldInteger
	Boolean     *FormFieldBoolean
	Multiselect *FormFieldMultiselect
	External    *FormFieldExternal
}

func (v FormField) MarshalJSON() ([]byte, error) {
	switch {
	case v.String != nil:
		return marshalTagged("type", "string", v.String)
	case v.Number != nil:
		return marshalTagged("type", "number", v.Number)
	case v.Integer != nil:
		return marshalTagged("type", "integer", v.Integer)
	case v.Boolean != nil:
		return marshalTagged("type", "boolean", v.Boolean)
	case v.Multiselect != nil:
		return marshalTagged("type", "multiselect", v.Multiselect)
	case v.External != nil:
		return marshalTagged("type", "external", v.External)
	}
	return nil, emptyEnum("FormField")
}

func (v FormField) serdeEnum() serdeEnum {
	return serdeEnum{name: "FormField", tag: "type", variants: []string{"string", "number", "integer", "boolean", "multiselect", "external"}}
}

func (v *FormField) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormFields = []FormField

type FormIntegerField struct {
	Key         string     `json:"key"`
	Title       *string    `json:"title,omitzero"`
	Description *string    `json:"description,omitzero"`
	Required    *bool      `json:"required,omitzero"`
	Hidden      *bool      `json:"hidden,omitzero"`
	When        []FormWhen `json:"when,omitzero"`
	Type        string     `json:"type"`
	Minimum     *Float     `json:"minimum,omitzero"`
	Maximum     *Float     `json:"maximum,omitzero"`
	Default     *Float     `json:"default,omitzero"`
}

func (v FormIntegerField) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormIntegerField) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormMultiselectField struct {
	Key         string       `json:"key"`
	Title       *string      `json:"title,omitzero"`
	Description *string      `json:"description,omitzero"`
	Required    *bool        `json:"required,omitzero"`
	Hidden      *bool        `json:"hidden,omitzero"`
	When        []FormWhen   `json:"when,omitzero"`
	Type        string       `json:"type"`
	Options     []FormOption `json:"options"`
	MinItems    *int64       `json:"minItems,omitzero"`
	MaxItems    *int64       `json:"maxItems,omitzero"`
	Custom      *bool        `json:"custom,omitzero"`
	Default     []string     `json:"default,omitzero"`
}

func (v FormMultiselectField) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormMultiselectField) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormNumberField struct {
	Key         string     `json:"key"`
	Title       *string    `json:"title,omitzero"`
	Description *string    `json:"description,omitzero"`
	Required    *bool      `json:"required,omitzero"`
	Hidden      *bool      `json:"hidden,omitzero"`
	When        []FormWhen `json:"when,omitzero"`
	Type        string     `json:"type"`
	Minimum     *Float     `json:"minimum,omitzero"`
	Maximum     *Float     `json:"maximum,omitzero"`
	Default     *Float     `json:"default,omitzero"`
}

func (v FormNumberField) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormNumberField) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormOption struct {
	Value       string  `json:"value"`
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
}

func (v FormOption) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormOption) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormStringFieldFormat string

const FormStringFieldFormatEmail FormStringFieldFormat = "email"
const FormStringFieldFormatUri FormStringFieldFormat = "uri"
const FormStringFieldFormatDate FormStringFieldFormat = "date"
const FormStringFieldFormatDateTime FormStringFieldFormat = "date-time"

func (v FormStringFieldFormat) serdeEnum() serdeEnum {
	return serdeEnum{name: "FormStringFieldFormat", variants: []string{"email", "uri", "date", "date-time"}}
}

func (v *FormStringFieldFormat) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormStringField struct {
	Key         string                 `json:"key"`
	Title       *string                `json:"title,omitzero"`
	Description *string                `json:"description,omitzero"`
	Required    *bool                  `json:"required,omitzero"`
	Hidden      *bool                  `json:"hidden,omitzero"`
	When        []FormWhen             `json:"when,omitzero"`
	Type        string                 `json:"type"`
	Format      *FormStringFieldFormat `json:"format,omitzero"`
	MinLength   *int64                 `json:"minLength,omitzero"`
	MaxLength   *int64                 `json:"maxLength,omitzero"`
	Pattern     *string                `json:"pattern,omitzero"`
	Placeholder *string                `json:"placeholder,omitzero"`
	Default     *string                `json:"default,omitzero"`
	Options     []FormOption           `json:"options,omitzero"`
	Custom      *bool                  `json:"custom,omitzero"`
}

func (v FormStringField) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormStringField) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormWhenOp string

const FormWhenOpEq FormWhenOp = "eq"
const FormWhenOpNeq FormWhenOp = "neq"

func (v FormWhenOp) serdeEnum() serdeEnum {
	return serdeEnum{name: "FormWhenOp", variants: []string{"eq", "neq"}}
}

func (v *FormWhenOp) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormWhenValueString2 string

const FormWhenValueString2Infinity FormWhenValueString2 = "Infinity"
const FormWhenValueString2Infinity2 FormWhenValueString2 = "-Infinity"
const FormWhenValueString2NaN FormWhenValueString2 = "NaN"

func (v FormWhenValueString2) serdeEnum() serdeEnum {
	return serdeEnum{name: "FormWhenValueString2", variants: []string{"Infinity", "-Infinity", "NaN"}}
}

func (v *FormWhenValueString2) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormWhenValue struct {
	String  *string
	Number  *Float
	String2 *FormWhenValueString2
	Bool    *bool
}

func (v FormWhenValue) MarshalJSON() ([]byte, error) {
	switch {
	case v.String != nil:
		return json.Marshal(v.String)
	case v.Number != nil:
		return json.Marshal(v.Number)
	case v.String2 != nil:
		return json.Marshal(v.String2)
	case v.Bool != nil:
		return json.Marshal(v.Bool)
	}
	return nil, emptyEnum("FormWhenValue")
}

func (v FormWhenValue) serdeEnum() serdeEnum {
	return serdeEnum{name: "FormWhenValue", untagged: true}
}

func (v *FormWhenValue) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FormWhen struct {
	Key   string        `json:"key"`
	Op    FormWhenOp    `json:"op"`
	Value FormWhenValue `json:"value"`
}

func (v FormWhen) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FormWhen) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateChoiceAnswerProbabilitiesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Probability Float               `json:"probability"`
}

func (v GenerateChoiceAnswerProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateChoiceAnswerProbabilitiesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateChoiceAnswer struct {
	Type          string                                  `json:"type"`
	Name          string                                  `json:"name"`
	Choice        GenerateChoiceValue                     `json:"choice"`
	Probabilities []GenerateChoiceAnswerProbabilitiesItem `json:"probabilities"`
	Confidence    Float                                   `json:"confidence"`
}

func (v GenerateChoiceAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateChoiceAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateChoiceQuestionChoicesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Description *string             `json:"description,omitzero"`
}

func (v GenerateChoiceQuestionChoicesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateChoiceQuestionChoicesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateChoiceQuestion struct {
	Type         string                              `json:"type"`
	Name         string                              `json:"name"`
	Instructions string                              `json:"instructions"`
	Choices      []GenerateChoiceQuestionChoicesItem `json:"choices"`
}

func (v GenerateChoiceQuestion) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateChoiceQuestion) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateChoiceValue struct {
	String *string
	Bool   *bool
}

func (v GenerateChoiceValue) MarshalJSON() ([]byte, error) {
	switch {
	case v.String != nil:
		return json.Marshal(v.String)
	case v.Bool != nil:
		return json.Marshal(v.Bool)
	}
	return nil, emptyEnum("GenerateChoiceValue")
}

func (v GenerateChoiceValue) serdeEnum() serdeEnum {
	return serdeEnum{name: "GenerateChoiceValue", untagged: true}
}

func (v *GenerateChoiceValue) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionAnswerChoiceProbabilitiesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Probability Float               `json:"probability"`
}

func (v GenerateDecisionAnswerChoiceProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionAnswerChoiceProbabilitiesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionAnswerScoreProbabilitiesItem struct {
	Value       int64  `json:"value"`
	Label       string `json:"label"`
	Probability Float  `json:"probability"`
}

func (v GenerateDecisionAnswerScoreProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionAnswerScoreProbabilitiesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionAnswerPredicate struct {
	Name        string `json:"name"`
	Probability Float  `json:"probability"`
}

func (v GenerateDecisionAnswerPredicate) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionAnswerPredicate) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionAnswerChoice struct {
	Name          string                                          `json:"name"`
	Choice        GenerateChoiceValue                             `json:"choice"`
	Probabilities []GenerateDecisionAnswerChoiceProbabilitiesItem `json:"probabilities"`
	Confidence    Float                                           `json:"confidence"`
}

func (v GenerateDecisionAnswerChoice) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionAnswerChoice) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionAnswerScore struct {
	Name          string                                         `json:"name"`
	Score         Float                                          `json:"score"`
	Probabilities []GenerateDecisionAnswerScoreProbabilitiesItem `json:"probabilities"`
	Confidence    Float                                          `json:"confidence"`
}

func (v GenerateDecisionAnswerScore) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionAnswerScore) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionAnswerError struct {
	Name    string  `json:"name"`
	Reason  string  `json:"reason"`
	Message *string `json:"message,omitzero"`
}

func (v GenerateDecisionAnswerError) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionAnswerError) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionAnswer struct {
	Predicate *GenerateDecisionAnswerPredicate
	Choice    *GenerateDecisionAnswerChoice
	Score     *GenerateDecisionAnswerScore
	Error     *GenerateDecisionAnswerError
}

func (v GenerateDecisionAnswer) MarshalJSON() ([]byte, error) {
	switch {
	case v.Predicate != nil:
		return marshalTagged("type", "predicate", v.Predicate)
	case v.Choice != nil:
		return marshalTagged("type", "choice", v.Choice)
	case v.Score != nil:
		return marshalTagged("type", "score", v.Score)
	case v.Error != nil:
		return marshalTagged("type", "error", v.Error)
	}
	return nil, emptyEnum("GenerateDecisionAnswer")
}

func (v GenerateDecisionAnswer) serdeEnum() serdeEnum {
	return serdeEnum{name: "GenerateDecisionAnswer", tag: "type", variants: []string{"predicate", "choice", "score", "error"}}
}

func (v *GenerateDecisionAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionFilePart struct {
	Type string       `json:"type"`
	Data PromptBase64 `json:"data"`
	Mime string       `json:"mime"`
	Name *string      `json:"name,omitzero"`
}

func (v GenerateDecisionFilePart) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionFilePart) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionJsonPart struct {
	Type  string          `json:"type"`
	Value json.RawMessage `json:"value"`
}

func (v GenerateDecisionJsonPart) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionJsonPart) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionPartText struct {
	Text string `json:"text"`
}

func (v GenerateDecisionPartText) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionPartText) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionPartJson struct {
	Value json.RawMessage `json:"value"`
}

func (v GenerateDecisionPartJson) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionPartJson) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionPartFile struct {
	Data PromptBase64 `json:"data"`
	Mime string       `json:"mime"`
	Name *string      `json:"name,omitzero"`
}

func (v GenerateDecisionPartFile) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionPartFile) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionPart struct {
	Text *GenerateDecisionPartText
	Json *GenerateDecisionPartJson
	File *GenerateDecisionPartFile
}

func (v GenerateDecisionPart) MarshalJSON() ([]byte, error) {
	switch {
	case v.Text != nil:
		return marshalTagged("type", "text", v.Text)
	case v.Json != nil:
		return marshalTagged("type", "json", v.Json)
	case v.File != nil:
		return marshalTagged("type", "file", v.File)
	}
	return nil, emptyEnum("GenerateDecisionPart")
}

func (v GenerateDecisionPart) serdeEnum() serdeEnum {
	return serdeEnum{name: "GenerateDecisionPart", tag: "type", variants: []string{"text", "json", "file"}}
}

func (v *GenerateDecisionPart) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionQuestionPredicateCriteria struct {
	True  *string `json:"true,omitzero"`
	False *string `json:"false,omitzero"`
}

func (v GenerateDecisionQuestionPredicateCriteria) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionQuestionPredicateCriteria) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionQuestionChoiceChoicesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Description *string             `json:"description,omitzero"`
}

func (v GenerateDecisionQuestionChoiceChoicesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionQuestionChoiceChoicesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionQuestionScoreLevelsItem struct {
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
}

func (v GenerateDecisionQuestionScoreLevelsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionQuestionScoreLevelsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionQuestionPredicate struct {
	Name         string                                     `json:"name"`
	Instructions string                                     `json:"instructions"`
	Criteria     *GenerateDecisionQuestionPredicateCriteria `json:"criteria,omitzero"`
}

func (v GenerateDecisionQuestionPredicate) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionQuestionPredicate) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionQuestionChoice struct {
	Name         string                                      `json:"name"`
	Instructions string                                      `json:"instructions"`
	Choices      []GenerateDecisionQuestionChoiceChoicesItem `json:"choices"`
}

func (v GenerateDecisionQuestionChoice) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionQuestionChoice) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionQuestionScore struct {
	Name         string                                    `json:"name"`
	Instructions string                                    `json:"instructions"`
	Levels       []GenerateDecisionQuestionScoreLevelsItem `json:"levels"`
}

func (v GenerateDecisionQuestionScore) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionQuestionScore) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionQuestion struct {
	Predicate *GenerateDecisionQuestionPredicate
	Choice    *GenerateDecisionQuestionChoice
	Score     *GenerateDecisionQuestionScore
}

func (v GenerateDecisionQuestion) MarshalJSON() ([]byte, error) {
	switch {
	case v.Predicate != nil:
		return marshalTagged("type", "predicate", v.Predicate)
	case v.Choice != nil:
		return marshalTagged("type", "choice", v.Choice)
	case v.Score != nil:
		return marshalTagged("type", "score", v.Score)
	}
	return nil, emptyEnum("GenerateDecisionQuestion")
}

func (v GenerateDecisionQuestion) serdeEnum() serdeEnum {
	return serdeEnum{name: "GenerateDecisionQuestion", tag: "type", variants: []string{"predicate", "choice", "score"}}
}

func (v *GenerateDecisionQuestion) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionRequest struct {
	Model     ModelRef                   `json:"model"`
	Input     []GenerateDecisionPart     `json:"input"`
	Questions []GenerateDecisionQuestion `json:"questions"`
}

func (v GenerateDecisionRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionResult struct {
	Answers []GenerateDecisionAnswer `json:"answers"`
	Cost    *MoneyUSD                `json:"cost,omitzero"`
	Tokens  *GenerateUsage           `json:"tokens,omitzero"`
	Native  GenerateNative           `json:"native,omitzero"`
}

func (v GenerateDecisionResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionResult) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateDecisionTextPart struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func (v GenerateDecisionTextPart) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateDecisionTextPart) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateErrorAnswer struct {
	Type    string  `json:"type"`
	Name    string  `json:"name"`
	Reason  string  `json:"reason"`
	Message *string `json:"message,omitzero"`
}

func (v GenerateErrorAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateErrorAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateNative = map[string]json.RawMessage

type GeneratePredicateAnswer struct {
	Type        string `json:"type"`
	Name        string `json:"name"`
	Probability Float  `json:"probability"`
}

func (v GeneratePredicateAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GeneratePredicateAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GeneratePredicateQuestionCriteria struct {
	True  *string `json:"true,omitzero"`
	False *string `json:"false,omitzero"`
}

func (v GeneratePredicateQuestionCriteria) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GeneratePredicateQuestionCriteria) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GeneratePredicateQuestion struct {
	Type         string                             `json:"type"`
	Name         string                             `json:"name"`
	Instructions string                             `json:"instructions"`
	Criteria     *GeneratePredicateQuestionCriteria `json:"criteria,omitzero"`
}

func (v GeneratePredicateQuestion) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GeneratePredicateQuestion) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateScoreAnswerProbabilitiesItem struct {
	Value       int64  `json:"value"`
	Label       string `json:"label"`
	Probability Float  `json:"probability"`
}

func (v GenerateScoreAnswerProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateScoreAnswerProbabilitiesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateScoreAnswer struct {
	Type          string                                 `json:"type"`
	Name          string                                 `json:"name"`
	Score         Float                                  `json:"score"`
	Probabilities []GenerateScoreAnswerProbabilitiesItem `json:"probabilities"`
	Confidence    Float                                  `json:"confidence"`
}

func (v GenerateScoreAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateScoreAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateScoreQuestionLevelsItem struct {
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
}

func (v GenerateScoreQuestionLevelsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateScoreQuestionLevelsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateScoreQuestion struct {
	Type         string                            `json:"type"`
	Name         string                            `json:"name"`
	Instructions string                            `json:"instructions"`
	Levels       []GenerateScoreQuestionLevelsItem `json:"levels"`
}

func (v GenerateScoreQuestion) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateScoreQuestion) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type GenerateUsage struct {
	Input  *Float `json:"input,omitzero"`
	Output *Float `json:"output,omitzero"`
}

func (v GenerateUsage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GenerateUsage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HandoffRefusedEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v HandoffRefusedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HandoffRefusedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessInfo struct {
	HarnessId  string         `json:"harnessId"`
	Binary     string         `json:"binary"`
	Version    *string        `json:"version,omitzero"`
	MinVersion *string        `json:"minVersion,omitzero"`
	Status     HarnessStatus  `json:"status"`
	Listing    HarnessListing `json:"listing"`
}

func (v HarnessInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessListingPending struct{}

func (v HarnessListingPending) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessListingPending) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessListingListed struct {
	ListedAt int64 `json:"listedAt"`
}

func (v HarnessListingListed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessListingListed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessListingFailed struct {
	Reason   HarnessListingReason `json:"reason"`
	Message  string               `json:"message"`
	ListedAt int64                `json:"listedAt"`
	RetryAt  int64                `json:"retryAt"`
}

func (v HarnessListingFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessListingFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessListing struct {
	Pending *HarnessListingPending
	Listed  *HarnessListingListed
	Failed  *HarnessListingFailed
}

func (v HarnessListing) MarshalJSON() ([]byte, error) {
	switch {
	case v.Pending != nil:
		return marshalTagged("type", "pending", v.Pending)
	case v.Listed != nil:
		return marshalTagged("type", "listed", v.Listed)
	case v.Failed != nil:
		return marshalTagged("type", "failed", v.Failed)
	}
	return nil, emptyEnum("HarnessListing")
}

func (v HarnessListing) serdeEnum() serdeEnum {
	return serdeEnum{name: "HarnessListing", tag: "type", variants: []string{"pending", "listed", "failed"}}
}

func (v *HarnessListing) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessListingReason string

const HarnessListingReasonTimeout HarnessListingReason = "timeout"
const HarnessListingReasonNoList HarnessListingReason = "no_list"
const HarnessListingReasonFailed HarnessListingReason = "failed"

func (v HarnessListingReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "HarnessListingReason", variants: []string{"timeout", "no_list", "failed"}}
}

func (v *HarnessListingReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessModel struct {
	ModelId  string  `json:"modelId"`
	Name     string  `json:"name"`
	Default  bool    `json:"default"`
	Provider *string `json:"provider,omitzero"`
}

func (v HarnessModel) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessModel) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessStatusAvailable struct{}

func (v HarnessStatusAvailable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessStatusAvailable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessStatusMissing struct {
	Message string `json:"message"`
}

func (v HarnessStatusMissing) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessStatusMissing) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessStatusOutdated struct {
	Message string   `json:"message"`
	Update  []string `json:"update,omitzero"`
}

func (v HarnessStatusOutdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessStatusOutdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessStatusSetup struct {
	Message string `json:"message"`
}

func (v HarnessStatusSetup) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessStatusSetup) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessStatusPlugin struct {
	Message string `json:"message"`
}

func (v HarnessStatusPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessStatusPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessStatus struct {
	Available *HarnessStatusAvailable
	Missing   *HarnessStatusMissing
	Outdated  *HarnessStatusOutdated
	Setup     *HarnessStatusSetup
	Plugin    *HarnessStatusPlugin
}

func (v HarnessStatus) MarshalJSON() ([]byte, error) {
	switch {
	case v.Available != nil:
		return marshalTagged("type", "available", v.Available)
	case v.Missing != nil:
		return marshalTagged("type", "missing", v.Missing)
	case v.Outdated != nil:
		return marshalTagged("type", "outdated", v.Outdated)
	case v.Setup != nil:
		return marshalTagged("type", "setup", v.Setup)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	}
	return nil, emptyEnum("HarnessStatus")
}

func (v HarnessStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "HarnessStatus", tag: "type", variants: []string{"available", "missing", "outdated", "setup", "plugin"}}
}

func (v *HarnessStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessListingFailedEncoded struct {
	Tag      string               `json:"_tag"`
	Message  string               `json:"message"`
	Action   *string              `json:"action,omitzero"`
	ActionBy *ErrorActionBy       `json:"actionBy,omitzero"`
	Harness  string               `json:"harness"`
	Reason   HarnessListingReason `json:"reason"`
	ListedAt int64                `json:"listedAt"`
	RetryAt  int64                `json:"retryAt"`
}

func (v HarnessListingFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessListingFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessModelPage struct {
	Data   []HarnessModel `json:"data"`
	Cursor PageCursor     `json:"cursor"`
}

func (v HarnessModelPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessModelPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Harness  string         `json:"harness"`
	Known    []string       `json:"known"`
}

func (v HarnessNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessPage struct {
	Data   []HarnessInfo `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v HarnessPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessSetupPageDataItem struct {
	Harness     string  `json:"harness"`
	Description string  `json:"description"`
	File        string  `json:"file"`
	Before      *string `json:"before" vibest:"nullable"`
	After       string  `json:"after"`
}

func (v HarnessSetupPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessSetupPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessSetupPage struct {
	Data   []HarnessSetupPageDataItem `json:"data"`
	Cursor PageCursor                 `json:"cursor"`
}

func (v HarnessSetupPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessSetupPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessUnavailableEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Harness  string         `json:"harness"`
	Status   *HarnessStatus `json:"status,omitzero"`
}

func (v HarnessUnavailableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessUnavailableEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HeapSnapshotExistsEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Path     string         `json:"path"`
}

func (v HeapSnapshotExistsEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HeapSnapshotExistsEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HeapSnapshotUnwritableEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Path     string         `json:"path"`
	Cause    string         `json:"cause"`
}

func (v HeapSnapshotUnwritableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HeapSnapshotUnwritableEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxSignalWake struct{}

func (v InboxSignalWake) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxSignalWake) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxSignalInterrupt struct {
	ExecutionId Float `json:"executionId"`
}

func (v InboxSignalInterrupt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxSignalInterrupt) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxSignal struct {
	Wake      *InboxSignalWake
	Interrupt *InboxSignalInterrupt
}

func (v InboxSignal) MarshalJSON() ([]byte, error) {
	switch {
	case v.Wake != nil:
		return marshalTagged("type", "wake", v.Wake)
	case v.Interrupt != nil:
		return marshalTagged("type", "interrupt", v.Interrupt)
	}
	return nil, emptyEnum("InboxSignal")
}

func (v InboxSignal) serdeEnum() serdeEnum {
	return serdeEnum{name: "InboxSignal", tag: "type", variants: []string{"wake", "interrupt"}}
}

func (v *InboxSignal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxSignalEncoded = string

type IntegrationAttemptEncodedMode string

const IntegrationAttemptEncodedModeAuto IntegrationAttemptEncodedMode = "auto"
const IntegrationAttemptEncodedModeCode IntegrationAttemptEncodedMode = "code"

func (v IntegrationAttemptEncodedMode) serdeEnum() serdeEnum {
	return serdeEnum{name: "IntegrationAttemptEncodedMode", variants: []string{"auto", "code"}}
}

func (v *IntegrationAttemptEncodedMode) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptEncodedTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptEncodedTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptEncodedTime) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptEncoded struct {
	AttemptId    IntegrationAttemptID          `json:"attemptID"`
	Url          string                        `json:"url"`
	Instructions string                        `json:"instructions"`
	Mode         IntegrationAttemptEncodedMode `json:"mode"`
	Paste        *bool                         `json:"paste,omitzero"`
	Time         IntegrationAttemptEncodedTime `json:"time"`
}

func (v IntegrationAttemptEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptID = string

type IntegrationAttemptStatusPendingTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusPendingTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusPendingTime) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatusCompleteTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusCompleteTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusCompleteTime) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatusFailedTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusFailedTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusFailedTime) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatusExpiredTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusExpiredTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusExpiredTime) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatusPending struct {
	Time IntegrationAttemptStatusPendingTime `json:"time"`
}

func (v IntegrationAttemptStatusPending) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusPending) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatusComplete struct {
	Time IntegrationAttemptStatusCompleteTime `json:"time"`
}

func (v IntegrationAttemptStatusComplete) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusComplete) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatusFailed struct {
	Message string                             `json:"message"`
	Time    IntegrationAttemptStatusFailedTime `json:"time"`
}

func (v IntegrationAttemptStatusFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatusExpired struct {
	Time IntegrationAttemptStatusExpiredTime `json:"time"`
}

func (v IntegrationAttemptStatusExpired) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptStatusExpired) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptStatus struct {
	Pending  *IntegrationAttemptStatusPending
	Complete *IntegrationAttemptStatusComplete
	Failed   *IntegrationAttemptStatusFailed
	Expired  *IntegrationAttemptStatusExpired
}

func (v IntegrationAttemptStatus) MarshalJSON() ([]byte, error) {
	switch {
	case v.Pending != nil:
		return marshalTagged("status", "pending", v.Pending)
	case v.Complete != nil:
		return marshalTagged("status", "complete", v.Complete)
	case v.Failed != nil:
		return marshalTagged("status", "failed", v.Failed)
	case v.Expired != nil:
		return marshalTagged("status", "expired", v.Expired)
	}
	return nil, emptyEnum("IntegrationAttemptStatus")
}

func (v IntegrationAttemptStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "IntegrationAttemptStatus", tag: "status", variants: []string{"pending", "complete", "failed", "expired"}}
}

func (v *IntegrationAttemptStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationCommandMethod struct {
	Id      IntegrationMethodID `json:"id"`
	Type    string              `json:"type"`
	Label   string              `json:"label"`
	Command []string            `json:"command"`
}

func (v IntegrationCommandMethod) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationCommandMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationEnvMethod struct {
	Type  string   `json:"type"`
	Names []string `json:"names"`
}

func (v IntegrationEnvMethod) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationEnvMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationExternalMethod struct {
	Id    IntegrationMethodID `json:"id"`
	Type  string              `json:"type"`
	Label string              `json:"label"`
	Form  FormFields          `json:"form,omitzero"`
}

func (v IntegrationExternalMethod) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationExternalMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationID = string

type IntegrationInfo struct {
	Id          IntegrationID              `json:"id"`
	Name        string                     `json:"name"`
	Metadata    map[string]json.RawMessage `json:"metadata,omitzero"`
	Methods     []IntegrationMethod        `json:"methods"`
	Connections []ConnectionInfo           `json:"connections"`
}

func (v IntegrationInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationKeyMethod struct {
	Type  string     `json:"type"`
	Label *string    `json:"label,omitzero"`
	Form  FormFields `json:"form,omitzero"`
}

func (v IntegrationKeyMethod) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationKeyMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethodOauth struct {
	Id    IntegrationMethodID `json:"id"`
	Label string              `json:"label"`
	Form  FormFields          `json:"form,omitzero"`
}

func (v IntegrationMethodOauth) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationMethodOauth) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethodCommand struct {
	Id      IntegrationMethodID `json:"id"`
	Label   string              `json:"label"`
	Command []string            `json:"command"`
}

func (v IntegrationMethodCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationMethodCommand) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethodKey struct {
	Label *string    `json:"label,omitzero"`
	Form  FormFields `json:"form,omitzero"`
}

func (v IntegrationMethodKey) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationMethodKey) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethodExternal struct {
	Id    IntegrationMethodID `json:"id"`
	Label string              `json:"label"`
	Form  FormFields          `json:"form,omitzero"`
}

func (v IntegrationMethodExternal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationMethodExternal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethodEnv struct {
	Names []string `json:"names"`
}

func (v IntegrationMethodEnv) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationMethodEnv) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethod struct {
	Oauth    *IntegrationMethodOauth
	Command  *IntegrationMethodCommand
	Key      *IntegrationMethodKey
	External *IntegrationMethodExternal
	Env      *IntegrationMethodEnv
}

func (v IntegrationMethod) MarshalJSON() ([]byte, error) {
	switch {
	case v.Oauth != nil:
		return marshalTagged("type", "oauth", v.Oauth)
	case v.Command != nil:
		return marshalTagged("type", "command", v.Command)
	case v.Key != nil:
		return marshalTagged("type", "key", v.Key)
	case v.External != nil:
		return marshalTagged("type", "external", v.External)
	case v.Env != nil:
		return marshalTagged("type", "env", v.Env)
	}
	return nil, emptyEnum("IntegrationMethod")
}

func (v IntegrationMethod) serdeEnum() serdeEnum {
	return serdeEnum{name: "IntegrationMethod", tag: "type", variants: []string{"oauth", "command", "key", "external", "env"}}
}

func (v *IntegrationMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethodID = string

type IntegrationOAuthMethod struct {
	Id    IntegrationMethodID `json:"id"`
	Type  string              `json:"type"`
	Label string              `json:"label"`
	Form  FormFields          `json:"form,omitzero"`
}

func (v IntegrationOAuthMethod) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationOAuthMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationAttemptNotFoundEncoded struct {
	Tag           string         `json:"_tag"`
	Message       string         `json:"message"`
	Action        *string        `json:"action,omitzero"`
	ActionBy      *ErrorActionBy `json:"actionBy,omitzero"`
	IntegrationId string         `json:"integrationId"`
	AttemptId     string         `json:"attemptId"`
}

func (v IntegrationAttemptNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationAttemptNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationMethodNotFoundEncoded struct {
	Tag           string         `json:"_tag"`
	Message       string         `json:"message"`
	Action        *string        `json:"action,omitzero"`
	ActionBy      *ErrorActionBy `json:"actionBy,omitzero"`
	IntegrationId string         `json:"integrationId"`
	MethodId      string         `json:"methodId"`
}

func (v IntegrationMethodNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationMethodNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationNotFoundEncoded struct {
	Tag           string         `json:"_tag"`
	Message       string         `json:"message"`
	Action        *string        `json:"action,omitzero"`
	ActionBy      *ErrorActionBy `json:"actionBy,omitzero"`
	IntegrationId string         `json:"integrationId"`
}

func (v IntegrationNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationPage struct {
	Data   []IntegrationInfo `json:"data"`
	Cursor PageCursor        `json:"cursor"`
}

func (v IntegrationPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidAttentionEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v InvalidAttentionEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidAttentionEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidAutomationEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v InvalidAutomationEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidAutomationEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidCallerEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Method   string         `json:"method"`
}

func (v InvalidCallerEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidCallerEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidCursorEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Cursor   string         `json:"cursor"`
}

func (v InvalidCursorEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidCursorEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidIssueEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v InvalidIssueEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidIssueEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidMcpConfigEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v InvalidMcpConfigEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidMcpConfigEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidRequestEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Kind     *string        `json:"kind,omitzero"`
	Field    *string        `json:"field,omitzero"`
}

func (v InvalidRequestEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidRequestEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InvalidRequestErrorEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Kind     *string        `json:"kind,omitzero"`
	Field    *string        `json:"field,omitzero"`
}

func (v InvalidRequestErrorEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InvalidRequestErrorEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueCreateInput struct {
	Title     string       `json:"title"`
	Status    *IssueStatus `json:"status,omitzero"`
	Sessions  []string     `json:"sessions,omitzero"`
	Artifacts []string     `json:"artifacts,omitzero"`
}

func (v IssueCreateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueCreateInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemStatus string

const IssueDetailSessionsItemStatusIdle IssueDetailSessionsItemStatus = "idle"
const IssueDetailSessionsItemStatusWorking IssueDetailSessionsItemStatus = "working"
const IssueDetailSessionsItemStatusBlocked IssueDetailSessionsItemStatus = "blocked"
const IssueDetailSessionsItemStatusDone IssueDetailSessionsItemStatus = "done"
const IssueDetailSessionsItemStatusUnknown IssueDetailSessionsItemStatus = "unknown"

func (v IssueDetailSessionsItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "IssueDetailSessionsItemStatus", variants: []string{"idle", "working", "blocked", "done", "unknown"}}
}

func (v *IssueDetailSessionsItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemExitReason string

const IssueDetailSessionsItemExitReasonExited IssueDetailSessionsItemExitReason = "exited"
const IssueDetailSessionsItemExitReasonRestart IssueDetailSessionsItemExitReason = "restart"
const IssueDetailSessionsItemExitReasonHandoff IssueDetailSessionsItemExitReason = "handoff"
const IssueDetailSessionsItemExitReasonArchived IssueDetailSessionsItemExitReason = "archived"
const IssueDetailSessionsItemExitReasonLaunchFailed IssueDetailSessionsItemExitReason = "launch_failed"
const IssueDetailSessionsItemExitReasonSuperseded IssueDetailSessionsItemExitReason = "superseded"
const IssueDetailSessionsItemExitReasonStopped IssueDetailSessionsItemExitReason = "stopped"

func (v IssueDetailSessionsItemExitReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "IssueDetailSessionsItemExitReason", variants: []string{"exited", "restart", "handoff", "archived", "launch_failed", "superseded", "stopped"}}
}

func (v *IssueDetailSessionsItemExitReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemTerminal struct {
	Runtime string            `json:"runtime"`
	Machine *string           `json:"machine,omitzero"`
	Target  map[string]string `json:"target"`
}

func (v IssueDetailSessionsItemTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetailSessionsItemTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemGit struct {
	Branch  string  `json:"branch"`
	Pushed  bool    `json:"pushed"`
	Saved   bool    `json:"saved"`
	Why     string  `json:"why"`
	Unknown *string `json:"unknown,omitzero"`
}

func (v IssueDetailSessionsItemGit) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetailSessionsItemGit) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemRoutingTraceItemOutcome string

const IssueDetailSessionsItemRoutingTraceItemOutcomeOk IssueDetailSessionsItemRoutingTraceItemOutcome = "ok"
const IssueDetailSessionsItemRoutingTraceItemOutcomeRefused IssueDetailSessionsItemRoutingTraceItemOutcome = "refused"
const IssueDetailSessionsItemRoutingTraceItemOutcomeCrashed IssueDetailSessionsItemRoutingTraceItemOutcome = "crashed"
const IssueDetailSessionsItemRoutingTraceItemOutcomeTimeout IssueDetailSessionsItemRoutingTraceItemOutcome = "timeout"

func (v IssueDetailSessionsItemRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "IssueDetailSessionsItemRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *IssueDetailSessionsItemRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v IssueDetailSessionsItemRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetailSessionsItemRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemRoutingTraceItem struct {
	Plugin     string                                               `json:"plugin"`
	Hook       string                                               `json:"hook"`
	Outcome    IssueDetailSessionsItemRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                                `json:"durationMs"`
	Changes    []IssueDetailSessionsItemRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                              `json:"reason,omitzero"`
	Error      *string                                              `json:"error,omitzero"`
}

func (v IssueDetailSessionsItemRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetailSessionsItemRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemRouting struct {
	Decisions map[string]string                         `json:"decisions"`
	Trace     []IssueDetailSessionsItemRoutingTraceItem `json:"trace"`
}

func (v IssueDetailSessionsItemRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetailSessionsItemRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemExecutionOutcome string

const IssueDetailSessionsItemExecutionOutcomeSucceeded IssueDetailSessionsItemExecutionOutcome = "succeeded"
const IssueDetailSessionsItemExecutionOutcomeFailed IssueDetailSessionsItemExecutionOutcome = "failed"
const IssueDetailSessionsItemExecutionOutcomeInterrupted IssueDetailSessionsItemExecutionOutcome = "interrupted"
const IssueDetailSessionsItemExecutionOutcomeLost IssueDetailSessionsItemExecutionOutcome = "lost"
const IssueDetailSessionsItemExecutionOutcomeNotStarted IssueDetailSessionsItemExecutionOutcome = "not_started"

func (v IssueDetailSessionsItemExecutionOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "IssueDetailSessionsItemExecutionOutcome", variants: []string{"succeeded", "failed", "interrupted", "lost", "not_started"}}
}

func (v *IssueDetailSessionsItemExecutionOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItemExecution struct {
	ExecutionId Float                                    `json:"executionId"`
	Outcome     *IssueDetailSessionsItemExecutionOutcome `json:"outcome" vibest:"nullable"`
	Summary     string                                   `json:"summary"`
	EndedAt     *Float                                   `json:"endedAt" vibest:"nullable"`
}

func (v IssueDetailSessionsItemExecution) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetailSessionsItemExecution) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetailSessionsItem struct {
	SessionId      string                             `json:"sessionId"`
	Title          string                             `json:"title"`
	Agent          string                             `json:"agent"`
	Issues         []string                           `json:"issues"`
	Harness        string                             `json:"harness"`
	Provider       *string                            `json:"provider" vibest:"nullable"`
	Model          *string                            `json:"model" vibest:"nullable"`
	Status         IssueDetailSessionsItemStatus      `json:"status"`
	StartedAt      *Float                             `json:"startedAt" vibest:"nullable"`
	ExitedAt       *Float                             `json:"exitedAt" vibest:"nullable"`
	ExitReason     *IssueDetailSessionsItemExitReason `json:"exitReason" vibest:"nullable"`
	Waiting        bool                               `json:"waiting"`
	ArchivedAt     *Float                             `json:"archivedAt" vibest:"nullable"`
	ProjectId      string                             `json:"projectId"`
	Runtime        string                             `json:"runtime"`
	Terminal       *IssueDetailSessionsItemTerminal   `json:"terminal" vibest:"nullable"`
	Worktree       string                             `json:"worktree"`
	RepositoryRoot *string                            `json:"repositoryRoot" vibest:"nullable"`
	Git            *IssueDetailSessionsItemGit        `json:"git" vibest:"nullable"`
	Routing        *IssueDetailSessionsItemRouting    `json:"routing,omitzero"`
	CreatedAt      Float                              `json:"createdAt"`
	LastActiveAt   Float                              `json:"lastActiveAt"`
	Task           *string                            `json:"task" vibest:"nullable"`
	Execution      *IssueDetailSessionsItemExecution  `json:"execution" vibest:"nullable"`
	Machine        *string                            `json:"machine,omitzero"`
	View           *string                            `json:"view,omitzero"`
}

func (v IssueDetailSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetailSessionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueDetail struct {
	IssueId   IssueId                   `json:"issueId"`
	ProjectId string                    `json:"projectId"`
	Number    int64                     `json:"number"`
	Title     string                    `json:"title"`
	Status    IssueStatus               `json:"status"`
	Sessions  []IssueDetailSessionsItem `json:"sessions"`
	Artifacts []string                  `json:"artifacts"`
	CreatedAt Float                     `json:"createdAt"`
	UpdatedAt Float                     `json:"updatedAt"`
}

func (v IssueDetail) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueDetail) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueId = string

type IssueInfo struct {
	IssueId   IssueId     `json:"issueId"`
	ProjectId string      `json:"projectId"`
	Number    int64       `json:"number"`
	Title     string      `json:"title"`
	Status    IssueStatus `json:"status"`
	Sessions  []string    `json:"sessions"`
	Artifacts []string    `json:"artifacts"`
	CreatedAt Float       `json:"createdAt"`
	UpdatedAt Float       `json:"updatedAt"`
}

func (v IssueInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	IssueId  string         `json:"issueId"`
}

func (v IssueNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssuePage struct {
	Data   []IssueInfo `json:"data"`
	Cursor PageCursor  `json:"cursor"`
}

func (v IssuePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssuePage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueStatus string

const IssueStatusBacklog IssueStatus = "backlog"
const IssueStatusTodo IssueStatus = "todo"
const IssueStatusInProgress IssueStatus = "in_progress"
const IssueStatusInReview IssueStatus = "in_review"
const IssueStatusBlocked IssueStatus = "blocked"
const IssueStatusDone IssueStatus = "done"
const IssueStatusCanceled IssueStatus = "canceled"

func (v IssueStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "IssueStatus", variants: []string{"backlog", "todo", "in_progress", "in_review", "blocked", "done", "canceled"}}
}

func (v *IssueStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueUpdateInput struct {
	Title           *string      `json:"title,omitzero"`
	Status          *IssueStatus `json:"status,omitzero"`
	AddSessions     []string     `json:"addSessions,omitzero"`
	RemoveSessions  []string     `json:"removeSessions,omitzero"`
	AddArtifacts    []string     `json:"addArtifacts,omitzero"`
	RemoveArtifacts []string     `json:"removeArtifacts,omitzero"`
}

func (v IssueUpdateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueUpdateInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineAlreadyAddedEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	Machine   string         `json:"machine"`
	MachineId string         `json:"machineId"`
}

func (v MachineAlreadyAddedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineAlreadyAddedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v MachineFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineIncompatibleEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Machine  string         `json:"machine"`
}

func (v MachineIncompatibleEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineIncompatibleEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Machine  string         `json:"machine"`
	Known    []string       `json:"known"`
}

func (v MachineNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePageDataItemStatus string

const MachinePageDataItemStatusConnecting MachinePageDataItemStatus = "connecting"
const MachinePageDataItemStatusConnected MachinePageDataItemStatus = "connected"
const MachinePageDataItemStatusNeedsLogin MachinePageDataItemStatus = "needs_login"
const MachinePageDataItemStatusNeedsUpdate MachinePageDataItemStatus = "needs_update"
const MachinePageDataItemStatusUnreachable MachinePageDataItemStatus = "unreachable"

func (v MachinePageDataItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachinePageDataItemStatus", variants: []string{"connecting", "connected", "needs_login", "needs_update", "unreachable"}}
}

func (v *MachinePageDataItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePageDataItemKind string

const MachinePageDataItemKindServer MachinePageDataItemKind = "server"
const MachinePageDataItemKindCloud MachinePageDataItemKind = "cloud"
const MachinePageDataItemKindLinux MachinePageDataItemKind = "linux"
const MachinePageDataItemKindDesktop MachinePageDataItemKind = "desktop"
const MachinePageDataItemKindLaptop MachinePageDataItemKind = "laptop"
const MachinePageDataItemKindMacMini MachinePageDataItemKind = "mac-mini"
const MachinePageDataItemKindMacStudio MachinePageDataItemKind = "mac-studio"

func (v MachinePageDataItemKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachinePageDataItemKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *MachinePageDataItemKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePageDataItemRuntimesItemStatus string

const MachinePageDataItemRuntimesItemStatusOnline MachinePageDataItemRuntimesItemStatus = "online"
const MachinePageDataItemRuntimesItemStatusOffline MachinePageDataItemRuntimesItemStatus = "offline"
const MachinePageDataItemRuntimesItemStatusBlocked MachinePageDataItemRuntimesItemStatus = "blocked"

func (v MachinePageDataItemRuntimesItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachinePageDataItemRuntimesItemStatus", variants: []string{"online", "offline", "blocked"}}
}

func (v *MachinePageDataItemRuntimesItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePageDataItemRuntimesItemHere struct {
	Visible bool    `json:"visible"`
	As      *string `json:"as,omitzero"`
	Note    *string `json:"note,omitzero"`
}

func (v MachinePageDataItemRuntimesItemHere) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachinePageDataItemRuntimesItemHere) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePageDataItemRuntimesItem struct {
	Runtime string                                `json:"runtime"`
	Status  MachinePageDataItemRuntimesItemStatus `json:"status"`
	Reason  *string                               `json:"reason,omitzero"`
	Here    MachinePageDataItemRuntimesItemHere   `json:"here"`
}

func (v MachinePageDataItemRuntimesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachinePageDataItemRuntimesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePageDataItemNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
	At      Float   `json:"at"`
}

func (v MachinePageDataItemNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachinePageDataItemNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePageDataItem struct {
	Name            string                            `json:"name"`
	Target          string                            `json:"target"`
	MachineId       string                            `json:"machineId"`
	Status          MachinePageDataItemStatus         `json:"status"`
	StatusChangedAt Float                             `json:"statusChangedAt"`
	Why             *string                           `json:"why,omitzero"`
	ConnectedAt     Float                             `json:"connectedAt"`
	Vibestd         *string                           `json:"vibestd,omitzero"`
	Version         *string                           `json:"version,omitzero"`
	Kind            *MachinePageDataItemKind          `json:"kind,omitzero"`
	Runtimes        []MachinePageDataItemRuntimesItem `json:"runtimes,omitzero"`
	RuntimesAt      *Float                            `json:"runtimesAt,omitzero"`
	Notes           []MachinePageDataItemNotesItem    `json:"notes,omitzero"`
}

func (v MachinePageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachinePageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachinePage struct {
	Data   []MachinePageDataItem `json:"data"`
	Cursor PageCursor            `json:"cursor"`
}

func (v MachinePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachinePage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineUnavailableEncodedStatus string

const MachineUnavailableEncodedStatusConnecting MachineUnavailableEncodedStatus = "connecting"
const MachineUnavailableEncodedStatusConnected MachineUnavailableEncodedStatus = "connected"
const MachineUnavailableEncodedStatusNeedsLogin MachineUnavailableEncodedStatus = "needs_login"
const MachineUnavailableEncodedStatusNeedsUpdate MachineUnavailableEncodedStatus = "needs_update"
const MachineUnavailableEncodedStatusUnreachable MachineUnavailableEncodedStatus = "unreachable"

func (v MachineUnavailableEncodedStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachineUnavailableEncodedStatus", variants: []string{"connecting", "connected", "needs_login", "needs_update", "unreachable"}}
}

func (v *MachineUnavailableEncodedStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineUnavailableEncoded struct {
	Tag      string                          `json:"_tag"`
	Message  string                          `json:"message"`
	Action   *string                         `json:"action,omitzero"`
	ActionBy *ErrorActionBy                  `json:"actionBy,omitzero"`
	Machine  string                          `json:"machine"`
	Status   MachineUnavailableEncodedStatus `json:"status"`
}

func (v MachineUnavailableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineUnavailableEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpAuthRequiredEncoded struct {
	Tag           string         `json:"_tag"`
	Message       string         `json:"message"`
	Action        *string        `json:"action,omitzero"`
	ActionBy      *ErrorActionBy `json:"actionBy,omitzero"`
	Server        string         `json:"server"`
	RequiredScope *string        `json:"requiredScope,omitzero"`
}

func (v McpAuthRequiredEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpAuthRequiredEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpCallContentTextVariant struct {
	Text string `json:"text"`
}

func (v McpCallContentTextVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpCallContentTextVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpCallContentMediaVariant struct {
	Data     string  `json:"data"`
	MimeType string  `json:"mimeType"`
	Uri      *string `json:"uri,omitzero"`
}

func (v McpCallContentMediaVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpCallContentMediaVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpCallContent struct {
	Text  *McpCallContentTextVariant
	Media *McpCallContentMediaVariant
}

func (v McpCallContent) MarshalJSON() ([]byte, error) {
	switch {
	case v.Text != nil:
		return marshalTagged("type", "text", v.Text)
	case v.Media != nil:
		return marshalTagged("type", "media", v.Media)
	}
	return nil, emptyEnum("McpCallContent")
}

func (v McpCallContent) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpCallContent", tag: "type", variants: []string{"text", "media"}}
}

func (v *McpCallContent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpCallContentMedia struct {
	Type     string  `json:"type"`
	Data     string  `json:"data"`
	MimeType string  `json:"mimeType"`
	Uri      *string `json:"uri,omitzero"`
}

func (v McpCallContentMedia) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpCallContentMedia) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpCallContentText struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func (v McpCallContentText) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpCallContentText) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpCallResult struct {
	IsError    bool             `json:"isError"`
	Structured json.RawMessage  `json:"structured,omitzero"`
	Content    []McpCallContent `json:"content"`
	Truncated  *bool            `json:"truncated,omitzero"`
	OutputFile *string          `json:"outputFile,omitzero"`
}

func (v McpCallResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpCallResult) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpEventPage struct {
	Data   []McpEventType `json:"data"`
	Cursor PageCursor     `json:"cursor"`
}

func (v McpEventPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpEventPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpEventType struct {
	Name          string                     `json:"name"`
	Description   *string                    `json:"description,omitzero"`
	Delivery      []string                   `json:"delivery,omitzero"`
	InputSchema   map[string]json.RawMessage `json:"inputSchema,omitzero"`
	PayloadSchema map[string]json.RawMessage `json:"payloadSchema,omitzero"`
}

func (v McpEventType) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpEventType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpExposureMode string

const McpExposureModeSkill McpExposureMode = "skill"
const McpExposureModeRouter McpExposureMode = "router"
const McpExposureModeDirect McpExposureMode = "direct"

func (v McpExposureMode) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpExposureMode", variants: []string{"skill", "router", "direct"}}
}

func (v *McpExposureMode) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpLocalServerConfig struct {
	Type          string            `json:"type"`
	Command       []string          `json:"command"`
	Directory     *string           `json:"directory,omitzero"`
	Environment   map[string]string `json:"environment,omitzero"`
	Disabled      *bool             `json:"disabled,omitzero"`
	Exposure      *McpExposureMode  `json:"exposure,omitzero"`
	IdleTimeoutMs *Float            `json:"idleTimeoutMs,omitzero"`
	Pool          *bool             `json:"pool,omitzero"`
	Codemode      *bool             `json:"codemode,omitzero"`
	IncludeTools  []string          `json:"includeTools,omitzero"`
	ExcludeTools  []string          `json:"excludeTools,omitzero"`
	Protocol      *McpProtocol      `json:"protocol,omitzero"`
	Timeout       *McpTimeoutConfig `json:"timeout,omitzero"`
}

func (v McpLocalServerConfig) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpLocalServerConfig) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpOAuthConfig struct {
	ClientId              *string           `json:"clientId,omitzero"`
	ClientSecret          *string           `json:"clientSecret,omitzero"`
	ClientMetadataUrl     *string           `json:"clientMetadataUrl,omitzero"`
	Scope                 *string           `json:"scope,omitzero"`
	CallbackPort          *Float            `json:"callbackPort,omitzero"`
	RedirectUri           *string           `json:"redirectUri,omitzero"`
	AuthServerMetadataUrl *string           `json:"authServerMetadataUrl,omitzero"`
	AuthorizationParams   map[string]string `json:"authorizationParams,omitzero"`
	SkipIssuerValidation  *bool             `json:"skipIssuerValidation,omitzero"`
}

func (v McpOAuthConfig) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpOAuthConfig) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpProtocol string

const McpProtocolLegacy McpProtocol = "legacy"
const McpProtocolAuto McpProtocol = "auto"
const McpProtocolV20260728 McpProtocol = "2026-07-28"

func (v McpProtocol) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpProtocol", variants: []string{"legacy", "auto", "2026-07-28"}}
}

func (v *McpProtocol) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpReadResourceResult struct {
	Uri        string               `json:"uri"`
	Contents   []McpResourceContent `json:"contents"`
	Truncated  *bool                `json:"truncated,omitzero"`
	OutputFile *string              `json:"outputFile,omitzero"`
}

func (v McpReadResourceResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpReadResourceResult) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpRemoteServerConfigOauth struct {
	McpOAuthConfig *McpOAuthConfig
	Bool           *bool
}

func (v McpRemoteServerConfigOauth) MarshalJSON() ([]byte, error) {
	switch {
	case v.McpOAuthConfig != nil:
		return json.Marshal(v.McpOAuthConfig)
	case v.Bool != nil:
		return json.Marshal(v.Bool)
	}
	return nil, emptyEnum("McpRemoteServerConfigOauth")
}

func (v McpRemoteServerConfigOauth) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpRemoteServerConfigOauth", untagged: true}
}

func (v *McpRemoteServerConfigOauth) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpRemoteServerConfig struct {
	Type          string                      `json:"type"`
	Url           string                      `json:"url"`
	Headers       map[string]string           `json:"headers,omitzero"`
	BearerToken   *string                     `json:"bearerToken,omitzero"`
	Oauth         *McpRemoteServerConfigOauth `json:"oauth,omitzero"`
	Disabled      *bool                       `json:"disabled,omitzero"`
	Exposure      *McpExposureMode            `json:"exposure,omitzero"`
	IdleTimeoutMs *Float                      `json:"idleTimeoutMs,omitzero"`
	Pool          *bool                       `json:"pool,omitzero"`
	Codemode      *bool                       `json:"codemode,omitzero"`
	IncludeTools  []string                    `json:"includeTools,omitzero"`
	ExcludeTools  []string                    `json:"excludeTools,omitzero"`
	Protocol      *McpProtocol                `json:"protocol,omitzero"`
	Timeout       *McpTimeoutConfig           `json:"timeout,omitzero"`
}

func (v McpRemoteServerConfig) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpRemoteServerConfig) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpResourceContent struct {
	Uri      string  `json:"uri"`
	MimeType *string `json:"mimeType,omitzero"`
	Text     *string `json:"text,omitzero"`
	Blob     *string `json:"blob,omitzero"`
}

func (v McpResourceContent) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpResourceContent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerCapabilities struct {
	Tools     bool `json:"tools"`
	Resources bool `json:"resources"`
	Events    bool `json:"events"`
	Skills    bool `json:"skills"`
}

func (v McpServerCapabilities) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpServerCapabilities) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerConfigRemoteOauth struct {
	McpOAuthConfig *McpOAuthConfig
	Bool           *bool
}

func (v McpServerConfigRemoteOauth) MarshalJSON() ([]byte, error) {
	switch {
	case v.McpOAuthConfig != nil:
		return json.Marshal(v.McpOAuthConfig)
	case v.Bool != nil:
		return json.Marshal(v.Bool)
	}
	return nil, emptyEnum("McpServerConfigRemoteOauth")
}

func (v McpServerConfigRemoteOauth) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpServerConfigRemoteOauth", untagged: true}
}

func (v *McpServerConfigRemoteOauth) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerConfigLocal struct {
	Command       []string          `json:"command"`
	Directory     *string           `json:"directory,omitzero"`
	Environment   map[string]string `json:"environment,omitzero"`
	Disabled      *bool             `json:"disabled,omitzero"`
	Exposure      *McpExposureMode  `json:"exposure,omitzero"`
	IdleTimeoutMs *Float            `json:"idleTimeoutMs,omitzero"`
	Pool          *bool             `json:"pool,omitzero"`
	Codemode      *bool             `json:"codemode,omitzero"`
	IncludeTools  []string          `json:"includeTools,omitzero"`
	ExcludeTools  []string          `json:"excludeTools,omitzero"`
	Protocol      *McpProtocol      `json:"protocol,omitzero"`
	Timeout       *McpTimeoutConfig `json:"timeout,omitzero"`
}

func (v McpServerConfigLocal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpServerConfigLocal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerConfigRemote struct {
	Url           string                      `json:"url"`
	Headers       map[string]string           `json:"headers,omitzero"`
	BearerToken   *string                     `json:"bearerToken,omitzero"`
	Oauth         *McpServerConfigRemoteOauth `json:"oauth,omitzero"`
	Disabled      *bool                       `json:"disabled,omitzero"`
	Exposure      *McpExposureMode            `json:"exposure,omitzero"`
	IdleTimeoutMs *Float                      `json:"idleTimeoutMs,omitzero"`
	Pool          *bool                       `json:"pool,omitzero"`
	Codemode      *bool                       `json:"codemode,omitzero"`
	IncludeTools  []string                    `json:"includeTools,omitzero"`
	ExcludeTools  []string                    `json:"excludeTools,omitzero"`
	Protocol      *McpProtocol                `json:"protocol,omitzero"`
	Timeout       *McpTimeoutConfig           `json:"timeout,omitzero"`
}

func (v McpServerConfigRemote) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpServerConfigRemote) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerConfig struct {
	Local  *McpServerConfigLocal
	Remote *McpServerConfigRemote
}

func (v McpServerConfig) MarshalJSON() ([]byte, error) {
	switch {
	case v.Local != nil:
		return marshalTagged("type", "local", v.Local)
	case v.Remote != nil:
		return marshalTagged("type", "remote", v.Remote)
	}
	return nil, emptyEnum("McpServerConfig")
}

func (v McpServerConfig) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpServerConfig", tag: "type", variants: []string{"local", "remote"}}
}

func (v *McpServerConfig) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerInfoType string

const McpServerInfoTypeLocal McpServerInfoType = "local"
const McpServerInfoTypeRemote McpServerInfoType = "remote"

func (v McpServerInfoType) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpServerInfoType", variants: []string{"local", "remote"}}
}

func (v *McpServerInfoType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerInfo struct {
	Name         McpServerName          `json:"name"`
	Type         McpServerInfoType      `json:"type"`
	Exposure     McpExposureMode        `json:"exposure"`
	Status       McpStatus              `json:"status"`
	Title        *string                `json:"title,omitzero"`
	Instructions *string                `json:"instructions,omitzero"`
	ToolCount    Float                  `json:"toolCount"`
	Capabilities *McpServerCapabilities `json:"capabilities,omitzero"`
	Pooled       *bool                  `json:"pooled,omitzero"`
	Codemode     *bool                  `json:"codemode,omitzero"`
	Disabled     *bool                  `json:"disabled,omitzero"`
	Url          *string                `json:"url,omitzero"`
	Command      []string               `json:"command,omitzero"`
}

func (v McpServerInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpServerInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerName = string

type McpServerNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Server   string         `json:"server"`
}

func (v McpServerNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpServerNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpServerPage struct {
	Data   []McpServerInfo `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v McpServerPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpServerPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpSkillEntry struct {
	Uri         string              `json:"uri"`
	Frontmatter McpSkillFrontmatter `json:"frontmatter"`
	Resources   []McpSkillResource  `json:"resources"`
}

func (v McpSkillEntry) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpSkillEntry) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpSkillFrontmatter struct {
	Name        string  `json:"name"`
	Description *string `json:"description,omitzero"`
}

func (v McpSkillFrontmatter) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpSkillFrontmatter) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpSkillPage struct {
	Data   []McpSkillEntry `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v McpSkillPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpSkillPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpSkillResource struct {
	Uri    string  `json:"uri"`
	Digest *string `json:"digest,omitzero"`
	Size   *Float  `json:"size,omitzero"`
}

func (v McpSkillResource) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpSkillResource) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusConnectedVariant struct{}

func (v McpStatusConnectedVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusConnectedVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusPendingVariant struct{}

func (v McpStatusPendingVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusPendingVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusIdleVariant struct{}

func (v McpStatusIdleVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusIdleVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusDisabledVariant struct{}

func (v McpStatusDisabledVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusDisabledVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusFailedVariant struct {
	Error string `json:"error"`
}

func (v McpStatusFailedVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusFailedVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusNeedsAuthVariant struct {
	Error         string  `json:"error"`
	RequiredScope *string `json:"requiredScope,omitzero"`
}

func (v McpStatusNeedsAuthVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusNeedsAuthVariant) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatus struct {
	Connected *McpStatusConnectedVariant
	Pending   *McpStatusPendingVariant
	Idle      *McpStatusIdleVariant
	Disabled  *McpStatusDisabledVariant
	Failed    *McpStatusFailedVariant
	NeedsAuth *McpStatusNeedsAuthVariant
}

func (v McpStatus) MarshalJSON() ([]byte, error) {
	switch {
	case v.Connected != nil:
		return marshalTagged("type", "connected", v.Connected)
	case v.Pending != nil:
		return marshalTagged("type", "pending", v.Pending)
	case v.Idle != nil:
		return marshalTagged("type", "idle", v.Idle)
	case v.Disabled != nil:
		return marshalTagged("type", "disabled", v.Disabled)
	case v.Failed != nil:
		return marshalTagged("type", "failed", v.Failed)
	case v.NeedsAuth != nil:
		return marshalTagged("type", "needs_auth", v.NeedsAuth)
	}
	return nil, emptyEnum("McpStatus")
}

func (v McpStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "McpStatus", tag: "type", variants: []string{"connected", "pending", "idle", "disabled", "failed", "needs_auth"}}
}

func (v *McpStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusConnected struct {
	Type string `json:"type"`
}

func (v McpStatusConnected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusConnected) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusDisabled struct {
	Type string `json:"type"`
}

func (v McpStatusDisabled) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusDisabled) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusFailed struct {
	Type  string `json:"type"`
	Error string `json:"error"`
}

func (v McpStatusFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusIdle struct {
	Type string `json:"type"`
}

func (v McpStatusIdle) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusIdle) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusNeedsAuth struct {
	Type          string  `json:"type"`
	Error         string  `json:"error"`
	RequiredScope *string `json:"requiredScope,omitzero"`
}

func (v McpStatusNeedsAuth) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusNeedsAuth) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpStatusPending struct {
	Type string `json:"type"`
}

func (v McpStatusPending) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpStatusPending) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpTimeoutConfig struct {
	StartupMs   *Float `json:"startupMs,omitzero"`
	CatalogMs   *Float `json:"catalogMs,omitzero"`
	ExecutionMs *Float `json:"executionMs,omitzero"`
}

func (v McpTimeoutConfig) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpTimeoutConfig) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpToolCallFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Server   string         `json:"server"`
	Tool     string         `json:"tool"`
}

func (v McpToolCallFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpToolCallFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpToolInfo struct {
	Server       McpServerName              `json:"server"`
	Name         string                     `json:"name"`
	Title        *string                    `json:"title,omitzero"`
	Description  *string                    `json:"description,omitzero"`
	Signature    string                     `json:"signature"`
	InputSchema  map[string]json.RawMessage `json:"inputSchema"`
	OutputSchema map[string]json.RawMessage `json:"outputSchema,omitzero"`
	Annotations  map[string]json.RawMessage `json:"annotations,omitzero"`
}

func (v McpToolInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpToolInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpToolNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Server   string         `json:"server"`
	Tool     string         `json:"tool"`
}

func (v McpToolNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpToolNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpToolPage struct {
	Data   []McpToolInfo `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v McpToolPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpToolPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ModelRef struct {
	Id         string     `json:"id"`
	ProviderId ProviderID `json:"providerID"`
	Variant    *string    `json:"variant,omitzero"`
}

func (v ModelRef) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ModelRef) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ModelNotFoundEncoded struct {
	Tag        string         `json:"_tag"`
	Message    string         `json:"message"`
	Action     *string        `json:"action,omitzero"`
	ActionBy   *ErrorActionBy `json:"actionBy,omitzero"`
	ProviderId string         `json:"providerId"`
	ModelId    string         `json:"modelId"`
}

func (v ModelNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ModelNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ModelUnsupportedEncoded struct {
	Tag        string         `json:"_tag"`
	Message    string         `json:"message"`
	Action     *string        `json:"action,omitzero"`
	ActionBy   *ErrorActionBy `json:"actionBy,omitzero"`
	ProviderId string         `json:"providerId"`
	ModelId    string         `json:"modelId"`
	Capability string         `json:"capability"`
}

func (v ModelUnsupportedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ModelUnsupportedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MoneyUSD = Float

type NoCallingSessionEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v NoCallingSessionEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *NoCallingSessionEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type NoCommitEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v NoCommitEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *NoCommitEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type NoHarnessChosenEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Known    []string       `json:"known"`
}

func (v NoHarnessChosenEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *NoHarnessChosenEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type NoProjectEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v NoProjectEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *NoProjectEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type NoRuntimeEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v NoRuntimeEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *NoRuntimeEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type NoSuchSessionEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Id       string         `json:"id"`
}

func (v NoSuchSessionEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *NoSuchSessionEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type NotInRepositoryEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Path     string         `json:"path"`
}

func (v NotInRepositoryEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *NotInRepositoryEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type OutdatedAgentPageDataItem struct {
	SessionId   string  `json:"sessionId"`
	Agent       string  `json:"agent"`
	Harness     string  `json:"harness"`
	Integration *string `json:"integration" vibest:"nullable"`
	Working     bool    `json:"working"`
	Blocked     *string `json:"blocked" vibest:"nullable"`
}

func (v OutdatedAgentPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *OutdatedAgentPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type OutdatedAgentPage struct {
	Data   []OutdatedAgentPageDataItem `json:"data"`
	Cursor PageCursor                  `json:"cursor"`
}

func (v OutdatedAgentPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *OutdatedAgentPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type PageCursor struct {
	Next *string `json:"next,omitzero"`
}

func (v PageCursor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *PageCursor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type PluginPageDataItemStatus string

const PluginPageDataItemStatusActive PluginPageDataItemStatus = "active"
const PluginPageDataItemStatusFailed PluginPageDataItemStatus = "failed"

func (v PluginPageDataItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "PluginPageDataItemStatus", variants: []string{"active", "failed"}}
}

func (v *PluginPageDataItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type PluginPageDataItem struct {
	PluginId  string                   `json:"pluginId"`
	Source    string                   `json:"source"`
	Revision  string                   `json:"revision"`
	LoadedAt  Float                    `json:"loadedAt"`
	Status    PluginPageDataItemStatus `json:"status"`
	Error     *string                  `json:"error,omitzero"`
	Calls     Float                    `json:"calls"`
	Changed   Float                    `json:"changed"`
	Crashed   Float                    `json:"crashed"`
	TimedOut  Float                    `json:"timedOut"`
	Refused   Float                    `json:"refused"`
	LastError *string                  `json:"lastError,omitzero"`
}

func (v PluginPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *PluginPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type PluginPage struct {
	Data   []PluginPageDataItem `json:"data"`
	Cursor PageCursor           `json:"cursor"`
}

func (v PluginPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *PluginPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type PluginsNotActiveEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Plugins  []string       `json:"plugins"`
}

func (v PluginsNotActiveEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *PluginsNotActiveEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchiveReasonLiveSessions struct {
	SessionIds []string `json:"sessionIds"`
}

func (v ProjectArchiveReasonLiveSessions) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchiveReasonLiveSessions) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchiveReasonSessionArchiveFailed struct {
	SessionId string `json:"sessionId"`
}

func (v ProjectArchiveReasonSessionArchiveFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchiveReasonSessionArchiveFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchiveReason struct {
	LiveSessions         *ProjectArchiveReasonLiveSessions
	SessionArchiveFailed *ProjectArchiveReasonSessionArchiveFailed
}

func (v ProjectArchiveReason) MarshalJSON() ([]byte, error) {
	switch {
	case v.LiveSessions != nil:
		return marshalTagged("type", "live_sessions", v.LiveSessions)
	case v.SessionArchiveFailed != nil:
		return marshalTagged("type", "session_archive_failed", v.SessionArchiveFailed)
	}
	return nil, emptyEnum("ProjectArchiveReason")
}

func (v ProjectArchiveReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "ProjectArchiveReason", tag: "type", variants: []string{"live_sessions", "session_archive_failed"}}
}

func (v *ProjectArchiveReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchiveRefusedEncoded struct {
	Tag      string                `json:"_tag"`
	Message  string                `json:"message"`
	Action   *string               `json:"action,omitzero"`
	ActionBy *ErrorActionBy        `json:"actionBy,omitzero"`
	Reason   *ProjectArchiveReason `json:"reason,omitzero"`
}

func (v ProjectArchiveRefusedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchiveRefusedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCloneFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v ProjectCloneFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCloneFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCreateFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v ProjectCreateFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCreateFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectMoveRefusedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v ProjectMoveRefusedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectMoveRefusedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	ProjectId *string        `json:"projectId,omitzero"`
	Directory *string        `json:"directory,omitzero"`
}

func (v ProjectNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectPageDataItem struct {
	ProjectId  string `json:"projectId"`
	Directory  string `json:"directory"`
	ArchivedAt *Float `json:"archivedAt" vibest:"nullable"`
}

func (v ProjectPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectPage struct {
	Data   []ProjectPageDataItem `json:"data"`
	Cursor PageCursor            `json:"cursor"`
}

func (v ProjectPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectSearchPage struct {
	Data   []string   `json:"data"`
	Cursor PageCursor `json:"cursor"`
}

func (v ProjectSearchPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectSearchPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type PromptBase64 = string

type PromptTooLargeEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Bytes    Float          `json:"bytes"`
}

func (v PromptTooLargeEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *PromptTooLargeEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProtocolRejectedEncoded struct {
	Tag            string         `json:"_tag"`
	Message        string         `json:"message"`
	Action         string         `json:"action"`
	ActionBy       *ErrorActionBy `json:"actionBy,omitzero"`
	Protocol       Float          `json:"protocol"`
	Version        string         `json:"version"`
	Method         string         `json:"method"`
	CallerProtocol *string        `json:"callerProtocol" vibest:"nullable"`
}

func (v ProtocolRejectedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProtocolRejectedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProviderID = string

type ProviderRequestFailedEncodedReason string

const ProviderRequestFailedEncodedReasonAuthentication ProviderRequestFailedEncodedReason = "authentication"
const ProviderRequestFailedEncodedReasonRateLimit ProviderRequestFailedEncodedReason = "rate_limit"
const ProviderRequestFailedEncodedReasonContentFilter ProviderRequestFailedEncodedReason = "content_filter"
const ProviderRequestFailedEncodedReasonInvalidRequest ProviderRequestFailedEncodedReason = "invalid_request"
const ProviderRequestFailedEncodedReasonOverloaded ProviderRequestFailedEncodedReason = "overloaded"
const ProviderRequestFailedEncodedReasonProvider ProviderRequestFailedEncodedReason = "provider"

func (v ProviderRequestFailedEncodedReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "ProviderRequestFailedEncodedReason", variants: []string{"authentication", "rate_limit", "content_filter", "invalid_request", "overloaded", "provider"}}
}

func (v *ProviderRequestFailedEncodedReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProviderRequestFailedEncoded struct {
	Tag          string                             `json:"_tag"`
	Message      string                             `json:"message"`
	Action       *string                            `json:"action,omitzero"`
	ActionBy     *ErrorActionBy                     `json:"actionBy,omitzero"`
	ProviderId   string                             `json:"providerId"`
	Reason       ProviderRequestFailedEncodedReason `json:"reason"`
	Status       *int64                             `json:"status,omitzero"`
	RetryAfterMs *int64                             `json:"retryAfterMs,omitzero"`
}

func (v ProviderRequestFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProviderRequestFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RequestCountPageDataItem struct {
	Method string `json:"method"`
	Route  string `json:"route"`
	Status Float  `json:"status"`
	Count  Float  `json:"count"`
}

func (v RequestCountPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RequestCountPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RequestCountPage struct {
	Data   []RequestCountPageDataItem `json:"data"`
	Cursor PageCursor                 `json:"cursor"`
}

func (v RequestCountPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RequestCountPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeDoctorPageDataItemChecksItem struct {
	Ok      bool    `json:"ok"`
	Subject *string `json:"subject,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v RuntimeDoctorPageDataItemChecksItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeDoctorPageDataItemChecksItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeDoctorPageDataItem struct {
	Runtime string                                `json:"runtime"`
	Status  string                                `json:"status"`
	Reason  *string                               `json:"reason,omitzero"`
	Name    string                                `json:"name"`
	Checks  []RuntimeDoctorPageDataItemChecksItem `json:"checks"`
}

func (v RuntimeDoctorPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeDoctorPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeDoctorPage struct {
	Data   []RuntimeDoctorPageDataItem `json:"data"`
	Cursor PageCursor                  `json:"cursor"`
}

func (v RuntimeDoctorPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeDoctorPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeIncompatibleEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v RuntimeIncompatibleEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeIncompatibleEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeUnreachableEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v RuntimeUnreachableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeUnreachableEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretInfo struct {
	Name        string  `json:"name"`
	Description *string `json:"description,omitzero"`
	UpdatedAt   *Float  `json:"updatedAt,omitzero"`
}

func (v SecretInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretName = string

type SecretNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Secret   string         `json:"secret"`
}

func (v SecretNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretPage struct {
	Data   []SecretInfo `json:"data"`
	Cursor PageCursor   `json:"cursor"`
}

func (v SecretPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerBusyEncodedBlockersItem struct {
	Id     string `json:"id"`
	Reason string `json:"reason"`
}

func (v ServerBusyEncodedBlockersItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerBusyEncodedBlockersItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerBusyEncoded struct {
	Tag      string                          `json:"_tag"`
	Message  *string                         `json:"message,omitzero"`
	Action   *string                         `json:"action,omitzero"`
	ActionBy *ErrorActionBy                  `json:"actionBy,omitzero"`
	Blockers []ServerBusyEncodedBlockersItem `json:"blockers"`
}

func (v ServerBusyEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerBusyEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerStoppingEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Method   string         `json:"method"`
}

func (v ServerStoppingEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerStoppingEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServiceUnavailableEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Service  *string        `json:"service,omitzero"`
}

func (v ServiceUnavailableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServiceUnavailableEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionBusyEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v SessionBusyEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionBusyEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLaunchFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v SessionLaunchFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLaunchFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLogDataItemDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v SessionLogDataItemDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLogDataItemDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLogDataItem struct {
	EventId   string                    `json:"eventId"`
	Type      string                    `json:"type"`
	CreatedAt int64                     `json:"createdAt"`
	Durable   SessionLogDataItemDurable `json:"durable"`
	Data      json.RawMessage           `json:"data"`
}

func (v SessionLogDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLogDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLog struct {
	Data   []SessionLogDataItem `json:"data"`
	Cursor PageCursor           `json:"cursor"`
}

func (v SessionLog) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLog) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v SessionNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemStatus string

const SessionPageDataItemStatusIdle SessionPageDataItemStatus = "idle"
const SessionPageDataItemStatusWorking SessionPageDataItemStatus = "working"
const SessionPageDataItemStatusBlocked SessionPageDataItemStatus = "blocked"
const SessionPageDataItemStatusDone SessionPageDataItemStatus = "done"
const SessionPageDataItemStatusUnknown SessionPageDataItemStatus = "unknown"

func (v SessionPageDataItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionPageDataItemStatus", variants: []string{"idle", "working", "blocked", "done", "unknown"}}
}

func (v *SessionPageDataItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemExitReason string

const SessionPageDataItemExitReasonExited SessionPageDataItemExitReason = "exited"
const SessionPageDataItemExitReasonRestart SessionPageDataItemExitReason = "restart"
const SessionPageDataItemExitReasonHandoff SessionPageDataItemExitReason = "handoff"
const SessionPageDataItemExitReasonArchived SessionPageDataItemExitReason = "archived"
const SessionPageDataItemExitReasonLaunchFailed SessionPageDataItemExitReason = "launch_failed"
const SessionPageDataItemExitReasonSuperseded SessionPageDataItemExitReason = "superseded"
const SessionPageDataItemExitReasonStopped SessionPageDataItemExitReason = "stopped"

func (v SessionPageDataItemExitReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionPageDataItemExitReason", variants: []string{"exited", "restart", "handoff", "archived", "launch_failed", "superseded", "stopped"}}
}

func (v *SessionPageDataItemExitReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemTerminal struct {
	Runtime string            `json:"runtime"`
	Machine *string           `json:"machine,omitzero"`
	Target  map[string]string `json:"target"`
}

func (v SessionPageDataItemTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageDataItemTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemGit struct {
	Branch  string  `json:"branch"`
	Pushed  bool    `json:"pushed"`
	Saved   bool    `json:"saved"`
	Why     string  `json:"why"`
	Unknown *string `json:"unknown,omitzero"`
}

func (v SessionPageDataItemGit) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageDataItemGit) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemRoutingTraceItemOutcome string

const SessionPageDataItemRoutingTraceItemOutcomeOk SessionPageDataItemRoutingTraceItemOutcome = "ok"
const SessionPageDataItemRoutingTraceItemOutcomeRefused SessionPageDataItemRoutingTraceItemOutcome = "refused"
const SessionPageDataItemRoutingTraceItemOutcomeCrashed SessionPageDataItemRoutingTraceItemOutcome = "crashed"
const SessionPageDataItemRoutingTraceItemOutcomeTimeout SessionPageDataItemRoutingTraceItemOutcome = "timeout"

func (v SessionPageDataItemRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionPageDataItemRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *SessionPageDataItemRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v SessionPageDataItemRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageDataItemRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemRoutingTraceItem struct {
	Plugin     string                                           `json:"plugin"`
	Hook       string                                           `json:"hook"`
	Outcome    SessionPageDataItemRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                            `json:"durationMs"`
	Changes    []SessionPageDataItemRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                          `json:"reason,omitzero"`
	Error      *string                                          `json:"error,omitzero"`
}

func (v SessionPageDataItemRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageDataItemRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemRouting struct {
	Decisions map[string]string                     `json:"decisions"`
	Trace     []SessionPageDataItemRoutingTraceItem `json:"trace"`
}

func (v SessionPageDataItemRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageDataItemRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemExecutionOutcome string

const SessionPageDataItemExecutionOutcomeSucceeded SessionPageDataItemExecutionOutcome = "succeeded"
const SessionPageDataItemExecutionOutcomeFailed SessionPageDataItemExecutionOutcome = "failed"
const SessionPageDataItemExecutionOutcomeInterrupted SessionPageDataItemExecutionOutcome = "interrupted"
const SessionPageDataItemExecutionOutcomeLost SessionPageDataItemExecutionOutcome = "lost"
const SessionPageDataItemExecutionOutcomeNotStarted SessionPageDataItemExecutionOutcome = "not_started"

func (v SessionPageDataItemExecutionOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionPageDataItemExecutionOutcome", variants: []string{"succeeded", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionPageDataItemExecutionOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItemExecution struct {
	ExecutionId Float                                `json:"executionId"`
	Outcome     *SessionPageDataItemExecutionOutcome `json:"outcome" vibest:"nullable"`
	Summary     string                               `json:"summary"`
	EndedAt     *Float                               `json:"endedAt" vibest:"nullable"`
}

func (v SessionPageDataItemExecution) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageDataItemExecution) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageDataItem struct {
	SessionId      string                         `json:"sessionId"`
	Title          string                         `json:"title"`
	Agent          string                         `json:"agent"`
	Issues         []string                       `json:"issues"`
	Harness        string                         `json:"harness"`
	Provider       *string                        `json:"provider" vibest:"nullable"`
	Model          *string                        `json:"model" vibest:"nullable"`
	Status         SessionPageDataItemStatus      `json:"status"`
	StartedAt      *Float                         `json:"startedAt" vibest:"nullable"`
	ExitedAt       *Float                         `json:"exitedAt" vibest:"nullable"`
	ExitReason     *SessionPageDataItemExitReason `json:"exitReason" vibest:"nullable"`
	Waiting        bool                           `json:"waiting"`
	ArchivedAt     *Float                         `json:"archivedAt" vibest:"nullable"`
	ProjectId      string                         `json:"projectId"`
	Runtime        string                         `json:"runtime"`
	Terminal       *SessionPageDataItemTerminal   `json:"terminal" vibest:"nullable"`
	Worktree       string                         `json:"worktree"`
	RepositoryRoot *string                        `json:"repositoryRoot" vibest:"nullable"`
	Git            *SessionPageDataItemGit        `json:"git" vibest:"nullable"`
	Routing        *SessionPageDataItemRouting    `json:"routing,omitzero"`
	CreatedAt      Float                          `json:"createdAt"`
	LastActiveAt   Float                          `json:"lastActiveAt"`
	Task           *string                        `json:"task" vibest:"nullable"`
	Execution      *SessionPageDataItemExecution  `json:"execution" vibest:"nullable"`
	Machine        *string                        `json:"machine,omitzero"`
	View           *string                        `json:"view,omitzero"`
}

func (v SessionPageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageMachinesItemStatus string

const SessionPageMachinesItemStatusConnecting SessionPageMachinesItemStatus = "connecting"
const SessionPageMachinesItemStatusConnected SessionPageMachinesItemStatus = "connected"
const SessionPageMachinesItemStatusNeedsLogin SessionPageMachinesItemStatus = "needs_login"
const SessionPageMachinesItemStatusNeedsUpdate SessionPageMachinesItemStatus = "needs_update"
const SessionPageMachinesItemStatusUnreachable SessionPageMachinesItemStatus = "unreachable"

func (v SessionPageMachinesItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionPageMachinesItemStatus", variants: []string{"connecting", "connected", "needs_login", "needs_update", "unreachable"}}
}

func (v *SessionPageMachinesItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageMachinesItemKind string

const SessionPageMachinesItemKindServer SessionPageMachinesItemKind = "server"
const SessionPageMachinesItemKindCloud SessionPageMachinesItemKind = "cloud"
const SessionPageMachinesItemKindLinux SessionPageMachinesItemKind = "linux"
const SessionPageMachinesItemKindDesktop SessionPageMachinesItemKind = "desktop"
const SessionPageMachinesItemKindLaptop SessionPageMachinesItemKind = "laptop"
const SessionPageMachinesItemKindMacMini SessionPageMachinesItemKind = "mac-mini"
const SessionPageMachinesItemKindMacStudio SessionPageMachinesItemKind = "mac-studio"

func (v SessionPageMachinesItemKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionPageMachinesItemKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *SessionPageMachinesItemKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPageMachinesItem struct {
	Name            string                        `json:"name"`
	Status          SessionPageMachinesItemStatus `json:"status"`
	StatusChangedAt Float                         `json:"statusChangedAt"`
	Why             *string                       `json:"why,omitzero"`
	Kind            *SessionPageMachinesItemKind  `json:"kind,omitzero"`
}

func (v SessionPageMachinesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPageMachinesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPage struct {
	Data     []SessionPageDataItem     `json:"data"`
	Cursor   PageCursor                `json:"cursor"`
	Machines []SessionPageMachinesItem `json:"machines"`
}

func (v SessionPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRefusedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Plugin   string         `json:"plugin"`
	Reason   string         `json:"reason"`
}

func (v SessionRefusedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRefusedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UnknownEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Ref      *string        `json:"ref,omitzero"`
}

func (v UnknownEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *UnknownEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UnsupportedMediaTypeEncoded struct {
	Tag         string         `json:"_tag"`
	Message     *string        `json:"message,omitzero"`
	Action      *string        `json:"action,omitzero"`
	ActionBy    *ErrorActionBy `json:"actionBy,omitzero"`
	ContentType string         `json:"contentType"`
}

func (v UnsupportedMediaTypeEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *UnsupportedMediaTypeEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UsagePageDataItemAccountType string

const UsagePageDataItemAccountTypeSubscription UsagePageDataItemAccountType = "subscription"
const UsagePageDataItemAccountTypeApiKey UsagePageDataItemAccountType = "api_key"
const UsagePageDataItemAccountTypeNone UsagePageDataItemAccountType = "none"

func (v UsagePageDataItemAccountType) serdeEnum() serdeEnum {
	return serdeEnum{name: "UsagePageDataItemAccountType", variants: []string{"subscription", "api_key", "none"}}
}

func (v *UsagePageDataItemAccountType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UsagePageDataItemAccount struct {
	Type     UsagePageDataItemAccountType `json:"type"`
	Plan     *string                      `json:"plan,omitzero"`
	Provider *string                      `json:"provider,omitzero"`
}

func (v UsagePageDataItemAccount) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *UsagePageDataItemAccount) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UsagePageDataItemLimitsItemStatus string

const UsagePageDataItemLimitsItemStatusAvailable UsagePageDataItemLimitsItemStatus = "available"
const UsagePageDataItemLimitsItemStatusLimited UsagePageDataItemLimitsItemStatus = "limited"

func (v UsagePageDataItemLimitsItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "UsagePageDataItemLimitsItemStatus", variants: []string{"available", "limited"}}
}

func (v *UsagePageDataItemLimitsItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UsagePageDataItemLimitsItem struct {
	Window  string                            `json:"window"`
	Percent Float                             `json:"percent"`
	Status  UsagePageDataItemLimitsItemStatus `json:"status"`
	ResetAt *Float                            `json:"resetAt" vibest:"nullable"`
}

func (v UsagePageDataItemLimitsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *UsagePageDataItemLimitsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UsagePageDataItem struct {
	Harness   string                        `json:"harness"`
	Provider  string                        `json:"provider"`
	Machine   string                        `json:"machine"`
	Account   UsagePageDataItemAccount      `json:"account"`
	Limits    []UsagePageDataItemLimitsItem `json:"limits"`
	UpdatedAt Float                         `json:"updatedAt"`
	Error     *string                       `json:"error,omitzero"`
}

func (v UsagePageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *UsagePageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UsagePage struct {
	Data   []UsagePageDataItem `json:"data"`
	Cursor PageCursor          `json:"cursor"`
}

func (v UsagePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *UsagePage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WorktreePageDataItemWorktreesItemRepositoriesItemStatus string

const WorktreePageDataItemWorktreesItemRepositoriesItemStatusClean WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "clean"
const WorktreePageDataItemWorktreesItemRepositoriesItemStatusDirty WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "dirty"
const WorktreePageDataItemWorktreesItemRepositoriesItemStatusUnsaved WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "unsaved"
const WorktreePageDataItemWorktreesItemRepositoriesItemStatusUnknown WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "unknown"

func (v WorktreePageDataItemWorktreesItemRepositoriesItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "WorktreePageDataItemWorktreesItemRepositoriesItemStatus", variants: []string{"clean", "dirty", "unsaved", "unknown"}}
}

func (v *WorktreePageDataItemWorktreesItemRepositoriesItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WorktreePageDataItemWorktreesItemRepositoriesItem struct {
	Folder  string                                                  `json:"folder"`
	Branch  *string                                                 `json:"branch,omitzero"`
	Commit  *string                                                 `json:"commit,omitzero"`
	Status  WorktreePageDataItemWorktreesItemRepositoriesItemStatus `json:"status"`
	Changed *Float                                                  `json:"changed,omitzero"`
}

func (v WorktreePageDataItemWorktreesItemRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WorktreePageDataItemWorktreesItemRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WorktreePageDataItemWorktreesItemSessionsItemStatus string

const WorktreePageDataItemWorktreesItemSessionsItemStatusLive WorktreePageDataItemWorktreesItemSessionsItemStatus = "live"
const WorktreePageDataItemWorktreesItemSessionsItemStatusArchived WorktreePageDataItemWorktreesItemSessionsItemStatus = "archived"

func (v WorktreePageDataItemWorktreesItemSessionsItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "WorktreePageDataItemWorktreesItemSessionsItemStatus", variants: []string{"live", "archived"}}
}

func (v *WorktreePageDataItemWorktreesItemSessionsItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WorktreePageDataItemWorktreesItemSessionsItem struct {
	SessionId string                                              `json:"sessionId"`
	Title     string                                              `json:"title"`
	Status    WorktreePageDataItemWorktreesItemSessionsItemStatus `json:"status"`
}

func (v WorktreePageDataItemWorktreesItemSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WorktreePageDataItemWorktreesItemSessionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WorktreePageDataItemWorktreesItem struct {
	Path         string                                              `json:"path"`
	Repositories []WorktreePageDataItemWorktreesItemRepositoriesItem `json:"repositories"`
	Sessions     []WorktreePageDataItemWorktreesItemSessionsItem     `json:"sessions"`
}

func (v WorktreePageDataItemWorktreesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WorktreePageDataItemWorktreesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WorktreePageDataItem struct {
	ProjectId string                              `json:"projectId"`
	Directory string                              `json:"directory"`
	Worktrees []WorktreePageDataItemWorktreesItem `json:"worktrees"`
}

func (v WorktreePageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WorktreePageDataItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WorktreePage struct {
	Data   []WorktreePageDataItem `json:"data"`
	Cursor PageCursor             `json:"cursor"`
}

func (v WorktreePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WorktreePage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WrongInstanceEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Expected string         `json:"expected"`
	Actual   *string        `json:"actual" vibest:"nullable"`
}

func (v WrongInstanceEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WrongInstanceEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AgentListResponse = AgentPage

type AgentOutdatedResponse = OutdatedAgentPage

type AgentRestartRequest struct {
	SessionIds []string `json:"sessionIds"`
	AfterPid   *Float   `json:"afterPid,omitzero"`
}

func (v AgentRestartRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentRestartRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionListQueryResolved string

const AttentionListQueryResolvedTrue AttentionListQueryResolved = "true"
const AttentionListQueryResolvedFalse AttentionListQueryResolved = "false"

func (v AttentionListQueryResolved) serdeEnum() serdeEnum {
	return serdeEnum{name: "AttentionListQueryResolved", variants: []string{"true", "false"}}
}

func (v *AttentionListQueryResolved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionListQuery struct {
	Resolved *AttentionListQueryResolved `json:"resolved,omitzero"`
	Limit    *string                     `json:"limit,omitzero"`
	Cursor   *string                     `json:"cursor,omitzero"`
}

func (v AttentionListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionListQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionListResponse = AttentionPage

type AttentionOpenRequest = AttentionOpenInput

type AttentionOpenResponse = AttentionInfo

type AttentionResolveRequest = AttentionResolveInput

type AttentionResolveResponse = AttentionResolvePage

type AttentionReplyRequest struct {
	Message string `json:"message"`
}

func (v AttentionReplyRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionReplyRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionReplyResponse = AttentionInfo

type AutomationListQuery struct {
	Status         *AutomationStatus `json:"status,omitzero"`
	ActorSessionId *string           `json:"actorSessionId,omitzero"`
	Limit          *string           `json:"limit,omitzero"`
	Cursor         *string           `json:"cursor,omitzero"`
}

func (v AutomationListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AutomationListQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AutomationListResponse = AutomationPage

type AutomationCreateRequest = AutomationCreateInput

type AutomationCreateResponse = AutomationInfo

type AutomationGetResponse = AutomationInfo

type AutomationUpdateRequest = AutomationUpdateInput

type AutomationUpdateResponse = AutomationInfo

type AutomationPauseResponse = AutomationInfo

type AutomationResumeResponse = AutomationInfo

type AutomationRunNowResponse = AutomationInfo

type CodemodeDeclarationsQuery struct {
	Server *string `json:"server,omitzero"`
}

func (v CodemodeDeclarationsQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodemodeDeclarationsQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodemodeDeclarationsResponse = CodeModeDeclarationsResult

type CodemodeExecuteRequest = CodeModeExecuteBody

type CodemodeExecuteResponse = CodeModeExecutionResult

type CredentialListResponse = CredentialPage

type DebugHeapDumpRequest struct {
	Path *string `json:"path,omitzero"`
}

func (v DebugHeapDumpRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *DebugHeapDumpRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type DebugHeapDumpResponse struct {
	Path string `json:"path"`
}

func (v DebugHeapDumpResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *DebugHeapDumpResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataMachineKind string

const EventSubscribeEventServerConnectedDataMachineKindServer EventSubscribeEventServerConnectedDataMachineKind = "server"
const EventSubscribeEventServerConnectedDataMachineKindCloud EventSubscribeEventServerConnectedDataMachineKind = "cloud"
const EventSubscribeEventServerConnectedDataMachineKindLinux EventSubscribeEventServerConnectedDataMachineKind = "linux"
const EventSubscribeEventServerConnectedDataMachineKindDesktop EventSubscribeEventServerConnectedDataMachineKind = "desktop"
const EventSubscribeEventServerConnectedDataMachineKindLaptop EventSubscribeEventServerConnectedDataMachineKind = "laptop"
const EventSubscribeEventServerConnectedDataMachineKindMacMini EventSubscribeEventServerConnectedDataMachineKind = "mac-mini"
const EventSubscribeEventServerConnectedDataMachineKindMacStudio EventSubscribeEventServerConnectedDataMachineKind = "mac-studio"

func (v EventSubscribeEventServerConnectedDataMachineKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataMachineKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *EventSubscribeEventServerConnectedDataMachineKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataProjectsItemStatus string

const EventSubscribeEventServerConnectedDataProjectsItemStatusBlocked EventSubscribeEventServerConnectedDataProjectsItemStatus = "blocked"
const EventSubscribeEventServerConnectedDataProjectsItemStatusDone EventSubscribeEventServerConnectedDataProjectsItemStatus = "done"
const EventSubscribeEventServerConnectedDataProjectsItemStatusWorking EventSubscribeEventServerConnectedDataProjectsItemStatus = "working"
const EventSubscribeEventServerConnectedDataProjectsItemStatusIdle EventSubscribeEventServerConnectedDataProjectsItemStatus = "idle"

func (v EventSubscribeEventServerConnectedDataProjectsItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataProjectsItemStatus", variants: []string{"blocked", "done", "working", "idle"}}
}

func (v *EventSubscribeEventServerConnectedDataProjectsItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataProjectsItemRepositoriesItem struct {
	Path     string  `json:"path"`
	Identity *string `json:"identity" vibest:"nullable"`
}

func (v EventSubscribeEventServerConnectedDataProjectsItemRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataProjectsItemRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataProjectsItem struct {
	ProjectId          string                                                               `json:"projectId"`
	Directory          *string                                                              `json:"directory" vibest:"nullable"`
	Status             EventSubscribeEventServerConnectedDataProjectsItemStatus             `json:"status"`
	Repositories       []EventSubscribeEventServerConnectedDataProjectsItemRepositoriesItem `json:"repositories"`
	OpenAttentionCount Float                                                                `json:"openAttentionCount"`
	Machine            *string                                                              `json:"machine,omitzero"`
}

func (v EventSubscribeEventServerConnectedDataProjectsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataProjectsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemStatus string

const EventSubscribeEventServerConnectedDataSessionsItemStatusIdle EventSubscribeEventServerConnectedDataSessionsItemStatus = "idle"
const EventSubscribeEventServerConnectedDataSessionsItemStatusWorking EventSubscribeEventServerConnectedDataSessionsItemStatus = "working"
const EventSubscribeEventServerConnectedDataSessionsItemStatusBlocked EventSubscribeEventServerConnectedDataSessionsItemStatus = "blocked"
const EventSubscribeEventServerConnectedDataSessionsItemStatusDone EventSubscribeEventServerConnectedDataSessionsItemStatus = "done"
const EventSubscribeEventServerConnectedDataSessionsItemStatusUnknown EventSubscribeEventServerConnectedDataSessionsItemStatus = "unknown"

func (v EventSubscribeEventServerConnectedDataSessionsItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataSessionsItemStatus", variants: []string{"idle", "working", "blocked", "done", "unknown"}}
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemExitReason string

const EventSubscribeEventServerConnectedDataSessionsItemExitReasonExited EventSubscribeEventServerConnectedDataSessionsItemExitReason = "exited"
const EventSubscribeEventServerConnectedDataSessionsItemExitReasonRestart EventSubscribeEventServerConnectedDataSessionsItemExitReason = "restart"
const EventSubscribeEventServerConnectedDataSessionsItemExitReasonHandoff EventSubscribeEventServerConnectedDataSessionsItemExitReason = "handoff"
const EventSubscribeEventServerConnectedDataSessionsItemExitReasonArchived EventSubscribeEventServerConnectedDataSessionsItemExitReason = "archived"
const EventSubscribeEventServerConnectedDataSessionsItemExitReasonLaunchFailed EventSubscribeEventServerConnectedDataSessionsItemExitReason = "launch_failed"
const EventSubscribeEventServerConnectedDataSessionsItemExitReasonSuperseded EventSubscribeEventServerConnectedDataSessionsItemExitReason = "superseded"
const EventSubscribeEventServerConnectedDataSessionsItemExitReasonStopped EventSubscribeEventServerConnectedDataSessionsItemExitReason = "stopped"

func (v EventSubscribeEventServerConnectedDataSessionsItemExitReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataSessionsItemExitReason", variants: []string{"exited", "restart", "handoff", "archived", "launch_failed", "superseded", "stopped"}}
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemExitReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemTerminal struct {
	Runtime string            `json:"runtime"`
	Machine *string           `json:"machine,omitzero"`
	Target  map[string]string `json:"target"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItemTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemGit struct {
	Branch  string  `json:"branch"`
	Pushed  bool    `json:"pushed"`
	Saved   bool    `json:"saved"`
	Why     string  `json:"why"`
	Unknown *string `json:"unknown,omitzero"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItemGit) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemGit) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome string

const EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcomeOk EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome = "ok"
const EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcomeRefused EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome = "refused"
const EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcomeCrashed EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome = "crashed"
const EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcomeTimeout EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome = "timeout"

func (v EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItem struct {
	Plugin     string                                                                          `json:"plugin"`
	Hook       string                                                                          `json:"hook"`
	Outcome    EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                                                           `json:"durationMs"`
	Changes    []EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                                                         `json:"reason,omitzero"`
	Error      *string                                                                         `json:"error,omitzero"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemRouting struct {
	Decisions map[string]string                                                    `json:"decisions"`
	Trace     []EventSubscribeEventServerConnectedDataSessionsItemRoutingTraceItem `json:"trace"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItemRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome string

const EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcomeSucceeded EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome = "succeeded"
const EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcomeFailed EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome = "failed"
const EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcomeInterrupted EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome = "interrupted"
const EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcomeLost EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome = "lost"
const EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcomeNotStarted EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome = "not_started"

func (v EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome", variants: []string{"succeeded", "failed", "interrupted", "lost", "not_started"}}
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemExecution struct {
	ExecutionId Float                                                               `json:"executionId"`
	Outcome     *EventSubscribeEventServerConnectedDataSessionsItemExecutionOutcome `json:"outcome" vibest:"nullable"`
	Summary     string                                                              `json:"summary"`
	EndedAt     *Float                                                              `json:"endedAt" vibest:"nullable"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItemExecution) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemExecution) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItemToItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItemToItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItemToItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataSessionsItem struct {
	SessionId       string                                                        `json:"sessionId"`
	Title           string                                                        `json:"title"`
	Agent           string                                                        `json:"agent"`
	Issues          []string                                                      `json:"issues"`
	Harness         string                                                        `json:"harness"`
	Provider        *string                                                       `json:"provider" vibest:"nullable"`
	Model           *string                                                       `json:"model" vibest:"nullable"`
	Status          EventSubscribeEventServerConnectedDataSessionsItemStatus      `json:"status"`
	StartedAt       *Float                                                        `json:"startedAt" vibest:"nullable"`
	ExitedAt        *Float                                                        `json:"exitedAt" vibest:"nullable"`
	ExitReason      *EventSubscribeEventServerConnectedDataSessionsItemExitReason `json:"exitReason" vibest:"nullable"`
	Waiting         bool                                                          `json:"waiting"`
	ArchivedAt      *Float                                                        `json:"archivedAt" vibest:"nullable"`
	ProjectId       string                                                        `json:"projectId"`
	Runtime         string                                                        `json:"runtime"`
	Terminal        *EventSubscribeEventServerConnectedDataSessionsItemTerminal   `json:"terminal" vibest:"nullable"`
	Worktree        string                                                        `json:"worktree"`
	RepositoryRoot  *string                                                       `json:"repositoryRoot" vibest:"nullable"`
	Git             *EventSubscribeEventServerConnectedDataSessionsItemGit        `json:"git" vibest:"nullable"`
	Routing         *EventSubscribeEventServerConnectedDataSessionsItemRouting    `json:"routing,omitzero"`
	CreatedAt       Float                                                         `json:"createdAt"`
	LastActiveAt    Float                                                         `json:"lastActiveAt"`
	Task            *string                                                       `json:"task" vibest:"nullable"`
	Execution       *EventSubscribeEventServerConnectedDataSessionsItemExecution  `json:"execution" vibest:"nullable"`
	Machine         *string                                                       `json:"machine,omitzero"`
	View            *string                                                       `json:"view,omitzero"`
	ParentSessionId *string                                                       `json:"parentSessionId" vibest:"nullable"`
	FinishedTurns   *Float                                                        `json:"finishedTurns" vibest:"nullable"`
	To              []EventSubscribeEventServerConnectedDataSessionsItemToItem    `json:"to"`
}

func (v EventSubscribeEventServerConnectedDataSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataSessionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataMachinesItemStatus string

const EventSubscribeEventServerConnectedDataMachinesItemStatusConnecting EventSubscribeEventServerConnectedDataMachinesItemStatus = "connecting"
const EventSubscribeEventServerConnectedDataMachinesItemStatusConnected EventSubscribeEventServerConnectedDataMachinesItemStatus = "connected"
const EventSubscribeEventServerConnectedDataMachinesItemStatusNeedsLogin EventSubscribeEventServerConnectedDataMachinesItemStatus = "needs_login"
const EventSubscribeEventServerConnectedDataMachinesItemStatusNeedsUpdate EventSubscribeEventServerConnectedDataMachinesItemStatus = "needs_update"
const EventSubscribeEventServerConnectedDataMachinesItemStatusUnreachable EventSubscribeEventServerConnectedDataMachinesItemStatus = "unreachable"

func (v EventSubscribeEventServerConnectedDataMachinesItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataMachinesItemStatus", variants: []string{"connecting", "connected", "needs_login", "needs_update", "unreachable"}}
}

func (v *EventSubscribeEventServerConnectedDataMachinesItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataMachinesItemKind string

const EventSubscribeEventServerConnectedDataMachinesItemKindServer EventSubscribeEventServerConnectedDataMachinesItemKind = "server"
const EventSubscribeEventServerConnectedDataMachinesItemKindCloud EventSubscribeEventServerConnectedDataMachinesItemKind = "cloud"
const EventSubscribeEventServerConnectedDataMachinesItemKindLinux EventSubscribeEventServerConnectedDataMachinesItemKind = "linux"
const EventSubscribeEventServerConnectedDataMachinesItemKindDesktop EventSubscribeEventServerConnectedDataMachinesItemKind = "desktop"
const EventSubscribeEventServerConnectedDataMachinesItemKindLaptop EventSubscribeEventServerConnectedDataMachinesItemKind = "laptop"
const EventSubscribeEventServerConnectedDataMachinesItemKindMacMini EventSubscribeEventServerConnectedDataMachinesItemKind = "mac-mini"
const EventSubscribeEventServerConnectedDataMachinesItemKindMacStudio EventSubscribeEventServerConnectedDataMachinesItemKind = "mac-studio"

func (v EventSubscribeEventServerConnectedDataMachinesItemKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventServerConnectedDataMachinesItemKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *EventSubscribeEventServerConnectedDataMachinesItemKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedDataMachinesItem struct {
	Name            string                                                   `json:"name"`
	Status          EventSubscribeEventServerConnectedDataMachinesItemStatus `json:"status"`
	StatusChangedAt Float                                                    `json:"statusChangedAt"`
	Why             *string                                                  `json:"why,omitzero"`
	Kind            *EventSubscribeEventServerConnectedDataMachinesItemKind  `json:"kind,omitzero"`
}

func (v EventSubscribeEventServerConnectedDataMachinesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedDataMachinesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedData struct {
	MachineKind *EventSubscribeEventServerConnectedDataMachineKind   `json:"machineKind,omitzero"`
	Projects    []EventSubscribeEventServerConnectedDataProjectsItem `json:"projects"`
	Sessions    []EventSubscribeEventServerConnectedDataSessionsItem `json:"sessions"`
	Machines    []EventSubscribeEventServerConnectedDataMachinesItem `json:"machines"`
	Harnesses   []HarnessInfo                                        `json:"harnesses"`
}

func (v EventSubscribeEventServerConnectedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUpdatedDataProjectStatus string

const EventSubscribeEventProjectUpdatedDataProjectStatusBlocked EventSubscribeEventProjectUpdatedDataProjectStatus = "blocked"
const EventSubscribeEventProjectUpdatedDataProjectStatusDone EventSubscribeEventProjectUpdatedDataProjectStatus = "done"
const EventSubscribeEventProjectUpdatedDataProjectStatusWorking EventSubscribeEventProjectUpdatedDataProjectStatus = "working"
const EventSubscribeEventProjectUpdatedDataProjectStatusIdle EventSubscribeEventProjectUpdatedDataProjectStatus = "idle"

func (v EventSubscribeEventProjectUpdatedDataProjectStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventProjectUpdatedDataProjectStatus", variants: []string{"blocked", "done", "working", "idle"}}
}

func (v *EventSubscribeEventProjectUpdatedDataProjectStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUpdatedDataProjectRepositoriesItem struct {
	Path     string  `json:"path"`
	Identity *string `json:"identity" vibest:"nullable"`
}

func (v EventSubscribeEventProjectUpdatedDataProjectRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUpdatedDataProjectRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUpdatedDataProject struct {
	ProjectId          string                                                         `json:"projectId"`
	Directory          *string                                                        `json:"directory" vibest:"nullable"`
	Status             EventSubscribeEventProjectUpdatedDataProjectStatus             `json:"status"`
	Repositories       []EventSubscribeEventProjectUpdatedDataProjectRepositoriesItem `json:"repositories"`
	OpenAttentionCount Float                                                          `json:"openAttentionCount"`
	Machine            *string                                                        `json:"machine,omitzero"`
}

func (v EventSubscribeEventProjectUpdatedDataProject) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUpdatedDataProject) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUpdatedData struct {
	Project EventSubscribeEventProjectUpdatedDataProject `json:"project"`
}

func (v EventSubscribeEventProjectUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRemovedData struct {
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventProjectRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRemovedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionStatus string

const EventSubscribeEventSessionUpdatedDataSessionStatusIdle EventSubscribeEventSessionUpdatedDataSessionStatus = "idle"
const EventSubscribeEventSessionUpdatedDataSessionStatusWorking EventSubscribeEventSessionUpdatedDataSessionStatus = "working"
const EventSubscribeEventSessionUpdatedDataSessionStatusBlocked EventSubscribeEventSessionUpdatedDataSessionStatus = "blocked"
const EventSubscribeEventSessionUpdatedDataSessionStatusDone EventSubscribeEventSessionUpdatedDataSessionStatus = "done"
const EventSubscribeEventSessionUpdatedDataSessionStatusUnknown EventSubscribeEventSessionUpdatedDataSessionStatus = "unknown"

func (v EventSubscribeEventSessionUpdatedDataSessionStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionUpdatedDataSessionStatus", variants: []string{"idle", "working", "blocked", "done", "unknown"}}
}

func (v *EventSubscribeEventSessionUpdatedDataSessionStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionExitReason string

const EventSubscribeEventSessionUpdatedDataSessionExitReasonExited EventSubscribeEventSessionUpdatedDataSessionExitReason = "exited"
const EventSubscribeEventSessionUpdatedDataSessionExitReasonRestart EventSubscribeEventSessionUpdatedDataSessionExitReason = "restart"
const EventSubscribeEventSessionUpdatedDataSessionExitReasonHandoff EventSubscribeEventSessionUpdatedDataSessionExitReason = "handoff"
const EventSubscribeEventSessionUpdatedDataSessionExitReasonArchived EventSubscribeEventSessionUpdatedDataSessionExitReason = "archived"
const EventSubscribeEventSessionUpdatedDataSessionExitReasonLaunchFailed EventSubscribeEventSessionUpdatedDataSessionExitReason = "launch_failed"
const EventSubscribeEventSessionUpdatedDataSessionExitReasonSuperseded EventSubscribeEventSessionUpdatedDataSessionExitReason = "superseded"
const EventSubscribeEventSessionUpdatedDataSessionExitReasonStopped EventSubscribeEventSessionUpdatedDataSessionExitReason = "stopped"

func (v EventSubscribeEventSessionUpdatedDataSessionExitReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionUpdatedDataSessionExitReason", variants: []string{"exited", "restart", "handoff", "archived", "launch_failed", "superseded", "stopped"}}
}

func (v *EventSubscribeEventSessionUpdatedDataSessionExitReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionTerminal struct {
	Runtime string            `json:"runtime"`
	Machine *string           `json:"machine,omitzero"`
	Target  map[string]string `json:"target"`
}

func (v EventSubscribeEventSessionUpdatedDataSessionTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSessionTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionGit struct {
	Branch  string  `json:"branch"`
	Pushed  bool    `json:"pushed"`
	Saved   bool    `json:"saved"`
	Why     string  `json:"why"`
	Unknown *string `json:"unknown,omitzero"`
}

func (v EventSubscribeEventSessionUpdatedDataSessionGit) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSessionGit) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome string

const EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcomeOk EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome = "ok"
const EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcomeRefused EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome = "refused"
const EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcomeCrashed EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome = "crashed"
const EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcomeTimeout EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome = "timeout"

func (v EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItem struct {
	Plugin     string                                                                    `json:"plugin"`
	Hook       string                                                                    `json:"hook"`
	Outcome    EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                                                     `json:"durationMs"`
	Changes    []EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                                                   `json:"reason,omitzero"`
	Error      *string                                                                   `json:"error,omitzero"`
}

func (v EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionRouting struct {
	Decisions map[string]string                                              `json:"decisions"`
	Trace     []EventSubscribeEventSessionUpdatedDataSessionRoutingTraceItem `json:"trace"`
}

func (v EventSubscribeEventSessionUpdatedDataSessionRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSessionRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome string

const EventSubscribeEventSessionUpdatedDataSessionExecutionOutcomeSucceeded EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome = "succeeded"
const EventSubscribeEventSessionUpdatedDataSessionExecutionOutcomeFailed EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome = "failed"
const EventSubscribeEventSessionUpdatedDataSessionExecutionOutcomeInterrupted EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome = "interrupted"
const EventSubscribeEventSessionUpdatedDataSessionExecutionOutcomeLost EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome = "lost"
const EventSubscribeEventSessionUpdatedDataSessionExecutionOutcomeNotStarted EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome = "not_started"

func (v EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome", variants: []string{"succeeded", "failed", "interrupted", "lost", "not_started"}}
}

func (v *EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionExecution struct {
	ExecutionId Float                                                         `json:"executionId"`
	Outcome     *EventSubscribeEventSessionUpdatedDataSessionExecutionOutcome `json:"outcome" vibest:"nullable"`
	Summary     string                                                        `json:"summary"`
	EndedAt     *Float                                                        `json:"endedAt" vibest:"nullable"`
}

func (v EventSubscribeEventSessionUpdatedDataSessionExecution) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSessionExecution) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSessionToItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventSessionUpdatedDataSessionToItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSessionToItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedDataSession struct {
	SessionId       string                                                  `json:"sessionId"`
	Title           string                                                  `json:"title"`
	Agent           string                                                  `json:"agent"`
	Issues          []string                                                `json:"issues"`
	Harness         string                                                  `json:"harness"`
	Provider        *string                                                 `json:"provider" vibest:"nullable"`
	Model           *string                                                 `json:"model" vibest:"nullable"`
	Status          EventSubscribeEventSessionUpdatedDataSessionStatus      `json:"status"`
	StartedAt       *Float                                                  `json:"startedAt" vibest:"nullable"`
	ExitedAt        *Float                                                  `json:"exitedAt" vibest:"nullable"`
	ExitReason      *EventSubscribeEventSessionUpdatedDataSessionExitReason `json:"exitReason" vibest:"nullable"`
	Waiting         bool                                                    `json:"waiting"`
	ArchivedAt      *Float                                                  `json:"archivedAt" vibest:"nullable"`
	ProjectId       string                                                  `json:"projectId"`
	Runtime         string                                                  `json:"runtime"`
	Terminal        *EventSubscribeEventSessionUpdatedDataSessionTerminal   `json:"terminal" vibest:"nullable"`
	Worktree        string                                                  `json:"worktree"`
	RepositoryRoot  *string                                                 `json:"repositoryRoot" vibest:"nullable"`
	Git             *EventSubscribeEventSessionUpdatedDataSessionGit        `json:"git" vibest:"nullable"`
	Routing         *EventSubscribeEventSessionUpdatedDataSessionRouting    `json:"routing,omitzero"`
	CreatedAt       Float                                                   `json:"createdAt"`
	LastActiveAt    Float                                                   `json:"lastActiveAt"`
	Task            *string                                                 `json:"task" vibest:"nullable"`
	Execution       *EventSubscribeEventSessionUpdatedDataSessionExecution  `json:"execution" vibest:"nullable"`
	Machine         *string                                                 `json:"machine,omitzero"`
	View            *string                                                 `json:"view,omitzero"`
	ParentSessionId *string                                                 `json:"parentSessionId" vibest:"nullable"`
	FinishedTurns   *Float                                                  `json:"finishedTurns" vibest:"nullable"`
	To              []EventSubscribeEventSessionUpdatedDataSessionToItem    `json:"to"`
}

func (v EventSubscribeEventSessionUpdatedDataSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedDataSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdatedData struct {
	Session EventSubscribeEventSessionUpdatedDataSession `json:"session"`
}

func (v EventSubscribeEventSessionUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRemovedData struct {
	SessionId string `json:"sessionId"`
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventSessionRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRemovedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineUpdatedDataMachineStatus string

const EventSubscribeEventMachineUpdatedDataMachineStatusConnecting EventSubscribeEventMachineUpdatedDataMachineStatus = "connecting"
const EventSubscribeEventMachineUpdatedDataMachineStatusConnected EventSubscribeEventMachineUpdatedDataMachineStatus = "connected"
const EventSubscribeEventMachineUpdatedDataMachineStatusNeedsLogin EventSubscribeEventMachineUpdatedDataMachineStatus = "needs_login"
const EventSubscribeEventMachineUpdatedDataMachineStatusNeedsUpdate EventSubscribeEventMachineUpdatedDataMachineStatus = "needs_update"
const EventSubscribeEventMachineUpdatedDataMachineStatusUnreachable EventSubscribeEventMachineUpdatedDataMachineStatus = "unreachable"

func (v EventSubscribeEventMachineUpdatedDataMachineStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventMachineUpdatedDataMachineStatus", variants: []string{"connecting", "connected", "needs_login", "needs_update", "unreachable"}}
}

func (v *EventSubscribeEventMachineUpdatedDataMachineStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineUpdatedDataMachineKind string

const EventSubscribeEventMachineUpdatedDataMachineKindServer EventSubscribeEventMachineUpdatedDataMachineKind = "server"
const EventSubscribeEventMachineUpdatedDataMachineKindCloud EventSubscribeEventMachineUpdatedDataMachineKind = "cloud"
const EventSubscribeEventMachineUpdatedDataMachineKindLinux EventSubscribeEventMachineUpdatedDataMachineKind = "linux"
const EventSubscribeEventMachineUpdatedDataMachineKindDesktop EventSubscribeEventMachineUpdatedDataMachineKind = "desktop"
const EventSubscribeEventMachineUpdatedDataMachineKindLaptop EventSubscribeEventMachineUpdatedDataMachineKind = "laptop"
const EventSubscribeEventMachineUpdatedDataMachineKindMacMini EventSubscribeEventMachineUpdatedDataMachineKind = "mac-mini"
const EventSubscribeEventMachineUpdatedDataMachineKindMacStudio EventSubscribeEventMachineUpdatedDataMachineKind = "mac-studio"

func (v EventSubscribeEventMachineUpdatedDataMachineKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventMachineUpdatedDataMachineKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *EventSubscribeEventMachineUpdatedDataMachineKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineUpdatedDataMachine struct {
	Name            string                                             `json:"name"`
	Status          EventSubscribeEventMachineUpdatedDataMachineStatus `json:"status"`
	StatusChangedAt Float                                              `json:"statusChangedAt"`
	Why             *string                                            `json:"why,omitzero"`
	Kind            *EventSubscribeEventMachineUpdatedDataMachineKind  `json:"kind,omitzero"`
}

func (v EventSubscribeEventMachineUpdatedDataMachine) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineUpdatedDataMachine) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineUpdatedData struct {
	Machine EventSubscribeEventMachineUpdatedDataMachine `json:"machine"`
}

func (v EventSubscribeEventMachineUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventHarnessUpdatedData struct {
	Harness HarnessInfo `json:"harness"`
}

func (v EventSubscribeEventHarnessUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventHarnessUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventIssueUpdatedData struct {
	Issue IssueInfo `json:"issue"`
}

func (v EventSubscribeEventIssueUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventIssueUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectCreatedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectCreatedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectCreatedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectCreatedDataRepositoriesItem struct {
	Path string  `json:"path"`
	Url  *string `json:"url,omitzero"`
}

func (v EventSubscribeEventProjectCreatedDataRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectCreatedDataRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectCreatedData struct {
	ProjectId    string                                                  `json:"projectId"`
	Directory    *string                                                 `json:"directory,omitzero"`
	Repositories []EventSubscribeEventProjectCreatedDataRepositoriesItem `json:"repositories"`
}

func (v EventSubscribeEventProjectCreatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectCreatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectMovedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectMovedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectMovedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectMovedDataRepositoriesItem struct {
	Path string  `json:"path"`
	Url  *string `json:"url,omitzero"`
}

func (v EventSubscribeEventProjectMovedDataRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectMovedDataRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectMovedData struct {
	ProjectId    string                                                `json:"projectId"`
	From         string                                                `json:"from"`
	To           string                                                `json:"to"`
	Repositories []EventSubscribeEventProjectMovedDataRepositoriesItem `json:"repositories"`
}

func (v EventSubscribeEventProjectMovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectMovedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRepositoriesChangedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectRepositoriesChangedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRepositoriesChangedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRepositoriesChangedDataRepositoriesItem struct {
	Path string  `json:"path"`
	Url  *string `json:"url,omitzero"`
}

func (v EventSubscribeEventProjectRepositoriesChangedDataRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRepositoriesChangedDataRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRepositoriesChangedData struct {
	ProjectId    string                                                              `json:"projectId"`
	Repositories []EventSubscribeEventProjectRepositoriesChangedDataRepositoriesItem `json:"repositories"`
}

func (v EventSubscribeEventProjectRepositoriesChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRepositoriesChangedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectArchivedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectArchivedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectArchivedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectArchivedData struct {
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventProjectArchivedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectArchivedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUnarchivedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectUnarchivedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUnarchivedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUnarchivedData struct {
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventProjectUnarchivedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUnarchivedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreatedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionCreatedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreatedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreatedDataOrigin struct {
	MachineId string  `json:"machineId"`
	ProjectId string  `json:"projectId"`
	SessionId *string `json:"sessionId,omitzero"`
}

func (v EventSubscribeEventSessionCreatedDataOrigin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreatedDataOrigin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome string

const EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcomeOk EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome = "ok"
const EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcomeRefused EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome = "refused"
const EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcomeCrashed EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome = "crashed"
const EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcomeTimeout EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome = "timeout"

func (v EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreatedDataRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v EventSubscribeEventSessionCreatedDataRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreatedDataRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreatedDataRoutingTraceItem struct {
	Plugin     string                                                             `json:"plugin"`
	Hook       string                                                             `json:"hook"`
	Outcome    EventSubscribeEventSessionCreatedDataRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                                              `json:"durationMs"`
	Changes    []EventSubscribeEventSessionCreatedDataRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                                            `json:"reason,omitzero"`
	Error      *string                                                            `json:"error,omitzero"`
}

func (v EventSubscribeEventSessionCreatedDataRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreatedDataRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreatedDataRouting struct {
	Decisions map[string]string                                       `json:"decisions"`
	Trace     []EventSubscribeEventSessionCreatedDataRoutingTraceItem `json:"trace"`
}

func (v EventSubscribeEventSessionCreatedDataRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreatedDataRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreatedData struct {
	SessionId       string                                        `json:"sessionId"`
	ProjectId       string                                        `json:"projectId"`
	Agent           string                                        `json:"agent"`
	Title           string                                        `json:"title"`
	Directory       string                                        `json:"directory"`
	ParentSessionId *string                                       `json:"parentSessionId,omitzero"`
	Origin          *EventSubscribeEventSessionCreatedDataOrigin  `json:"origin,omitzero"`
	MessageId       *int64                                        `json:"messageId,omitzero"`
	Harness         string                                        `json:"harness"`
	Provider        *string                                       `json:"provider,omitzero"`
	Model           *string                                       `json:"model,omitzero"`
	Runtime         string                                        `json:"runtime"`
	Routing         *EventSubscribeEventSessionCreatedDataRouting `json:"routing,omitzero"`
}

func (v EventSubscribeEventSessionCreatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionHandoffDoneDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome string

const EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcomeOk EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome = "ok"
const EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcomeRefused EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome = "refused"
const EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcomeCrashed EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome = "crashed"
const EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcomeTimeout EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome = "timeout"

func (v EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataRoutingTraceItem struct {
	Plugin     string                                                                 `json:"plugin"`
	Hook       string                                                                 `json:"hook"`
	Outcome    EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                                                  `json:"durationMs"`
	Changes    []EventSubscribeEventSessionHandoffDoneDataRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                                                `json:"reason,omitzero"`
	Error      *string                                                                `json:"error,omitzero"`
}

func (v EventSubscribeEventSessionHandoffDoneDataRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDataRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataRouting struct {
	Decisions map[string]string                                           `json:"decisions"`
	Trace     []EventSubscribeEventSessionHandoffDoneDataRoutingTraceItem `json:"trace"`
}

func (v EventSubscribeEventSessionHandoffDoneDataRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDataRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataActorSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventSessionHandoffDoneDataActorSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDataActorSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionHandoffDoneDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDataActorPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataActorVibest struct{}

func (v EventSubscribeEventSessionHandoffDoneDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDataActorVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataActorUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v EventSubscribeEventSessionHandoffDoneDataActorUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneDataActorUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneDataActor struct {
	Session *EventSubscribeEventSessionHandoffDoneDataActorSession
	Plugin  *EventSubscribeEventSessionHandoffDoneDataActorPlugin
	Vibest  *EventSubscribeEventSessionHandoffDoneDataActorVibest
	User    *EventSubscribeEventSessionHandoffDoneDataActorUser
}

func (v EventSubscribeEventSessionHandoffDoneDataActor) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("EventSubscribeEventSessionHandoffDoneDataActor")
}

func (v EventSubscribeEventSessionHandoffDoneDataActor) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionHandoffDoneDataActor", tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionHandoffDoneDataActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDoneData struct {
	SessionId string                                            `json:"sessionId"`
	Harness   string                                            `json:"harness"`
	Provider  *string                                           `json:"provider,omitzero"`
	Model     *string                                           `json:"model,omitzero"`
	Runtime   string                                            `json:"runtime"`
	Routing   *EventSubscribeEventSessionHandoffDoneDataRouting `json:"routing,omitzero"`
	ProcessId *int64                                            `json:"processId,omitzero"`
	Actor     EventSubscribeEventSessionHandoffDoneDataActor    `json:"actor"`
}

func (v EventSubscribeEventSessionHandoffDoneData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDoneData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRenamedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionRenamedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRenamedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRenamedData struct {
	SessionId string `json:"sessionId"`
	Title     string `json:"title"`
}

func (v EventSubscribeEventSessionRenamedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRenamedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionDirectoryChangedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionDirectoryChangedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionDirectoryChangedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionDirectoryChangedData struct {
	SessionId string `json:"sessionId"`
	Directory string `json:"directory"`
}

func (v EventSubscribeEventSessionDirectoryChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionDirectoryChangedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchivedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionArchivedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchivedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchivedDataActorSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventSessionArchivedDataActorSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchivedDataActorSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchivedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionArchivedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchivedDataActorPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchivedDataActorVibest struct{}

func (v EventSubscribeEventSessionArchivedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchivedDataActorVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchivedDataActorUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v EventSubscribeEventSessionArchivedDataActorUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchivedDataActorUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchivedDataActor struct {
	Session *EventSubscribeEventSessionArchivedDataActorSession
	Plugin  *EventSubscribeEventSessionArchivedDataActorPlugin
	Vibest  *EventSubscribeEventSessionArchivedDataActorVibest
	User    *EventSubscribeEventSessionArchivedDataActorUser
}

func (v EventSubscribeEventSessionArchivedDataActor) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("EventSubscribeEventSessionArchivedDataActor")
}

func (v EventSubscribeEventSessionArchivedDataActor) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionArchivedDataActor", tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionArchivedDataActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchivedData struct {
	SessionId string                                       `json:"sessionId"`
	Actor     *EventSubscribeEventSessionArchivedDataActor `json:"actor,omitzero"`
}

func (v EventSubscribeEventSessionArchivedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchivedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinkedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionLinkedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinkedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinkedDataActorSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventSessionLinkedDataActorSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinkedDataActorSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinkedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionLinkedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinkedDataActorPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinkedDataActorVibest struct{}

func (v EventSubscribeEventSessionLinkedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinkedDataActorVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinkedDataActorUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v EventSubscribeEventSessionLinkedDataActorUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinkedDataActorUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinkedDataActor struct {
	Session *EventSubscribeEventSessionLinkedDataActorSession
	Plugin  *EventSubscribeEventSessionLinkedDataActorPlugin
	Vibest  *EventSubscribeEventSessionLinkedDataActorVibest
	User    *EventSubscribeEventSessionLinkedDataActorUser
}

func (v EventSubscribeEventSessionLinkedDataActor) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("EventSubscribeEventSessionLinkedDataActor")
}

func (v EventSubscribeEventSessionLinkedDataActor) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionLinkedDataActor", tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionLinkedDataActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinkedData struct {
	SessionId   string                                     `json:"sessionId"`
	ToSessionId string                                     `json:"toSessionId"`
	ToMachineId *string                                    `json:"toMachineId,omitzero"`
	Actor       *EventSubscribeEventSessionLinkedDataActor `json:"actor,omitzero"`
}

func (v EventSubscribeEventSessionLinkedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinkedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinkedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionUnlinkedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinkedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinkedDataActorSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventSessionUnlinkedDataActorSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinkedDataActorSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinkedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionUnlinkedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinkedDataActorPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinkedDataActorVibest struct{}

func (v EventSubscribeEventSessionUnlinkedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinkedDataActorVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinkedDataActorUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v EventSubscribeEventSessionUnlinkedDataActorUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinkedDataActorUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinkedDataActor struct {
	Session *EventSubscribeEventSessionUnlinkedDataActorSession
	Plugin  *EventSubscribeEventSessionUnlinkedDataActorPlugin
	Vibest  *EventSubscribeEventSessionUnlinkedDataActorVibest
	User    *EventSubscribeEventSessionUnlinkedDataActorUser
}

func (v EventSubscribeEventSessionUnlinkedDataActor) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("EventSubscribeEventSessionUnlinkedDataActor")
}

func (v EventSubscribeEventSessionUnlinkedDataActor) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionUnlinkedDataActor", tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionUnlinkedDataActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinkedData struct {
	SessionId   string                                       `json:"sessionId"`
	ToSessionId string                                       `json:"toSessionId"`
	ToMachineId *string                                      `json:"toMachineId,omitzero"`
	Actor       *EventSubscribeEventSessionUnlinkedDataActor `json:"actor,omitzero"`
}

func (v EventSubscribeEventSessionUnlinkedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinkedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionAllocatedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionAllocatedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionAllocatedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionAllocatedData struct {
	SessionId   string  `json:"sessionId"`
	ExecutionId int64   `json:"executionId"`
	ProcessId   *int64  `json:"processId,omitzero"`
	Typed       *string `json:"typed,omitzero"`
}

func (v EventSubscribeEventSessionExecutionAllocatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionAllocatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionStartedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionStartedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionStartedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionStartedData struct {
	SessionId   string `json:"sessionId"`
	ExecutionId int64  `json:"executionId"`
	ProcessId   *int64 `json:"processId,omitzero"`
}

func (v EventSubscribeEventSessionExecutionStartedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionStartedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionSucceededDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionSucceededDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionSucceededDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionSucceededData struct {
	SessionId   string  `json:"sessionId"`
	ExecutionId int64   `json:"executionId"`
	Reply       *string `json:"reply,omitzero"`
}

func (v EventSubscribeEventSessionExecutionSucceededData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionSucceededData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionFailedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionFailedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionFailedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionFailedDataFailure struct {
	Message string  `json:"message"`
	Kind    *string `json:"kind,omitzero"`
	ResetAt *Float  `json:"resetAt,omitzero"`
}

func (v EventSubscribeEventSessionExecutionFailedDataFailure) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionFailedDataFailure) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionFailedData struct {
	SessionId   string                                               `json:"sessionId"`
	ExecutionId int64                                                `json:"executionId"`
	Failure     EventSubscribeEventSessionExecutionFailedDataFailure `json:"failure"`
	Reply       *string                                              `json:"reply,omitzero"`
}

func (v EventSubscribeEventSessionExecutionFailedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionFailedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterruptedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionInterruptedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterruptedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterruptedDataActorSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventSessionExecutionInterruptedDataActorSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterruptedDataActorSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterruptedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionExecutionInterruptedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterruptedDataActorPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterruptedDataActorVibest struct{}

func (v EventSubscribeEventSessionExecutionInterruptedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterruptedDataActorVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterruptedDataActorUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v EventSubscribeEventSessionExecutionInterruptedDataActorUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterruptedDataActorUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterruptedDataActor struct {
	Session *EventSubscribeEventSessionExecutionInterruptedDataActorSession
	Plugin  *EventSubscribeEventSessionExecutionInterruptedDataActorPlugin
	Vibest  *EventSubscribeEventSessionExecutionInterruptedDataActorVibest
	User    *EventSubscribeEventSessionExecutionInterruptedDataActorUser
}

func (v EventSubscribeEventSessionExecutionInterruptedDataActor) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("EventSubscribeEventSessionExecutionInterruptedDataActor")
}

func (v EventSubscribeEventSessionExecutionInterruptedDataActor) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionExecutionInterruptedDataActor", tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionExecutionInterruptedDataActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterruptedData struct {
	SessionId   string                                                   `json:"sessionId"`
	ExecutionId int64                                                    `json:"executionId"`
	Reason      *string                                                  `json:"reason,omitzero"`
	Reply       *string                                                  `json:"reply,omitzero"`
	Actor       *EventSubscribeEventSessionExecutionInterruptedDataActor `json:"actor,omitzero"`
}

func (v EventSubscribeEventSessionExecutionInterruptedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterruptedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionUnresolvedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionUnresolvedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionUnresolvedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionUnresolvedDataObservation string

const EventSubscribeEventSessionExecutionUnresolvedDataObservationLost EventSubscribeEventSessionExecutionUnresolvedDataObservation = "lost"
const EventSubscribeEventSessionExecutionUnresolvedDataObservationNotStarted EventSubscribeEventSessionExecutionUnresolvedDataObservation = "not_started"

func (v EventSubscribeEventSessionExecutionUnresolvedDataObservation) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionExecutionUnresolvedDataObservation", variants: []string{"lost", "not_started"}}
}

func (v *EventSubscribeEventSessionExecutionUnresolvedDataObservation) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionUnresolvedDataFailure struct {
	Message string  `json:"message"`
	Kind    *string `json:"kind,omitzero"`
	ResetAt *Float  `json:"resetAt,omitzero"`
}

func (v EventSubscribeEventSessionExecutionUnresolvedDataFailure) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionUnresolvedDataFailure) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionUnresolvedData struct {
	SessionId   string                                                       `json:"sessionId"`
	ExecutionId int64                                                        `json:"executionId"`
	Observation EventSubscribeEventSessionExecutionUnresolvedDataObservation `json:"observation"`
	Failure     *EventSubscribeEventSessionExecutionUnresolvedDataFailure    `json:"failure,omitzero"`
	Reply       *string                                                      `json:"reply,omitzero"`
}

func (v EventSubscribeEventSessionExecutionUnresolvedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionUnresolvedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInputTypedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionInputTypedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInputTypedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInputTypedData struct {
	SessionId   string `json:"sessionId"`
	ExecutionId int64  `json:"executionId"`
	Typed       string `json:"typed"`
}

func (v EventSubscribeEventSessionExecutionInputTypedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInputTypedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxEnqueuedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueuedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDataSenderSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v EventSubscribeEventSessionInboxEnqueuedDataSenderSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataSenderSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDataSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionInboxEnqueuedDataSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataSenderPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDataSenderVibest struct{}

func (v EventSubscribeEventSessionInboxEnqueuedDataSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataSenderVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDataSenderUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v EventSubscribeEventSessionInboxEnqueuedDataSenderUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataSenderUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDataSender struct {
	Session *EventSubscribeEventSessionInboxEnqueuedDataSenderSession
	Plugin  *EventSubscribeEventSessionInboxEnqueuedDataSenderPlugin
	Vibest  *EventSubscribeEventSessionInboxEnqueuedDataSenderVibest
	User    *EventSubscribeEventSessionInboxEnqueuedDataSenderUser
}

func (v EventSubscribeEventSessionInboxEnqueuedDataSender) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("EventSubscribeEventSessionInboxEnqueuedDataSender")
}

func (v EventSubscribeEventSessionInboxEnqueuedDataSender) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionInboxEnqueuedDataSender", tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataSender) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDataDelivery string

const EventSubscribeEventSessionInboxEnqueuedDataDeliverySteer EventSubscribeEventSessionInboxEnqueuedDataDelivery = "steer"
const EventSubscribeEventSessionInboxEnqueuedDataDeliveryQueue EventSubscribeEventSessionInboxEnqueuedDataDelivery = "queue"

func (v EventSubscribeEventSessionInboxEnqueuedDataDelivery) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventSessionInboxEnqueuedDataDelivery", variants: []string{"steer", "queue"}}
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataDelivery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedData struct {
	SessionId         string                                              `json:"sessionId"`
	MessageId         int64                                               `json:"messageId"`
	Sender            EventSubscribeEventSessionInboxEnqueuedDataSender   `json:"sender"`
	SenderExecutionId *int64                                              `json:"senderExecutionId,omitzero"`
	RequestId         *string                                             `json:"requestId,omitzero"`
	TransferId        *string                                             `json:"transferId,omitzero"`
	AboutSessionId    *string                                             `json:"aboutSessionId,omitzero"`
	Text              string                                              `json:"text"`
	Delivery          EventSubscribeEventSessionInboxEnqueuedDataDelivery `json:"delivery"`
}

func (v EventSubscribeEventSessionInboxEnqueuedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueuedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDeliveredDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxDeliveredDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDeliveredDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDeliveredData struct {
	SessionId            string `json:"sessionId"`
	MessageId            int64  `json:"messageId"`
	RecipientExecutionId int64  `json:"recipientExecutionId"`
}

func (v EventSubscribeEventSessionInboxDeliveredData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDeliveredData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxFailedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxFailedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxFailedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxFailedData struct {
	SessionId string `json:"sessionId"`
	MessageId int64  `json:"messageId"`
	Reason    string `json:"reason"`
}

func (v EventSubscribeEventSessionInboxFailedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxFailedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDroppedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxDroppedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDroppedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDroppedData struct {
	SessionId string `json:"sessionId"`
	MessageId int64  `json:"messageId"`
	Reason    string `json:"reason"`
}

func (v EventSubscribeEventSessionInboxDroppedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDroppedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineAddedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventMachineAddedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineAddedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineAddedData struct {
	Name      string `json:"name"`
	Target    string `json:"target"`
	MachineId string `json:"machineId"`
}

func (v EventSubscribeEventMachineAddedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineAddedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineRemovedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventMachineRemovedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineRemovedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineRemovedData struct {
	Name string `json:"name"`
}

func (v EventSubscribeEventMachineRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineRemovedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnected struct {
	EventId   string                                 `json:"eventId"`
	CreatedAt int64                                  `json:"createdAt"`
	Machine   *string                                `json:"machine,omitzero"`
	Data      EventSubscribeEventServerConnectedData `json:"data"`
}

func (v EventSubscribeEventServerConnected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnected) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUpdated struct {
	EventId   string                                `json:"eventId"`
	CreatedAt int64                                 `json:"createdAt"`
	Machine   *string                               `json:"machine,omitzero"`
	Data      EventSubscribeEventProjectUpdatedData `json:"data"`
}

func (v EventSubscribeEventProjectUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRemoved struct {
	EventId   string                                `json:"eventId"`
	CreatedAt int64                                 `json:"createdAt"`
	Machine   *string                               `json:"machine,omitzero"`
	Data      EventSubscribeEventProjectRemovedData `json:"data"`
}

func (v EventSubscribeEventProjectRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdated struct {
	EventId   string                                `json:"eventId"`
	CreatedAt int64                                 `json:"createdAt"`
	Machine   *string                               `json:"machine,omitzero"`
	Data      EventSubscribeEventSessionUpdatedData `json:"data"`
}

func (v EventSubscribeEventSessionUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRemoved struct {
	EventId   string                                `json:"eventId"`
	CreatedAt int64                                 `json:"createdAt"`
	Machine   *string                               `json:"machine,omitzero"`
	Data      EventSubscribeEventSessionRemovedData `json:"data"`
}

func (v EventSubscribeEventSessionRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineUpdated struct {
	EventId   string                                `json:"eventId"`
	CreatedAt int64                                 `json:"createdAt"`
	Machine   *string                               `json:"machine,omitzero"`
	Data      EventSubscribeEventMachineUpdatedData `json:"data"`
}

func (v EventSubscribeEventMachineUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventHarnessUpdated struct {
	EventId   string                                `json:"eventId"`
	CreatedAt int64                                 `json:"createdAt"`
	Machine   *string                               `json:"machine,omitzero"`
	Data      EventSubscribeEventHarnessUpdatedData `json:"data"`
}

func (v EventSubscribeEventHarnessUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventHarnessUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventIssueUpdated struct {
	EventId   string                              `json:"eventId"`
	CreatedAt int64                               `json:"createdAt"`
	Machine   *string                             `json:"machine,omitzero"`
	Data      EventSubscribeEventIssueUpdatedData `json:"data"`
}

func (v EventSubscribeEventIssueUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventIssueUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectCreated struct {
	EventId   string                                   `json:"eventId"`
	CreatedAt int64                                    `json:"createdAt"`
	Machine   *string                                  `json:"machine,omitzero"`
	Durable   EventSubscribeEventProjectCreatedDurable `json:"durable"`
	Data      EventSubscribeEventProjectCreatedData    `json:"data"`
}

func (v EventSubscribeEventProjectCreated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectCreated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectMoved struct {
	EventId   string                                 `json:"eventId"`
	CreatedAt int64                                  `json:"createdAt"`
	Machine   *string                                `json:"machine,omitzero"`
	Durable   EventSubscribeEventProjectMovedDurable `json:"durable"`
	Data      EventSubscribeEventProjectMovedData    `json:"data"`
}

func (v EventSubscribeEventProjectMoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectMoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRepositoriesChanged struct {
	EventId   string                                               `json:"eventId"`
	CreatedAt int64                                                `json:"createdAt"`
	Machine   *string                                              `json:"machine,omitzero"`
	Durable   EventSubscribeEventProjectRepositoriesChangedDurable `json:"durable"`
	Data      EventSubscribeEventProjectRepositoriesChangedData    `json:"data"`
}

func (v EventSubscribeEventProjectRepositoriesChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRepositoriesChanged) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectArchived struct {
	EventId   string                                    `json:"eventId"`
	CreatedAt int64                                     `json:"createdAt"`
	Machine   *string                                   `json:"machine,omitzero"`
	Durable   EventSubscribeEventProjectArchivedDurable `json:"durable"`
	Data      EventSubscribeEventProjectArchivedData    `json:"data"`
}

func (v EventSubscribeEventProjectArchived) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectArchived) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUnarchived struct {
	EventId   string                                      `json:"eventId"`
	CreatedAt int64                                       `json:"createdAt"`
	Machine   *string                                     `json:"machine,omitzero"`
	Durable   EventSubscribeEventProjectUnarchivedDurable `json:"durable"`
	Data      EventSubscribeEventProjectUnarchivedData    `json:"data"`
}

func (v EventSubscribeEventProjectUnarchived) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUnarchived) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreated struct {
	EventId   string                                   `json:"eventId"`
	CreatedAt int64                                    `json:"createdAt"`
	Machine   *string                                  `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionCreatedDurable `json:"durable"`
	Data      EventSubscribeEventSessionCreatedData    `json:"data"`
}

func (v EventSubscribeEventSessionCreated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDone struct {
	EventId   string                                       `json:"eventId"`
	CreatedAt int64                                        `json:"createdAt"`
	Machine   *string                                      `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionHandoffDoneDurable `json:"durable"`
	Data      EventSubscribeEventSessionHandoffDoneData    `json:"data"`
}

func (v EventSubscribeEventSessionHandoffDone) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDone) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRenamed struct {
	EventId   string                                   `json:"eventId"`
	CreatedAt int64                                    `json:"createdAt"`
	Machine   *string                                  `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionRenamedDurable `json:"durable"`
	Data      EventSubscribeEventSessionRenamedData    `json:"data"`
}

func (v EventSubscribeEventSessionRenamed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRenamed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionDirectoryChanged struct {
	EventId   string                                            `json:"eventId"`
	CreatedAt int64                                             `json:"createdAt"`
	Machine   *string                                           `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionDirectoryChangedDurable `json:"durable"`
	Data      EventSubscribeEventSessionDirectoryChangedData    `json:"data"`
}

func (v EventSubscribeEventSessionDirectoryChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionDirectoryChanged) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchived struct {
	EventId   string                                    `json:"eventId"`
	CreatedAt int64                                     `json:"createdAt"`
	Machine   *string                                   `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionArchivedDurable `json:"durable"`
	Data      EventSubscribeEventSessionArchivedData    `json:"data"`
}

func (v EventSubscribeEventSessionArchived) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchived) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinked struct {
	EventId   string                                  `json:"eventId"`
	CreatedAt int64                                   `json:"createdAt"`
	Machine   *string                                 `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionLinkedDurable `json:"durable"`
	Data      EventSubscribeEventSessionLinkedData    `json:"data"`
}

func (v EventSubscribeEventSessionLinked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinked) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinked struct {
	EventId   string                                    `json:"eventId"`
	CreatedAt int64                                     `json:"createdAt"`
	Machine   *string                                   `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionUnlinkedDurable `json:"durable"`
	Data      EventSubscribeEventSessionUnlinkedData    `json:"data"`
}

func (v EventSubscribeEventSessionUnlinked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinked) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionAllocated struct {
	EventId   string                                              `json:"eventId"`
	CreatedAt int64                                               `json:"createdAt"`
	Machine   *string                                             `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionExecutionAllocatedDurable `json:"durable"`
	Data      EventSubscribeEventSessionExecutionAllocatedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionAllocated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionAllocated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionStarted struct {
	EventId   string                                            `json:"eventId"`
	CreatedAt int64                                             `json:"createdAt"`
	Machine   *string                                           `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionExecutionStartedDurable `json:"durable"`
	Data      EventSubscribeEventSessionExecutionStartedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionStarted) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionStarted) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionSucceeded struct {
	EventId   string                                              `json:"eventId"`
	CreatedAt int64                                               `json:"createdAt"`
	Machine   *string                                             `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionExecutionSucceededDurable `json:"durable"`
	Data      EventSubscribeEventSessionExecutionSucceededData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionSucceeded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionSucceeded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionFailed struct {
	EventId   string                                           `json:"eventId"`
	CreatedAt int64                                            `json:"createdAt"`
	Machine   *string                                          `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionExecutionFailedDurable `json:"durable"`
	Data      EventSubscribeEventSessionExecutionFailedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterrupted struct {
	EventId   string                                                `json:"eventId"`
	CreatedAt int64                                                 `json:"createdAt"`
	Machine   *string                                               `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionExecutionInterruptedDurable `json:"durable"`
	Data      EventSubscribeEventSessionExecutionInterruptedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionInterrupted) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterrupted) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionUnresolved struct {
	EventId   string                                               `json:"eventId"`
	CreatedAt int64                                                `json:"createdAt"`
	Machine   *string                                              `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionExecutionUnresolvedDurable `json:"durable"`
	Data      EventSubscribeEventSessionExecutionUnresolvedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionUnresolved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInputTyped struct {
	EventId   string                                               `json:"eventId"`
	CreatedAt int64                                                `json:"createdAt"`
	Machine   *string                                              `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionExecutionInputTypedDurable `json:"durable"`
	Data      EventSubscribeEventSessionExecutionInputTypedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionInputTyped) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInputTyped) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueued struct {
	EventId   string                                         `json:"eventId"`
	CreatedAt int64                                          `json:"createdAt"`
	Machine   *string                                        `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionInboxEnqueuedDurable `json:"durable"`
	Data      EventSubscribeEventSessionInboxEnqueuedData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxEnqueued) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueued) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDelivered struct {
	EventId   string                                          `json:"eventId"`
	CreatedAt int64                                           `json:"createdAt"`
	Machine   *string                                         `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionInboxDeliveredDurable `json:"durable"`
	Data      EventSubscribeEventSessionInboxDeliveredData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxDelivered) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDelivered) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxFailed struct {
	EventId   string                                       `json:"eventId"`
	CreatedAt int64                                        `json:"createdAt"`
	Machine   *string                                      `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionInboxFailedDurable `json:"durable"`
	Data      EventSubscribeEventSessionInboxFailedData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDropped struct {
	EventId   string                                        `json:"eventId"`
	CreatedAt int64                                         `json:"createdAt"`
	Machine   *string                                       `json:"machine,omitzero"`
	Durable   EventSubscribeEventSessionInboxDroppedDurable `json:"durable"`
	Data      EventSubscribeEventSessionInboxDroppedData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxDropped) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDropped) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineAdded struct {
	EventId   string                                 `json:"eventId"`
	CreatedAt int64                                  `json:"createdAt"`
	Machine   *string                                `json:"machine,omitzero"`
	Durable   EventSubscribeEventMachineAddedDurable `json:"durable"`
	Data      EventSubscribeEventMachineAddedData    `json:"data"`
}

func (v EventSubscribeEventMachineAdded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineAdded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventMachineRemoved struct {
	EventId   string                                   `json:"eventId"`
	CreatedAt int64                                    `json:"createdAt"`
	Machine   *string                                  `json:"machine,omitzero"`
	Durable   EventSubscribeEventMachineRemovedDurable `json:"durable"`
	Data      EventSubscribeEventMachineRemovedData    `json:"data"`
}

func (v EventSubscribeEventMachineRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventMachineRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEvent struct {
	ServerConnected             *EventSubscribeEventServerConnected
	ProjectUpdated              *EventSubscribeEventProjectUpdated
	ProjectRemoved              *EventSubscribeEventProjectRemoved
	SessionUpdated              *EventSubscribeEventSessionUpdated
	SessionRemoved              *EventSubscribeEventSessionRemoved
	MachineUpdated              *EventSubscribeEventMachineUpdated
	HarnessUpdated              *EventSubscribeEventHarnessUpdated
	IssueUpdated                *EventSubscribeEventIssueUpdated
	ProjectCreated              *EventSubscribeEventProjectCreated
	ProjectMoved                *EventSubscribeEventProjectMoved
	ProjectRepositoriesChanged  *EventSubscribeEventProjectRepositoriesChanged
	ProjectArchived             *EventSubscribeEventProjectArchived
	ProjectUnarchived           *EventSubscribeEventProjectUnarchived
	SessionCreated              *EventSubscribeEventSessionCreated
	SessionHandoffDone          *EventSubscribeEventSessionHandoffDone
	SessionRenamed              *EventSubscribeEventSessionRenamed
	SessionDirectoryChanged     *EventSubscribeEventSessionDirectoryChanged
	SessionArchived             *EventSubscribeEventSessionArchived
	SessionLinked               *EventSubscribeEventSessionLinked
	SessionUnlinked             *EventSubscribeEventSessionUnlinked
	SessionExecutionAllocated   *EventSubscribeEventSessionExecutionAllocated
	SessionExecutionStarted     *EventSubscribeEventSessionExecutionStarted
	SessionExecutionSucceeded   *EventSubscribeEventSessionExecutionSucceeded
	SessionExecutionFailed      *EventSubscribeEventSessionExecutionFailed
	SessionExecutionInterrupted *EventSubscribeEventSessionExecutionInterrupted
	SessionExecutionUnresolved  *EventSubscribeEventSessionExecutionUnresolved
	SessionExecutionInputTyped  *EventSubscribeEventSessionExecutionInputTyped
	SessionInboxEnqueued        *EventSubscribeEventSessionInboxEnqueued
	SessionInboxDelivered       *EventSubscribeEventSessionInboxDelivered
	SessionInboxFailed          *EventSubscribeEventSessionInboxFailed
	SessionInboxDropped         *EventSubscribeEventSessionInboxDropped
	MachineAdded                *EventSubscribeEventMachineAdded
	MachineRemoved              *EventSubscribeEventMachineRemoved
}

func (v EventSubscribeEvent) MarshalJSON() ([]byte, error) {
	switch {
	case v.ServerConnected != nil:
		return marshalTagged("type", "server.connected", v.ServerConnected)
	case v.ProjectUpdated != nil:
		return marshalTagged("type", "project.updated", v.ProjectUpdated)
	case v.ProjectRemoved != nil:
		return marshalTagged("type", "project.removed", v.ProjectRemoved)
	case v.SessionUpdated != nil:
		return marshalTagged("type", "session.updated", v.SessionUpdated)
	case v.SessionRemoved != nil:
		return marshalTagged("type", "session.removed", v.SessionRemoved)
	case v.MachineUpdated != nil:
		return marshalTagged("type", "machine.updated", v.MachineUpdated)
	case v.HarnessUpdated != nil:
		return marshalTagged("type", "harness.updated", v.HarnessUpdated)
	case v.IssueUpdated != nil:
		return marshalTagged("type", "issue.updated", v.IssueUpdated)
	case v.ProjectCreated != nil:
		return marshalTagged("type", "project.created", v.ProjectCreated)
	case v.ProjectMoved != nil:
		return marshalTagged("type", "project.moved", v.ProjectMoved)
	case v.ProjectRepositoriesChanged != nil:
		return marshalTagged("type", "project.repositories.changed", v.ProjectRepositoriesChanged)
	case v.ProjectArchived != nil:
		return marshalTagged("type", "project.archived", v.ProjectArchived)
	case v.ProjectUnarchived != nil:
		return marshalTagged("type", "project.unarchived", v.ProjectUnarchived)
	case v.SessionCreated != nil:
		return marshalTagged("type", "session.created", v.SessionCreated)
	case v.SessionHandoffDone != nil:
		return marshalTagged("type", "session.handoff.done", v.SessionHandoffDone)
	case v.SessionRenamed != nil:
		return marshalTagged("type", "session.renamed", v.SessionRenamed)
	case v.SessionDirectoryChanged != nil:
		return marshalTagged("type", "session.directory.changed", v.SessionDirectoryChanged)
	case v.SessionArchived != nil:
		return marshalTagged("type", "session.archived", v.SessionArchived)
	case v.SessionLinked != nil:
		return marshalTagged("type", "session.linked", v.SessionLinked)
	case v.SessionUnlinked != nil:
		return marshalTagged("type", "session.unlinked", v.SessionUnlinked)
	case v.SessionExecutionAllocated != nil:
		return marshalTagged("type", "session.execution.allocated", v.SessionExecutionAllocated)
	case v.SessionExecutionStarted != nil:
		return marshalTagged("type", "session.execution.started", v.SessionExecutionStarted)
	case v.SessionExecutionSucceeded != nil:
		return marshalTagged("type", "session.execution.succeeded", v.SessionExecutionSucceeded)
	case v.SessionExecutionFailed != nil:
		return marshalTagged("type", "session.execution.failed", v.SessionExecutionFailed)
	case v.SessionExecutionInterrupted != nil:
		return marshalTagged("type", "session.execution.interrupted", v.SessionExecutionInterrupted)
	case v.SessionExecutionUnresolved != nil:
		return marshalTagged("type", "session.execution.unresolved", v.SessionExecutionUnresolved)
	case v.SessionExecutionInputTyped != nil:
		return marshalTagged("type", "session.execution.input.typed", v.SessionExecutionInputTyped)
	case v.SessionInboxEnqueued != nil:
		return marshalTagged("type", "session.inbox.enqueued", v.SessionInboxEnqueued)
	case v.SessionInboxDelivered != nil:
		return marshalTagged("type", "session.inbox.delivered", v.SessionInboxDelivered)
	case v.SessionInboxFailed != nil:
		return marshalTagged("type", "session.inbox.failed", v.SessionInboxFailed)
	case v.SessionInboxDropped != nil:
		return marshalTagged("type", "session.inbox.dropped", v.SessionInboxDropped)
	case v.MachineAdded != nil:
		return marshalTagged("type", "machine.added", v.MachineAdded)
	case v.MachineRemoved != nil:
		return marshalTagged("type", "machine.removed", v.MachineRemoved)
	}
	return nil, emptyEnum("EventSubscribeEvent")
}

func (v EventSubscribeEvent) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEvent", tag: "type", variants: []string{"server.connected", "project.updated", "project.removed", "session.updated", "session.removed", "machine.updated", "harness.updated", "issue.updated", "project.created", "project.moved", "project.repositories.changed", "project.archived", "project.unarchived", "session.created", "session.handoff.done", "session.renamed", "session.directory.changed", "session.archived", "session.linked", "session.unlinked", "session.execution.allocated", "session.execution.started", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted", "session.execution.unresolved", "session.execution.input.typed", "session.inbox.enqueued", "session.inbox.delivered", "session.inbox.failed", "session.inbox.dropped", "machine.added", "machine.removed"}}
}

func (v *EventSubscribeEvent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalGenerateDecisionsRequest = GenerateDecisionRequest

type ExperimentalGenerateDecisionsResponse = GenerateDecisionResult

type ExperimentalSessionLogQuery struct {
	After *string `json:"after,omitzero"`
	Limit *string `json:"limit,omitzero"`
}

func (v ExperimentalSessionLogQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalSessionLogQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalSessionLogResponse = SessionLog

type HarnessListResponse = HarnessPage

type HarnessGetResponse = HarnessInfo

type HarnessModelsQuery struct {
	Provider *string `json:"provider,omitzero"`
}

func (v HarnessModelsQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessModelsQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessModelsResponse = HarnessModelPage

type HarnessSetupResponse = HarnessSetupPage

type HarnessInstallRequest struct {
	Reviewed *string `json:"reviewed" vibest:"nullable"`
}

func (v HarnessInstallRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessInstallRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HookGuardResponse = json.RawMessage

type HookPromptResponse struct {
	ExecutionId Float `json:"executionId"`
}

func (v HookPromptResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HookPromptResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HookReadyRequest struct {
	Pid              *int64  `json:"pid,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
}

func (v HookReadyRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HookReadyRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HookReadyResponse struct {
	ProcessId   *Float `json:"processId,omitzero"`
	ExecutionId *Float `json:"executionId,omitzero"`
}

func (v HookReadyResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HookReadyResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItemSenderSession struct {
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v InboxTakeResponseDetailItemSenderSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeResponseDetailItemSenderSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItemSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v InboxTakeResponseDetailItemSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeResponseDetailItemSenderPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItemSenderVibest struct{}

func (v InboxTakeResponseDetailItemSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeResponseDetailItemSenderVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItemSenderUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v InboxTakeResponseDetailItemSenderUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeResponseDetailItemSenderUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItemSender struct {
	Session *InboxTakeResponseDetailItemSenderSession
	Plugin  *InboxTakeResponseDetailItemSenderPlugin
	Vibest  *InboxTakeResponseDetailItemSenderVibest
	User    *InboxTakeResponseDetailItemSenderUser
}

func (v InboxTakeResponseDetailItemSender) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	}
	return nil, emptyEnum("InboxTakeResponseDetailItemSender")
}

func (v InboxTakeResponseDetailItemSender) serdeEnum() serdeEnum {
	return serdeEnum{name: "InboxTakeResponseDetailItemSender", tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *InboxTakeResponseDetailItemSender) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItem struct {
	Sender InboxTakeResponseDetailItemSender `json:"sender"`
	Text   string                            `json:"text"`
}

func (v InboxTakeResponseDetailItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeResponseDetailItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponse struct {
	MessageIds []Float                       `json:"messageIds"`
	Content    string                        `json:"content"`
	Detail     []InboxTakeResponseDetailItem `json:"detail"`
}

func (v InboxTakeResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxWaitResponse struct {
	Ready                bool   `json:"ready"`
	InterruptExecutionId *Float `json:"interruptExecutionId,omitzero"`
}

func (v InboxWaitResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxWaitResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationListResponse = IntegrationPage

type IntegrationConnectKeyRequest struct {
	Key   string  `json:"key"`
	Label *string `json:"label,omitzero"`
}

func (v IntegrationConnectKeyRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationConnectKeyRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationConnectOAuthResponse = IntegrationAttemptEncoded

type IntegrationOauthStatusResponse = IntegrationAttemptStatus

type IntegrationOauthCompleteRequest struct {
	Code *string `json:"code,omitzero"`
}

func (v IntegrationOauthCompleteRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationOauthCompleteRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueListQuery struct {
	Status *IssueStatus `json:"status,omitzero"`
	Limit  *string      `json:"limit,omitzero"`
	Cursor *string      `json:"cursor,omitzero"`
}

func (v IssueListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueListQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueListResponse = IssuePage

type IssueCreateRequest = IssueCreateInput

type IssueCreateResponse = IssueInfo

type IssueGetResponse = IssueDetail

type IssueUpdateRequest = IssueUpdateInput

type IssueUpdateResponse = IssueInfo

type MachineListResponse = MachinePage

type MachineAddRequest struct {
	Name   string `json:"name"`
	Target string `json:"target"`
}

func (v MachineAddRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineAddRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineAddResponseKind string

const MachineAddResponseKindServer MachineAddResponseKind = "server"
const MachineAddResponseKindCloud MachineAddResponseKind = "cloud"
const MachineAddResponseKindLinux MachineAddResponseKind = "linux"
const MachineAddResponseKindDesktop MachineAddResponseKind = "desktop"
const MachineAddResponseKindLaptop MachineAddResponseKind = "laptop"
const MachineAddResponseKindMacMini MachineAddResponseKind = "mac-mini"
const MachineAddResponseKindMacStudio MachineAddResponseKind = "mac-studio"

func (v MachineAddResponseKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachineAddResponseKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *MachineAddResponseKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineAddResponseNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v MachineAddResponseNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineAddResponseNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineAddResponse struct {
	Name      string                        `json:"name"`
	MachineId string                        `json:"machineId"`
	Vibestd   string                        `json:"vibestd"`
	Version   string                        `json:"version"`
	Kind      *MachineAddResponseKind       `json:"kind,omitzero"`
	Notes     []MachineAddResponseNotesItem `json:"notes"`
}

func (v MachineAddResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineAddResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineLoadQuery struct {
	Machine *string `json:"machine,omitzero"`
}

func (v MachineLoadQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineLoadQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineLoadResponseCpu struct {
	Count       Float  `json:"count"`
	Utilization *Float `json:"utilization" vibest:"nullable"`
}

func (v MachineLoadResponseCpu) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineLoadResponseCpu) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineLoadResponseMemory struct {
	Total     Float `json:"total"`
	Available Float `json:"available"`
}

func (v MachineLoadResponseMemory) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineLoadResponseMemory) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineLoadResponseExecutions struct {
	Working Float `json:"working"`
}

func (v MachineLoadResponseExecutions) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineLoadResponseExecutions) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineLoadResponse struct {
	SampledAt  Float                         `json:"sampledAt"`
	Cpu        MachineLoadResponseCpu        `json:"cpu"`
	Memory     MachineLoadResponseMemory     `json:"memory"`
	Executions MachineLoadResponseExecutions `json:"executions"`
}

func (v MachineLoadResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineLoadResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineRemoveResponseNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v MachineRemoveResponseNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineRemoveResponseNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineRemoveResponse struct {
	Notes []MachineRemoveResponseNotesItem `json:"notes"`
}

func (v MachineRemoveResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineRemoveResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineConnectResponseStatus string

const MachineConnectResponseStatusConnecting MachineConnectResponseStatus = "connecting"
const MachineConnectResponseStatusConnected MachineConnectResponseStatus = "connected"
const MachineConnectResponseStatusNeedsLogin MachineConnectResponseStatus = "needs_login"
const MachineConnectResponseStatusNeedsUpdate MachineConnectResponseStatus = "needs_update"
const MachineConnectResponseStatusUnreachable MachineConnectResponseStatus = "unreachable"

func (v MachineConnectResponseStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachineConnectResponseStatus", variants: []string{"connecting", "connected", "needs_login", "needs_update", "unreachable"}}
}

func (v *MachineConnectResponseStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineConnectResponseKind string

const MachineConnectResponseKindServer MachineConnectResponseKind = "server"
const MachineConnectResponseKindCloud MachineConnectResponseKind = "cloud"
const MachineConnectResponseKindLinux MachineConnectResponseKind = "linux"
const MachineConnectResponseKindDesktop MachineConnectResponseKind = "desktop"
const MachineConnectResponseKindLaptop MachineConnectResponseKind = "laptop"
const MachineConnectResponseKindMacMini MachineConnectResponseKind = "mac-mini"
const MachineConnectResponseKindMacStudio MachineConnectResponseKind = "mac-studio"

func (v MachineConnectResponseKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachineConnectResponseKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *MachineConnectResponseKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineConnectResponseRuntimesItemStatus string

const MachineConnectResponseRuntimesItemStatusOnline MachineConnectResponseRuntimesItemStatus = "online"
const MachineConnectResponseRuntimesItemStatusOffline MachineConnectResponseRuntimesItemStatus = "offline"
const MachineConnectResponseRuntimesItemStatusBlocked MachineConnectResponseRuntimesItemStatus = "blocked"

func (v MachineConnectResponseRuntimesItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "MachineConnectResponseRuntimesItemStatus", variants: []string{"online", "offline", "blocked"}}
}

func (v *MachineConnectResponseRuntimesItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineConnectResponseRuntimesItemHere struct {
	Visible bool    `json:"visible"`
	As      *string `json:"as,omitzero"`
	Note    *string `json:"note,omitzero"`
}

func (v MachineConnectResponseRuntimesItemHere) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineConnectResponseRuntimesItemHere) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineConnectResponseRuntimesItem struct {
	Runtime string                                   `json:"runtime"`
	Status  MachineConnectResponseRuntimesItemStatus `json:"status"`
	Reason  *string                                  `json:"reason,omitzero"`
	Here    MachineConnectResponseRuntimesItemHere   `json:"here"`
}

func (v MachineConnectResponseRuntimesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineConnectResponseRuntimesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineConnectResponseNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
	At      Float   `json:"at"`
}

func (v MachineConnectResponseNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineConnectResponseNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type MachineConnectResponse struct {
	Name            string                               `json:"name"`
	Target          string                               `json:"target"`
	MachineId       string                               `json:"machineId"`
	Status          MachineConnectResponseStatus         `json:"status"`
	StatusChangedAt Float                                `json:"statusChangedAt"`
	Why             *string                              `json:"why,omitzero"`
	ConnectedAt     Float                                `json:"connectedAt"`
	Vibestd         *string                              `json:"vibestd,omitzero"`
	Version         *string                              `json:"version,omitzero"`
	Kind            *MachineConnectResponseKind          `json:"kind,omitzero"`
	Runtimes        []MachineConnectResponseRuntimesItem `json:"runtimes,omitzero"`
	RuntimesAt      *Float                               `json:"runtimesAt,omitzero"`
	Notes           []MachineConnectResponseNotesItem    `json:"notes,omitzero"`
}

func (v MachineConnectResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MachineConnectResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpListResponse = McpServerPage

type McpAddRequest = McpServerConfig

type McpAddResponse = McpServerInfo

type McpConnectResponse = McpServerInfo

type McpEventsResponse = McpEventPage

type McpReadRequest struct {
	Uri      string `json:"uri"`
	MaxBytes *Float `json:"maxBytes,omitzero"`
}

func (v McpReadRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpReadRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpReadResponse = McpReadResourceResult

type McpSkillsResponse = McpSkillPage

type McpDescribeResponse = McpToolInfo

type McpCallRequest struct {
	Arguments map[string]json.RawMessage `json:"arguments,omitzero"`
	MaxBytes  *Float                     `json:"maxBytes,omitzero"`
}

func (v McpCallRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpCallRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpCallResponse = McpCallResult

type McpToolsQuery struct {
	Server *string `json:"server,omitzero"`
}

func (v McpToolsQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpToolsQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpToolsResponse = McpToolPage

type McpSearchQuery struct {
	Query string `json:"query"`
}

func (v McpSearchQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpSearchQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type McpSearchResponse = McpToolPage

type PluginListResponse = PluginPage

type ProjectListQueryArchived string

const ProjectListQueryArchivedTrue ProjectListQueryArchived = "true"
const ProjectListQueryArchivedFalse ProjectListQueryArchived = "false"

func (v ProjectListQueryArchived) serdeEnum() serdeEnum {
	return serdeEnum{name: "ProjectListQueryArchived", variants: []string{"true", "false"}}
}

func (v *ProjectListQueryArchived) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectListQuery struct {
	Archived *ProjectListQueryArchived `json:"archived,omitzero"`
	Limit    *string                   `json:"limit,omitzero"`
	Cursor   *string                   `json:"cursor,omitzero"`
}

func (v ProjectListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectListQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectListResponse = ProjectPage

type ProjectCreateRequest struct {
	Directory    string   `json:"directory"`
	Repositories []string `json:"repositories"`
}

func (v ProjectCreateRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCreateRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCreateResponseFoldersItem struct {
	Name        string   `json:"name"`
	Source      string   `json:"source"`
	Path        string   `json:"path"`
	Branch      string   `json:"branch"`
	Url         *string  `json:"url,omitzero"`
	Uncommitted []string `json:"uncommitted"`
}

func (v ProjectCreateResponseFoldersItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCreateResponseFoldersItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCreateResponse struct {
	Directory string                             `json:"directory"`
	Folders   []ProjectCreateResponseFoldersItem `json:"folders"`
}

func (v ProjectCreateResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCreateResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCloneRequest struct {
	Url       string  `json:"url"`
	Directory *string `json:"directory,omitzero"`
}

func (v ProjectCloneRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCloneRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCloneEventProgress struct {
	Progress string `json:"progress"`
}

func (v ProjectCloneEventProgress) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCloneEventProgress) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCloneEventProjectId struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v ProjectCloneEventProjectId) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCloneEventProjectId) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCloneEvent struct {
	Progress  *ProjectCloneEventProgress
	ProjectId *ProjectCloneEventProjectId
}

func (v ProjectCloneEvent) MarshalJSON() ([]byte, error) {
	switch {
	case v.Progress != nil:
		return json.Marshal(v.Progress)
	case v.ProjectId != nil:
		return json.Marshal(v.ProjectId)
	}
	return nil, emptyEnum("ProjectCloneEvent")
}

func (v ProjectCloneEvent) serdeEnum() serdeEnum {
	return serdeEnum{name: "ProjectCloneEvent", untagged: true}
}

func (v *ProjectCloneEvent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCurrentResponse struct {
	Directory   string `json:"directory"`
	Preferences string `json:"preferences"`
	Notes       string `json:"notes"`
	Memory      string `json:"memory"`
	Artifacts   string `json:"artifacts"`
}

func (v ProjectCurrentResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCurrentResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectSearchQueryKind string

const ProjectSearchQueryKindMemory ProjectSearchQueryKind = "memory"
const ProjectSearchQueryKindArtifacts ProjectSearchQueryKind = "artifacts"

func (v ProjectSearchQueryKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "ProjectSearchQueryKind", variants: []string{"memory", "artifacts"}}
}

func (v *ProjectSearchQueryKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectSearchQuery struct {
	Query string                  `json:"query"`
	Kind  *ProjectSearchQueryKind `json:"kind,omitzero"`
}

func (v ProjectSearchQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectSearchQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectSearchResponse = ProjectSearchPage

type ProjectLocateQuery struct {
	Directory string `json:"directory"`
}

func (v ProjectLocateQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectLocateQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectLocateResponse struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v ProjectLocateResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectLocateResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectAddRequest struct {
	Directory string `json:"directory"`
}

func (v ProjectAddRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectAddRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectAddResponse struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v ProjectAddResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectAddResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectMoveRequest struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func (v ProjectMoveRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectMoveRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectMoveResponse struct {
	ProjectId string   `json:"projectId"`
	From      string   `json:"from"`
	To        string   `json:"to"`
	Repaired  []string `json:"repaired"`
	Manual    []string `json:"manual"`
}

func (v ProjectMoveResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectMoveResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchiveRequest struct {
	Force *bool `json:"force,omitzero"`
}

func (v ProjectArchiveRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchiveRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchiveResponse struct {
	ProjectId           string   `json:"projectId"`
	ArchivedSessionIds  []string `json:"archivedSessionIds"`
	KeptWorktrees       []string `json:"keptWorktrees"`
	PausedAutomationIds []string `json:"pausedAutomationIds"`
}

func (v ProjectArchiveResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchiveResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteAckRequest struct {
	ItemIds []string `json:"itemIds"`
}

func (v RemoteAckRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteAckRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteHelloRequest struct {
	MachineId string `json:"machineId"`
	Name      string `json:"name"`
	CallsMe   string `json:"callsMe"`
}

func (v RemoteHelloRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteHelloRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteHelloResponseKind string

const RemoteHelloResponseKindServer RemoteHelloResponseKind = "server"
const RemoteHelloResponseKindCloud RemoteHelloResponseKind = "cloud"
const RemoteHelloResponseKindLinux RemoteHelloResponseKind = "linux"
const RemoteHelloResponseKindDesktop RemoteHelloResponseKind = "desktop"
const RemoteHelloResponseKindLaptop RemoteHelloResponseKind = "laptop"
const RemoteHelloResponseKindMacMini RemoteHelloResponseKind = "mac-mini"
const RemoteHelloResponseKindMacStudio RemoteHelloResponseKind = "mac-studio"

func (v RemoteHelloResponseKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "RemoteHelloResponseKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *RemoteHelloResponseKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteHelloResponseRuntimesItemStatus string

const RemoteHelloResponseRuntimesItemStatusOnline RemoteHelloResponseRuntimesItemStatus = "online"
const RemoteHelloResponseRuntimesItemStatusOffline RemoteHelloResponseRuntimesItemStatus = "offline"
const RemoteHelloResponseRuntimesItemStatusBlocked RemoteHelloResponseRuntimesItemStatus = "blocked"

func (v RemoteHelloResponseRuntimesItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "RemoteHelloResponseRuntimesItemStatus", variants: []string{"online", "offline", "blocked"}}
}

func (v *RemoteHelloResponseRuntimesItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteHelloResponseRuntimesItem struct {
	Runtime string                                `json:"runtime"`
	Status  RemoteHelloResponseRuntimesItemStatus `json:"status"`
	Reason  *string                               `json:"reason,omitzero"`
	Link    map[string]string                     `json:"link,omitzero"`
}

func (v RemoteHelloResponseRuntimesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteHelloResponseRuntimesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteHelloResponse struct {
	MachineId string                            `json:"machineId"`
	Name      string                            `json:"name"`
	Version   string                            `json:"version"`
	Kind      *RemoteHelloResponseKind          `json:"kind,omitzero"`
	Runtimes  []RemoteHelloResponseRuntimesItem `json:"runtimes,omitzero"`
}

func (v RemoteHelloResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteHelloResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteLinkRequestEdgesItem struct {
	From      string  `json:"from"`
	To        string  `json:"to"`
	MachineId *string `json:"machineId,omitzero"`
	Incoming  *bool   `json:"incoming,omitzero"`
}

func (v RemoteLinkRequestEdgesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteLinkRequestEdgesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteLinkRequest struct {
	Edges []RemoteLinkRequestEdgesItem `json:"edges"`
}

func (v RemoteLinkRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteLinkRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteLinkResponseEdgesItem struct {
	From      string  `json:"from"`
	To        string  `json:"to"`
	MachineId *string `json:"machineId,omitzero"`
	Incoming  *bool   `json:"incoming,omitzero"`
}

func (v RemoteLinkResponseEdgesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteLinkResponseEdgesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteLinkResponse struct {
	Edges []RemoteLinkResponseEdgesItem `json:"edges"`
}

func (v RemoteLinkResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteLinkResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteOutboxEventType string

const RemoteOutboxEventTypeSend RemoteOutboxEventType = "send"
const RemoteOutboxEventTypeNotice RemoteOutboxEventType = "notice"

func (v RemoteOutboxEventType) serdeEnum() serdeEnum {
	return serdeEnum{name: "RemoteOutboxEventType", variants: []string{"send", "notice"}}
}

func (v *RemoteOutboxEventType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteOutboxEventActor struct {
	Type      string  `json:"type"`
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v RemoteOutboxEventActor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteOutboxEventActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteOutboxEvent struct {
	ItemId             string                  `json:"itemId"`
	SessionId          string                  `json:"sessionId"`
	RecipientSessionId string                  `json:"recipientSessionId"`
	Type               RemoteOutboxEventType   `json:"type"`
	Text               string                  `json:"text"`
	Actor              *RemoteOutboxEventActor `json:"actor,omitzero"`
	Truncated          *bool                   `json:"truncated,omitzero"`
}

func (v RemoteOutboxEvent) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteOutboxEvent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunRequestStartRepositoriesItem struct {
	Folder     string  `json:"folder"`
	Repository string  `json:"repository"`
	Identity   *string `json:"identity,omitzero"`
	Commit     string  `json:"commit"`
}

func (v RemoteRunRequestStartRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunRequestStartRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunRequestStart struct {
	ProjectId    *string                                 `json:"projectId,omitzero"`
	Repository   *string                                 `json:"repository,omitzero"`
	Identity     *string                                 `json:"identity,omitzero"`
	Commit       *string                                 `json:"commit,omitzero"`
	Repositories []RemoteRunRequestStartRepositoriesItem `json:"repositories,omitzero"`
}

func (v RemoteRunRequestStart) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunRequestStart) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunRequestFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v RemoteRunRequestFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunRequestFilesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunRequest struct {
	Agent     *string                     `json:"agent,omitzero"`
	Title     string                      `json:"title"`
	Harness   *string                     `json:"harness,omitzero"`
	Provider  *string                     `json:"provider,omitzero"`
	Model     *string                     `json:"model,omitzero"`
	Runtime   *string                     `json:"runtime,omitzero"`
	Start     RemoteRunRequestStart       `json:"start"`
	Prompt    string                      `json:"prompt"`
	Files     []RemoteRunRequestFilesItem `json:"files,omitzero"`
	RequestId string                      `json:"requestId"`
}

func (v RemoteRunRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunResponseRoutingTraceItemOutcome string

const RemoteRunResponseRoutingTraceItemOutcomeOk RemoteRunResponseRoutingTraceItemOutcome = "ok"
const RemoteRunResponseRoutingTraceItemOutcomeRefused RemoteRunResponseRoutingTraceItemOutcome = "refused"
const RemoteRunResponseRoutingTraceItemOutcomeCrashed RemoteRunResponseRoutingTraceItemOutcome = "crashed"
const RemoteRunResponseRoutingTraceItemOutcomeTimeout RemoteRunResponseRoutingTraceItemOutcome = "timeout"

func (v RemoteRunResponseRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "RemoteRunResponseRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *RemoteRunResponseRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunResponseRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v RemoteRunResponseRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunResponseRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunResponseRoutingTraceItem struct {
	Plugin     string                                         `json:"plugin"`
	Hook       string                                         `json:"hook"`
	Outcome    RemoteRunResponseRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                          `json:"durationMs"`
	Changes    []RemoteRunResponseRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                        `json:"reason,omitzero"`
	Error      *string                                        `json:"error,omitzero"`
}

func (v RemoteRunResponseRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunResponseRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunResponseRouting struct {
	Decisions map[string]string                   `json:"decisions"`
	Trace     []RemoteRunResponseRoutingTraceItem `json:"trace"`
}

func (v RemoteRunResponseRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunResponseRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunResponseNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v RemoteRunResponseNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunResponseNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunResponse struct {
	SessionId string                       `json:"sessionId"`
	Machine   *string                      `json:"machine,omitzero"`
	Harness   string                       `json:"harness"`
	Provider  *string                      `json:"provider,omitzero"`
	Model     *string                      `json:"model,omitzero"`
	Routing   RemoteRunResponseRouting     `json:"routing"`
	Notes     []RemoteRunResponseNotesItem `json:"notes,omitzero"`
}

func (v RemoteRunResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteRunResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteUnlinkRequestEdgesItem struct {
	From      string  `json:"from"`
	To        string  `json:"to"`
	MachineId *string `json:"machineId,omitzero"`
	Incoming  *bool   `json:"incoming,omitzero"`
}

func (v RemoteUnlinkRequestEdgesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteUnlinkRequestEdgesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteUnlinkRequest struct {
	Edges []RemoteUnlinkRequestEdgesItem `json:"edges"`
}

func (v RemoteUnlinkRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteUnlinkRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteUnlinkResponseEdgesItem struct {
	From      string  `json:"from"`
	To        string  `json:"to"`
	MachineId *string `json:"machineId,omitzero"`
	Incoming  *bool   `json:"incoming,omitzero"`
}

func (v RemoteUnlinkResponseEdgesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteUnlinkResponseEdgesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteUnlinkResponse struct {
	Edges []RemoteUnlinkResponseEdgesItem `json:"edges"`
}

func (v RemoteUnlinkResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteUnlinkResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeDoctorRequest struct {
	Harnesses []string `json:"harnesses"`
}

func (v RuntimeDoctorRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeDoctorRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeDoctorResponse = RuntimeDoctorPage

type SecretListResponse = SecretPage

type SecretReadFileRequest struct {
	Path string `json:"path"`
}

func (v SecretReadFileRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretReadFileRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretReadFileResponse struct {
	Content string `json:"content"`
}

func (v SecretReadFileResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretReadFileResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretWriteFileRequest struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

func (v SecretWriteFileRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretWriteFileRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretWriteFileResponse struct {
	Restored Float `json:"restored"`
}

func (v SecretWriteFileResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretWriteFileResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretSetRequest struct {
	Value       string  `json:"value"`
	Description *string `json:"description,omitzero"`
}

func (v SecretSetRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretSetRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretRevealResponse struct {
	Value string `json:"value"`
}

func (v SecretRevealResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretRevealResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerConcurrencyResponse struct {
	Max         *Float   `json:"max" vibest:"nullable"`
	Problems    []string `json:"problems"`
	Unsupported []string `json:"unsupported"`
}

func (v ServerConcurrencyResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerConcurrencyResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerPingResponseMachineKind string

const ServerPingResponseMachineKindServer ServerPingResponseMachineKind = "server"
const ServerPingResponseMachineKindCloud ServerPingResponseMachineKind = "cloud"
const ServerPingResponseMachineKindLinux ServerPingResponseMachineKind = "linux"
const ServerPingResponseMachineKindDesktop ServerPingResponseMachineKind = "desktop"
const ServerPingResponseMachineKindLaptop ServerPingResponseMachineKind = "laptop"
const ServerPingResponseMachineKindMacMini ServerPingResponseMachineKind = "mac-mini"
const ServerPingResponseMachineKindMacStudio ServerPingResponseMachineKind = "mac-studio"

func (v ServerPingResponseMachineKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "ServerPingResponseMachineKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *ServerPingResponseMachineKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerPingResponseRuntimesItem struct {
	Kind   string  `json:"kind"`
	Status string  `json:"status"`
	Reason *string `json:"reason,omitzero"`
}

func (v ServerPingResponseRuntimesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerPingResponseRuntimesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerPingResponseUpdate struct {
	Checked  *Float  `json:"checked" vibest:"nullable"`
	Latest   *string `json:"latest" vibest:"nullable"`
	Checking bool    `json:"checking"`
}

func (v ServerPingResponseUpdate) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerPingResponseUpdate) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerPingResponse struct {
	Protocol     *Float                           `json:"protocol,omitzero"`
	Version      string                           `json:"version"`
	MachineKind  *ServerPingResponseMachineKind   `json:"machineKind,omitzero"`
	Runtimes     []ServerPingResponseRuntimesItem `json:"runtimes,omitzero"`
	Update       *ServerPingResponseUpdate        `json:"update,omitzero"`
	Pid          *Float                           `json:"pid,omitzero"`
	Instance     *string                          `json:"instance,omitzero"`
	Command      []string                         `json:"command,omitzero"`
	StartedAt    *Float                           `json:"startedAt,omitzero"`
	Capabilities map[string]bool                  `json:"capabilities,omitzero"`
	Generation   *Float                           `json:"generation,omitzero"`
	Remote       []string                         `json:"remote,omitzero"`
}

func (v ServerPingResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerPingResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerRequestsResponse = RequestCountPage

type ServerStopRequest struct {
	Instance string `json:"instance"`
}

func (v ServerStopRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerStopRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerStopResponse struct {
	Instance string `json:"instance"`
}

func (v ServerStopResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerStopResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionListQueryStopped string

const SessionListQueryStoppedTrue SessionListQueryStopped = "true"
const SessionListQueryStoppedFalse SessionListQueryStopped = "false"

func (v SessionListQueryStopped) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionListQueryStopped", variants: []string{"true", "false"}}
}

func (v *SessionListQueryStopped) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionListQueryAllProjects string

const SessionListQueryAllProjectsTrue SessionListQueryAllProjects = "true"
const SessionListQueryAllProjectsFalse SessionListQueryAllProjects = "false"

func (v SessionListQueryAllProjects) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionListQueryAllProjects", variants: []string{"true", "false"}}
}

func (v *SessionListQueryAllProjects) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionListQuery struct {
	Stopped     *SessionListQueryStopped     `json:"stopped,omitzero"`
	AllProjects *SessionListQueryAllProjects `json:"allProjects,omitzero"`
	IssueId     *string                      `json:"issueId,omitzero"`
	Limit       *string                      `json:"limit,omitzero"`
	Cursor      *string                      `json:"cursor,omitzero"`
}

func (v SessionListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionListQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionListResponse = SessionPage

type SessionAttachRequest struct {
	CallerEnv  map[string]string `json:"callerEnv"`
	Runtime    *string           `json:"runtime,omitzero"`
	SessionId  *string           `json:"sessionId,omitzero"`
	Fresh      *bool             `json:"fresh,omitzero"`
	Detach     *bool             `json:"detach,omitzero"`
	Agent      *string           `json:"agent,omitzero"`
	AgentNamed *bool             `json:"agentNamed,omitzero"`
}

func (v SessionAttachRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAttachRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAttachResponsePlaceTerminal struct {
	Runtime  string            `json:"runtime"`
	Terminal map[string]string `json:"terminal"`
}

func (v SessionAttachResponsePlaceTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAttachResponsePlaceTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAttachResponsePlaceLaunch struct {
	Runtime string `json:"runtime"`
}

func (v SessionAttachResponsePlaceLaunch) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAttachResponsePlaceLaunch) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAttachResponsePlace struct {
	Terminal *SessionAttachResponsePlaceTerminal
	Launch   *SessionAttachResponsePlaceLaunch
}

func (v SessionAttachResponsePlace) MarshalJSON() ([]byte, error) {
	switch {
	case v.Terminal != nil:
		return marshalTagged("type", "terminal", v.Terminal)
	case v.Launch != nil:
		return marshalTagged("type", "launch", v.Launch)
	}
	return nil, emptyEnum("SessionAttachResponsePlace")
}

func (v SessionAttachResponsePlace) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionAttachResponsePlace", tag: "type", variants: []string{"terminal", "launch"}}
}

func (v *SessionAttachResponsePlace) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAttachResponseRunning struct {
	SessionId string            `json:"sessionId"`
	Harness   string            `json:"harness"`
	Place     string            `json:"place"`
	Runtime   string            `json:"runtime"`
	Target    map[string]string `json:"target"`
}

func (v SessionAttachResponseRunning) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAttachResponseRunning) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAttachResponse struct {
	ProjectId string                        `json:"projectId"`
	Directory string                        `json:"directory"`
	HasRoot   bool                          `json:"hasRoot"`
	Place     SessionAttachResponsePlace    `json:"place"`
	Running   *SessionAttachResponseRunning `json:"running" vibest:"nullable"`
}

func (v SessionAttachResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAttachResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionClaimRequest struct {
	SessionId  *string           `json:"sessionId,omitzero"`
	Harness    *string           `json:"harness,omitzero"`
	Agent      *string           `json:"agent,omitzero"`
	AgentNamed *bool             `json:"agentNamed,omitzero"`
	Fresh      bool              `json:"fresh"`
	Move       *bool             `json:"move,omitzero"`
	Terminal   map[string]string `json:"terminal"`
	Runtime    *string           `json:"runtime,omitzero"`
	Provider   *string           `json:"provider,omitzero"`
	Model      *string           `json:"model,omitzero"`
	Pid        *Float            `json:"pid,omitzero"`
}

func (v SessionClaimRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionClaimRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionClaimResponseCommand struct {
	File string            `json:"file"`
	Args []string          `json:"args"`
	Env  map[string]string `json:"env"`
}

func (v SessionClaimResponseCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionClaimResponseCommand) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionClaimResponse struct {
	SessionId        string                      `json:"sessionId"`
	HarnessSessionId *string                     `json:"harnessSessionId" vibest:"nullable"`
	ProjectId        string                      `json:"projectId"`
	Runtime          *string                     `json:"runtime,omitzero"`
	RoutingSummary   *string                     `json:"routingSummary,omitzero"`
	Command          SessionClaimResponseCommand `json:"command"`
}

func (v SessionClaimResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionClaimResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLaunchRequest struct {
	SessionId        *string           `json:"sessionId,omitzero"`
	Fresh            *bool             `json:"fresh,omitzero"`
	Move             *bool             `json:"move,omitzero"`
	Harness          *string           `json:"harness,omitzero"`
	Provider         *string           `json:"provider,omitzero"`
	Model            *string           `json:"model,omitzero"`
	Agent            *string           `json:"agent,omitzero"`
	AgentNamed       *bool             `json:"agentNamed,omitzero"`
	Focus            *bool             `json:"focus,omitzero"`
	CallerEnv        map[string]string `json:"callerEnv,omitzero"`
	RuntimeSessionId *string           `json:"runtimeSessionId,omitzero"`
	Runtime          *string           `json:"runtime,omitzero"`
}

func (v SessionLaunchRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLaunchRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLaunchResponse struct {
	SessionId      string            `json:"sessionId"`
	ProjectId      string            `json:"projectId"`
	Runtime        string            `json:"runtime"`
	Terminal       map[string]string `json:"terminal"`
	Place          string            `json:"place"`
	Attach         []string          `json:"attach" vibest:"nullable"`
	RoutingSummary *string           `json:"routingSummary,omitzero"`
}

func (v SessionLaunchResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLaunchResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpecMutualSessionsItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionLinkRequestSpecMutualSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequestSpecMutualSessionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpecDirectedFromItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionLinkRequestSpecDirectedFromItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequestSpecDirectedFromItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpecDirectedToItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionLinkRequestSpecDirectedToItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequestSpecDirectedToItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpecChainSessionsItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionLinkRequestSpecChainSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequestSpecChainSessionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpecMutual struct {
	Sessions []SessionLinkRequestSpecMutualSessionsItem `json:"sessions"`
}

func (v SessionLinkRequestSpecMutual) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequestSpecMutual) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpecDirected struct {
	From []SessionLinkRequestSpecDirectedFromItem `json:"from"`
	To   []SessionLinkRequestSpecDirectedToItem   `json:"to"`
}

func (v SessionLinkRequestSpecDirected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequestSpecDirected) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpecChain struct {
	Sessions []SessionLinkRequestSpecChainSessionsItem `json:"sessions"`
}

func (v SessionLinkRequestSpecChain) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequestSpecChain) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequestSpec struct {
	Mutual   *SessionLinkRequestSpecMutual
	Directed *SessionLinkRequestSpecDirected
	Chain    *SessionLinkRequestSpecChain
}

func (v SessionLinkRequestSpec) MarshalJSON() ([]byte, error) {
	switch {
	case v.Mutual != nil:
		return marshalTagged("type", "mutual", v.Mutual)
	case v.Directed != nil:
		return marshalTagged("type", "directed", v.Directed)
	case v.Chain != nil:
		return marshalTagged("type", "chain", v.Chain)
	}
	return nil, emptyEnum("SessionLinkRequestSpec")
}

func (v SessionLinkRequestSpec) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionLinkRequestSpec", tag: "type", variants: []string{"mutual", "directed", "chain"}}
}

func (v *SessionLinkRequestSpec) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkRequest struct {
	Spec SessionLinkRequestSpec `json:"spec"`
}

func (v SessionLinkRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkResponseEdgesItemFrom struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionLinkResponseEdgesItemFrom) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkResponseEdgesItemFrom) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkResponseEdgesItemTo struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionLinkResponseEdgesItemTo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkResponseEdgesItemTo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkResponseEdgesItem struct {
	From SessionLinkResponseEdgesItemFrom `json:"from"`
	To   SessionLinkResponseEdgesItemTo   `json:"to"`
}

func (v SessionLinkResponseEdgesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkResponseEdgesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkResponse struct {
	Edges []SessionLinkResponseEdgesItem `json:"edges"`
}

func (v SessionLinkResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunRequestFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionRunRequestFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunRequestFilesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunRequestFromItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionRunRequestFromItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunRequestFromItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunRequestToItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionRunRequestToItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunRequestToItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunRequestWithItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionRunRequestWithItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunRequestWithItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunRequest struct {
	Title             *string                      `json:"title,omitzero"`
	Prompt            string                       `json:"prompt"`
	Harness           *string                      `json:"harness,omitzero"`
	Provider          *string                      `json:"provider,omitzero"`
	Model             *string                      `json:"model,omitzero"`
	Env               map[string]string            `json:"env,omitzero"`
	Agent             *string                      `json:"agent,omitzero"`
	CallerEnv         map[string]string            `json:"callerEnv"`
	RuntimeSessionId  *string                      `json:"runtimeSessionId,omitzero"`
	WorktreeSessionId *string                      `json:"worktreeSessionId,omitzero"`
	SplitSessionId    *string                      `json:"splitSessionId,omitzero"`
	Runtime           *string                      `json:"runtime,omitzero"`
	RequestId         *string                      `json:"requestId,omitzero"`
	Machine           *string                      `json:"machine,omitzero"`
	ProjectId         *string                      `json:"projectId,omitzero"`
	Files             []SessionRunRequestFilesItem `json:"files,omitzero"`
	From              []SessionRunRequestFromItem  `json:"from,omitzero"`
	To                []SessionRunRequestToItem    `json:"to,omitzero"`
	With              []SessionRunRequestWithItem  `json:"with,omitzero"`
	IssueId           *string                      `json:"issueId,omitzero"`
}

func (v SessionRunRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunResponseRoutingTraceItemOutcome string

const SessionRunResponseRoutingTraceItemOutcomeOk SessionRunResponseRoutingTraceItemOutcome = "ok"
const SessionRunResponseRoutingTraceItemOutcomeRefused SessionRunResponseRoutingTraceItemOutcome = "refused"
const SessionRunResponseRoutingTraceItemOutcomeCrashed SessionRunResponseRoutingTraceItemOutcome = "crashed"
const SessionRunResponseRoutingTraceItemOutcomeTimeout SessionRunResponseRoutingTraceItemOutcome = "timeout"

func (v SessionRunResponseRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionRunResponseRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *SessionRunResponseRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunResponseRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v SessionRunResponseRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunResponseRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunResponseRoutingTraceItem struct {
	Plugin     string                                          `json:"plugin"`
	Hook       string                                          `json:"hook"`
	Outcome    SessionRunResponseRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                           `json:"durationMs"`
	Changes    []SessionRunResponseRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                         `json:"reason,omitzero"`
	Error      *string                                         `json:"error,omitzero"`
}

func (v SessionRunResponseRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunResponseRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunResponseRouting struct {
	Decisions map[string]string                    `json:"decisions"`
	Trace     []SessionRunResponseRoutingTraceItem `json:"trace"`
}

func (v SessionRunResponseRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunResponseRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunResponseNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v SessionRunResponseNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunResponseNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunResponse struct {
	SessionId string                        `json:"sessionId"`
	Machine   *string                       `json:"machine,omitzero"`
	Harness   string                        `json:"harness"`
	Provider  *string                       `json:"provider,omitzero"`
	Model     *string                       `json:"model,omitzero"`
	Routing   SessionRunResponseRouting     `json:"routing"`
	Notes     []SessionRunResponseNotesItem `json:"notes,omitzero"`
}

func (v SessionRunResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpecMutualSessionsItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionUnlinkRequestSpecMutualSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequestSpecMutualSessionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpecDirectedFromItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionUnlinkRequestSpecDirectedFromItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequestSpecDirectedFromItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpecDirectedToItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionUnlinkRequestSpecDirectedToItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequestSpecDirectedToItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpecChainSessionsItem struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionUnlinkRequestSpecChainSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequestSpecChainSessionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpecMutual struct {
	Sessions []SessionUnlinkRequestSpecMutualSessionsItem `json:"sessions"`
}

func (v SessionUnlinkRequestSpecMutual) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequestSpecMutual) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpecDirected struct {
	From []SessionUnlinkRequestSpecDirectedFromItem `json:"from"`
	To   []SessionUnlinkRequestSpecDirectedToItem   `json:"to"`
}

func (v SessionUnlinkRequestSpecDirected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequestSpecDirected) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpecChain struct {
	Sessions []SessionUnlinkRequestSpecChainSessionsItem `json:"sessions"`
}

func (v SessionUnlinkRequestSpecChain) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequestSpecChain) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequestSpec struct {
	Mutual   *SessionUnlinkRequestSpecMutual
	Directed *SessionUnlinkRequestSpecDirected
	Chain    *SessionUnlinkRequestSpecChain
}

func (v SessionUnlinkRequestSpec) MarshalJSON() ([]byte, error) {
	switch {
	case v.Mutual != nil:
		return marshalTagged("type", "mutual", v.Mutual)
	case v.Directed != nil:
		return marshalTagged("type", "directed", v.Directed)
	case v.Chain != nil:
		return marshalTagged("type", "chain", v.Chain)
	}
	return nil, emptyEnum("SessionUnlinkRequestSpec")
}

func (v SessionUnlinkRequestSpec) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionUnlinkRequestSpec", tag: "type", variants: []string{"mutual", "directed", "chain"}}
}

func (v *SessionUnlinkRequestSpec) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkRequest struct {
	Spec SessionUnlinkRequestSpec `json:"spec"`
}

func (v SessionUnlinkRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkResponseEdgesItemFrom struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionUnlinkResponseEdgesItemFrom) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkResponseEdgesItemFrom) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkResponseEdgesItemTo struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionUnlinkResponseEdgesItemTo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkResponseEdgesItemTo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkResponseEdgesItem struct {
	From SessionUnlinkResponseEdgesItemFrom `json:"from"`
	To   SessionUnlinkResponseEdgesItemTo   `json:"to"`
}

func (v SessionUnlinkResponseEdgesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkResponseEdgesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionUnlinkResponse struct {
	Edges []SessionUnlinkResponseEdgesItem `json:"edges"`
}

func (v SessionUnlinkResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionUnlinkResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseStatus string

const SessionGetResponseStatusIdle SessionGetResponseStatus = "idle"
const SessionGetResponseStatusWorking SessionGetResponseStatus = "working"
const SessionGetResponseStatusBlocked SessionGetResponseStatus = "blocked"
const SessionGetResponseStatusDone SessionGetResponseStatus = "done"
const SessionGetResponseStatusUnknown SessionGetResponseStatus = "unknown"

func (v SessionGetResponseStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionGetResponseStatus", variants: []string{"idle", "working", "blocked", "done", "unknown"}}
}

func (v *SessionGetResponseStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseExitReason string

const SessionGetResponseExitReasonExited SessionGetResponseExitReason = "exited"
const SessionGetResponseExitReasonRestart SessionGetResponseExitReason = "restart"
const SessionGetResponseExitReasonHandoff SessionGetResponseExitReason = "handoff"
const SessionGetResponseExitReasonArchived SessionGetResponseExitReason = "archived"
const SessionGetResponseExitReasonLaunchFailed SessionGetResponseExitReason = "launch_failed"
const SessionGetResponseExitReasonSuperseded SessionGetResponseExitReason = "superseded"
const SessionGetResponseExitReasonStopped SessionGetResponseExitReason = "stopped"

func (v SessionGetResponseExitReason) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionGetResponseExitReason", variants: []string{"exited", "restart", "handoff", "archived", "launch_failed", "superseded", "stopped"}}
}

func (v *SessionGetResponseExitReason) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseTerminal struct {
	Runtime string            `json:"runtime"`
	Machine *string           `json:"machine,omitzero"`
	Target  map[string]string `json:"target"`
}

func (v SessionGetResponseTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponseTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseGit struct {
	Branch  string  `json:"branch"`
	Pushed  bool    `json:"pushed"`
	Saved   bool    `json:"saved"`
	Why     string  `json:"why"`
	Unknown *string `json:"unknown,omitzero"`
}

func (v SessionGetResponseGit) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponseGit) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseRoutingTraceItemOutcome string

const SessionGetResponseRoutingTraceItemOutcomeOk SessionGetResponseRoutingTraceItemOutcome = "ok"
const SessionGetResponseRoutingTraceItemOutcomeRefused SessionGetResponseRoutingTraceItemOutcome = "refused"
const SessionGetResponseRoutingTraceItemOutcomeCrashed SessionGetResponseRoutingTraceItemOutcome = "crashed"
const SessionGetResponseRoutingTraceItemOutcomeTimeout SessionGetResponseRoutingTraceItemOutcome = "timeout"

func (v SessionGetResponseRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionGetResponseRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *SessionGetResponseRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v SessionGetResponseRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponseRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseRoutingTraceItem struct {
	Plugin     string                                          `json:"plugin"`
	Hook       string                                          `json:"hook"`
	Outcome    SessionGetResponseRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                           `json:"durationMs"`
	Changes    []SessionGetResponseRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                         `json:"reason,omitzero"`
	Error      *string                                         `json:"error,omitzero"`
}

func (v SessionGetResponseRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponseRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseRouting struct {
	Decisions map[string]string                    `json:"decisions"`
	Trace     []SessionGetResponseRoutingTraceItem `json:"trace"`
}

func (v SessionGetResponseRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponseRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseExecutionOutcome string

const SessionGetResponseExecutionOutcomeSucceeded SessionGetResponseExecutionOutcome = "succeeded"
const SessionGetResponseExecutionOutcomeFailed SessionGetResponseExecutionOutcome = "failed"
const SessionGetResponseExecutionOutcomeInterrupted SessionGetResponseExecutionOutcome = "interrupted"
const SessionGetResponseExecutionOutcomeLost SessionGetResponseExecutionOutcome = "lost"
const SessionGetResponseExecutionOutcomeNotStarted SessionGetResponseExecutionOutcome = "not_started"

func (v SessionGetResponseExecutionOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionGetResponseExecutionOutcome", variants: []string{"succeeded", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionGetResponseExecutionOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseExecution struct {
	ExecutionId Float                               `json:"executionId"`
	Outcome     *SessionGetResponseExecutionOutcome `json:"outcome" vibest:"nullable"`
	Summary     string                              `json:"summary"`
	EndedAt     *Float                              `json:"endedAt" vibest:"nullable"`
}

func (v SessionGetResponseExecution) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponseExecution) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseReplyOutcome string

const SessionGetResponseReplyOutcomeSucceeded SessionGetResponseReplyOutcome = "succeeded"
const SessionGetResponseReplyOutcomeFailed SessionGetResponseReplyOutcome = "failed"
const SessionGetResponseReplyOutcomeInterrupted SessionGetResponseReplyOutcome = "interrupted"
const SessionGetResponseReplyOutcomeLost SessionGetResponseReplyOutcome = "lost"
const SessionGetResponseReplyOutcomeNotStarted SessionGetResponseReplyOutcome = "not_started"

func (v SessionGetResponseReplyOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionGetResponseReplyOutcome", variants: []string{"succeeded", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionGetResponseReplyOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponseReply struct {
	ExecutionId Float                          `json:"executionId"`
	Outcome     SessionGetResponseReplyOutcome `json:"outcome"`
	Text        *string                        `json:"text" vibest:"nullable"`
	Failure     *string                        `json:"failure" vibest:"nullable"`
	EndedAt     *Float                         `json:"endedAt" vibest:"nullable"`
}

func (v SessionGetResponseReply) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponseReply) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGetResponse struct {
	SessionId      string                        `json:"sessionId"`
	Title          string                        `json:"title"`
	Agent          string                        `json:"agent"`
	Issues         []string                      `json:"issues"`
	Harness        string                        `json:"harness"`
	Provider       *string                       `json:"provider" vibest:"nullable"`
	Model          *string                       `json:"model" vibest:"nullable"`
	Status         SessionGetResponseStatus      `json:"status"`
	StartedAt      *Float                        `json:"startedAt" vibest:"nullable"`
	ExitedAt       *Float                        `json:"exitedAt" vibest:"nullable"`
	ExitReason     *SessionGetResponseExitReason `json:"exitReason" vibest:"nullable"`
	Waiting        bool                          `json:"waiting"`
	ArchivedAt     *Float                        `json:"archivedAt" vibest:"nullable"`
	ProjectId      string                        `json:"projectId"`
	Runtime        string                        `json:"runtime"`
	Terminal       *SessionGetResponseTerminal   `json:"terminal" vibest:"nullable"`
	Worktree       string                        `json:"worktree"`
	RepositoryRoot *string                       `json:"repositoryRoot" vibest:"nullable"`
	Git            *SessionGetResponseGit        `json:"git" vibest:"nullable"`
	Routing        *SessionGetResponseRouting    `json:"routing,omitzero"`
	CreatedAt      Float                         `json:"createdAt"`
	LastActiveAt   Float                         `json:"lastActiveAt"`
	Task           *string                       `json:"task" vibest:"nullable"`
	Execution      *SessionGetResponseExecution  `json:"execution" vibest:"nullable"`
	Machine        *string                       `json:"machine,omitzero"`
	View           *string                       `json:"view,omitzero"`
	Reply          *SessionGetResponseReply      `json:"reply,omitzero"`
}

func (v SessionGetResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGetResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveRequest struct {
	KeepWorktree *bool `json:"keepWorktree,omitzero"`
}

func (v SessionArchiveRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseValueProcesses string

const SessionArchiveResponseValueProcessesExited SessionArchiveResponseValueProcesses = "exited"
const SessionArchiveResponseValueProcessesAlive SessionArchiveResponseValueProcesses = "alive"
const SessionArchiveResponseValueProcessesUnknown SessionArchiveResponseValueProcesses = "unknown"

func (v SessionArchiveResponseValueProcesses) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponseValueProcesses", variants: []string{"exited", "alive", "unknown"}}
}

func (v *SessionArchiveResponseValueProcesses) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseValuePane string

const SessionArchiveResponseValuePaneClosed SessionArchiveResponseValuePane = "closed"
const SessionArchiveResponseValuePaneKept SessionArchiveResponseValuePane = "kept"
const SessionArchiveResponseValuePaneNone SessionArchiveResponseValuePane = "none"

func (v SessionArchiveResponseValuePane) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponseValuePane", variants: []string{"closed", "kept", "none"}}
}

func (v *SessionArchiveResponseValuePane) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseValueWorkspace string

const SessionArchiveResponseValueWorkspaceClosed SessionArchiveResponseValueWorkspace = "closed"
const SessionArchiveResponseValueWorkspaceKept SessionArchiveResponseValueWorkspace = "kept"
const SessionArchiveResponseValueWorkspaceNone SessionArchiveResponseValueWorkspace = "none"

func (v SessionArchiveResponseValueWorkspace) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponseValueWorkspace", variants: []string{"closed", "kept", "none"}}
}

func (v *SessionArchiveResponseValueWorkspace) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseValueWorktree string

const SessionArchiveResponseValueWorktreeRemoved SessionArchiveResponseValueWorktree = "removed"
const SessionArchiveResponseValueWorktreeKept SessionArchiveResponseValueWorktree = "kept"
const SessionArchiveResponseValueWorktreeGone SessionArchiveResponseValueWorktree = "gone"

func (v SessionArchiveResponseValueWorktree) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponseValueWorktree", variants: []string{"removed", "kept", "gone"}}
}

func (v *SessionArchiveResponseValueWorktree) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseValueBranchesItem struct {
	Repository string `json:"repository"`
	Branch     string `json:"branch"`
}

func (v SessionArchiveResponseValueBranchesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveResponseValueBranchesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseValue struct {
	SessionId string                                    `json:"sessionId"`
	Machine   *string                                   `json:"machine,omitzero"`
	Processes SessionArchiveResponseValueProcesses      `json:"processes"`
	Pane      SessionArchiveResponseValuePane           `json:"pane"`
	Workspace SessionArchiveResponseValueWorkspace      `json:"workspace"`
	Worktree  SessionArchiveResponseValueWorktree       `json:"worktree"`
	Path      string                                    `json:"path"`
	Branches  []SessionArchiveResponseValueBranchesItem `json:"branches"`
	Reasons   []string                                  `json:"reasons"`
}

func (v SessionArchiveResponseValue) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveResponseValue) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponse = *SessionArchiveResponseValue

type SessionHandoffRequest struct {
	Harness  *string `json:"harness,omitzero"`
	Provider *string `json:"provider,omitzero"`
	Model    *string `json:"model,omitzero"`
	Machine  *string `json:"machine,omitzero"`
}

func (v SessionHandoffRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionHandoffRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionHandoffResponse struct {
	SessionId string  `json:"sessionId"`
	Harness   string  `json:"harness"`
	Provider  *string `json:"provider,omitzero"`
	Model     *string `json:"model,omitzero"`
	Runtime   string  `json:"runtime"`
	Message   string  `json:"message"`
}

func (v SessionHandoffResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionHandoffResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionInterruptResponse struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
	Message   string  `json:"message"`
}

func (v SessionInterruptResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionInterruptResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionReadQuery struct {
	Lines *string `json:"lines,omitzero"`
}

func (v SessionReadQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionReadQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionReadResponseTerminal struct {
	Runtime string            `json:"runtime"`
	Machine *string           `json:"machine,omitzero"`
	Target  map[string]string `json:"target"`
}

func (v SessionReadResponseTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionReadResponseTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionReadResponse struct {
	Text     string                       `json:"text"`
	Terminal *SessionReadResponseTerminal `json:"terminal,omitzero"`
	View     *string                      `json:"view,omitzero"`
}

func (v SessionReadResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionReadResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSeenRequest struct {
	FinishedTurns Float `json:"finishedTurns"`
}

func (v SessionSeenRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSeenRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendRequestActor struct {
	Type      string  `json:"type"`
	SessionId string  `json:"sessionId"`
	Agent     *string `json:"agent,omitzero"`
	Title     *string `json:"title,omitzero"`
	Machine   *string `json:"machine,omitzero"`
}

func (v SessionSendRequestActor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSendRequestActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendRequestDelivery string

const SessionSendRequestDeliverySteer SessionSendRequestDelivery = "steer"
const SessionSendRequestDeliveryQueue SessionSendRequestDelivery = "queue"

func (v SessionSendRequestDelivery) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionSendRequestDelivery", variants: []string{"steer", "queue"}}
}

func (v *SessionSendRequestDelivery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendRequest struct {
	Text      string                      `json:"text"`
	RequestId *string                     `json:"requestId,omitzero"`
	Actor     *SessionSendRequestActor    `json:"actor,omitzero"`
	Delivery  *SessionSendRequestDelivery `json:"delivery,omitzero"`
}

func (v SessionSendRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSendRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendResponseNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v SessionSendResponseNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSendResponseNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendResponse struct {
	SessionId string                         `json:"sessionId"`
	Machine   *string                        `json:"machine,omitzero"`
	Notes     []SessionSendResponseNotesItem `json:"notes,omitzero"`
}

func (v SessionSendResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSendResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionStopResponse struct {
	SessionId string  `json:"sessionId"`
	Machine   *string `json:"machine,omitzero"`
	Message   string  `json:"message"`
}

func (v SessionStopResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionStopResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type UsageListResponse = UsagePage

type WorktreeListResponse = WorktreePage
