package api

import "encoding/json"

type Endpoint struct {
	ID     string
	Method string
	Path   string
	SSE    bool
	JSON   bool
}

var EndpointAgentList = Endpoint{ID: "agent.list", Method: "GET", Path: "/api/agent", SSE: false, JSON: true}
var EndpointAttentionList = Endpoint{ID: "attention.list", Method: "GET", Path: "/api/attention", SSE: false, JSON: true}
var EndpointAttentionOpen = Endpoint{ID: "attention.open", Method: "POST", Path: "/api/attention", SSE: false, JSON: true}
var EndpointAttentionResolve = Endpoint{ID: "attention.resolve", Method: "POST", Path: "/api/attention/resolve", SSE: false, JSON: true}
var EndpointAutomationList = Endpoint{ID: "automation.list", Method: "GET", Path: "/api/automation", SSE: false, JSON: true}
var EndpointAutomationCreate = Endpoint{ID: "automation.create", Method: "POST", Path: "/api/automation", SSE: false, JSON: true}
var EndpointAutomationGet = Endpoint{ID: "automation.get", Method: "GET", Path: "/api/automation/{automationId}", SSE: false, JSON: true}
var EndpointAutomationUpdate = Endpoint{ID: "automation.update", Method: "PATCH", Path: "/api/automation/{automationId}", SSE: false, JSON: true}
var EndpointAutomationRemove = Endpoint{ID: "automation.remove", Method: "DELETE", Path: "/api/automation/{automationId}", SSE: false, JSON: false}
var EndpointAutomationPause = Endpoint{ID: "automation.pause", Method: "POST", Path: "/api/automation/{automationId}/pause", SSE: false, JSON: true}
var EndpointAutomationResume = Endpoint{ID: "automation.resume", Method: "POST", Path: "/api/automation/{automationId}/resume", SSE: false, JSON: true}
var EndpointAutomationRunNow = Endpoint{ID: "automation.runNow", Method: "POST", Path: "/api/automation/{automationId}/run-now", SSE: false, JSON: true}
var EndpointCredentialList = Endpoint{ID: "credential.list", Method: "GET", Path: "/api/credential", SSE: false, JSON: true}
var EndpointCredentialRemove = Endpoint{ID: "credential.remove", Method: "DELETE", Path: "/api/credential/{credentialId}", SSE: false, JSON: false}
var EndpointCredentialActivate = Endpoint{ID: "credential.activate", Method: "POST", Path: "/api/credential/{credentialId}/activate", SSE: false, JSON: false}
var EndpointDebugHeapDump = Endpoint{ID: "debug.heapDump", Method: "POST", Path: "/api/debug/heap-dump", SSE: false, JSON: true}
var EndpointEnvironmentList = Endpoint{ID: "environment.list", Method: "GET", Path: "/api/environment", SSE: false, JSON: true}
var EndpointEnvironmentAdd = Endpoint{ID: "environment.add", Method: "POST", Path: "/api/environment", SSE: false, JSON: true}
var EndpointEnvironmentRevoke = Endpoint{ID: "environment.revoke", Method: "DELETE", Path: "/api/environment/guest/{environmentId}", SSE: false, JSON: true}
var EndpointEnvironmentInvite = Endpoint{ID: "environment.invite", Method: "POST", Path: "/api/environment/invite", SSE: false, JSON: true}
var EndpointEnvironmentRemove = Endpoint{ID: "environment.remove", Method: "DELETE", Path: "/api/environment/{environmentId}", SSE: false, JSON: true}
var EndpointEnvironmentConnect = Endpoint{ID: "environment.connect", Method: "POST", Path: "/api/environment/{environmentId}/connect", SSE: false, JSON: true}
var EndpointEnvironmentUpgrade = Endpoint{ID: "environment.upgrade", Method: "POST", Path: "/api/environment/{environmentId}/upgrade", SSE: false, JSON: true}
var EndpointEventSubscribe = Endpoint{ID: "event.subscribe", Method: "GET", Path: "/api/event", SSE: true, JSON: false}
var EndpointExperimentalAgentOutdated = Endpoint{ID: "experimental.agent.outdated", Method: "GET", Path: "/api/experimental/agent/outdated", SSE: false, JSON: true}
var EndpointExperimentalAgentRestart = Endpoint{ID: "experimental.agent.restart", Method: "POST", Path: "/api/experimental/agent/restart", SSE: false, JSON: false}
var EndpointExperimentalAttentionUi = Endpoint{ID: "experimental.attention.ui", Method: "GET", Path: "/api/experimental/attention/{attentionId}/ui", SSE: false, JSON: true}
var EndpointExperimentalCodemodeDeclarations = Endpoint{ID: "experimental.codemode.declarations", Method: "GET", Path: "/api/experimental/codemode/declarations", SSE: false, JSON: true}
var EndpointExperimentalCodemodeExecute = Endpoint{ID: "experimental.codemode.execute", Method: "POST", Path: "/api/experimental/codemode/execute", SSE: false, JSON: true}
var EndpointExperimentalEnvironmentLoad = Endpoint{ID: "experimental.environment.load", Method: "GET", Path: "/api/experimental/environment/load", SSE: false, JSON: true}
var EndpointExperimentalGenerateDecisions = Endpoint{ID: "experimental.generate.decisions", Method: "POST", Path: "/api/experimental/generate/decisions", SSE: false, JSON: true}
var EndpointExperimentalHarnessSetup = Endpoint{ID: "experimental.harness.setup", Method: "GET", Path: "/api/experimental/harness/{harness}/setup", SSE: false, JSON: true}
var EndpointExperimentalHarnessInstall = Endpoint{ID: "experimental.harness.install", Method: "POST", Path: "/api/experimental/harness/{harness}/setup", SSE: false, JSON: false}
var EndpointExperimentalMcpEvents = Endpoint{ID: "experimental.mcp.events", Method: "GET", Path: "/api/experimental/mcp/server/{server}/event", SSE: false, JSON: true}
var EndpointExperimentalMcpRead = Endpoint{ID: "experimental.mcp.read", Method: "POST", Path: "/api/experimental/mcp/server/{server}/resource/read", SSE: false, JSON: true}
var EndpointExperimentalMcpSkills = Endpoint{ID: "experimental.mcp.skills", Method: "GET", Path: "/api/experimental/mcp/server/{server}/skill", SSE: false, JSON: true}
var EndpointExperimentalRuntimeDoctor = Endpoint{ID: "experimental.runtime.doctor", Method: "POST", Path: "/api/experimental/runtime/doctor", SSE: false, JSON: true}
var EndpointExperimentalServerConcurrency = Endpoint{ID: "experimental.server.concurrency", Method: "GET", Path: "/api/experimental/server/concurrency", SSE: false, JSON: true}
var EndpointExperimentalServerRequests = Endpoint{ID: "experimental.server.requests", Method: "GET", Path: "/api/experimental/server/requests", SSE: false, JSON: true}
var EndpointExperimentalSessionChat = Endpoint{ID: "experimental.session.chat", Method: "GET", Path: "/api/experimental/session/{sessionId}/chat", SSE: false, JSON: true}
var EndpointExperimentalSessionControl = Endpoint{ID: "experimental.session.control", Method: "POST", Path: "/api/experimental/session/{sessionId}/chat", SSE: false, JSON: true}
var EndpointExperimentalSessionTurns = Endpoint{ID: "experimental.session.turns", Method: "GET", Path: "/api/experimental/session/{sessionId}/execution", SSE: false, JSON: true}
var EndpointExperimentalSessionTurnDiff = Endpoint{ID: "experimental.session.turnDiff", Method: "GET", Path: "/api/experimental/session/{sessionId}/execution/{executionId}/diff", SSE: false, JSON: true}
var EndpointExperimentalSessionLog = Endpoint{ID: "experimental.session.log", Method: "GET", Path: "/api/experimental/session/{sessionId}/log", SSE: false, JSON: true}
var EndpointExperimentalSessionQueue = Endpoint{ID: "experimental.session.queue", Method: "GET", Path: "/api/experimental/session/{sessionId}/queue", SSE: false, JSON: true}
var EndpointExperimentalSessionTakeBack = Endpoint{ID: "experimental.session.takeBack", Method: "DELETE", Path: "/api/experimental/session/{sessionId}/queue/{messageId}", SSE: false, JSON: true}
var EndpointExperimentalSessionRequests = Endpoint{ID: "experimental.session.requests", Method: "GET", Path: "/api/experimental/session/{sessionId}/request", SSE: false, JSON: true}
var EndpointExperimentalSessionAnswer = Endpoint{ID: "experimental.session.answer", Method: "POST", Path: "/api/experimental/session/{sessionId}/request/{requestId}", SSE: false, JSON: false}
var EndpointExperimentalSessionTurnRestore = Endpoint{ID: "experimental.session.turnRestore", Method: "POST", Path: "/api/experimental/session/{sessionId}/restore", SSE: false, JSON: true}
var EndpointExperimentalSessionTranscript = Endpoint{ID: "experimental.session.transcript", Method: "GET", Path: "/api/experimental/session/{sessionId}/transcript", SSE: false, JSON: true}
var EndpointExperimentalSessionLive = Endpoint{ID: "experimental.session.live", Method: "GET", Path: "/api/experimental/session/{sessionId}/transcript/live", SSE: true, JSON: false}
var EndpointExperimentalUsageList = Endpoint{ID: "experimental.usage.list", Method: "GET", Path: "/api/experimental/usage", SSE: false, JSON: true}
var EndpointFsFind = Endpoint{ID: "fs.find", Method: "GET", Path: "/api/fs/find", SSE: false, JSON: true}
var EndpointFsRead = Endpoint{ID: "fs.read", Method: "GET", Path: "/api/fs/read", SSE: false, JSON: false}
var EndpointHarnessList = Endpoint{ID: "harness.list", Method: "GET", Path: "/api/harness", SSE: false, JSON: true}
var EndpointHarnessGet = Endpoint{ID: "harness.get", Method: "GET", Path: "/api/harness/{harness}", SSE: false, JSON: true}
var EndpointHarnessModels = Endpoint{ID: "harness.models", Method: "GET", Path: "/api/harness/{harness}/model", SSE: false, JSON: true}
var EndpointHookChat = Endpoint{ID: "hook.chat", Method: "POST", Path: "/api/hook/{harness}/chat", SSE: false, JSON: false}
var EndpointHookExecutionEnd = Endpoint{ID: "hook.executionEnd", Method: "POST", Path: "/api/hook/{harness}/execution-end", SSE: false, JSON: false}
var EndpointHookGuard = Endpoint{ID: "hook.guard", Method: "POST", Path: "/api/hook/{harness}/guard", SSE: false, JSON: true}
var EndpointHookLive = Endpoint{ID: "hook.live", Method: "POST", Path: "/api/hook/{harness}/live", SSE: false, JSON: true}
var EndpointHookPrompt = Endpoint{ID: "hook.prompt", Method: "POST", Path: "/api/hook/{harness}/prompt", SSE: false, JSON: true}
var EndpointHookReady = Endpoint{ID: "hook.ready", Method: "POST", Path: "/api/hook/{harness}/ready", SSE: false, JSON: true}
var EndpointHookRequest = Endpoint{ID: "hook.request", Method: "POST", Path: "/api/hook/{harness}/request", SSE: false, JSON: true}
var EndpointInboxSubscribe = Endpoint{ID: "inbox.subscribe", Method: "GET", Path: "/api/inbox/subscribe", SSE: true, JSON: false}
var EndpointInboxTake = Endpoint{ID: "inbox.take", Method: "POST", Path: "/api/inbox/take", SSE: false, JSON: true}
var EndpointInboxWait = Endpoint{ID: "inbox.wait", Method: "POST", Path: "/api/inbox/wait", SSE: false, JSON: true}
var EndpointIntegrationList = Endpoint{ID: "integration.list", Method: "GET", Path: "/api/integration", SSE: false, JSON: true}
var EndpointIntegrationConnectKey = Endpoint{ID: "integration.connectKey", Method: "POST", Path: "/api/integration/{integrationId}/connect/key", SSE: false, JSON: false}
var EndpointIntegrationConnectOAuth = Endpoint{ID: "integration.connectOAuth", Method: "POST", Path: "/api/integration/{integrationId}/connect/oauth", SSE: false, JSON: true}
var EndpointIntegrationOauthStatus = Endpoint{ID: "integration.oauthStatus", Method: "GET", Path: "/api/integration/{integrationId}/connect/oauth/{attemptId}", SSE: false, JSON: true}
var EndpointIntegrationOauthCancel = Endpoint{ID: "integration.oauthCancel", Method: "DELETE", Path: "/api/integration/{integrationId}/connect/oauth/{attemptId}", SSE: false, JSON: false}
var EndpointIntegrationOauthComplete = Endpoint{ID: "integration.oauthComplete", Method: "POST", Path: "/api/integration/{integrationId}/connect/oauth/{attemptId}/complete", SSE: false, JSON: false}
var EndpointIssueList = Endpoint{ID: "issue.list", Method: "GET", Path: "/api/issue", SSE: false, JSON: true}
var EndpointIssueCreate = Endpoint{ID: "issue.create", Method: "POST", Path: "/api/issue", SSE: false, JSON: true}
var EndpointIssueGet = Endpoint{ID: "issue.get", Method: "GET", Path: "/api/issue/{issueId}", SSE: false, JSON: true}
var EndpointIssueUpdate = Endpoint{ID: "issue.update", Method: "PATCH", Path: "/api/issue/{issueId}", SSE: false, JSON: true}
var EndpointMcpList = Endpoint{ID: "mcp.list", Method: "GET", Path: "/api/mcp", SSE: false, JSON: true}
var EndpointMcpAdd = Endpoint{ID: "mcp.add", Method: "PUT", Path: "/api/mcp/server/{server}", SSE: false, JSON: true}
var EndpointMcpRemove = Endpoint{ID: "mcp.remove", Method: "DELETE", Path: "/api/mcp/server/{server}", SSE: false, JSON: false}
var EndpointMcpConnect = Endpoint{ID: "mcp.connect", Method: "POST", Path: "/api/mcp/server/{server}/connect", SSE: false, JSON: true}
var EndpointMcpDisconnect = Endpoint{ID: "mcp.disconnect", Method: "POST", Path: "/api/mcp/server/{server}/disconnect", SSE: false, JSON: false}
var EndpointMcpDescribe = Endpoint{ID: "mcp.describe", Method: "GET", Path: "/api/mcp/server/{server}/tool/{tool}", SSE: false, JSON: true}
var EndpointMcpCall = Endpoint{ID: "mcp.call", Method: "POST", Path: "/api/mcp/server/{server}/tool/{tool}/call", SSE: false, JSON: true}
var EndpointMcpTools = Endpoint{ID: "mcp.tools", Method: "GET", Path: "/api/mcp/tool", SSE: false, JSON: true}
var EndpointMcpSearch = Endpoint{ID: "mcp.search", Method: "GET", Path: "/api/mcp/tool/search", SSE: false, JSON: true}
var EndpointPluginList = Endpoint{ID: "plugin.list", Method: "GET", Path: "/api/plugin", SSE: false, JSON: true}
var EndpointProjectList = Endpoint{ID: "project.list", Method: "GET", Path: "/api/project", SSE: false, JSON: true}
var EndpointProjectCreate = Endpoint{ID: "project.create", Method: "POST", Path: "/api/project", SSE: false, JSON: true}
var EndpointProjectClone = Endpoint{ID: "project.clone", Method: "POST", Path: "/api/project/clone", SSE: true, JSON: false}
var EndpointProjectCurrent = Endpoint{ID: "project.current", Method: "GET", Path: "/api/project/current", SSE: false, JSON: true}
var EndpointProjectSearch = Endpoint{ID: "project.search", Method: "GET", Path: "/api/project/current/search", SSE: false, JSON: true}
var EndpointProjectLocate = Endpoint{ID: "project.locate", Method: "GET", Path: "/api/project/location", SSE: false, JSON: true}
var EndpointProjectAdd = Endpoint{ID: "project.add", Method: "POST", Path: "/api/project/location", SSE: false, JSON: true}
var EndpointProjectMove = Endpoint{ID: "project.move", Method: "PATCH", Path: "/api/project/location", SSE: false, JSON: true}
var EndpointProjectArchive = Endpoint{ID: "project.archive", Method: "POST", Path: "/api/project/{projectId}/archive", SSE: false, JSON: true}
var EndpointRemoteAck = Endpoint{ID: "remote.ack", Method: "POST", Path: "/api/remote/ack", SSE: false, JSON: false}
var EndpointRemoteHello = Endpoint{ID: "remote.hello", Method: "POST", Path: "/api/remote/hello", SSE: false, JSON: true}
var EndpointRemoteLink = Endpoint{ID: "remote.link", Method: "POST", Path: "/api/remote/link", SSE: false, JSON: true}
var EndpointRemoteOutbox = Endpoint{ID: "remote.outbox", Method: "GET", Path: "/api/remote/outbox", SSE: true, JSON: false}
var EndpointRemoteRun = Endpoint{ID: "remote.run", Method: "POST", Path: "/api/remote/run", SSE: false, JSON: true}
var EndpointRemoteUnlink = Endpoint{ID: "remote.unlink", Method: "POST", Path: "/api/remote/unlink", SSE: false, JSON: true}
var EndpointSecretList = Endpoint{ID: "secret.list", Method: "GET", Path: "/api/secret", SSE: false, JSON: true}
var EndpointSecretReadFile = Endpoint{ID: "secret.readFile", Method: "POST", Path: "/api/secret/file/read", SSE: false, JSON: true}
var EndpointSecretWriteFile = Endpoint{ID: "secret.writeFile", Method: "POST", Path: "/api/secret/file/write", SSE: false, JSON: true}
var EndpointSecretGet = Endpoint{ID: "secret.get", Method: "GET", Path: "/api/secret/{secret}", SSE: false, JSON: true}
var EndpointSecretSet = Endpoint{ID: "secret.set", Method: "PUT", Path: "/api/secret/{secret}", SSE: false, JSON: false}
var EndpointSecretRemove = Endpoint{ID: "secret.remove", Method: "DELETE", Path: "/api/secret/{secret}", SSE: false, JSON: false}
var EndpointServerPing = Endpoint{ID: "server.ping", Method: "GET", Path: "/api/server/ping", SSE: false, JSON: true}
var EndpointServerStop = Endpoint{ID: "server.stop", Method: "POST", Path: "/api/server/stop", SSE: false, JSON: true}
var EndpointServerUpgrade = Endpoint{ID: "server.upgrade", Method: "POST", Path: "/api/server/upgrade", SSE: false, JSON: true}
var EndpointSessionList = Endpoint{ID: "session.list", Method: "GET", Path: "/api/session", SSE: false, JSON: true}
var EndpointSessionAttach = Endpoint{ID: "session.attach", Method: "POST", Path: "/api/session/attach", SSE: false, JSON: true}
var EndpointSessionClaim = Endpoint{ID: "session.claim", Method: "POST", Path: "/api/session/claim", SSE: false, JSON: true}
var EndpointSessionLaunch = Endpoint{ID: "session.launch", Method: "POST", Path: "/api/session/launch", SSE: false, JSON: true}
var EndpointSessionLink = Endpoint{ID: "session.link", Method: "POST", Path: "/api/session/link", SSE: false, JSON: true}
var EndpointSessionRun = Endpoint{ID: "session.run", Method: "POST", Path: "/api/session/run", SSE: false, JSON: true}
var EndpointSessionStatus = Endpoint{ID: "session.status", Method: "GET", Path: "/api/session/status", SSE: false, JSON: true}
var EndpointSessionUnlink = Endpoint{ID: "session.unlink", Method: "POST", Path: "/api/session/unlink", SSE: false, JSON: true}
var EndpointSessionGet = Endpoint{ID: "session.get", Method: "GET", Path: "/api/session/{sessionId}", SSE: false, JSON: true}
var EndpointSessionArchive = Endpoint{ID: "session.archive", Method: "POST", Path: "/api/session/{sessionId}/archive", SSE: false, JSON: true}
var EndpointSessionHandoff = Endpoint{ID: "session.handoff", Method: "POST", Path: "/api/session/{sessionId}/handoff", SSE: false, JSON: true}
var EndpointSessionInterrupt = Endpoint{ID: "session.interrupt", Method: "POST", Path: "/api/session/{sessionId}/interrupt", SSE: false, JSON: true}
var EndpointSessionMarkSeen = Endpoint{ID: "session.markSeen", Method: "POST", Path: "/api/session/{sessionId}/mark-seen", SSE: false, JSON: true}
var EndpointSessionRead = Endpoint{ID: "session.read", Method: "GET", Path: "/api/session/{sessionId}/read", SSE: false, JSON: true}
var EndpointSessionSend = Endpoint{ID: "session.send", Method: "POST", Path: "/api/session/{sessionId}/send", SSE: false, JSON: true}
var EndpointSessionStop = Endpoint{ID: "session.stop", Method: "POST", Path: "/api/session/{sessionId}/stop", SSE: false, JSON: true}
var EndpointVcsGet = Endpoint{ID: "vcs.get", Method: "GET", Path: "/api/vcs", SSE: false, JSON: true}
var EndpointVcsBase = Endpoint{ID: "vcs.base", Method: "GET", Path: "/api/vcs/base", SSE: false, JSON: true}
var EndpointVcsDiff = Endpoint{ID: "vcs.diff", Method: "GET", Path: "/api/vcs/diff", SSE: false, JSON: true}
var EndpointVcsStatus = Endpoint{ID: "vcs.status", Method: "GET", Path: "/api/vcs/status", SSE: false, JSON: true}
var EndpointWebOpen = Endpoint{ID: "web.open", Method: "POST", Path: "/api/web", SSE: false, JSON: true}
var EndpointWorktreeList = Endpoint{ID: "worktree.list", Method: "GET", Path: "/api/worktree", SSE: false, JSON: true}

var AllEndpoints = []Endpoint{
	EndpointAgentList,
	EndpointAttentionList,
	EndpointAttentionOpen,
	EndpointAttentionResolve,
	EndpointAutomationList,
	EndpointAutomationCreate,
	EndpointAutomationGet,
	EndpointAutomationUpdate,
	EndpointAutomationRemove,
	EndpointAutomationPause,
	EndpointAutomationResume,
	EndpointAutomationRunNow,
	EndpointCredentialList,
	EndpointCredentialRemove,
	EndpointCredentialActivate,
	EndpointDebugHeapDump,
	EndpointEnvironmentList,
	EndpointEnvironmentAdd,
	EndpointEnvironmentRevoke,
	EndpointEnvironmentInvite,
	EndpointEnvironmentRemove,
	EndpointEnvironmentConnect,
	EndpointEnvironmentUpgrade,
	EndpointEventSubscribe,
	EndpointExperimentalAgentOutdated,
	EndpointExperimentalAgentRestart,
	EndpointExperimentalAttentionUi,
	EndpointExperimentalCodemodeDeclarations,
	EndpointExperimentalCodemodeExecute,
	EndpointExperimentalEnvironmentLoad,
	EndpointExperimentalGenerateDecisions,
	EndpointExperimentalHarnessSetup,
	EndpointExperimentalHarnessInstall,
	EndpointExperimentalMcpEvents,
	EndpointExperimentalMcpRead,
	EndpointExperimentalMcpSkills,
	EndpointExperimentalRuntimeDoctor,
	EndpointExperimentalServerConcurrency,
	EndpointExperimentalServerRequests,
	EndpointExperimentalSessionChat,
	EndpointExperimentalSessionControl,
	EndpointExperimentalSessionTurns,
	EndpointExperimentalSessionTurnDiff,
	EndpointExperimentalSessionLog,
	EndpointExperimentalSessionQueue,
	EndpointExperimentalSessionTakeBack,
	EndpointExperimentalSessionRequests,
	EndpointExperimentalSessionAnswer,
	EndpointExperimentalSessionTurnRestore,
	EndpointExperimentalSessionTranscript,
	EndpointExperimentalSessionLive,
	EndpointExperimentalUsageList,
	EndpointFsFind,
	EndpointFsRead,
	EndpointHarnessList,
	EndpointHarnessGet,
	EndpointHarnessModels,
	EndpointHookChat,
	EndpointHookExecutionEnd,
	EndpointHookGuard,
	EndpointHookLive,
	EndpointHookPrompt,
	EndpointHookReady,
	EndpointHookRequest,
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
	EndpointMcpList,
	EndpointMcpAdd,
	EndpointMcpRemove,
	EndpointMcpConnect,
	EndpointMcpDisconnect,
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
	EndpointSecretList,
	EndpointSecretReadFile,
	EndpointSecretWriteFile,
	EndpointSecretGet,
	EndpointSecretSet,
	EndpointSecretRemove,
	EndpointServerPing,
	EndpointServerStop,
	EndpointServerUpgrade,
	EndpointSessionList,
	EndpointSessionAttach,
	EndpointSessionClaim,
	EndpointSessionLaunch,
	EndpointSessionLink,
	EndpointSessionRun,
	EndpointSessionStatus,
	EndpointSessionUnlink,
	EndpointSessionGet,
	EndpointSessionArchive,
	EndpointSessionHandoff,
	EndpointSessionInterrupt,
	EndpointSessionMarkSeen,
	EndpointSessionRead,
	EndpointSessionSend,
	EndpointSessionStop,
	EndpointVcsGet,
	EndpointVcsBase,
	EndpointVcsDiff,
	EndpointVcsStatus,
	EndpointWebOpen,
	EndpointWorktreeList,
}

type Route[T any] struct{ Endpoint }

var RouteAgentList = Route[AgentListResponse]{EndpointAgentList}
var RouteAttentionList = Route[AttentionListResponse]{EndpointAttentionList}
var RouteAttentionOpen = Route[AttentionOpenResponse]{EndpointAttentionOpen}
var RouteAttentionResolve = Route[AttentionResolveResponse]{EndpointAttentionResolve}
var RouteAutomationList = Route[AutomationListResponse]{EndpointAutomationList}
var RouteAutomationCreate = Route[AutomationCreateResponse]{EndpointAutomationCreate}
var RouteAutomationGet = Route[AutomationGetResponse]{EndpointAutomationGet}
var RouteAutomationUpdate = Route[AutomationUpdateResponse]{EndpointAutomationUpdate}
var RouteAutomationPause = Route[AutomationPauseResponse]{EndpointAutomationPause}
var RouteAutomationResume = Route[AutomationResumeResponse]{EndpointAutomationResume}
var RouteAutomationRunNow = Route[AutomationRunNowResponse]{EndpointAutomationRunNow}
var RouteCredentialList = Route[CredentialListResponse]{EndpointCredentialList}
var RouteDebugHeapDump = Route[DebugHeapDumpResponse]{EndpointDebugHeapDump}
var RouteEnvironmentList = Route[EnvironmentListResponse]{EndpointEnvironmentList}
var RouteEnvironmentAdd = Route[EnvironmentAddResponse]{EndpointEnvironmentAdd}
var RouteEnvironmentRevoke = Route[EnvironmentRevokeResponse]{EndpointEnvironmentRevoke}
var RouteEnvironmentInvite = Route[EnvironmentInviteResponse]{EndpointEnvironmentInvite}
var RouteEnvironmentRemove = Route[EnvironmentRemoveResponse]{EndpointEnvironmentRemove}
var RouteEnvironmentConnect = Route[EnvironmentConnectResponse]{EndpointEnvironmentConnect}
var RouteEnvironmentUpgrade = Route[EnvironmentUpgradeResponse]{EndpointEnvironmentUpgrade}
var RouteExperimentalAgentOutdated = Route[ExperimentalAgentOutdatedResponse]{EndpointExperimentalAgentOutdated}
var RouteExperimentalAttentionUi = Route[ExperimentalAttentionUiResponse]{EndpointExperimentalAttentionUi}
var RouteExperimentalCodemodeDeclarations = Route[ExperimentalCodemodeDeclarationsResponse]{EndpointExperimentalCodemodeDeclarations}
var RouteExperimentalCodemodeExecute = Route[ExperimentalCodemodeExecuteResponse]{EndpointExperimentalCodemodeExecute}
var RouteExperimentalEnvironmentLoad = Route[ExperimentalEnvironmentLoadResponse]{EndpointExperimentalEnvironmentLoad}
var RouteExperimentalGenerateDecisions = Route[ExperimentalGenerateDecisionsResponse]{EndpointExperimentalGenerateDecisions}
var RouteExperimentalHarnessSetup = Route[ExperimentalHarnessSetupResponse]{EndpointExperimentalHarnessSetup}
var RouteExperimentalMcpEvents = Route[ExperimentalMcpEventsResponse]{EndpointExperimentalMcpEvents}
var RouteExperimentalMcpRead = Route[ExperimentalMcpReadResponse]{EndpointExperimentalMcpRead}
var RouteExperimentalMcpSkills = Route[ExperimentalMcpSkillsResponse]{EndpointExperimentalMcpSkills}
var RouteExperimentalRuntimeDoctor = Route[ExperimentalRuntimeDoctorResponse]{EndpointExperimentalRuntimeDoctor}
var RouteExperimentalServerConcurrency = Route[ExperimentalServerConcurrencyResponse]{EndpointExperimentalServerConcurrency}
var RouteExperimentalServerRequests = Route[ExperimentalServerRequestsResponse]{EndpointExperimentalServerRequests}
var RouteExperimentalSessionChat = Route[ExperimentalSessionChatResponse]{EndpointExperimentalSessionChat}
var RouteExperimentalSessionControl = Route[ExperimentalSessionControlResponse]{EndpointExperimentalSessionControl}
var RouteExperimentalSessionTurns = Route[ExperimentalSessionTurnsResponse]{EndpointExperimentalSessionTurns}
var RouteExperimentalSessionTurnDiff = Route[ExperimentalSessionTurnDiffResponse]{EndpointExperimentalSessionTurnDiff}
var RouteExperimentalSessionLog = Route[ExperimentalSessionLogResponse]{EndpointExperimentalSessionLog}
var RouteExperimentalSessionQueue = Route[ExperimentalSessionQueueResponse]{EndpointExperimentalSessionQueue}
var RouteExperimentalSessionTakeBack = Route[ExperimentalSessionTakeBackResponse]{EndpointExperimentalSessionTakeBack}
var RouteExperimentalSessionRequests = Route[ExperimentalSessionRequestsResponse]{EndpointExperimentalSessionRequests}
var RouteExperimentalSessionTurnRestore = Route[ExperimentalSessionTurnRestoreResponse]{EndpointExperimentalSessionTurnRestore}
var RouteExperimentalSessionTranscript = Route[ExperimentalSessionTranscriptResponse]{EndpointExperimentalSessionTranscript}
var RouteExperimentalUsageList = Route[ExperimentalUsageListResponse]{EndpointExperimentalUsageList}
var RouteFsFind = Route[FsFindResponse]{EndpointFsFind}
var RouteHarnessList = Route[HarnessListResponse]{EndpointHarnessList}
var RouteHarnessGet = Route[HarnessGetResponse]{EndpointHarnessGet}
var RouteHarnessModels = Route[HarnessModelsResponse]{EndpointHarnessModels}
var RouteHookGuard = Route[HookGuardResponse]{EndpointHookGuard}
var RouteHookLive = Route[HookLiveResponse]{EndpointHookLive}
var RouteHookPrompt = Route[HookPromptResponse]{EndpointHookPrompt}
var RouteHookReady = Route[HookReadyResponse]{EndpointHookReady}
var RouteHookRequest = Route[HookRequestResponse]{EndpointHookRequest}
var RouteInboxTake = Route[InboxTakeResponse]{EndpointInboxTake}
var RouteInboxWait = Route[InboxWaitResponse]{EndpointInboxWait}
var RouteIntegrationList = Route[IntegrationListResponse]{EndpointIntegrationList}
var RouteIntegrationConnectOAuth = Route[IntegrationConnectOAuthResponse]{EndpointIntegrationConnectOAuth}
var RouteIntegrationOauthStatus = Route[IntegrationOauthStatusResponse]{EndpointIntegrationOauthStatus}
var RouteIssueList = Route[IssueListResponse]{EndpointIssueList}
var RouteIssueCreate = Route[IssueCreateResponse]{EndpointIssueCreate}
var RouteIssueGet = Route[IssueGetResponse]{EndpointIssueGet}
var RouteIssueUpdate = Route[IssueUpdateResponse]{EndpointIssueUpdate}
var RouteMcpList = Route[McpListResponse]{EndpointMcpList}
var RouteMcpAdd = Route[McpAddResponse]{EndpointMcpAdd}
var RouteMcpConnect = Route[McpConnectResponse]{EndpointMcpConnect}
var RouteMcpDescribe = Route[McpDescribeResponse]{EndpointMcpDescribe}
var RouteMcpCall = Route[McpCallResponse]{EndpointMcpCall}
var RouteMcpTools = Route[McpToolsResponse]{EndpointMcpTools}
var RouteMcpSearch = Route[McpSearchResponse]{EndpointMcpSearch}
var RoutePluginList = Route[PluginListResponse]{EndpointPluginList}
var RouteProjectList = Route[ProjectListResponse]{EndpointProjectList}
var RouteProjectCreate = Route[ProjectCreateResponse]{EndpointProjectCreate}
var RouteProjectCurrent = Route[ProjectCurrentResponse]{EndpointProjectCurrent}
var RouteProjectSearch = Route[ProjectSearchResponse]{EndpointProjectSearch}
var RouteProjectLocate = Route[ProjectLocateResponse]{EndpointProjectLocate}
var RouteProjectAdd = Route[ProjectAddResponse]{EndpointProjectAdd}
var RouteProjectMove = Route[ProjectMoveResponse]{EndpointProjectMove}
var RouteProjectArchive = Route[ProjectArchiveResponse]{EndpointProjectArchive}
var RouteRemoteHello = Route[RemoteHelloResponse]{EndpointRemoteHello}
var RouteRemoteLink = Route[RemoteLinkResponse]{EndpointRemoteLink}
var RouteRemoteRun = Route[RemoteRunResponse]{EndpointRemoteRun}
var RouteRemoteUnlink = Route[RemoteUnlinkResponse]{EndpointRemoteUnlink}
var RouteSecretList = Route[SecretListResponse]{EndpointSecretList}
var RouteSecretReadFile = Route[SecretReadFileResponse]{EndpointSecretReadFile}
var RouteSecretWriteFile = Route[SecretWriteFileResponse]{EndpointSecretWriteFile}
var RouteSecretGet = Route[SecretGetResponse]{EndpointSecretGet}
var RouteServerPing = Route[ServerPingResponse]{EndpointServerPing}
var RouteServerStop = Route[ServerStopResponse]{EndpointServerStop}
var RouteServerUpgrade = Route[ServerUpgradeResponse]{EndpointServerUpgrade}
var RouteSessionList = Route[SessionListResponse]{EndpointSessionList}
var RouteSessionAttach = Route[SessionAttachResponse]{EndpointSessionAttach}
var RouteSessionClaim = Route[SessionClaimResponse]{EndpointSessionClaim}
var RouteSessionLaunch = Route[SessionLaunchResponse]{EndpointSessionLaunch}
var RouteSessionLink = Route[SessionLinkResponse]{EndpointSessionLink}
var RouteSessionRun = Route[SessionRunResponse]{EndpointSessionRun}
var RouteSessionStatus = Route[SessionStatusResponse]{EndpointSessionStatus}
var RouteSessionUnlink = Route[SessionUnlinkResponse]{EndpointSessionUnlink}
var RouteSessionGet = Route[SessionGetResponse]{EndpointSessionGet}
var RouteSessionArchive = Route[SessionArchiveResponse]{EndpointSessionArchive}
var RouteSessionHandoff = Route[SessionHandoffResponse]{EndpointSessionHandoff}
var RouteSessionInterrupt = Route[SessionInterruptResponse]{EndpointSessionInterrupt}
var RouteSessionMarkSeen = Route[SessionMarkSeenResponse]{EndpointSessionMarkSeen}
var RouteSessionRead = Route[SessionReadResponse]{EndpointSessionRead}
var RouteSessionSend = Route[SessionSendResponse]{EndpointSessionSend}
var RouteSessionStop = Route[SessionStopResponse]{EndpointSessionStop}
var RouteVcsGet = Route[VcsGetResponse]{EndpointVcsGet}
var RouteVcsBase = Route[VcsBaseResponse]{EndpointVcsBase}
var RouteVcsDiff = Route[VcsDiffResponse]{EndpointVcsDiff}
var RouteVcsStatus = Route[VcsStatusResponse]{EndpointVcsStatus}
var RouteWebOpen = Route[WebOpenResponse]{EndpointWebOpen}
var RouteWorktreeList = Route[WorktreeListResponse]{EndpointWorktreeList}

func (r Route[T]) Decode(data []byte) error {
	var decoded T
	return json.Unmarshal(data, &decoded)
}

func DecodeAnswer(id string, data []byte) (bool, error) {
	switch id {
	case "agent.list":
		return true, RouteAgentList.Decode(data)
	case "attention.list":
		return true, RouteAttentionList.Decode(data)
	case "attention.open":
		return true, RouteAttentionOpen.Decode(data)
	case "attention.resolve":
		return true, RouteAttentionResolve.Decode(data)
	case "automation.list":
		return true, RouteAutomationList.Decode(data)
	case "automation.create":
		return true, RouteAutomationCreate.Decode(data)
	case "automation.get":
		return true, RouteAutomationGet.Decode(data)
	case "automation.update":
		return true, RouteAutomationUpdate.Decode(data)
	case "automation.pause":
		return true, RouteAutomationPause.Decode(data)
	case "automation.resume":
		return true, RouteAutomationResume.Decode(data)
	case "automation.runNow":
		return true, RouteAutomationRunNow.Decode(data)
	case "credential.list":
		return true, RouteCredentialList.Decode(data)
	case "debug.heapDump":
		return true, RouteDebugHeapDump.Decode(data)
	case "environment.list":
		return true, RouteEnvironmentList.Decode(data)
	case "environment.add":
		return true, RouteEnvironmentAdd.Decode(data)
	case "environment.revoke":
		return true, RouteEnvironmentRevoke.Decode(data)
	case "environment.invite":
		return true, RouteEnvironmentInvite.Decode(data)
	case "environment.remove":
		return true, RouteEnvironmentRemove.Decode(data)
	case "environment.connect":
		return true, RouteEnvironmentConnect.Decode(data)
	case "environment.upgrade":
		return true, RouteEnvironmentUpgrade.Decode(data)
	case "experimental.agent.outdated":
		return true, RouteExperimentalAgentOutdated.Decode(data)
	case "experimental.attention.ui":
		return true, RouteExperimentalAttentionUi.Decode(data)
	case "experimental.codemode.declarations":
		return true, RouteExperimentalCodemodeDeclarations.Decode(data)
	case "experimental.codemode.execute":
		return true, RouteExperimentalCodemodeExecute.Decode(data)
	case "experimental.environment.load":
		return true, RouteExperimentalEnvironmentLoad.Decode(data)
	case "experimental.generate.decisions":
		return true, RouteExperimentalGenerateDecisions.Decode(data)
	case "experimental.harness.setup":
		return true, RouteExperimentalHarnessSetup.Decode(data)
	case "experimental.mcp.events":
		return true, RouteExperimentalMcpEvents.Decode(data)
	case "experimental.mcp.read":
		return true, RouteExperimentalMcpRead.Decode(data)
	case "experimental.mcp.skills":
		return true, RouteExperimentalMcpSkills.Decode(data)
	case "experimental.runtime.doctor":
		return true, RouteExperimentalRuntimeDoctor.Decode(data)
	case "experimental.server.concurrency":
		return true, RouteExperimentalServerConcurrency.Decode(data)
	case "experimental.server.requests":
		return true, RouteExperimentalServerRequests.Decode(data)
	case "experimental.session.chat":
		return true, RouteExperimentalSessionChat.Decode(data)
	case "experimental.session.control":
		return true, RouteExperimentalSessionControl.Decode(data)
	case "experimental.session.turns":
		return true, RouteExperimentalSessionTurns.Decode(data)
	case "experimental.session.turnDiff":
		return true, RouteExperimentalSessionTurnDiff.Decode(data)
	case "experimental.session.log":
		return true, RouteExperimentalSessionLog.Decode(data)
	case "experimental.session.queue":
		return true, RouteExperimentalSessionQueue.Decode(data)
	case "experimental.session.takeBack":
		return true, RouteExperimentalSessionTakeBack.Decode(data)
	case "experimental.session.requests":
		return true, RouteExperimentalSessionRequests.Decode(data)
	case "experimental.session.turnRestore":
		return true, RouteExperimentalSessionTurnRestore.Decode(data)
	case "experimental.session.transcript":
		return true, RouteExperimentalSessionTranscript.Decode(data)
	case "experimental.usage.list":
		return true, RouteExperimentalUsageList.Decode(data)
	case "fs.find":
		return true, RouteFsFind.Decode(data)
	case "harness.list":
		return true, RouteHarnessList.Decode(data)
	case "harness.get":
		return true, RouteHarnessGet.Decode(data)
	case "harness.models":
		return true, RouteHarnessModels.Decode(data)
	case "hook.guard":
		return true, RouteHookGuard.Decode(data)
	case "hook.live":
		return true, RouteHookLive.Decode(data)
	case "hook.prompt":
		return true, RouteHookPrompt.Decode(data)
	case "hook.ready":
		return true, RouteHookReady.Decode(data)
	case "hook.request":
		return true, RouteHookRequest.Decode(data)
	case "inbox.take":
		return true, RouteInboxTake.Decode(data)
	case "inbox.wait":
		return true, RouteInboxWait.Decode(data)
	case "integration.list":
		return true, RouteIntegrationList.Decode(data)
	case "integration.connectOAuth":
		return true, RouteIntegrationConnectOAuth.Decode(data)
	case "integration.oauthStatus":
		return true, RouteIntegrationOauthStatus.Decode(data)
	case "issue.list":
		return true, RouteIssueList.Decode(data)
	case "issue.create":
		return true, RouteIssueCreate.Decode(data)
	case "issue.get":
		return true, RouteIssueGet.Decode(data)
	case "issue.update":
		return true, RouteIssueUpdate.Decode(data)
	case "mcp.list":
		return true, RouteMcpList.Decode(data)
	case "mcp.add":
		return true, RouteMcpAdd.Decode(data)
	case "mcp.connect":
		return true, RouteMcpConnect.Decode(data)
	case "mcp.describe":
		return true, RouteMcpDescribe.Decode(data)
	case "mcp.call":
		return true, RouteMcpCall.Decode(data)
	case "mcp.tools":
		return true, RouteMcpTools.Decode(data)
	case "mcp.search":
		return true, RouteMcpSearch.Decode(data)
	case "plugin.list":
		return true, RoutePluginList.Decode(data)
	case "project.list":
		return true, RouteProjectList.Decode(data)
	case "project.create":
		return true, RouteProjectCreate.Decode(data)
	case "project.current":
		return true, RouteProjectCurrent.Decode(data)
	case "project.search":
		return true, RouteProjectSearch.Decode(data)
	case "project.locate":
		return true, RouteProjectLocate.Decode(data)
	case "project.add":
		return true, RouteProjectAdd.Decode(data)
	case "project.move":
		return true, RouteProjectMove.Decode(data)
	case "project.archive":
		return true, RouteProjectArchive.Decode(data)
	case "remote.hello":
		return true, RouteRemoteHello.Decode(data)
	case "remote.link":
		return true, RouteRemoteLink.Decode(data)
	case "remote.run":
		return true, RouteRemoteRun.Decode(data)
	case "remote.unlink":
		return true, RouteRemoteUnlink.Decode(data)
	case "secret.list":
		return true, RouteSecretList.Decode(data)
	case "secret.readFile":
		return true, RouteSecretReadFile.Decode(data)
	case "secret.writeFile":
		return true, RouteSecretWriteFile.Decode(data)
	case "secret.get":
		return true, RouteSecretGet.Decode(data)
	case "server.ping":
		return true, RouteServerPing.Decode(data)
	case "server.stop":
		return true, RouteServerStop.Decode(data)
	case "server.upgrade":
		return true, RouteServerUpgrade.Decode(data)
	case "session.list":
		return true, RouteSessionList.Decode(data)
	case "session.attach":
		return true, RouteSessionAttach.Decode(data)
	case "session.claim":
		return true, RouteSessionClaim.Decode(data)
	case "session.launch":
		return true, RouteSessionLaunch.Decode(data)
	case "session.link":
		return true, RouteSessionLink.Decode(data)
	case "session.run":
		return true, RouteSessionRun.Decode(data)
	case "session.status":
		return true, RouteSessionStatus.Decode(data)
	case "session.unlink":
		return true, RouteSessionUnlink.Decode(data)
	case "session.get":
		return true, RouteSessionGet.Decode(data)
	case "session.archive":
		return true, RouteSessionArchive.Decode(data)
	case "session.handoff":
		return true, RouteSessionHandoff.Decode(data)
	case "session.interrupt":
		return true, RouteSessionInterrupt.Decode(data)
	case "session.markSeen":
		return true, RouteSessionMarkSeen.Decode(data)
	case "session.read":
		return true, RouteSessionRead.Decode(data)
	case "session.send":
		return true, RouteSessionSend.Decode(data)
	case "session.stop":
		return true, RouteSessionStop.Decode(data)
	case "vcs.get":
		return true, RouteVcsGet.Decode(data)
	case "vcs.base":
		return true, RouteVcsBase.Decode(data)
	case "vcs.diff":
		return true, RouteVcsDiff.Decode(data)
	case "vcs.status":
		return true, RouteVcsStatus.Decode(data)
	case "web.open":
		return true, RouteWebOpen.Decode(data)
	case "worktree.list":
		return true, RouteWorktreeList.Decode(data)
	}
	return false, nil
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

type AgentOutdated struct {
	SessionId   string  `json:"sessionId"`
	Agent       string  `json:"agent"`
	Harness     string  `json:"harness"`
	Integration *string `json:"integration" vibest:"nullable"`
	Working     bool    `json:"working"`
	Blocked     *string `json:"blocked" vibest:"nullable"`
}

func (v AgentOutdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentOutdated) UnmarshalJSON(data []byte) error {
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

type AgentRestartInput struct {
	SessionIds []string `json:"sessionIds"`
	AfterPid   *Float   `json:"afterPid,omitzero"`
}

func (v AgentRestartInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AgentRestartInput) UnmarshalJSON(data []byte) error {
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
	AttentionId AttentionId  `json:"attentionId"`
	ProjectId   string       `json:"projectId"`
	SessionId   *string      `json:"sessionId" vibest:"nullable"`
	IssueId     *IssueId     `json:"issueId" vibest:"nullable"`
	Summary     string       `json:"summary"`
	Ui          *AttentionUi `json:"ui" vibest:"nullable"`
	CreatedAt   Float        `json:"createdAt"`
	UpdatedAt   Float        `json:"updatedAt"`
	ResolvedAt  *Float       `json:"resolvedAt" vibest:"nullable"`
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
	Summary string       `json:"summary"`
	IssueId *string      `json:"issueId,omitzero"`
	Ui      *AttentionUi `json:"ui,omitzero"`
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
	Message     *string `json:"message,omitzero"`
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

type AttentionUi struct {
	Type   string `json:"type"`
	Source string `json:"source"`
}

func (v AttentionUi) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionUi) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AttentionUiMessages struct {
	Type     string            `json:"type"`
	Messages []json.RawMessage `json:"messages"`
}

func (v AttentionUiMessages) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *AttentionUiMessages) UnmarshalJSON(data []byte) error {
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
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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
	InvalidTarget *string                  `json:"invalidTarget,omitzero"`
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
	Outcome    string                   `json:"outcome"`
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
}

func (v CodeModeExecutionLimits) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecutionLimits) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionResultSucceeded struct {
	Value       json.RawMessage          `json:"value,omitzero"`
	Logs        []string                 `json:"logs"`
	Calls       []CodeModeToolCallRecord `json:"calls"`
	StoreWrites CodeModeStoreWrites      `json:"storeWrites"`
	Truncated   *bool                    `json:"truncated,omitzero"`
	OutputFile  *string                  `json:"outputFile,omitzero"`
}

func (v CodeModeExecutionResultSucceeded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecutionResultSucceeded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionResultFailed struct {
	Error      CodeModeExecutionError   `json:"error"`
	Logs       []string                 `json:"logs"`
	Calls      []CodeModeToolCallRecord `json:"calls"`
	Truncated  *bool                    `json:"truncated,omitzero"`
	OutputFile *string                  `json:"outputFile,omitzero"`
}

func (v CodeModeExecutionResultFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *CodeModeExecutionResultFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionResult struct {
	Succeeded *CodeModeExecutionResultSucceeded
	Failed    *CodeModeExecutionResultFailed
}

func (v CodeModeExecutionResult) MarshalJSON() ([]byte, error) {
	switch {
	case v.Succeeded != nil:
		return marshalTagged("outcome", "succeeded", v.Succeeded)
	case v.Failed != nil:
		return marshalTagged("outcome", "failed", v.Failed)
	}
	return nil, emptyEnum("CodeModeExecutionResult")
}

func (v CodeModeExecutionResult) serdeEnum() serdeEnum {
	return serdeEnum{name: "CodeModeExecutionResult", tag: "outcome", variants: []string{"succeeded", "failed"}}
}

func (v *CodeModeExecutionResult) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type CodeModeExecutionSuccess struct {
	Outcome     string                   `json:"outcome"`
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

type ConnectionCredentialInfoExperimental struct {
	Identity *string `json:"identity,omitzero"`
}

func (v ConnectionCredentialInfoExperimental) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConnectionCredentialInfoExperimental) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionCredentialInfo struct {
	Type         string                                `json:"type"`
	Id           CredentialID                          `json:"id"`
	Label        string                                `json:"label"`
	Method       ConnectionCredentialInfoMethod        `json:"method"`
	Status       *ConnectionStatus                     `json:"status,omitzero"`
	Experimental *ConnectionCredentialInfoExperimental `json:"experimental,omitzero"`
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

type ConnectionInfoCredentialExperimental struct {
	Identity *string `json:"identity,omitzero"`
}

func (v ConnectionInfoCredentialExperimental) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConnectionInfoCredentialExperimental) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ConnectionInfoCredential struct {
	Id           CredentialID                          `json:"id"`
	Label        string                                `json:"label"`
	Method       ConnectionInfoCredentialMethod        `json:"method"`
	Status       *ConnectionStatus                     `json:"status,omitzero"`
	Experimental *ConnectionInfoCredentialExperimental `json:"experimental,omitzero"`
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

type ControlNotOfferedEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v ControlNotOfferedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ControlNotOfferedEncoded) UnmarshalJSON(data []byte) error {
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

type DebugHeapDump struct {
	Path string `json:"path"`
}

func (v DebugHeapDump) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *DebugHeapDump) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type DebugHeapDumpInput struct {
	Path *string `json:"path,omitzero"`
}

func (v DebugHeapDumpInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *DebugHeapDumpInput) UnmarshalJSON(data []byte) error {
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

type EntryAttachInput struct {
	CallerEnv      map[string]string    `json:"callerEnv"`
	Runtime        *string              `json:"runtime,omitzero"`
	SessionId      *string              `json:"sessionId,omitzero"`
	HarnessSession *EntryHarnessSession `json:"harnessSession,omitzero"`
	Detach         *bool                `json:"detach,omitzero"`
	Agent          *string              `json:"agent,omitzero"`
}

func (v EntryAttachInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryAttachInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryAttachedPlaceTerminal struct {
	Runtime  string            `json:"runtime"`
	Terminal map[string]string `json:"terminal"`
}

func (v EntryAttachedPlaceTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryAttachedPlaceTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryAttachedPlaceLaunch struct {
	Runtime string `json:"runtime"`
}

func (v EntryAttachedPlaceLaunch) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryAttachedPlaceLaunch) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryAttachedPlace struct {
	Terminal *EntryAttachedPlaceTerminal
	Launch   *EntryAttachedPlaceLaunch
}

func (v EntryAttachedPlace) MarshalJSON() ([]byte, error) {
	switch {
	case v.Terminal != nil:
		return marshalTagged("type", "terminal", v.Terminal)
	case v.Launch != nil:
		return marshalTagged("type", "launch", v.Launch)
	}
	return nil, emptyEnum("EntryAttachedPlace")
}

func (v EntryAttachedPlace) serdeEnum() serdeEnum {
	return serdeEnum{name: "EntryAttachedPlace", tag: "type", variants: []string{"terminal", "launch"}}
}

func (v *EntryAttachedPlace) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryAttachedRunning struct {
	SessionId string            `json:"sessionId"`
	Harness   string            `json:"harness"`
	Location  string            `json:"location"`
	Runtime   string            `json:"runtime"`
	Terminal  map[string]string `json:"terminal"`
}

func (v EntryAttachedRunning) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryAttachedRunning) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryAttached struct {
	ProjectId string                `json:"projectId"`
	Directory string                `json:"directory"`
	Place     EntryAttachedPlace    `json:"place"`
	Running   *EntryAttachedRunning `json:"running" vibest:"nullable"`
}

func (v EntryAttached) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryAttached) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryClaimInput struct {
	SessionId      *string              `json:"sessionId,omitzero"`
	Harness        *string              `json:"harness,omitzero"`
	Agent          *string              `json:"agent,omitzero"`
	HarnessSession *EntryHarnessSession `json:"harnessSession,omitzero"`
	Terminal       map[string]string    `json:"terminal"`
	Runtime        *string              `json:"runtime,omitzero"`
	Provider       *string              `json:"provider,omitzero"`
	Model          *string              `json:"model,omitzero"`
	Pid            *Float               `json:"pid,omitzero"`
	Prompt         *string              `json:"prompt,omitzero"`
}

func (v EntryClaimInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryClaimInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryClaimedCommand struct {
	File string            `json:"file"`
	Args []string          `json:"args"`
	Env  map[string]string `json:"env"`
}

func (v EntryClaimedCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryClaimedCommand) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryClaimed struct {
	SessionId        string              `json:"sessionId"`
	Directory        string              `json:"directory"`
	HarnessSessionId *string             `json:"harnessSessionId" vibest:"nullable"`
	ProjectId        string              `json:"projectId"`
	Runtime          *string             `json:"runtime,omitzero"`
	RoutingSummary   *string             `json:"routingSummary,omitzero"`
	Command          EntryClaimedCommand `json:"command"`
}

func (v EntryClaimed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryClaimed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryHarnessSession string

const EntryHarnessSessionContinue EntryHarnessSession = "continue"
const EntryHarnessSessionNew EntryHarnessSession = "new"
const EntryHarnessSessionMove EntryHarnessSession = "move"

func (v EntryHarnessSession) serdeEnum() serdeEnum {
	return serdeEnum{name: "EntryHarnessSession", variants: []string{"continue", "new", "move"}}
}

func (v *EntryHarnessSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryLaunchInput struct {
	SessionId        *string              `json:"sessionId,omitzero"`
	HarnessSession   *EntryHarnessSession `json:"harnessSession,omitzero"`
	Harness          *string              `json:"harness,omitzero"`
	Provider         *string              `json:"provider,omitzero"`
	Model            *string              `json:"model,omitzero"`
	Agent            *string              `json:"agent,omitzero"`
	Focus            *bool                `json:"focus,omitzero"`
	CallerEnv        map[string]string    `json:"callerEnv,omitzero"`
	RuntimeSessionId *string              `json:"runtimeSessionId,omitzero"`
	Runtime          *string              `json:"runtime,omitzero"`
	Prompt           *string              `json:"prompt,omitzero"`
}

func (v EntryLaunchInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryLaunchInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EntryLaunched struct {
	SessionId      string            `json:"sessionId"`
	ProjectId      string            `json:"projectId"`
	Runtime        string            `json:"runtime"`
	Terminal       map[string]string `json:"terminal"`
	Location       string            `json:"location"`
	Attach         []string          `json:"attach" vibest:"nullable"`
	RoutingSummary *string           `json:"routingSummary,omitzero"`
}

func (v EntryLaunched) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EntryLaunched) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentAddInput struct {
	Name   string                 `json:"name"`
	Target EnvironmentDestination `json:"target"`
}

func (v EnvironmentAddInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentAddInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentAddedNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v EnvironmentAddedNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentAddedNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentAdded struct {
	Environment EnvironmentInfo             `json:"environment"`
	Notes       []EnvironmentAddedNotesItem `json:"notes"`
}

func (v EnvironmentAdded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentAdded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentAlreadyAddedEncoded struct {
	Tag           string         `json:"_tag"`
	Message       *string        `json:"message,omitzero"`
	Action        *string        `json:"action,omitzero"`
	ActionBy      *ErrorActionBy `json:"actionBy,omitzero"`
	Name          string         `json:"name"`
	EnvironmentID EnvironmentID  `json:"environmentId"`
}

func (v EnvironmentAlreadyAddedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentAlreadyAddedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentDestinationSsh struct {
	Destination string `json:"destination"`
}

func (v EnvironmentDestinationSsh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentDestinationSsh) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentDestinationIroh struct {
	Code string `json:"code"`
}

func (v EnvironmentDestinationIroh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentDestinationIroh) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentDestination struct {
	Ssh  *EnvironmentDestinationSsh
	Iroh *EnvironmentDestinationIroh
}

func (v EnvironmentDestination) MarshalJSON() ([]byte, error) {
	switch {
	case v.Ssh != nil:
		return marshalTagged("type", "ssh", v.Ssh)
	case v.Iroh != nil:
		return marshalTagged("type", "iroh", v.Iroh)
	}
	return nil, emptyEnum("EnvironmentDestination")
}

func (v EnvironmentDestination) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentDestination", tag: "type", variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentDestination) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v EnvironmentFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentGuest struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
	Connected     bool          `json:"connected"`
	CreatedAt     Float         `json:"createdAt"`
}

func (v EnvironmentGuest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentGuest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentHelloInput struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
	CallsMe       string        `json:"callsMe"`
}

func (v EnvironmentHelloInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentHelloInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentID = string

type EnvironmentIncompatibleEncodedTargetType string

const EnvironmentIncompatibleEncodedTargetTypeSsh EnvironmentIncompatibleEncodedTargetType = "ssh"
const EnvironmentIncompatibleEncodedTargetTypeIroh EnvironmentIncompatibleEncodedTargetType = "iroh"

func (v EnvironmentIncompatibleEncodedTargetType) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentIncompatibleEncodedTargetType", variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentIncompatibleEncodedTargetType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentIncompatibleEncoded struct {
	Tag           string                                    `json:"_tag"`
	Message       string                                    `json:"message"`
	Action        *string                                   `json:"action,omitzero"`
	ActionBy      *ErrorActionBy                            `json:"actionBy,omitzero"`
	EnvironmentID *EnvironmentID                            `json:"environmentId,omitzero"`
	TargetType    *EnvironmentIncompatibleEncodedTargetType `json:"targetType,omitzero"`
}

func (v EnvironmentIncompatibleEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentIncompatibleEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentInfoStatus string

const EnvironmentInfoStatusConnecting EnvironmentInfoStatus = "connecting"
const EnvironmentInfoStatusConnected EnvironmentInfoStatus = "connected"
const EnvironmentInfoStatusNeedsLogin EnvironmentInfoStatus = "needs_login"
const EnvironmentInfoStatusNeedsUpgrade EnvironmentInfoStatus = "needs_upgrade"
const EnvironmentInfoStatusUnreachable EnvironmentInfoStatus = "unreachable"

func (v EnvironmentInfoStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentInfoStatus", variants: []string{"connecting", "connected", "needs_login", "needs_upgrade", "unreachable"}}
}

func (v *EnvironmentInfoStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentInfoKind string

const EnvironmentInfoKindServer EnvironmentInfoKind = "server"
const EnvironmentInfoKindCloud EnvironmentInfoKind = "cloud"
const EnvironmentInfoKindLinux EnvironmentInfoKind = "linux"
const EnvironmentInfoKindDesktop EnvironmentInfoKind = "desktop"
const EnvironmentInfoKindLaptop EnvironmentInfoKind = "laptop"
const EnvironmentInfoKindMacMini EnvironmentInfoKind = "mac-mini"
const EnvironmentInfoKindMacStudio EnvironmentInfoKind = "mac-studio"

func (v EnvironmentInfoKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentInfoKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *EnvironmentInfoKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentInfoNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
	At      Float   `json:"at"`
}

func (v EnvironmentInfoNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentInfoNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentInfo struct {
	Name          string                     `json:"name"`
	EnvironmentID EnvironmentID              `json:"environmentId"`
	Target        EnvironmentTarget          `json:"target"`
	Status        EnvironmentInfoStatus      `json:"status"`
	Why           *string                    `json:"why,omitzero"`
	Kind          *EnvironmentInfoKind       `json:"kind,omitzero"`
	Version       *string                    `json:"version,omitzero"`
	Runtimes      []RuntimeStatus            `json:"runtimes,omitzero"`
	Here          []EnvironmentShown         `json:"here,omitzero"`
	Notes         []EnvironmentInfoNotesItem `json:"notes,omitzero"`
}

func (v EnvironmentInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentInviteFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v EnvironmentInviteFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentInviteFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentInviteTarget struct {
	Type string `json:"type"`
	Code string `json:"code"`
}

func (v EnvironmentInviteTarget) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentInviteTarget) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentInvited struct {
	Code      string `json:"code"`
	Name      string `json:"name"`
	ExpiresAt Float  `json:"expiresAt"`
}

func (v EnvironmentInvited) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentInvited) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentIrohTarget struct {
	Type string `json:"type"`
}

func (v EnvironmentIrohTarget) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentIrohTarget) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentNotFoundEncoded struct {
	Tag           string          `json:"_tag"`
	Message       string          `json:"message"`
	Action        *string         `json:"action,omitzero"`
	ActionBy      *ErrorActionBy  `json:"actionBy,omitzero"`
	EnvironmentID EnvironmentID   `json:"environmentId"`
	Known         []EnvironmentID `json:"known"`
}

func (v EnvironmentNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentPage struct {
	Data          []EnvironmentInfo  `json:"data"`
	Cursor        PageCursor         `json:"cursor"`
	EnvironmentID EnvironmentID      `json:"environmentId"`
	Guests        []EnvironmentGuest `json:"guests"`
}

func (v EnvironmentPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentRemovedNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v EnvironmentRemovedNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentRemovedNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentRemoved struct {
	EnvironmentID EnvironmentID                 `json:"environmentId"`
	Name          string                        `json:"name"`
	Notes         []EnvironmentRemovedNotesItem `json:"notes"`
}

func (v EnvironmentRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentReportKind string

const EnvironmentReportKindServer EnvironmentReportKind = "server"
const EnvironmentReportKindCloud EnvironmentReportKind = "cloud"
const EnvironmentReportKindLinux EnvironmentReportKind = "linux"
const EnvironmentReportKindDesktop EnvironmentReportKind = "desktop"
const EnvironmentReportKindLaptop EnvironmentReportKind = "laptop"
const EnvironmentReportKindMacMini EnvironmentReportKind = "mac-mini"
const EnvironmentReportKindMacStudio EnvironmentReportKind = "mac-studio"

func (v EnvironmentReportKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentReportKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *EnvironmentReportKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentReport struct {
	EnvironmentID EnvironmentID          `json:"environmentId"`
	Name          string                 `json:"name"`
	Version       string                 `json:"version"`
	Kind          *EnvironmentReportKind `json:"kind,omitzero"`
	Runtimes      []RuntimeStatus        `json:"runtimes,omitzero"`
}

func (v EnvironmentReport) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentReport) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentRevoked struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
}

func (v EnvironmentRevoked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentRevoked) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentShown struct {
	Runtime string  `json:"runtime"`
	Visible bool    `json:"visible"`
	As      *string `json:"as,omitzero"`
	Note    *string `json:"note,omitzero"`
}

func (v EnvironmentShown) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentShown) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentSshTarget struct {
	Type        string `json:"type"`
	Destination string `json:"destination"`
}

func (v EnvironmentSshTarget) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentSshTarget) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentTargetSsh struct {
	Destination string `json:"destination"`
}

func (v EnvironmentTargetSsh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentTargetSsh) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentTargetIroh struct{}

func (v EnvironmentTargetIroh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentTargetIroh) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentTarget struct {
	Ssh  *EnvironmentTargetSsh
	Iroh *EnvironmentTargetIroh
}

func (v EnvironmentTarget) MarshalJSON() ([]byte, error) {
	switch {
	case v.Ssh != nil:
		return marshalTagged("type", "ssh", v.Ssh)
	case v.Iroh != nil:
		return marshalTagged("type", "iroh", v.Iroh)
	}
	return nil, emptyEnum("EnvironmentTarget")
}

func (v EnvironmentTarget) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentTarget", tag: "type", variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentTarget) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentUnavailableEncodedStatus string

const EnvironmentUnavailableEncodedStatusConnecting EnvironmentUnavailableEncodedStatus = "connecting"
const EnvironmentUnavailableEncodedStatusConnected EnvironmentUnavailableEncodedStatus = "connected"
const EnvironmentUnavailableEncodedStatusNeedsLogin EnvironmentUnavailableEncodedStatus = "needs_login"
const EnvironmentUnavailableEncodedStatusNeedsUpgrade EnvironmentUnavailableEncodedStatus = "needs_upgrade"
const EnvironmentUnavailableEncodedStatusUnreachable EnvironmentUnavailableEncodedStatus = "unreachable"

func (v EnvironmentUnavailableEncodedStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentUnavailableEncodedStatus", variants: []string{"connecting", "connected", "needs_login", "needs_upgrade", "unreachable"}}
}

func (v *EnvironmentUnavailableEncodedStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentUnavailableEncodedTargetType string

const EnvironmentUnavailableEncodedTargetTypeSsh EnvironmentUnavailableEncodedTargetType = "ssh"
const EnvironmentUnavailableEncodedTargetTypeIroh EnvironmentUnavailableEncodedTargetType = "iroh"

func (v EnvironmentUnavailableEncodedTargetType) serdeEnum() serdeEnum {
	return serdeEnum{name: "EnvironmentUnavailableEncodedTargetType", variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentUnavailableEncodedTargetType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentUnavailableEncoded struct {
	Tag           string                                   `json:"_tag"`
	Message       string                                   `json:"message"`
	Action        *string                                  `json:"action,omitzero"`
	ActionBy      *ErrorActionBy                           `json:"actionBy,omitzero"`
	EnvironmentID *EnvironmentID                           `json:"environmentId,omitzero"`
	Status        EnvironmentUnavailableEncodedStatus      `json:"status"`
	TargetType    *EnvironmentUnavailableEncodedTargetType `json:"targetType,omitzero"`
}

func (v EnvironmentUnavailableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentUnavailableEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentUpgradeFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v EnvironmentUpgradeFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentUpgradeFailedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EnvironmentUpgradeInput struct {
	RestartAgents bool `json:"restartAgents"`
}

func (v EnvironmentUpgradeInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EnvironmentUpgradeInput) UnmarshalJSON(data []byte) error {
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

type FileEntryType string

const FileEntryTypeFile FileEntryType = "file"
const FileEntryTypeDirectory FileEntryType = "directory"

func (v FileEntryType) serdeEnum() serdeEnum {
	return serdeEnum{name: "FileEntryType", variants: []string{"file", "directory"}}
}

func (v *FileEntryType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FileEntry struct {
	Path       string        `json:"path"`
	Type       FileEntryType `json:"type"`
	Size       Float         `json:"size"`
	ModifiedAt Float         `json:"modifiedAt"`
}

func (v FileEntry) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FileEntry) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FileFindPage struct {
	Data     []FileEntry  `json:"data"`
	Cursor   PageCursor   `json:"cursor"`
	Location LocationInfo `json:"location"`
}

func (v FileFindPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FileFindPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FileNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Path     string         `json:"path"`
}

func (v FileNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FileNotFoundEncoded) UnmarshalJSON(data []byte) error {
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

type GuestNotFoundEncoded struct {
	Tag           string          `json:"_tag"`
	Message       string          `json:"message"`
	Action        *string         `json:"action,omitzero"`
	ActionBy      *ErrorActionBy  `json:"actionBy,omitzero"`
	EnvironmentID EnvironmentID   `json:"environmentId"`
	Known         []EnvironmentID `json:"known"`
}

func (v GuestNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *GuestNotFoundEncoded) UnmarshalJSON(data []byte) error {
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
	HarnessId  string              `json:"harnessId"`
	Binary     string              `json:"binary"`
	Version    *string             `json:"version,omitzero"`
	MinVersion *string             `json:"minVersion,omitzero"`
	Status     HarnessStatus       `json:"status"`
	Listing    HarnessListing      `json:"listing"`
	Upgrade    *HarnessUpgradePlan `json:"upgrade,omitzero"`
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
	Update  []string `json:"update"`
}

func (v HarnessStatusOutdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessStatusOutdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessStatusSetup struct {
	Message string   `json:"message"`
	Setup   []string `json:"setup"`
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

type HarnessUpgradeMethod string

const HarnessUpgradeMethodMise HarnessUpgradeMethod = "mise"
const HarnessUpgradeMethodBun HarnessUpgradeMethod = "bun"
const HarnessUpgradeMethodPnpm HarnessUpgradeMethod = "pnpm"
const HarnessUpgradeMethodNpm HarnessUpgradeMethod = "npm"
const HarnessUpgradeMethodBrew HarnessUpgradeMethod = "brew"
const HarnessUpgradeMethodSelf HarnessUpgradeMethod = "self"

func (v HarnessUpgradeMethod) serdeEnum() serdeEnum {
	return serdeEnum{name: "HarnessUpgradeMethod", variants: []string{"mise", "bun", "pnpm", "npm", "brew", "self"}}
}

func (v *HarnessUpgradeMethod) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessUpgradePlanRunEnvItem struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

func (v HarnessUpgradePlanRunEnvItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessUpgradePlanRunEnvItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessUpgradePlanRun struct {
	Method    HarnessUpgradeMethod           `json:"method"`
	Path      string                         `json:"path"`
	Argv      []string                       `json:"argv"`
	Env       []HarnessUpgradePlanRunEnvItem `json:"env"`
	Directory string                         `json:"directory"`
}

func (v HarnessUpgradePlanRun) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessUpgradePlanRun) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessUpgradePlanUnknown struct {
	Path string `json:"path"`
	Fix  string `json:"fix"`
}

func (v HarnessUpgradePlanUnknown) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessUpgradePlanUnknown) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessUpgradePlan struct {
	Run     *HarnessUpgradePlanRun
	Unknown *HarnessUpgradePlanUnknown
}

func (v HarnessUpgradePlan) MarshalJSON() ([]byte, error) {
	switch {
	case v.Run != nil:
		return marshalTagged("type", "run", v.Run)
	case v.Unknown != nil:
		return marshalTagged("type", "unknown", v.Unknown)
	}
	return nil, emptyEnum("HarnessUpgradePlan")
}

func (v HarnessUpgradePlan) serdeEnum() serdeEnum {
	return serdeEnum{name: "HarnessUpgradePlan", tag: "type", variants: []string{"run", "unknown"}}
}

func (v *HarnessUpgradePlan) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HarnessInstallInput struct {
	Reviewed *string `json:"reviewed" vibest:"nullable"`
}

func (v HarnessInstallInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HarnessInstallInput) UnmarshalJSON(data []byte) error {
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

type HookLive struct {
	Watched bool `json:"watched"`
}

func (v HookLive) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HookLive) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HookReady struct {
	ProcessId   *Float `json:"processId,omitzero"`
	ExecutionId *Float `json:"executionId,omitzero"`
}

func (v HookReady) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HookReady) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HookReadyInput struct {
	Pid              *int64  `json:"pid,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
}

func (v HookReadyInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HookReadyInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxSignalWake struct {
	Controls []SessionChatOrder `json:"controls,omitzero"`
}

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
	Notice       *string                       `json:"notice,omitzero"`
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

type IntegrationInfoExperimental struct {
	Status *ConnectionStatus `json:"status,omitzero"`
}

func (v IntegrationInfoExperimental) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationInfoExperimental) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationInfo struct {
	Id           IntegrationID                `json:"id"`
	Name         string                       `json:"name"`
	Metadata     map[string]json.RawMessage   `json:"metadata,omitzero"`
	Methods      []IntegrationMethod          `json:"methods"`
	Connections  []ConnectionInfo             `json:"connections"`
	Experimental *IntegrationInfoExperimental `json:"experimental,omitzero"`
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

type IntegrationConnectKeyInput struct {
	Key   string  `json:"key"`
	Label *string `json:"label,omitzero"`
}

func (v IntegrationConnectKeyInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationConnectKeyInput) UnmarshalJSON(data []byte) error {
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

type IntegrationOAuthCompleteInput struct {
	Code *string `json:"code,omitzero"`
}

func (v IntegrationOAuthCompleteInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IntegrationOAuthCompleteInput) UnmarshalJSON(data []byte) error {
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
	Sessions  []SessionRef `json:"sessions,omitzero"`
	Artifacts []string     `json:"artifacts,omitzero"`
}

func (v IssueCreateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueCreateInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IssueId = string

type IssueInfo struct {
	IssueId   IssueId      `json:"issueId"`
	ProjectId string       `json:"projectId"`
	Number    int64        `json:"number"`
	Title     string       `json:"title"`
	Status    IssueStatus  `json:"status"`
	Sessions  []SessionRef `json:"sessions"`
	Artifacts []string     `json:"artifacts"`
	CreatedAt Float        `json:"createdAt"`
	UpdatedAt Float        `json:"updatedAt"`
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

type IssueResult struct {
	Issue    IssueInfo     `json:"issue"`
	Sessions []SessionInfo `json:"sessions"`
}

func (v IssueResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueResult) UnmarshalJSON(data []byte) error {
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
	AddSessions     []SessionRef `json:"addSessions,omitzero"`
	RemoveSessions  []SessionRef `json:"removeSessions,omitzero"`
	AddArtifacts    []string     `json:"addArtifacts,omitzero"`
	RemoveArtifacts []string     `json:"removeArtifacts,omitzero"`
}

func (v IssueUpdateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *IssueUpdateInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type LocationInfoSession struct {
	SessionId string `json:"sessionId"`
	Directory string `json:"directory"`
}

func (v LocationInfoSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *LocationInfoSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type LocationInfoProject struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v LocationInfoProject) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *LocationInfoProject) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type LocationInfoFolder struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v LocationInfoFolder) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *LocationInfoFolder) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type LocationInfo struct {
	Session *LocationInfoSession
	Project *LocationInfoProject
	Folder  *LocationInfoFolder
}

func (v LocationInfo) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Project != nil:
		return marshalTagged("type", "project", v.Project)
	case v.Folder != nil:
		return marshalTagged("type", "folder", v.Folder)
	}
	return nil, emptyEnum("LocationInfo")
}

func (v LocationInfo) serdeEnum() serdeEnum {
	return serdeEnum{name: "LocationInfo", tag: "type", variants: []string{"session", "project", "folder"}}
}

func (v *LocationInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type LocationNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId *string        `json:"sessionId,omitzero"`
	ProjectId *string        `json:"projectId,omitzero"`
}

func (v LocationNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *LocationNotFoundEncoded) UnmarshalJSON(data []byte) error {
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

type McpCallInput struct {
	Arguments map[string]json.RawMessage `json:"arguments,omitzero"`
	MaxBytes  *Float                     `json:"maxBytes,omitzero"`
}

func (v McpCallInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpCallInput) UnmarshalJSON(data []byte) error {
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

type McpReadInput struct {
	Uri      string `json:"uri"`
	MaxBytes *Float `json:"maxBytes,omitzero"`
}

func (v McpReadInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *McpReadInput) UnmarshalJSON(data []byte) error {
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
	Pool         *bool                  `json:"pool,omitzero"`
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
	Data     []McpServerInfo `json:"data"`
	Cursor   PageCursor      `json:"cursor"`
	Problems []string        `json:"problems"`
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

type MessageNotQueuedEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	MessageId Float          `json:"messageId"`
}

func (v MessageNotQueuedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *MessageNotQueuedEncoded) UnmarshalJSON(data []byte) error {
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

type OutboxAck struct {
	ItemIds []string `json:"itemIds"`
}

func (v OutboxAck) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *OutboxAck) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type OutdatedAgentPage struct {
	Data   []AgentOutdated `json:"data"`
	Cursor PageCursor      `json:"cursor"`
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
	Data     []PluginPageDataItem `json:"data"`
	Cursor   PageCursor           `json:"cursor"`
	Problems []string             `json:"problems"`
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

type ProjectAddInput struct {
	Directory string `json:"directory"`
}

func (v ProjectAddInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectAddInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchiveInput struct {
	Force *bool `json:"force,omitzero"`
}

func (v ProjectArchiveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchiveInput) UnmarshalJSON(data []byte) error {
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

type ProjectArchivedKeptWorktreesItem struct {
	SessionId string   `json:"sessionId"`
	Path      string   `json:"path"`
	Reasons   []string `json:"reasons"`
}

func (v ProjectArchivedKeptWorktreesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchivedKeptWorktreesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectArchived struct {
	ProjectId           string                             `json:"projectId"`
	ArchivedSessionIds  []string                           `json:"archivedSessionIds"`
	KeptWorktrees       []ProjectArchivedKeptWorktreesItem `json:"keptWorktrees"`
	PausedAutomationIds []string                           `json:"pausedAutomationIds"`
}

func (v ProjectArchived) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectArchived) UnmarshalJSON(data []byte) error {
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

type ProjectCloneInput struct {
	Url       string  `json:"url"`
	Directory *string `json:"directory,omitzero"`
}

func (v ProjectCloneInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCloneInput) UnmarshalJSON(data []byte) error {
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

type ProjectCreateInput struct {
	Directory    string   `json:"directory"`
	Repositories []string `json:"repositories"`
}

func (v ProjectCreateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCreateInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCreatedFoldersItem struct {
	Name        string   `json:"name"`
	Source      string   `json:"source"`
	Path        string   `json:"path"`
	Branch      string   `json:"branch"`
	Url         *string  `json:"url,omitzero"`
	Uncommitted []string `json:"uncommitted"`
}

func (v ProjectCreatedFoldersItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCreatedFoldersItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectCreated struct {
	Directory string                      `json:"directory"`
	Folders   []ProjectCreatedFoldersItem `json:"folders"`
}

func (v ProjectCreated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectCreated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectFolder struct {
	Directory   string `json:"directory"`
	Preferences string `json:"preferences"`
	Notes       string `json:"notes"`
	Memory      string `json:"memory"`
	Artifacts   string `json:"artifacts"`
}

func (v ProjectFolder) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectFolder) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectInfo struct {
	ProjectId     string              `json:"projectId"`
	Directory     string              `json:"directory"`
	ArchivedAt    *Float              `json:"archivedAt" vibest:"nullable"`
	Repositories  []ProjectRepository `json:"repositories"`
	EnvironmentID *EnvironmentID      `json:"environmentId,omitzero"`
}

func (v ProjectInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectMoveInput struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func (v ProjectMoveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectMoveInput) UnmarshalJSON(data []byte) error {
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

type ProjectMoved struct {
	ProjectId string   `json:"projectId"`
	From      string   `json:"from"`
	To        string   `json:"to"`
	Repaired  []string `json:"repaired"`
	Manual    []string `json:"manual"`
}

func (v ProjectMoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectMoved) UnmarshalJSON(data []byte) error {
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

type ProjectPage struct {
	Data   []ProjectInfo `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v ProjectPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ProjectRepository struct {
	Path     string  `json:"path"`
	Identity *string `json:"identity" vibest:"nullable"`
}

func (v ProjectRepository) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ProjectRepository) UnmarshalJSON(data []byte) error {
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
	Tag              string         `json:"_tag"`
	Message          string         `json:"message"`
	Action           string         `json:"action"`
	ActionBy         *ErrorActionBy `json:"actionBy,omitzero"`
	Protocol         Float          `json:"protocol"`
	Version          string         `json:"version"`
	Method           string         `json:"method"`
	CallerProtocol   *string        `json:"callerProtocol" vibest:"nullable"`
	Generation       *Float         `json:"generation,omitzero"`
	CallerGeneration *string        `json:"callerGeneration,omitzero"`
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

type RequestConflictEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v RequestConflictEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RequestConflictEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RequestCountPage struct {
	Data   []ServerRequestCount `json:"data"`
	Cursor PageCursor           `json:"cursor"`
}

func (v RequestCountPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RequestCountPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RequestId = string

type RequestNotOpenEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	RequestId string         `json:"requestId"`
}

func (v RequestNotOpenEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RequestNotOpenEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeCheckChecksItem struct {
	Ok      bool    `json:"ok"`
	Subject *string `json:"subject,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v RuntimeCheckChecksItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeCheckChecksItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeCheck struct {
	Runtime string                   `json:"runtime"`
	Status  string                   `json:"status"`
	Reason  *string                  `json:"reason,omitzero"`
	Name    string                   `json:"name"`
	Checks  []RuntimeCheckChecksItem `json:"checks"`
}

func (v RuntimeCheck) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeCheck) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeCheckInput struct {
	Harnesses []string `json:"harnesses"`
}

func (v RuntimeCheckInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeCheckInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeDoctorPage struct {
	Data   []RuntimeCheck `json:"data"`
	Cursor PageCursor     `json:"cursor"`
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

type RuntimeStatusStatus string

const RuntimeStatusStatusOnline RuntimeStatusStatus = "online"
const RuntimeStatusStatusOffline RuntimeStatusStatus = "offline"
const RuntimeStatusStatusBlocked RuntimeStatusStatus = "blocked"

func (v RuntimeStatusStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "RuntimeStatusStatus", variants: []string{"online", "offline", "blocked"}}
}

func (v *RuntimeStatusStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RuntimeStatus struct {
	Runtime string              `json:"runtime"`
	Status  RuntimeStatusStatus `json:"status"`
	Reason  *string             `json:"reason,omitzero"`
	Link    map[string]string   `json:"link,omitzero"`
}

func (v RuntimeStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RuntimeStatus) UnmarshalJSON(data []byte) error {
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

type SecretFileRead struct {
	Content string `json:"content"`
}

func (v SecretFileRead) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretFileRead) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretFileReadInput struct {
	Path string `json:"path"`
}

func (v SecretFileReadInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretFileReadInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretFileWriteInput struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

func (v SecretFileWriteInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretFileWriteInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SecretFileWritten struct {
	Restored Float `json:"restored"`
}

func (v SecretFileWritten) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretFileWritten) UnmarshalJSON(data []byte) error {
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

type SecretSetInput struct {
	Value       string  `json:"value"`
	Description *string `json:"description,omitzero"`
}

func (v SecretSetInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SecretSetInput) UnmarshalJSON(data []byte) error {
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

type ServerConcurrency struct {
	Max         *Float   `json:"max" vibest:"nullable"`
	Problems    []string `json:"problems"`
	Unsupported []string `json:"unsupported"`
}

func (v ServerConcurrency) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerConcurrency) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerInfoKind string

const ServerInfoKindServer ServerInfoKind = "server"
const ServerInfoKindCloud ServerInfoKind = "cloud"
const ServerInfoKindLinux ServerInfoKind = "linux"
const ServerInfoKindDesktop ServerInfoKind = "desktop"
const ServerInfoKindLaptop ServerInfoKind = "laptop"
const ServerInfoKindMacMini ServerInfoKind = "mac-mini"
const ServerInfoKindMacStudio ServerInfoKind = "mac-studio"

func (v ServerInfoKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "ServerInfoKind", variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *ServerInfoKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerInfo struct {
	Protocol     *Float          `json:"protocol,omitzero"`
	Version      string          `json:"version"`
	Kind         *ServerInfoKind `json:"kind,omitzero"`
	Runtimes     []ServerRuntime `json:"runtimes,omitzero"`
	Update       *ServerUpdate   `json:"update,omitzero"`
	Pid          *Float          `json:"pid,omitzero"`
	Instance     *string         `json:"instance,omitzero"`
	Command      []string        `json:"command,omitzero"`
	StartedAt    *Float          `json:"startedAt,omitzero"`
	Capabilities map[string]bool `json:"capabilities,omitzero"`
	Generation   *Float          `json:"generation,omitzero"`
	Remote       []string        `json:"remote,omitzero"`
}

func (v ServerInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerRequestCount struct {
	Method string `json:"method"`
	Route  string `json:"route"`
	Status Float  `json:"status"`
	Count  Float  `json:"count"`
}

func (v ServerRequestCount) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerRequestCount) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerRuntime struct {
	Kind   string  `json:"kind"`
	Status string  `json:"status"`
	Reason *string `json:"reason,omitzero"`
}

func (v ServerRuntime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerRuntime) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerStopInput struct {
	Instance string `json:"instance"`
}

func (v ServerStopInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerStopInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerStopped struct {
	Instance string `json:"instance"`
}

func (v ServerStopped) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerStopped) UnmarshalJSON(data []byte) error {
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

type ServerUpdate struct {
	Checked  *Float  `json:"checked" vibest:"nullable"`
	Latest   *string `json:"latest" vibest:"nullable"`
	Checking bool    `json:"checking"`
}

func (v ServerUpdate) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerUpdate) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerUpgradeInput struct {
	Version       string `json:"version"`
	RestartAgents bool   `json:"restartAgents"`
}

func (v ServerUpgradeInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerUpgradeInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ServerUpgraded struct {
	Version string `json:"version"`
}

func (v ServerUpgraded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ServerUpgraded) UnmarshalJSON(data []byte) error {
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

type SessionAckNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v SessionAckNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAckNotesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAck struct {
	SessionId     string                `json:"sessionId"`
	EnvironmentID *EnvironmentID        `json:"environmentId,omitzero"`
	Message       *string               `json:"message,omitzero"`
	Notes         []SessionAckNotesItem `json:"notes,omitzero"`
}

func (v SessionAck) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAck) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveInput struct {
	KeepWorktree *bool `json:"keepWorktree,omitzero"`
	Yes          *bool `json:"yes,omitzero"`
}

func (v SessionArchiveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveRefusedEncodedQueuedItem struct {
	Sender  string `json:"sender"`
	Excerpt string `json:"excerpt"`
}

func (v SessionArchiveRefusedEncodedQueuedItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveRefusedEncodedQueuedItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveRefusedEncoded struct {
	Tag       string                                   `json:"_tag"`
	Message   *string                                  `json:"message,omitzero"`
	Action    *string                                  `json:"action,omitzero"`
	ActionBy  *ErrorActionBy                           `json:"actionBy,omitzero"`
	SessionId string                                   `json:"sessionId"`
	Queued    []SessionArchiveRefusedEncodedQueuedItem `json:"queued"`
}

func (v SessionArchiveRefusedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveRefusedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAskedPermissionKind string

const SessionAskedPermissionKindCommand SessionAskedPermissionKind = "command"
const SessionAskedPermissionKindEdit SessionAskedPermissionKind = "edit"
const SessionAskedPermissionKindRead SessionAskedPermissionKind = "read"
const SessionAskedPermissionKindSearch SessionAskedPermissionKind = "search"
const SessionAskedPermissionKindWeb SessionAskedPermissionKind = "web"
const SessionAskedPermissionKindAgent SessionAskedPermissionKind = "agent"
const SessionAskedPermissionKindOther SessionAskedPermissionKind = "other"

func (v SessionAskedPermissionKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionAskedPermissionKind", variants: []string{"command", "edit", "read", "search", "web", "agent", "other"}}
}

func (v *SessionAskedPermissionKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAskedPermission struct {
	ToolName string                     `json:"toolName"`
	Kind     SessionAskedPermissionKind `json:"kind"`
	Title    string                     `json:"title"`
	Detail   string                     `json:"detail"`
	Facts    []string                   `json:"facts"`
	Options  []SessionRequestOption     `json:"options"`
}

func (v SessionAskedPermission) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAskedPermission) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAskedQuestion struct {
	Questions []SessionRequestQuestion `json:"questions"`
}

func (v SessionAskedQuestion) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAskedQuestion) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAskedPlan struct {
	Plan    string                 `json:"plan"`
	Facts   []string               `json:"facts"`
	Options []SessionRequestOption `json:"options"`
}

func (v SessionAskedPlan) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionAskedPlan) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionAsked struct {
	Permission *SessionAskedPermission
	Question   *SessionAskedQuestion
	Plan       *SessionAskedPlan
}

func (v SessionAsked) MarshalJSON() ([]byte, error) {
	switch {
	case v.Permission != nil:
		return marshalTagged("type", "permission", v.Permission)
	case v.Question != nil:
		return marshalTagged("type", "question", v.Question)
	case v.Plan != nil:
		return marshalTagged("type", "plan", v.Plan)
	}
	return nil, emptyEnum("SessionAsked")
}

func (v SessionAsked) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionAsked", tag: "type", variants: []string{"permission", "question", "plan"}}
}

func (v *SessionAsked) UnmarshalJSON(data []byte) error {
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

type SessionChatChanges string

const SessionChatChangesSession SessionChatChanges = "session"
const SessionChatChangesDefault SessionChatChanges = "default"

func (v SessionChatChanges) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionChatChanges", variants: []string{"session", "default"}}
}

func (v *SessionChatChanges) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChat struct {
	Model            *SessionChatModel    `json:"model" vibest:"nullable"`
	Effort           *string              `json:"effort" vibest:"nullable"`
	Efforts          []string             `json:"efforts"`
	Context          *SessionChatContext  `json:"context" vibest:"nullable"`
	Commands         []SessionChatCommand `json:"commands"`
	TerminalCommands []string             `json:"terminalCommands"`
	Changes          *SessionChatChanges  `json:"changes" vibest:"nullable"`
	Controls         []SessionChatAsked   `json:"controls"`
}

func (v SessionChat) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChat) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatAskedStatus string

const SessionChatAskedStatusWaiting SessionChatAskedStatus = "waiting"
const SessionChatAskedStatusDone SessionChatAskedStatus = "done"
const SessionChatAskedStatusFailed SessionChatAskedStatus = "failed"

func (v SessionChatAskedStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionChatAskedStatus", variants: []string{"waiting", "done", "failed"}}
}

func (v *SessionChatAskedStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatAsked struct {
	ControlId string                 `json:"controlId"`
	Control   SessionChatControl     `json:"control"`
	Status    SessionChatAskedStatus `json:"status"`
	Text      *string                `json:"text" vibest:"nullable"`
}

func (v SessionChatAsked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatAsked) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatCommand struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

func (v SessionChatCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatCommand) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatContext struct {
	Tokens *Float `json:"tokens" vibest:"nullable"`
	Window Float  `json:"window"`
}

func (v SessionChatContext) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatContext) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatControlModel struct {
	Provider *string `json:"provider" vibest:"nullable"`
	Model    string  `json:"model"`
}

func (v SessionChatControlModel) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatControlModel) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatControlEffort struct {
	Effort string `json:"effort"`
}

func (v SessionChatControlEffort) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatControlEffort) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatControlCommand struct {
	Name string `json:"name"`
	Args string `json:"args"`
}

func (v SessionChatControlCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatControlCommand) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatControl struct {
	Model   *SessionChatControlModel
	Effort  *SessionChatControlEffort
	Command *SessionChatControlCommand
}

func (v SessionChatControl) MarshalJSON() ([]byte, error) {
	switch {
	case v.Model != nil:
		return marshalTagged("type", "model", v.Model)
	case v.Effort != nil:
		return marshalTagged("type", "effort", v.Effort)
	case v.Command != nil:
		return marshalTagged("type", "command", v.Command)
	}
	return nil, emptyEnum("SessionChatControl")
}

func (v SessionChatControl) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionChatControl", tag: "type", variants: []string{"model", "effort", "command"}}
}

func (v *SessionChatControl) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatEnded struct {
	Outcome SessionChatOutcome `json:"outcome"`
}

func (v SessionChatEnded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatEnded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatFacts struct {
	Model            *SessionChatModel    `json:"model" vibest:"nullable"`
	Effort           *string              `json:"effort" vibest:"nullable"`
	Efforts          []string             `json:"efforts" vibest:"nullable"`
	Context          *SessionChatContext  `json:"context" vibest:"nullable"`
	Commands         []SessionChatCommand `json:"commands"`
	TerminalCommands []string             `json:"terminalCommands"`
}

func (v SessionChatFacts) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatFacts) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatModel struct {
	Provider *string `json:"provider" vibest:"nullable"`
	Model    string  `json:"model"`
}

func (v SessionChatModel) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatModel) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatOrder struct {
	ControlId string             `json:"controlId"`
	Control   SessionChatControl `json:"control"`
}

func (v SessionChatOrder) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatOrder) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatOutcomeStatus string

const SessionChatOutcomeStatusDone SessionChatOutcomeStatus = "done"
const SessionChatOutcomeStatusFailed SessionChatOutcomeStatus = "failed"

func (v SessionChatOutcomeStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionChatOutcomeStatus", variants: []string{"done", "failed"}}
}

func (v *SessionChatOutcomeStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatOutcome struct {
	ControlId string                   `json:"controlId"`
	Status    SessionChatOutcomeStatus `json:"status"`
	Text      *string                  `json:"text" vibest:"nullable"`
}

func (v SessionChatOutcome) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionChatOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionChatReport struct {
	SessionChatFacts *SessionChatFacts
	SessionChatEnded *SessionChatEnded
}

func (v SessionChatReport) MarshalJSON() ([]byte, error) {
	switch {
	case v.SessionChatFacts != nil:
		return json.Marshal(v.SessionChatFacts)
	case v.SessionChatEnded != nil:
		return json.Marshal(v.SessionChatEnded)
	}
	return nil, emptyEnum("SessionChatReport")
}

func (v SessionChatReport) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionChatReport", untagged: true}
}

func (v *SessionChatReport) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionEdge struct {
	From SessionRef `json:"from"`
	To   SessionRef `json:"to"`
}

func (v SessionEdge) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionEdge) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionEdges struct {
	Edges []SessionEdge `json:"edges"`
}

func (v SessionEdges) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionEdges) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionExecutionOutcome string

const SessionExecutionOutcomeCompleted SessionExecutionOutcome = "completed"
const SessionExecutionOutcomeFailed SessionExecutionOutcome = "failed"
const SessionExecutionOutcomeInterrupted SessionExecutionOutcome = "interrupted"
const SessionExecutionOutcomeLost SessionExecutionOutcome = "lost"
const SessionExecutionOutcomeNotStarted SessionExecutionOutcome = "not_started"

func (v SessionExecutionOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionExecutionOutcome", variants: []string{"completed", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionExecutionOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionExecution struct {
	ExecutionId Float                    `json:"executionId"`
	Outcome     *SessionExecutionOutcome `json:"outcome" vibest:"nullable"`
	Summary     string                   `json:"summary"`
	EndedAt     *Float                   `json:"endedAt" vibest:"nullable"`
}

func (v SessionExecution) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionExecution) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGitKnown struct {
	Branch string `json:"branch"`
	Pushed bool   `json:"pushed"`
	Saved  bool   `json:"saved"`
	Why    string `json:"why"`
}

func (v SessionGitKnown) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGitKnown) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGitUnknown struct {
	Error string `json:"error"`
}

func (v SessionGitUnknown) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionGitUnknown) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionGit struct {
	Known   *SessionGitKnown
	Unknown *SessionGitUnknown
}

func (v SessionGit) MarshalJSON() ([]byte, error) {
	switch {
	case v.Known != nil:
		return marshalTagged("type", "known", v.Known)
	case v.Unknown != nil:
		return marshalTagged("type", "unknown", v.Unknown)
	}
	return nil, emptyEnum("SessionGit")
}

func (v SessionGit) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionGit", tag: "type", variants: []string{"known", "unknown"}}
}

func (v *SessionGit) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionHandoffInput struct {
	Harness  *string `json:"harness,omitzero"`
	Provider *string `json:"provider,omitzero"`
	Model    *string `json:"model,omitzero"`
}

func (v SessionHandoffInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionHandoffInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionInfoRoutingTraceItemOutcome string

const SessionInfoRoutingTraceItemOutcomeOk SessionInfoRoutingTraceItemOutcome = "ok"
const SessionInfoRoutingTraceItemOutcomeRefused SessionInfoRoutingTraceItemOutcome = "refused"
const SessionInfoRoutingTraceItemOutcomeCrashed SessionInfoRoutingTraceItemOutcome = "crashed"
const SessionInfoRoutingTraceItemOutcomeTimeout SessionInfoRoutingTraceItemOutcome = "timeout"

func (v SessionInfoRoutingTraceItemOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionInfoRoutingTraceItemOutcome", variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *SessionInfoRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionInfoRoutingTraceItemChangesItem struct {
	Field     string          `json:"field"`
	From      json.RawMessage `json:"from,omitzero"`
	To        json.RawMessage `json:"to,omitzero"`
	Overwrote *string         `json:"overwrote,omitzero"`
}

func (v SessionInfoRoutingTraceItemChangesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionInfoRoutingTraceItemChangesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionInfoRoutingTraceItem struct {
	Plugin     string                                   `json:"plugin"`
	Hook       string                                   `json:"hook"`
	Outcome    SessionInfoRoutingTraceItemOutcome       `json:"outcome"`
	DurationMs Float                                    `json:"durationMs"`
	Changes    []SessionInfoRoutingTraceItemChangesItem `json:"changes"`
	Reason     *string                                  `json:"reason,omitzero"`
	Error      *string                                  `json:"error,omitzero"`
}

func (v SessionInfoRoutingTraceItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionInfoRoutingTraceItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionInfoRouting struct {
	Decisions map[string]string             `json:"decisions"`
	Trace     []SessionInfoRoutingTraceItem `json:"trace"`
}

func (v SessionInfoRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionInfoRouting) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionInfoTerminal struct {
	Runtime       string            `json:"runtime"`
	EnvironmentID *EnvironmentID    `json:"environmentId,omitzero"`
	Target        map[string]string `json:"target"`
}

func (v SessionInfoTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionInfoTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionInfo struct {
	EnvironmentID   EnvironmentID        `json:"environmentId"`
	SessionId       string               `json:"sessionId"`
	ProjectId       string               `json:"projectId"`
	ParentSessionId *string              `json:"parentSessionId" vibest:"nullable"`
	Title           string               `json:"title"`
	Agent           string               `json:"agent"`
	Harness         string               `json:"harness"`
	Provider        *string              `json:"provider" vibest:"nullable"`
	Model           *string              `json:"model" vibest:"nullable"`
	Runtime         string               `json:"runtime"`
	Routing         *SessionInfoRouting  `json:"routing,omitzero"`
	Directory       string               `json:"directory"`
	Terminal        *SessionInfoTerminal `json:"terminal" vibest:"nullable"`
	To              []SessionRef         `json:"to"`
	Task            *string              `json:"task" vibest:"nullable"`
	Execution       *SessionExecution    `json:"execution" vibest:"nullable"`
	State           SessionState         `json:"state"`
	Needs           *SessionNeeds        `json:"needs,omitzero"`
	CreatedAt       Float                `json:"createdAt"`
	ActiveAt        Float                `json:"activeAt"`
}

func (v SessionInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionInfo) UnmarshalJSON(data []byte) error {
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

type SessionLinkInputSpecMutual struct {
	Sessions []SessionRef `json:"sessions"`
}

func (v SessionLinkInputSpecMutual) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkInputSpecMutual) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkInputSpecDirected struct {
	From []SessionRef `json:"from"`
	To   []SessionRef `json:"to"`
}

func (v SessionLinkInputSpecDirected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkInputSpecDirected) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkInputSpecChain struct {
	Sessions []SessionRef `json:"sessions"`
}

func (v SessionLinkInputSpecChain) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkInputSpecChain) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkInputSpec struct {
	Mutual   *SessionLinkInputSpecMutual
	Directed *SessionLinkInputSpecDirected
	Chain    *SessionLinkInputSpecChain
}

func (v SessionLinkInputSpec) MarshalJSON() ([]byte, error) {
	switch {
	case v.Mutual != nil:
		return marshalTagged("type", "mutual", v.Mutual)
	case v.Directed != nil:
		return marshalTagged("type", "directed", v.Directed)
	case v.Chain != nil:
		return marshalTagged("type", "chain", v.Chain)
	}
	return nil, emptyEnum("SessionLinkInputSpec")
}

func (v SessionLinkInputSpec) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionLinkInputSpec", tag: "type", variants: []string{"mutual", "directed", "chain"}}
}

func (v *SessionLinkInputSpec) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLinkInput struct {
	Spec SessionLinkInputSpec `json:"spec"`
}

func (v SessionLinkInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLinkInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionLog struct {
	Data   []StoredEvent `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v SessionLog) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionLog) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionNeeds string

const SessionNeedsAnswer SessionNeeds = "answer"
const SessionNeedsLook SessionNeeds = "look"

func (v SessionNeeds) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionNeeds", variants: []string{"answer", "look"}}
}

func (v *SessionNeeds) UnmarshalJSON(data []byte) error {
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

type SessionPage struct {
	Data         []SessionInfo     `json:"data"`
	Cursor       PageCursor        `json:"cursor"`
	Environments []EnvironmentInfo `json:"environments"`
}

func (v SessionPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPermissionRequestKind string

const SessionPermissionRequestKindCommand SessionPermissionRequestKind = "command"
const SessionPermissionRequestKindEdit SessionPermissionRequestKind = "edit"
const SessionPermissionRequestKindRead SessionPermissionRequestKind = "read"
const SessionPermissionRequestKindSearch SessionPermissionRequestKind = "search"
const SessionPermissionRequestKindWeb SessionPermissionRequestKind = "web"
const SessionPermissionRequestKindAgent SessionPermissionRequestKind = "agent"
const SessionPermissionRequestKindOther SessionPermissionRequestKind = "other"

func (v SessionPermissionRequestKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionPermissionRequestKind", variants: []string{"command", "edit", "read", "search", "web", "agent", "other"}}
}

func (v *SessionPermissionRequestKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPermissionRequest struct {
	Type     string                       `json:"type"`
	ToolName string                       `json:"toolName"`
	Kind     SessionPermissionRequestKind `json:"kind"`
	Title    string                       `json:"title"`
	Detail   string                       `json:"detail"`
	Facts    []string                     `json:"facts"`
	Options  []SessionRequestOption       `json:"options"`
}

func (v SessionPermissionRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPermissionRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionPlanRequest struct {
	Type    string                 `json:"type"`
	Plan    string                 `json:"plan"`
	Facts   []string               `json:"facts"`
	Options []SessionRequestOption `json:"options"`
}

func (v SessionPlanRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionPlanRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQuestionRequest struct {
	Type      string                   `json:"type"`
	Questions []SessionRequestQuestion `json:"questions"`
}

func (v SessionQuestionRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQuestionRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueue struct {
	Data   []SessionQueuedMessage `json:"data"`
	Cursor PageCursor             `json:"cursor"`
}

func (v SessionQueue) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQueue) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessageSenderSession struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
}

func (v SessionQueuedMessageSenderSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQueuedMessageSenderSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessageSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v SessionQueuedMessageSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQueuedMessageSenderPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessageSenderVibest struct{}

func (v SessionQueuedMessageSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQueuedMessageSenderVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessageSenderUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v SessionQueuedMessageSenderUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQueuedMessageSenderUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessageSenderUnresolved struct {
	SessionId       string  `json:"sessionId"`
	EnvironmentName *string `json:"environmentName,omitzero"`
	Agent           *string `json:"agent,omitzero"`
	Title           *string `json:"title,omitzero"`
}

func (v SessionQueuedMessageSenderUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQueuedMessageSenderUnresolved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessageSender struct {
	Session    *SessionQueuedMessageSenderSession
	Plugin     *SessionQueuedMessageSenderPlugin
	Vibest     *SessionQueuedMessageSenderVibest
	User       *SessionQueuedMessageSenderUser
	Unresolved *SessionQueuedMessageSenderUnresolved
}

func (v SessionQueuedMessageSender) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	case v.Unresolved != nil:
		return marshalTagged("type", "unresolved", v.Unresolved)
	}
	return nil, emptyEnum("SessionQueuedMessageSender")
}

func (v SessionQueuedMessageSender) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionQueuedMessageSender", tag: "type", variants: []string{"session", "plugin", "vibest", "user", "unresolved"}}
}

func (v *SessionQueuedMessageSender) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessageDelivery string

const SessionQueuedMessageDeliverySteer SessionQueuedMessageDelivery = "steer"
const SessionQueuedMessageDeliveryQueue SessionQueuedMessageDelivery = "queue"

func (v SessionQueuedMessageDelivery) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionQueuedMessageDelivery", variants: []string{"steer", "queue"}}
}

func (v *SessionQueuedMessageDelivery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionQueuedMessage struct {
	MessageId int64                        `json:"messageId"`
	Sender    *SessionQueuedMessageSender  `json:"sender,omitzero"`
	Text      string                       `json:"text"`
	Files     []string                     `json:"files"`
	Delivery  SessionQueuedMessageDelivery `json:"delivery"`
}

func (v SessionQueuedMessage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionQueuedMessage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRef struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
}

func (v SessionRef) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRef) UnmarshalJSON(data []byte) error {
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

type SessionRemoteRunInputStartRepositoriesItem struct {
	Folder     string  `json:"folder"`
	Repository string  `json:"repository"`
	Identity   *string `json:"identity,omitzero"`
	Commit     string  `json:"commit"`
}

func (v SessionRemoteRunInputStartRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRemoteRunInputStartRepositoriesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRemoteRunInputStart struct {
	ProjectId    *string                                      `json:"projectId,omitzero"`
	Repository   *string                                      `json:"repository,omitzero"`
	Identity     *string                                      `json:"identity,omitzero"`
	Commit       *string                                      `json:"commit,omitzero"`
	Repositories []SessionRemoteRunInputStartRepositoriesItem `json:"repositories,omitzero"`
}

func (v SessionRemoteRunInputStart) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRemoteRunInputStart) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRemoteRunInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionRemoteRunInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRemoteRunInputFilesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRemoteRunInput struct {
	Agent     *string                          `json:"agent,omitzero"`
	Title     string                           `json:"title"`
	Harness   *string                          `json:"harness,omitzero"`
	Provider  *string                          `json:"provider,omitzero"`
	Model     *string                          `json:"model,omitzero"`
	Runtime   *string                          `json:"runtime,omitzero"`
	Start     SessionRemoteRunInputStart       `json:"start"`
	Prompt    string                           `json:"prompt"`
	Files     []SessionRemoteRunInputFilesItem `json:"files,omitzero"`
	RequestId RequestId                        `json:"requestId"`
}

func (v SessionRemoteRunInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRemoteRunInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionReplyOutcome string

const SessionReplyOutcomeCompleted SessionReplyOutcome = "completed"
const SessionReplyOutcomeFailed SessionReplyOutcome = "failed"
const SessionReplyOutcomeInterrupted SessionReplyOutcome = "interrupted"
const SessionReplyOutcomeLost SessionReplyOutcome = "lost"
const SessionReplyOutcomeNotStarted SessionReplyOutcome = "not_started"

func (v SessionReplyOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionReplyOutcome", variants: []string{"completed", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionReplyOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionReply struct {
	ExecutionId Float               `json:"executionId"`
	Outcome     SessionReplyOutcome `json:"outcome"`
	Text        *string             `json:"text" vibest:"nullable"`
	Failure     *string             `json:"failure" vibest:"nullable"`
	EndedAt     *Float              `json:"endedAt" vibest:"nullable"`
}

func (v SessionReply) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionReply) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequest struct {
	RequestId string       `json:"requestId"`
	Asked     SessionAsked `json:"asked"`
}

func (v SessionRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequestAnswerOption struct {
	OptionId string  `json:"optionId"`
	Text     *string `json:"text,omitzero"`
}

func (v SessionRequestAnswerOption) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRequestAnswerOption) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequestAnswerChoices struct {
	Choices [][]string `json:"choices"`
}

func (v SessionRequestAnswerChoices) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRequestAnswerChoices) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequestAnswer struct {
	Option  *SessionRequestAnswerOption
	Choices *SessionRequestAnswerChoices
}

func (v SessionRequestAnswer) MarshalJSON() ([]byte, error) {
	switch {
	case v.Option != nil:
		return marshalTagged("type", "option", v.Option)
	case v.Choices != nil:
		return marshalTagged("type", "choices", v.Choices)
	}
	return nil, emptyEnum("SessionRequestAnswer")
}

func (v SessionRequestAnswer) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionRequestAnswer", tag: "type", variants: []string{"option", "choices"}}
}

func (v *SessionRequestAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequestOptionEffect string

const SessionRequestOptionEffectAllow SessionRequestOptionEffect = "allow"
const SessionRequestOptionEffectAllowAlways SessionRequestOptionEffect = "allow_always"
const SessionRequestOptionEffectDeny SessionRequestOptionEffect = "deny"

func (v SessionRequestOptionEffect) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionRequestOptionEffect", variants: []string{"allow", "allow_always", "deny"}}
}

func (v *SessionRequestOptionEffect) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequestOption struct {
	OptionId string                     `json:"optionId"`
	Label    string                     `json:"label"`
	Effect   SessionRequestOptionEffect `json:"effect"`
}

func (v SessionRequestOption) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRequestOption) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequestQuestionOptionsItem struct {
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
}

func (v SessionRequestQuestionOptionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRequestQuestionOptionsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequestQuestion struct {
	Question string                              `json:"question"`
	Header   *string                             `json:"header,omitzero"`
	Options  []SessionRequestQuestionOptionsItem `json:"options"`
	Multiple bool                                `json:"multiple"`
}

func (v SessionRequestQuestion) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRequestQuestion) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRequests struct {
	Data   []SessionRequest `json:"data"`
	Cursor PageCursor       `json:"cursor"`
}

func (v SessionRequests) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRequests) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionResult struct {
	Session SessionInfo   `json:"session"`
	Reply   *SessionReply `json:"reply" vibest:"nullable"`
}

func (v SessionResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionResult) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionRunInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunInputFilesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionRunInput struct {
	EnvironmentID     *EnvironmentID             `json:"environmentId,omitzero"`
	Title             *string                    `json:"title,omitzero"`
	Prompt            string                     `json:"prompt"`
	Harness           *string                    `json:"harness,omitzero"`
	Provider          *string                    `json:"provider,omitzero"`
	Model             *string                    `json:"model,omitzero"`
	Env               map[string]string          `json:"env,omitzero"`
	Agent             *string                    `json:"agent,omitzero"`
	CallerEnv         map[string]string          `json:"callerEnv"`
	RuntimeSessionId  *string                    `json:"runtimeSessionId,omitzero"`
	Base              *string                    `json:"base,omitzero"`
	WorktreeSessionId *string                    `json:"worktreeSessionId,omitzero"`
	SplitSessionId    *string                    `json:"splitSessionId,omitzero"`
	Runtime           *string                    `json:"runtime,omitzero"`
	RequestId         *RequestId                 `json:"requestId,omitzero"`
	ProjectId         *string                    `json:"projectId,omitzero"`
	Files             []SessionRunInputFilesItem `json:"files,omitzero"`
	From              []SessionRef               `json:"from,omitzero"`
	To                []SessionRef               `json:"to,omitzero"`
	With              []SessionRef               `json:"with,omitzero"`
	IssueId           *string                    `json:"issueId,omitzero"`
}

func (v SessionRunInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionRunInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionScreenTerminal struct {
	Runtime       string            `json:"runtime"`
	EnvironmentID *EnvironmentID    `json:"environmentId,omitzero"`
	Target        map[string]string `json:"target"`
}

func (v SessionScreenTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionScreenTerminal) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionScreen struct {
	Text     string                 `json:"text"`
	Terminal *SessionScreenTerminal `json:"terminal,omitzero"`
	View     *string                `json:"view,omitzero"`
}

func (v SessionScreen) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionScreen) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendInputActor struct {
	Type          string        `json:"type"`
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
}

func (v SessionSendInputActor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSendInputActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendInputDelivery string

const SessionSendInputDeliverySteer SessionSendInputDelivery = "steer"
const SessionSendInputDeliveryQueue SessionSendInputDelivery = "queue"

func (v SessionSendInputDelivery) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionSendInputDelivery", variants: []string{"steer", "queue"}}
}

func (v *SessionSendInputDelivery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionSendInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSendInputFilesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionSendInput struct {
	Text      string                      `json:"text"`
	RequestId *RequestId                  `json:"requestId,omitzero"`
	Actor     *SessionSendInputActor      `json:"actor,omitzero"`
	Delivery  *SessionSendInputDelivery   `json:"delivery,omitzero"`
	Files     []SessionSendInputFilesItem `json:"files,omitzero"`
}

func (v SessionSendInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionSendInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionState string

const SessionStateQueued SessionState = "queued"
const SessionStateRunning SessionState = "running"
const SessionStateOpen SessionState = "open"
const SessionStateStopped SessionState = "stopped"
const SessionStateArchived SessionState = "archived"

func (v SessionState) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionState", variants: []string{"queued", "running", "open", "stopped", "archived"}}
}

func (v *SessionState) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionStatusStatus string

const SessionStatusStatusIdle SessionStatusStatus = "idle"
const SessionStatusStatusWorking SessionStatusStatus = "working"
const SessionStatusStatusBlocked SessionStatusStatus = "blocked"
const SessionStatusStatusDone SessionStatusStatus = "done"
const SessionStatusStatusError SessionStatusStatus = "error"
const SessionStatusStatusUnknown SessionStatusStatus = "unknown"

func (v SessionStatusStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionStatusStatus", variants: []string{"idle", "working", "blocked", "done", "error", "unknown"}}
}

func (v *SessionStatusStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionStatus struct {
	EnvironmentID EnvironmentID       `json:"environmentId"`
	SessionId     string              `json:"sessionId"`
	Status        SessionStatusStatus `json:"status"`
	Git           *SessionGit         `json:"git" vibest:"nullable"`
}

func (v SessionStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionStatuses = map[string]json.RawMessage

type SessionTakenBackFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionTakenBackFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTakenBackFilesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTakenBack struct {
	Text  string                      `json:"text"`
	Files []SessionTakenBackFilesItem `json:"files"`
}

func (v SessionTakenBack) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTakenBack) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptCursor struct {
	Before *string `json:"before" vibest:"nullable"`
	After  *string `json:"after" vibest:"nullable"`
}

func (v SessionTranscriptCursor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptCursor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscript struct {
	Messages []VibestUIMessage       `json:"messages"`
	Turns    []SessionTranscriptTurn `json:"turns,omitzero"`
	Cursor   SessionTranscriptCursor `json:"cursor"`
	Replaced bool                    `json:"replaced"`
}

func (v SessionTranscript) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscript) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptAnswer struct {
	SessionTranscript            *SessionTranscript
	SessionTranscriptPartContent *SessionTranscriptPartContent
}

func (v SessionTranscriptAnswer) MarshalJSON() ([]byte, error) {
	switch {
	case v.SessionTranscript != nil:
		return json.Marshal(v.SessionTranscript)
	case v.SessionTranscriptPartContent != nil:
		return json.Marshal(v.SessionTranscriptPartContent)
	}
	return nil, emptyEnum("SessionTranscriptAnswer")
}

func (v SessionTranscriptAnswer) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptAnswer", untagged: true}
}

func (v *SessionTranscriptAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptLivePartsItemType string

const SessionTranscriptLivePartsItemTypeText SessionTranscriptLivePartsItemType = "text"
const SessionTranscriptLivePartsItemTypeReasoning SessionTranscriptLivePartsItemType = "reasoning"

func (v SessionTranscriptLivePartsItemType) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptLivePartsItemType", variants: []string{"text", "reasoning"}}
}

func (v *SessionTranscriptLivePartsItemType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptLivePartsItem struct {
	Type SessionTranscriptLivePartsItemType `json:"type"`
	Text string                             `json:"text"`
}

func (v SessionTranscriptLivePartsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptLivePartsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptLive struct {
	Parts []SessionTranscriptLivePartsItem `json:"parts"`
}

func (v SessionTranscriptLive) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptLive) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptLiveEncoded = string

type SessionTranscriptPartType struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func (v SessionTranscriptPartType) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType2ProviderMetadataVibest struct {
	Ref  string `json:"ref"`
	Size int64  `json:"size"`
}

func (v SessionTranscriptPartType2ProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType2ProviderMetadataVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType2ProviderMetadata struct {
	Vibest SessionTranscriptPartType2ProviderMetadataVibest `json:"vibest"`
}

func (v SessionTranscriptPartType2ProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType2ProviderMetadata) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType2 struct {
	Type             string                                     `json:"type"`
	Text             string                                     `json:"text"`
	ProviderMetadata SessionTranscriptPartType2ProviderMetadata `json:"providerMetadata"`
}

func (v SessionTranscriptPartType2) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType2) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType3CallProviderMetadataVibestKind string

const SessionTranscriptPartType3CallProviderMetadataVibestKindCommand SessionTranscriptPartType3CallProviderMetadataVibestKind = "command"
const SessionTranscriptPartType3CallProviderMetadataVibestKindEdit SessionTranscriptPartType3CallProviderMetadataVibestKind = "edit"
const SessionTranscriptPartType3CallProviderMetadataVibestKindRead SessionTranscriptPartType3CallProviderMetadataVibestKind = "read"
const SessionTranscriptPartType3CallProviderMetadataVibestKindSearch SessionTranscriptPartType3CallProviderMetadataVibestKind = "search"
const SessionTranscriptPartType3CallProviderMetadataVibestKindWeb SessionTranscriptPartType3CallProviderMetadataVibestKind = "web"
const SessionTranscriptPartType3CallProviderMetadataVibestKindAgent SessionTranscriptPartType3CallProviderMetadataVibestKind = "agent"
const SessionTranscriptPartType3CallProviderMetadataVibestKindOther SessionTranscriptPartType3CallProviderMetadataVibestKind = "other"

func (v SessionTranscriptPartType3CallProviderMetadataVibestKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptPartType3CallProviderMetadataVibestKind", variants: []string{"command", "edit", "read", "search", "web", "agent", "other"}}
}

func (v *SessionTranscriptPartType3CallProviderMetadataVibestKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType3CallProviderMetadataVibest struct {
	Ref       string                                                    `json:"ref"`
	Size      int64                                                     `json:"size"`
	Title     string                                                    `json:"title"`
	Kind      *SessionTranscriptPartType3CallProviderMetadataVibestKind `json:"kind,omitzero"`
	StartedAt *Float                                                    `json:"startedAt,omitzero"`
	EndedAt   *Float                                                    `json:"endedAt,omitzero"`
	ExitCode  *int64                                                    `json:"exitCode,omitzero"`
}

func (v SessionTranscriptPartType3CallProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType3CallProviderMetadataVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType3CallProviderMetadata struct {
	Vibest SessionTranscriptPartType3CallProviderMetadataVibest `json:"vibest"`
}

func (v SessionTranscriptPartType3CallProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType3CallProviderMetadata) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType3 struct {
	Type                 string                                         `json:"type"`
	ToolName             string                                         `json:"toolName"`
	ToolCallId           string                                         `json:"toolCallId"`
	Input                json.RawMessage                                `json:"input"`
	CallProviderMetadata SessionTranscriptPartType3CallProviderMetadata `json:"callProviderMetadata"`
	State                string                                         `json:"state"`
}

func (v SessionTranscriptPartType3) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType3) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType4CallProviderMetadataVibestKind string

const SessionTranscriptPartType4CallProviderMetadataVibestKindCommand SessionTranscriptPartType4CallProviderMetadataVibestKind = "command"
const SessionTranscriptPartType4CallProviderMetadataVibestKindEdit SessionTranscriptPartType4CallProviderMetadataVibestKind = "edit"
const SessionTranscriptPartType4CallProviderMetadataVibestKindRead SessionTranscriptPartType4CallProviderMetadataVibestKind = "read"
const SessionTranscriptPartType4CallProviderMetadataVibestKindSearch SessionTranscriptPartType4CallProviderMetadataVibestKind = "search"
const SessionTranscriptPartType4CallProviderMetadataVibestKindWeb SessionTranscriptPartType4CallProviderMetadataVibestKind = "web"
const SessionTranscriptPartType4CallProviderMetadataVibestKindAgent SessionTranscriptPartType4CallProviderMetadataVibestKind = "agent"
const SessionTranscriptPartType4CallProviderMetadataVibestKindOther SessionTranscriptPartType4CallProviderMetadataVibestKind = "other"

func (v SessionTranscriptPartType4CallProviderMetadataVibestKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptPartType4CallProviderMetadataVibestKind", variants: []string{"command", "edit", "read", "search", "web", "agent", "other"}}
}

func (v *SessionTranscriptPartType4CallProviderMetadataVibestKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType4CallProviderMetadataVibest struct {
	Ref       string                                                    `json:"ref"`
	Size      int64                                                     `json:"size"`
	Title     string                                                    `json:"title"`
	Kind      *SessionTranscriptPartType4CallProviderMetadataVibestKind `json:"kind,omitzero"`
	StartedAt *Float                                                    `json:"startedAt,omitzero"`
	EndedAt   *Float                                                    `json:"endedAt,omitzero"`
	ExitCode  *int64                                                    `json:"exitCode,omitzero"`
}

func (v SessionTranscriptPartType4CallProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType4CallProviderMetadataVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType4CallProviderMetadata struct {
	Vibest SessionTranscriptPartType4CallProviderMetadataVibest `json:"vibest"`
}

func (v SessionTranscriptPartType4CallProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType4CallProviderMetadata) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType4 struct {
	Type                 string                                         `json:"type"`
	ToolName             string                                         `json:"toolName"`
	ToolCallId           string                                         `json:"toolCallId"`
	Input                json.RawMessage                                `json:"input"`
	CallProviderMetadata SessionTranscriptPartType4CallProviderMetadata `json:"callProviderMetadata"`
	State                string                                         `json:"state"`
	Output               json.RawMessage                                `json:"output"`
}

func (v SessionTranscriptPartType4) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType4) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType5CallProviderMetadataVibestKind string

const SessionTranscriptPartType5CallProviderMetadataVibestKindCommand SessionTranscriptPartType5CallProviderMetadataVibestKind = "command"
const SessionTranscriptPartType5CallProviderMetadataVibestKindEdit SessionTranscriptPartType5CallProviderMetadataVibestKind = "edit"
const SessionTranscriptPartType5CallProviderMetadataVibestKindRead SessionTranscriptPartType5CallProviderMetadataVibestKind = "read"
const SessionTranscriptPartType5CallProviderMetadataVibestKindSearch SessionTranscriptPartType5CallProviderMetadataVibestKind = "search"
const SessionTranscriptPartType5CallProviderMetadataVibestKindWeb SessionTranscriptPartType5CallProviderMetadataVibestKind = "web"
const SessionTranscriptPartType5CallProviderMetadataVibestKindAgent SessionTranscriptPartType5CallProviderMetadataVibestKind = "agent"
const SessionTranscriptPartType5CallProviderMetadataVibestKindOther SessionTranscriptPartType5CallProviderMetadataVibestKind = "other"

func (v SessionTranscriptPartType5CallProviderMetadataVibestKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptPartType5CallProviderMetadataVibestKind", variants: []string{"command", "edit", "read", "search", "web", "agent", "other"}}
}

func (v *SessionTranscriptPartType5CallProviderMetadataVibestKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType5CallProviderMetadataVibest struct {
	Ref       string                                                    `json:"ref"`
	Size      int64                                                     `json:"size"`
	Title     string                                                    `json:"title"`
	Kind      *SessionTranscriptPartType5CallProviderMetadataVibestKind `json:"kind,omitzero"`
	StartedAt *Float                                                    `json:"startedAt,omitzero"`
	EndedAt   *Float                                                    `json:"endedAt,omitzero"`
	ExitCode  *int64                                                    `json:"exitCode,omitzero"`
}

func (v SessionTranscriptPartType5CallProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType5CallProviderMetadataVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType5CallProviderMetadata struct {
	Vibest SessionTranscriptPartType5CallProviderMetadataVibest `json:"vibest"`
}

func (v SessionTranscriptPartType5CallProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType5CallProviderMetadata) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType5 struct {
	Type                 string                                         `json:"type"`
	ToolName             string                                         `json:"toolName"`
	ToolCallId           string                                         `json:"toolCallId"`
	Input                json.RawMessage                                `json:"input"`
	CallProviderMetadata SessionTranscriptPartType5CallProviderMetadata `json:"callProviderMetadata"`
	State                string                                         `json:"state"`
	ErrorText            string                                         `json:"errorText"`
}

func (v SessionTranscriptPartType5) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType5) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType6Data struct {
	ToolCallId     *string `json:"toolCallId,omitzero"`
	Path           string  `json:"path"`
	Added          int64   `json:"added"`
	Removed        int64   `json:"removed"`
	RemovedUnknown *bool   `json:"removedUnknown,omitzero"`
}

func (v SessionTranscriptPartType6Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType6Data) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType6 struct {
	Type string                         `json:"type"`
	Data SessionTranscriptPartType6Data `json:"data"`
}

func (v SessionTranscriptPartType6) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType6) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType7Data struct {
	ToolCallId    *string `json:"toolCallId,omitzero"`
	SessionId     string  `json:"sessionId"`
	EnvironmentID *string `json:"environmentId" vibest:"nullable"`
	Title         *string `json:"title" vibest:"nullable"`
}

func (v SessionTranscriptPartType7Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType7Data) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType7 struct {
	Type string                         `json:"type"`
	Data SessionTranscriptPartType7Data `json:"data"`
}

func (v SessionTranscriptPartType7) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType7) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType8DataKind string

const SessionTranscriptPartType8DataKindCompacted SessionTranscriptPartType8DataKind = "compacted"
const SessionTranscriptPartType8DataKindCleared SessionTranscriptPartType8DataKind = "cleared"
const SessionTranscriptPartType8DataKindUnsupported SessionTranscriptPartType8DataKind = "unsupported"

func (v SessionTranscriptPartType8DataKind) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptPartType8DataKind", variants: []string{"compacted", "cleared", "unsupported"}}
}

func (v *SessionTranscriptPartType8DataKind) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType8Data struct {
	Kind SessionTranscriptPartType8DataKind `json:"kind"`
	Text string                             `json:"text"`
}

func (v SessionTranscriptPartType8Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType8Data) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType8 struct {
	Type string                         `json:"type"`
	Data SessionTranscriptPartType8Data `json:"data"`
}

func (v SessionTranscriptPartType8) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType8) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType9ProviderMetadataVibest struct {
	Ref  string `json:"ref"`
	Size int64  `json:"size"`
}

func (v SessionTranscriptPartType9ProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType9ProviderMetadataVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType9ProviderMetadata struct {
	Vibest SessionTranscriptPartType9ProviderMetadataVibest `json:"vibest"`
}

func (v SessionTranscriptPartType9ProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType9ProviderMetadata) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType9 struct {
	Type             string                                     `json:"type"`
	MediaType        string                                     `json:"mediaType"`
	Filename         *string                                    `json:"filename,omitzero"`
	Url              string                                     `json:"url"`
	ProviderMetadata SessionTranscriptPartType9ProviderMetadata `json:"providerMetadata"`
}

func (v SessionTranscriptPartType9) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType9) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType10DataItemsItemStatus string

const SessionTranscriptPartType10DataItemsItemStatusPending SessionTranscriptPartType10DataItemsItemStatus = "pending"
const SessionTranscriptPartType10DataItemsItemStatusInProgress SessionTranscriptPartType10DataItemsItemStatus = "in_progress"
const SessionTranscriptPartType10DataItemsItemStatusCompleted SessionTranscriptPartType10DataItemsItemStatus = "completed"
const SessionTranscriptPartType10DataItemsItemStatusCancelled SessionTranscriptPartType10DataItemsItemStatus = "cancelled"

func (v SessionTranscriptPartType10DataItemsItemStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptPartType10DataItemsItemStatus", variants: []string{"pending", "in_progress", "completed", "cancelled"}}
}

func (v *SessionTranscriptPartType10DataItemsItemStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType10DataItemsItem struct {
	Text   string                                         `json:"text"`
	Status SessionTranscriptPartType10DataItemsItemStatus `json:"status"`
}

func (v SessionTranscriptPartType10DataItemsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType10DataItemsItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType10Data struct {
	ToolCallId string                                     `json:"toolCallId"`
	Items      []SessionTranscriptPartType10DataItemsItem `json:"items"`
}

func (v SessionTranscriptPartType10Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType10Data) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType10 struct {
	Type string                          `json:"type"`
	Data SessionTranscriptPartType10Data `json:"data"`
}

func (v SessionTranscriptPartType10) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType10) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType11Data struct {
	Text string `json:"text"`
}

func (v SessionTranscriptPartType11Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType11Data) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartType11 struct {
	Type string                          `json:"type"`
	Data SessionTranscriptPartType11Data `json:"data"`
}

func (v SessionTranscriptPartType11) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartType11) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPart struct {
	Type   *SessionTranscriptPartType
	Type2  *SessionTranscriptPartType2
	Type3  *SessionTranscriptPartType3
	Type4  *SessionTranscriptPartType4
	Type5  *SessionTranscriptPartType5
	Type6  *SessionTranscriptPartType6
	Type7  *SessionTranscriptPartType7
	Type8  *SessionTranscriptPartType8
	Type9  *SessionTranscriptPartType9
	Type10 *SessionTranscriptPartType10
	Type11 *SessionTranscriptPartType11
}

func (v SessionTranscriptPart) MarshalJSON() ([]byte, error) {
	switch {
	case v.Type != nil:
		return json.Marshal(v.Type)
	case v.Type2 != nil:
		return json.Marshal(v.Type2)
	case v.Type3 != nil:
		return json.Marshal(v.Type3)
	case v.Type4 != nil:
		return json.Marshal(v.Type4)
	case v.Type5 != nil:
		return json.Marshal(v.Type5)
	case v.Type6 != nil:
		return json.Marshal(v.Type6)
	case v.Type7 != nil:
		return json.Marshal(v.Type7)
	case v.Type8 != nil:
		return json.Marshal(v.Type8)
	case v.Type9 != nil:
		return json.Marshal(v.Type9)
	case v.Type10 != nil:
		return json.Marshal(v.Type10)
	case v.Type11 != nil:
		return json.Marshal(v.Type11)
	}
	return nil, emptyEnum("SessionTranscriptPart")
}

func (v SessionTranscriptPart) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptPart", untagged: true}
}

func (v *SessionTranscriptPart) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptPartContent struct {
	Part SessionTranscriptPart `json:"part"`
}

func (v SessionTranscriptPartContent) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptPartContent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptTurnOutcome string

const SessionTranscriptTurnOutcomeCompleted SessionTranscriptTurnOutcome = "completed"
const SessionTranscriptTurnOutcomeFailed SessionTranscriptTurnOutcome = "failed"
const SessionTranscriptTurnOutcomeInterrupted SessionTranscriptTurnOutcome = "interrupted"
const SessionTranscriptTurnOutcomeLost SessionTranscriptTurnOutcome = "lost"
const SessionTranscriptTurnOutcomeNotStarted SessionTranscriptTurnOutcome = "not_started"

func (v SessionTranscriptTurnOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionTranscriptTurnOutcome", variants: []string{"completed", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionTranscriptTurnOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptTurnFilesItem struct {
	Path           string `json:"path"`
	Added          int64  `json:"added"`
	Removed        int64  `json:"removed"`
	RemovedUnknown *bool  `json:"removedUnknown,omitzero"`
}

func (v SessionTranscriptTurnFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptTurnFilesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptTurnCommands struct {
	Total  int64 `json:"total"`
	Failed int64 `json:"failed"`
}

func (v SessionTranscriptTurnCommands) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptTurnCommands) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionTranscriptTurn struct {
	ExecutionId int64                            `json:"executionId"`
	AllocatedAt Float                            `json:"allocatedAt"`
	EndedAt     *Float                           `json:"endedAt" vibest:"nullable"`
	Outcome     *SessionTranscriptTurnOutcome    `json:"outcome" vibest:"nullable"`
	Failure     *string                          `json:"failure" vibest:"nullable"`
	Files       []SessionTranscriptTurnFilesItem `json:"files"`
	Commands    SessionTranscriptTurnCommands    `json:"commands"`
}

func (v SessionTranscriptTurn) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionTranscriptTurn) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type Spilled struct {
	Truncated  bool   `json:"truncated"`
	OutputFile string `json:"outputFile"`
	ByteCount  int64  `json:"byteCount"`
	OutputType string `json:"outputType"`
	ItemCount  *int64 `json:"itemCount,omitzero"`
}

func (v Spilled) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *Spilled) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type StoredEventDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v StoredEventDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *StoredEventDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type StoredEvent struct {
	EventId   string             `json:"eventId"`
	Type      string             `json:"type"`
	CreatedAt int64              `json:"createdAt"`
	Durable   StoredEventDurable `json:"durable"`
	Data      json.RawMessage    `json:"data"`
}

func (v StoredEvent) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *StoredEvent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TranscriptPartNotFoundEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Part     string         `json:"part"`
}

func (v TranscriptPartNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TranscriptPartNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnChanges struct {
	FileCount Float `json:"fileCount"`
	Additions Float `json:"additions"`
	Deletions Float `json:"deletions"`
}

func (v TurnChanges) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnChanges) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnDiffPage struct {
	Data   []VcsFileDiff `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v TurnDiffPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnDiffPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnInfoOutcome string

const TurnInfoOutcomeCompleted TurnInfoOutcome = "completed"
const TurnInfoOutcomeFailed TurnInfoOutcome = "failed"
const TurnInfoOutcomeInterrupted TurnInfoOutcome = "interrupted"
const TurnInfoOutcomeLost TurnInfoOutcome = "lost"
const TurnInfoOutcomeNotStarted TurnInfoOutcome = "not_started"

func (v TurnInfoOutcome) serdeEnum() serdeEnum {
	return serdeEnum{name: "TurnInfoOutcome", variants: []string{"completed", "failed", "interrupted", "lost", "not_started"}}
}

func (v *TurnInfoOutcome) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnInfo struct {
	ExecutionId Float            `json:"executionId"`
	Outcome     *TurnInfoOutcome `json:"outcome" vibest:"nullable"`
	Summary     string           `json:"summary"`
	EndedAt     *Float           `json:"endedAt" vibest:"nullable"`
	AllocatedAt Float            `json:"allocatedAt"`
	Failure     *string          `json:"failure" vibest:"nullable"`
	Changes     *TurnChanges     `json:"changes" vibest:"nullable"`
}

func (v TurnInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnNotFoundEncoded struct {
	Tag         string         `json:"_tag"`
	Message     *string        `json:"message,omitzero"`
	Action      *string        `json:"action,omitzero"`
	ActionBy    *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId   string         `json:"sessionId"`
	ExecutionId Float          `json:"executionId"`
}

func (v TurnNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnNotFoundEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnPage struct {
	Data   []TurnInfo `json:"data"`
	Cursor PageCursor `json:"cursor"`
}

func (v TurnPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnRestore struct {
	SessionId   string            `json:"sessionId"`
	ExecutionId *Float            `json:"executionId" vibest:"nullable"`
	Directory   string            `json:"directory"`
	Files       []TurnRestoreFile `json:"files"`
	Left        []string          `json:"left"`
	Older       *TurnRestoreOlder `json:"older" vibest:"nullable"`
	Undo        *string           `json:"undo" vibest:"nullable"`
}

func (v TurnRestore) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnRestore) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnRestoreFileStatus string

const TurnRestoreFileStatusAdded TurnRestoreFileStatus = "added"
const TurnRestoreFileStatusDeleted TurnRestoreFileStatus = "deleted"
const TurnRestoreFileStatusModified TurnRestoreFileStatus = "modified"

func (v TurnRestoreFileStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "TurnRestoreFileStatus", variants: []string{"added", "deleted", "modified"}}
}

func (v *TurnRestoreFileStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnRestoreFile struct {
	File    string                `json:"file"`
	Status  TurnRestoreFileStatus `json:"status"`
	Outside bool                  `json:"outside"`
}

func (v TurnRestoreFile) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnRestoreFile) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnRestoreInput struct {
	ExecutionId *Float `json:"executionId,omitzero"`
	Yes         *bool  `json:"yes,omitzero"`
}

func (v TurnRestoreInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnRestoreInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnRestoreOlder struct {
	Ref   string   `json:"ref"`
	Files []string `json:"files"`
}

func (v TurnRestoreOlder) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnRestoreOlder) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnRestoreRefusedEncoded struct {
	Tag         string         `json:"_tag"`
	Message     *string        `json:"message,omitzero"`
	Action      *string        `json:"action,omitzero"`
	ActionBy    *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId   string         `json:"sessionId"`
	ExecutionId *Float         `json:"executionId" vibest:"nullable"`
	SessionIds  []string       `json:"sessionIds"`
}

func (v TurnRestoreRefusedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnRestoreRefusedEncoded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type TurnUnavailableEncoded struct {
	Tag         string         `json:"_tag"`
	Message     *string        `json:"message,omitzero"`
	Action      *string        `json:"action,omitzero"`
	ActionBy    *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId   string         `json:"sessionId"`
	ExecutionId *Float         `json:"executionId" vibest:"nullable"`
}

func (v TurnUnavailableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *TurnUnavailableEncoded) UnmarshalJSON(data []byte) error {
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

type VcsBaseSource string

const VcsBaseSourceReflog VcsBaseSource = "reflog"
const VcsBaseSourceDefault VcsBaseSource = "default"

func (v VcsBaseSource) serdeEnum() serdeEnum {
	return serdeEnum{name: "VcsBaseSource", variants: []string{"reflog", "default"}}
}

func (v *VcsBaseSource) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsBase struct {
	Name   string        `json:"name"`
	Ref    string        `json:"ref"`
	Source VcsBaseSource `json:"source"`
}

func (v VcsBase) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsBase) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsBaseAnswer struct {
	Location LocationInfo `json:"location"`
	Base     *VcsBase     `json:"base" vibest:"nullable"`
}

func (v VcsBaseAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsBaseAnswer) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsDiffPage struct {
	Data     []VcsFileDiff `json:"data"`
	Cursor   PageCursor    `json:"cursor"`
	Location LocationInfo  `json:"location"`
}

func (v VcsDiffPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsDiffPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsFileDiffStatus string

const VcsFileDiffStatusAdded VcsFileDiffStatus = "added"
const VcsFileDiffStatusDeleted VcsFileDiffStatus = "deleted"
const VcsFileDiffStatusModified VcsFileDiffStatus = "modified"

func (v VcsFileDiffStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "VcsFileDiffStatus", variants: []string{"added", "deleted", "modified"}}
}

func (v *VcsFileDiffStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsFileDiff struct {
	File      string            `json:"file"`
	Patch     string            `json:"patch"`
	Additions Float             `json:"additions"`
	Deletions Float             `json:"deletions"`
	Status    VcsFileDiffStatus `json:"status"`
	More      *bool             `json:"more,omitzero"`
}

func (v VcsFileDiff) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsFileDiff) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsFileStatusStatus string

const VcsFileStatusStatusAdded VcsFileStatusStatus = "added"
const VcsFileStatusStatusDeleted VcsFileStatusStatus = "deleted"
const VcsFileStatusStatusModified VcsFileStatusStatus = "modified"

func (v VcsFileStatusStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "VcsFileStatusStatus", variants: []string{"added", "deleted", "modified"}}
}

func (v *VcsFileStatusStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsFileStatus struct {
	File      string              `json:"file"`
	Additions Float               `json:"additions"`
	Deletions Float               `json:"deletions"`
	Status    VcsFileStatusStatus `json:"status"`
}

func (v VcsFileStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsFileStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsInfoBranch struct {
	Current *string `json:"current,omitzero"`
	Default *string `json:"default,omitzero"`
}

func (v VcsInfoBranch) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsInfoBranch) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsInfo struct {
	Location LocationInfo  `json:"location"`
	Provider string        `json:"provider"`
	Branch   VcsInfoBranch `json:"branch"`
}

func (v VcsInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsInfo) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsStatusPage struct {
	Data     []VcsFileStatus `json:"data"`
	Cursor   PageCursor      `json:"cursor"`
	Location LocationInfo    `json:"location"`
}

func (v VcsStatusPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsStatusPage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageRole string

const VibestUIMessageRoleUser VibestUIMessageRole = "user"
const VibestUIMessageRoleAssistant VibestUIMessageRole = "assistant"

func (v VibestUIMessageRole) serdeEnum() serdeEnum {
	return serdeEnum{name: "VibestUIMessageRole", variants: []string{"user", "assistant"}}
}

func (v *VibestUIMessageRole) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageMetadataSenderSession struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
}

func (v VibestUIMessageMetadataSenderSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VibestUIMessageMetadataSenderSession) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageMetadataSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v VibestUIMessageMetadataSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VibestUIMessageMetadataSenderPlugin) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageMetadataSenderVibest struct{}

func (v VibestUIMessageMetadataSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VibestUIMessageMetadataSenderVibest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageMetadataSenderUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v VibestUIMessageMetadataSenderUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VibestUIMessageMetadataSenderUser) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageMetadataSenderUnresolved struct {
	SessionId       string  `json:"sessionId"`
	EnvironmentName *string `json:"environmentName,omitzero"`
	Agent           *string `json:"agent,omitzero"`
	Title           *string `json:"title,omitzero"`
}

func (v VibestUIMessageMetadataSenderUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VibestUIMessageMetadataSenderUnresolved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageMetadataSender struct {
	Session    *VibestUIMessageMetadataSenderSession
	Plugin     *VibestUIMessageMetadataSenderPlugin
	Vibest     *VibestUIMessageMetadataSenderVibest
	User       *VibestUIMessageMetadataSenderUser
	Unresolved *VibestUIMessageMetadataSenderUnresolved
}

func (v VibestUIMessageMetadataSender) MarshalJSON() ([]byte, error) {
	switch {
	case v.Session != nil:
		return marshalTagged("type", "session", v.Session)
	case v.Plugin != nil:
		return marshalTagged("type", "plugin", v.Plugin)
	case v.Vibest != nil:
		return marshalTagged("type", "vibest", v.Vibest)
	case v.User != nil:
		return marshalTagged("type", "user", v.User)
	case v.Unresolved != nil:
		return marshalTagged("type", "unresolved", v.Unresolved)
	}
	return nil, emptyEnum("VibestUIMessageMetadataSender")
}

func (v VibestUIMessageMetadataSender) serdeEnum() serdeEnum {
	return serdeEnum{name: "VibestUIMessageMetadataSender", tag: "type", variants: []string{"session", "plugin", "vibest", "user", "unresolved"}}
}

func (v *VibestUIMessageMetadataSender) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessageMetadata struct {
	Harness     string                         `json:"harness"`
	Time        *Float                         `json:"time,omitzero"`
	ExecutionId *int64                         `json:"executionId,omitzero"`
	MessageId   *int64                         `json:"messageId,omitzero"`
	Sender      *VibestUIMessageMetadataSender `json:"sender,omitzero"`
}

func (v VibestUIMessageMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VibestUIMessageMetadata) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VibestUIMessage struct {
	Id       string                  `json:"id"`
	Role     VibestUIMessageRole     `json:"role"`
	Metadata VibestUIMessageMetadata `json:"metadata"`
	Parts    []SessionTranscriptPart `json:"parts"`
}

func (v VibestUIMessage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VibestUIMessage) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WebOpenInput struct {
	Next string `json:"next"`
}

func (v WebOpenInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WebOpenInput) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type WebOpened struct {
	Url string `json:"url"`
}

func (v WebOpened) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *WebOpened) UnmarshalJSON(data []byte) error {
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

type ConfigDefaults struct {
	DefaultVibestHarness *string `json:"defaultVibestHarness,omitzero"`
	DefaultVibestRuntime *string `json:"defaultVibestRuntime,omitzero"`
	DefaultVibestAgent   *string `json:"defaultVibestAgent,omitzero"`
}

func (v ConfigDefaults) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ConfigDefaults) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type AgentListResponse = AgentPage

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

type CredentialListResponse = CredentialPage

type DebugHeapDumpRequest = DebugHeapDumpInput

type DebugHeapDumpResponse = DebugHeapDump

type EnvironmentListResponse = EnvironmentPage

type EnvironmentAddRequest = EnvironmentAddInput

type EnvironmentAddResponse = EnvironmentAdded

type EnvironmentRevokeResponse = EnvironmentRevoked

type EnvironmentInviteResponse = EnvironmentInvited

type EnvironmentRemoveResponse = EnvironmentRemoved

type EnvironmentConnectResponse = EnvironmentInfo

type EnvironmentUpgradeRequest = EnvironmentUpgradeInput

type EnvironmentUpgradeResponse = EnvironmentInfo

type EventSubscribeQueryTypesString string

const EventSubscribeQueryTypesStringServerConnected EventSubscribeQueryTypesString = "server.connected"
const EventSubscribeQueryTypesStringProjectUpdated EventSubscribeQueryTypesString = "project.updated"
const EventSubscribeQueryTypesStringProjectRemoved EventSubscribeQueryTypesString = "project.removed"
const EventSubscribeQueryTypesStringSessionUpdated EventSubscribeQueryTypesString = "session.updated"
const EventSubscribeQueryTypesStringSessionRemoved EventSubscribeQueryTypesString = "session.removed"
const EventSubscribeQueryTypesStringSessionStatus EventSubscribeQueryTypesString = "session.status"
const EventSubscribeQueryTypesStringSessionTranscriptChanged EventSubscribeQueryTypesString = "session.transcript.changed"
const EventSubscribeQueryTypesStringSessionRequestChanged EventSubscribeQueryTypesString = "session.request.changed"
const EventSubscribeQueryTypesStringSessionChatChanged EventSubscribeQueryTypesString = "session.chat.changed"
const EventSubscribeQueryTypesStringEnvironmentUpdated EventSubscribeQueryTypesString = "environment.updated"
const EventSubscribeQueryTypesStringRuntimeStatus EventSubscribeQueryTypesString = "runtime.status"
const EventSubscribeQueryTypesStringHarnessUpdated EventSubscribeQueryTypesString = "harness.updated"
const EventSubscribeQueryTypesStringIssueUpdated EventSubscribeQueryTypesString = "issue.updated"
const EventSubscribeQueryTypesStringAttentionUpdated EventSubscribeQueryTypesString = "attention.updated"
const EventSubscribeQueryTypesStringAutomationUpdated EventSubscribeQueryTypesString = "automation.updated"
const EventSubscribeQueryTypesStringAutomationRemoved EventSubscribeQueryTypesString = "automation.removed"
const EventSubscribeQueryTypesStringProjectCreated EventSubscribeQueryTypesString = "project.created"
const EventSubscribeQueryTypesStringProjectMoved EventSubscribeQueryTypesString = "project.moved"
const EventSubscribeQueryTypesStringProjectRepositoriesChanged EventSubscribeQueryTypesString = "project.repositories.changed"
const EventSubscribeQueryTypesStringProjectArchived EventSubscribeQueryTypesString = "project.archived"
const EventSubscribeQueryTypesStringProjectUnarchived EventSubscribeQueryTypesString = "project.unarchived"
const EventSubscribeQueryTypesStringSessionCreated EventSubscribeQueryTypesString = "session.created"
const EventSubscribeQueryTypesStringSessionHandoffDone EventSubscribeQueryTypesString = "session.handoff.done"
const EventSubscribeQueryTypesStringSessionRenamed EventSubscribeQueryTypesString = "session.renamed"
const EventSubscribeQueryTypesStringSessionDirectoryChanged EventSubscribeQueryTypesString = "session.directory.changed"
const EventSubscribeQueryTypesStringSessionArchived EventSubscribeQueryTypesString = "session.archived"
const EventSubscribeQueryTypesStringSessionLinked EventSubscribeQueryTypesString = "session.linked"
const EventSubscribeQueryTypesStringSessionUnlinked EventSubscribeQueryTypesString = "session.unlinked"
const EventSubscribeQueryTypesStringSessionExecutionStarted EventSubscribeQueryTypesString = "session.execution.started"
const EventSubscribeQueryTypesStringSessionExecutionCompleted EventSubscribeQueryTypesString = "session.execution.completed"
const EventSubscribeQueryTypesStringSessionExecutionFailed EventSubscribeQueryTypesString = "session.execution.failed"
const EventSubscribeQueryTypesStringSessionExecutionInterrupted EventSubscribeQueryTypesString = "session.execution.interrupted"
const EventSubscribeQueryTypesStringSessionExecutionUnresolved EventSubscribeQueryTypesString = "session.execution.unresolved"
const EventSubscribeQueryTypesStringSessionInboxEnqueued EventSubscribeQueryTypesString = "session.inbox.enqueued"
const EventSubscribeQueryTypesStringSessionInboxDelivered EventSubscribeQueryTypesString = "session.inbox.delivered"
const EventSubscribeQueryTypesStringSessionInboxFailed EventSubscribeQueryTypesString = "session.inbox.failed"
const EventSubscribeQueryTypesStringSessionInboxDropped EventSubscribeQueryTypesString = "session.inbox.dropped"
const EventSubscribeQueryTypesStringEnvironmentAdded EventSubscribeQueryTypesString = "environment.added"
const EventSubscribeQueryTypesStringEnvironmentRemoved EventSubscribeQueryTypesString = "environment.removed"

func (v EventSubscribeQueryTypesString) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeQueryTypesString", variants: []string{"server.connected", "project.updated", "project.removed", "session.updated", "session.removed", "session.status", "session.transcript.changed", "session.request.changed", "session.chat.changed", "environment.updated", "runtime.status", "harness.updated", "issue.updated", "attention.updated", "automation.updated", "automation.removed", "project.created", "project.moved", "project.repositories.changed", "project.archived", "project.unarchived", "session.created", "session.handoff.done", "session.renamed", "session.directory.changed", "session.archived", "session.linked", "session.unlinked", "session.execution.started", "session.execution.completed", "session.execution.failed", "session.execution.interrupted", "session.execution.unresolved", "session.inbox.enqueued", "session.inbox.delivered", "session.inbox.failed", "session.inbox.dropped", "environment.added", "environment.removed"}}
}

func (v *EventSubscribeQueryTypesString) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeQueryTypesVariant2Item string

const EventSubscribeQueryTypesVariant2ItemServerConnected EventSubscribeQueryTypesVariant2Item = "server.connected"
const EventSubscribeQueryTypesVariant2ItemProjectUpdated EventSubscribeQueryTypesVariant2Item = "project.updated"
const EventSubscribeQueryTypesVariant2ItemProjectRemoved EventSubscribeQueryTypesVariant2Item = "project.removed"
const EventSubscribeQueryTypesVariant2ItemSessionUpdated EventSubscribeQueryTypesVariant2Item = "session.updated"
const EventSubscribeQueryTypesVariant2ItemSessionRemoved EventSubscribeQueryTypesVariant2Item = "session.removed"
const EventSubscribeQueryTypesVariant2ItemSessionStatus EventSubscribeQueryTypesVariant2Item = "session.status"
const EventSubscribeQueryTypesVariant2ItemSessionTranscriptChanged EventSubscribeQueryTypesVariant2Item = "session.transcript.changed"
const EventSubscribeQueryTypesVariant2ItemSessionRequestChanged EventSubscribeQueryTypesVariant2Item = "session.request.changed"
const EventSubscribeQueryTypesVariant2ItemSessionChatChanged EventSubscribeQueryTypesVariant2Item = "session.chat.changed"
const EventSubscribeQueryTypesVariant2ItemEnvironmentUpdated EventSubscribeQueryTypesVariant2Item = "environment.updated"
const EventSubscribeQueryTypesVariant2ItemRuntimeStatus EventSubscribeQueryTypesVariant2Item = "runtime.status"
const EventSubscribeQueryTypesVariant2ItemHarnessUpdated EventSubscribeQueryTypesVariant2Item = "harness.updated"
const EventSubscribeQueryTypesVariant2ItemIssueUpdated EventSubscribeQueryTypesVariant2Item = "issue.updated"
const EventSubscribeQueryTypesVariant2ItemAttentionUpdated EventSubscribeQueryTypesVariant2Item = "attention.updated"
const EventSubscribeQueryTypesVariant2ItemAutomationUpdated EventSubscribeQueryTypesVariant2Item = "automation.updated"
const EventSubscribeQueryTypesVariant2ItemAutomationRemoved EventSubscribeQueryTypesVariant2Item = "automation.removed"
const EventSubscribeQueryTypesVariant2ItemProjectCreated EventSubscribeQueryTypesVariant2Item = "project.created"
const EventSubscribeQueryTypesVariant2ItemProjectMoved EventSubscribeQueryTypesVariant2Item = "project.moved"
const EventSubscribeQueryTypesVariant2ItemProjectRepositoriesChanged EventSubscribeQueryTypesVariant2Item = "project.repositories.changed"
const EventSubscribeQueryTypesVariant2ItemProjectArchived EventSubscribeQueryTypesVariant2Item = "project.archived"
const EventSubscribeQueryTypesVariant2ItemProjectUnarchived EventSubscribeQueryTypesVariant2Item = "project.unarchived"
const EventSubscribeQueryTypesVariant2ItemSessionCreated EventSubscribeQueryTypesVariant2Item = "session.created"
const EventSubscribeQueryTypesVariant2ItemSessionHandoffDone EventSubscribeQueryTypesVariant2Item = "session.handoff.done"
const EventSubscribeQueryTypesVariant2ItemSessionRenamed EventSubscribeQueryTypesVariant2Item = "session.renamed"
const EventSubscribeQueryTypesVariant2ItemSessionDirectoryChanged EventSubscribeQueryTypesVariant2Item = "session.directory.changed"
const EventSubscribeQueryTypesVariant2ItemSessionArchived EventSubscribeQueryTypesVariant2Item = "session.archived"
const EventSubscribeQueryTypesVariant2ItemSessionLinked EventSubscribeQueryTypesVariant2Item = "session.linked"
const EventSubscribeQueryTypesVariant2ItemSessionUnlinked EventSubscribeQueryTypesVariant2Item = "session.unlinked"
const EventSubscribeQueryTypesVariant2ItemSessionExecutionStarted EventSubscribeQueryTypesVariant2Item = "session.execution.started"
const EventSubscribeQueryTypesVariant2ItemSessionExecutionCompleted EventSubscribeQueryTypesVariant2Item = "session.execution.completed"
const EventSubscribeQueryTypesVariant2ItemSessionExecutionFailed EventSubscribeQueryTypesVariant2Item = "session.execution.failed"
const EventSubscribeQueryTypesVariant2ItemSessionExecutionInterrupted EventSubscribeQueryTypesVariant2Item = "session.execution.interrupted"
const EventSubscribeQueryTypesVariant2ItemSessionExecutionUnresolved EventSubscribeQueryTypesVariant2Item = "session.execution.unresolved"
const EventSubscribeQueryTypesVariant2ItemSessionInboxEnqueued EventSubscribeQueryTypesVariant2Item = "session.inbox.enqueued"
const EventSubscribeQueryTypesVariant2ItemSessionInboxDelivered EventSubscribeQueryTypesVariant2Item = "session.inbox.delivered"
const EventSubscribeQueryTypesVariant2ItemSessionInboxFailed EventSubscribeQueryTypesVariant2Item = "session.inbox.failed"
const EventSubscribeQueryTypesVariant2ItemSessionInboxDropped EventSubscribeQueryTypesVariant2Item = "session.inbox.dropped"
const EventSubscribeQueryTypesVariant2ItemEnvironmentAdded EventSubscribeQueryTypesVariant2Item = "environment.added"
const EventSubscribeQueryTypesVariant2ItemEnvironmentRemoved EventSubscribeQueryTypesVariant2Item = "environment.removed"

func (v EventSubscribeQueryTypesVariant2Item) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeQueryTypesVariant2Item", variants: []string{"server.connected", "project.updated", "project.removed", "session.updated", "session.removed", "session.status", "session.transcript.changed", "session.request.changed", "session.chat.changed", "environment.updated", "runtime.status", "harness.updated", "issue.updated", "attention.updated", "automation.updated", "automation.removed", "project.created", "project.moved", "project.repositories.changed", "project.archived", "project.unarchived", "session.created", "session.handoff.done", "session.renamed", "session.directory.changed", "session.archived", "session.linked", "session.unlinked", "session.execution.started", "session.execution.completed", "session.execution.failed", "session.execution.interrupted", "session.execution.unresolved", "session.inbox.enqueued", "session.inbox.delivered", "session.inbox.failed", "session.inbox.dropped", "environment.added", "environment.removed"}}
}

func (v *EventSubscribeQueryTypesVariant2Item) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeQueryTypes struct {
	String   *EventSubscribeQueryTypesString
	Variant2 *[]EventSubscribeQueryTypesVariant2Item
}

func (v EventSubscribeQueryTypes) MarshalJSON() ([]byte, error) {
	switch {
	case v.String != nil:
		return json.Marshal(v.String)
	case v.Variant2 != nil:
		return json.Marshal(v.Variant2)
	}
	return nil, emptyEnum("EventSubscribeQueryTypes")
}

func (v EventSubscribeQueryTypes) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeQueryTypes", untagged: true}
}

func (v *EventSubscribeQueryTypes) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeQuery struct {
	Types *EventSubscribeQueryTypes `json:"types,omitzero"`
}

func (v EventSubscribeQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnectedData struct {
	Stream string `json:"stream"`
}

func (v EventSubscribeEventServerConnectedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnectedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUpdatedData struct {
	Project ProjectInfo `json:"project"`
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

type EventSubscribeEventSessionUpdatedData struct {
	Session SessionInfo `json:"session"`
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

type EventSubscribeEventSessionStatusData struct {
	Status SessionStatus `json:"status"`
}

func (v EventSubscribeEventSessionStatusData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionStatusData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionTranscriptChangedData struct {
	SessionId string `json:"sessionId"`
}

func (v EventSubscribeEventSessionTranscriptChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionTranscriptChangedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRequestChangedData struct {
	SessionId string `json:"sessionId"`
}

func (v EventSubscribeEventSessionRequestChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRequestChangedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionChatChangedData struct {
	SessionId string `json:"sessionId"`
}

func (v EventSubscribeEventSessionChatChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionChatChangedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventEnvironmentUpdatedData struct {
	Environment EnvironmentInfo `json:"environment"`
}

func (v EventSubscribeEventEnvironmentUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventRuntimeStatusDataStatus string

const EventSubscribeEventRuntimeStatusDataStatusOnline EventSubscribeEventRuntimeStatusDataStatus = "online"
const EventSubscribeEventRuntimeStatusDataStatusOffline EventSubscribeEventRuntimeStatusDataStatus = "offline"
const EventSubscribeEventRuntimeStatusDataStatusBlocked EventSubscribeEventRuntimeStatusDataStatus = "blocked"

func (v EventSubscribeEventRuntimeStatusDataStatus) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEventRuntimeStatusDataStatus", variants: []string{"online", "offline", "blocked"}}
}

func (v *EventSubscribeEventRuntimeStatusDataStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventRuntimeStatusData struct {
	Runtime string                                     `json:"runtime"`
	Status  EventSubscribeEventRuntimeStatusDataStatus `json:"status"`
	Reason  *string                                    `json:"reason,omitzero"`
	Link    map[string]string                          `json:"link,omitzero"`
}

func (v EventSubscribeEventRuntimeStatusData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventRuntimeStatusData) UnmarshalJSON(data []byte) error {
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

type EventSubscribeEventAttentionUpdatedData struct {
	Attention AttentionInfo `json:"attention"`
}

func (v EventSubscribeEventAttentionUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventAttentionUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventAutomationUpdatedData struct {
	Automation AutomationInfo `json:"automation"`
}

func (v EventSubscribeEventAutomationUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventAutomationUpdatedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventAutomationRemovedData struct {
	AutomationId AutomationId `json:"automationId"`
	ProjectId    string       `json:"projectId"`
}

func (v EventSubscribeEventAutomationRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventAutomationRemovedData) UnmarshalJSON(data []byte) error {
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

type EventSubscribeEventSessionCreatedData struct {
	SessionId       string  `json:"sessionId"`
	ProjectId       string  `json:"projectId"`
	Agent           string  `json:"agent"`
	Title           string  `json:"title"`
	Directory       string  `json:"directory"`
	ParentSessionId *string `json:"parentSessionId,omitzero"`
	Harness         string  `json:"harness"`
	Provider        *string `json:"provider,omitzero"`
	Model           *string `json:"model,omitzero"`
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

type EventSubscribeEventSessionHandoffDoneDataActorSession struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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
	SessionId string                                         `json:"sessionId"`
	Harness   string                                         `json:"harness"`
	Provider  *string                                        `json:"provider,omitzero"`
	Model     *string                                        `json:"model,omitzero"`
	Actor     EventSubscribeEventSessionHandoffDoneDataActor `json:"actor"`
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
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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
	SessionId string                                     `json:"sessionId"`
	From      SessionRef                                 `json:"from"`
	To        SessionRef                                 `json:"to"`
	Actor     *EventSubscribeEventSessionLinkedDataActor `json:"actor,omitzero"`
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
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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
	SessionId string                                       `json:"sessionId"`
	From      SessionRef                                   `json:"from"`
	To        SessionRef                                   `json:"to"`
	Actor     *EventSubscribeEventSessionUnlinkedDataActor `json:"actor,omitzero"`
}

func (v EventSubscribeEventSessionUnlinkedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinkedData) UnmarshalJSON(data []byte) error {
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
}

func (v EventSubscribeEventSessionExecutionStartedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionStartedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionCompletedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionCompletedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionCompletedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionCompletedData struct {
	SessionId   string  `json:"sessionId"`
	ExecutionId int64   `json:"executionId"`
	Reply       *string `json:"reply,omitzero"`
}

func (v EventSubscribeEventSessionExecutionCompletedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionCompletedData) UnmarshalJSON(data []byte) error {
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
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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
	SessionId           string                                              `json:"sessionId"`
	MessageId           int64                                               `json:"messageId"`
	Sender              EventSubscribeEventSessionInboxEnqueuedDataSender   `json:"sender"`
	RequestId           *RequestId                                          `json:"requestId,omitzero"`
	AboutSessionId      *string                                             `json:"aboutSessionId,omitzero"`
	Text                string                                              `json:"text"`
	Delivery            EventSubscribeEventSessionInboxEnqueuedDataDelivery `json:"delivery"`
	SourceEnvironmentID EnvironmentID                                       `json:"sourceEnvironmentId"`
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

type EventSubscribeEventEnvironmentAddedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventEnvironmentAddedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentAddedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventEnvironmentAddedData struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
}

func (v EventSubscribeEventEnvironmentAddedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentAddedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventEnvironmentRemovedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventEnvironmentRemovedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentRemovedDurable) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventEnvironmentRemovedData struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
}

func (v EventSubscribeEventEnvironmentRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentRemovedData) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventServerConnected struct {
	EventId       string                                 `json:"eventId"`
	CreatedAt     int64                                  `json:"createdAt"`
	EnvironmentID EnvironmentID                          `json:"environmentId"`
	Data          EventSubscribeEventServerConnectedData `json:"data"`
}

func (v EventSubscribeEventServerConnected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventServerConnected) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUpdated struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventProjectUpdatedData `json:"data"`
}

func (v EventSubscribeEventProjectUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRemoved struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventProjectRemovedData `json:"data"`
}

func (v EventSubscribeEventProjectRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUpdated struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventSessionUpdatedData `json:"data"`
}

func (v EventSubscribeEventSessionUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRemoved struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventSessionRemovedData `json:"data"`
}

func (v EventSubscribeEventSessionRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionStatus struct {
	EventId       string                               `json:"eventId"`
	CreatedAt     int64                                `json:"createdAt"`
	EnvironmentID EnvironmentID                        `json:"environmentId"`
	Data          EventSubscribeEventSessionStatusData `json:"data"`
}

func (v EventSubscribeEventSessionStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionTranscriptChanged struct {
	EventId       string                                          `json:"eventId"`
	CreatedAt     int64                                           `json:"createdAt"`
	EnvironmentID EnvironmentID                                   `json:"environmentId"`
	Data          EventSubscribeEventSessionTranscriptChangedData `json:"data"`
}

func (v EventSubscribeEventSessionTranscriptChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionTranscriptChanged) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRequestChanged struct {
	EventId       string                                       `json:"eventId"`
	CreatedAt     int64                                        `json:"createdAt"`
	EnvironmentID EnvironmentID                                `json:"environmentId"`
	Data          EventSubscribeEventSessionRequestChangedData `json:"data"`
}

func (v EventSubscribeEventSessionRequestChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRequestChanged) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionChatChanged struct {
	EventId       string                                    `json:"eventId"`
	CreatedAt     int64                                     `json:"createdAt"`
	EnvironmentID EnvironmentID                             `json:"environmentId"`
	Data          EventSubscribeEventSessionChatChangedData `json:"data"`
}

func (v EventSubscribeEventSessionChatChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionChatChanged) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventEnvironmentUpdated struct {
	EventId       string                                    `json:"eventId"`
	CreatedAt     int64                                     `json:"createdAt"`
	EnvironmentID EnvironmentID                             `json:"environmentId"`
	Data          EventSubscribeEventEnvironmentUpdatedData `json:"data"`
}

func (v EventSubscribeEventEnvironmentUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventRuntimeStatus struct {
	EventId       string                               `json:"eventId"`
	CreatedAt     int64                                `json:"createdAt"`
	EnvironmentID EnvironmentID                        `json:"environmentId"`
	Data          EventSubscribeEventRuntimeStatusData `json:"data"`
}

func (v EventSubscribeEventRuntimeStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventRuntimeStatus) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventHarnessUpdated struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventHarnessUpdatedData `json:"data"`
}

func (v EventSubscribeEventHarnessUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventHarnessUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventIssueUpdated struct {
	EventId       string                              `json:"eventId"`
	CreatedAt     int64                               `json:"createdAt"`
	EnvironmentID EnvironmentID                       `json:"environmentId"`
	Data          EventSubscribeEventIssueUpdatedData `json:"data"`
}

func (v EventSubscribeEventIssueUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventIssueUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventAttentionUpdated struct {
	EventId       string                                  `json:"eventId"`
	CreatedAt     int64                                   `json:"createdAt"`
	EnvironmentID EnvironmentID                           `json:"environmentId"`
	Data          EventSubscribeEventAttentionUpdatedData `json:"data"`
}

func (v EventSubscribeEventAttentionUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventAttentionUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventAutomationUpdated struct {
	EventId       string                                   `json:"eventId"`
	CreatedAt     int64                                    `json:"createdAt"`
	EnvironmentID EnvironmentID                            `json:"environmentId"`
	Data          EventSubscribeEventAutomationUpdatedData `json:"data"`
}

func (v EventSubscribeEventAutomationUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventAutomationUpdated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventAutomationRemoved struct {
	EventId       string                                   `json:"eventId"`
	CreatedAt     int64                                    `json:"createdAt"`
	EnvironmentID EnvironmentID                            `json:"environmentId"`
	Data          EventSubscribeEventAutomationRemovedData `json:"data"`
}

func (v EventSubscribeEventAutomationRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventAutomationRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectCreated struct {
	EventId       string                                   `json:"eventId"`
	CreatedAt     int64                                    `json:"createdAt"`
	EnvironmentID EnvironmentID                            `json:"environmentId"`
	Durable       EventSubscribeEventProjectCreatedDurable `json:"durable"`
	Data          EventSubscribeEventProjectCreatedData    `json:"data"`
}

func (v EventSubscribeEventProjectCreated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectCreated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectMoved struct {
	EventId       string                                 `json:"eventId"`
	CreatedAt     int64                                  `json:"createdAt"`
	EnvironmentID EnvironmentID                          `json:"environmentId"`
	Durable       EventSubscribeEventProjectMovedDurable `json:"durable"`
	Data          EventSubscribeEventProjectMovedData    `json:"data"`
}

func (v EventSubscribeEventProjectMoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectMoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectRepositoriesChanged struct {
	EventId       string                                               `json:"eventId"`
	CreatedAt     int64                                                `json:"createdAt"`
	EnvironmentID EnvironmentID                                        `json:"environmentId"`
	Durable       EventSubscribeEventProjectRepositoriesChangedDurable `json:"durable"`
	Data          EventSubscribeEventProjectRepositoriesChangedData    `json:"data"`
}

func (v EventSubscribeEventProjectRepositoriesChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectRepositoriesChanged) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectArchived struct {
	EventId       string                                    `json:"eventId"`
	CreatedAt     int64                                     `json:"createdAt"`
	EnvironmentID EnvironmentID                             `json:"environmentId"`
	Durable       EventSubscribeEventProjectArchivedDurable `json:"durable"`
	Data          EventSubscribeEventProjectArchivedData    `json:"data"`
}

func (v EventSubscribeEventProjectArchived) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectArchived) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventProjectUnarchived struct {
	EventId       string                                      `json:"eventId"`
	CreatedAt     int64                                       `json:"createdAt"`
	EnvironmentID EnvironmentID                               `json:"environmentId"`
	Durable       EventSubscribeEventProjectUnarchivedDurable `json:"durable"`
	Data          EventSubscribeEventProjectUnarchivedData    `json:"data"`
}

func (v EventSubscribeEventProjectUnarchived) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventProjectUnarchived) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionCreated struct {
	EventId       string                                   `json:"eventId"`
	CreatedAt     int64                                    `json:"createdAt"`
	EnvironmentID EnvironmentID                            `json:"environmentId"`
	Durable       EventSubscribeEventSessionCreatedDurable `json:"durable"`
	Data          EventSubscribeEventSessionCreatedData    `json:"data"`
}

func (v EventSubscribeEventSessionCreated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionCreated) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionHandoffDone struct {
	EventId       string                                       `json:"eventId"`
	CreatedAt     int64                                        `json:"createdAt"`
	EnvironmentID EnvironmentID                                `json:"environmentId"`
	Durable       EventSubscribeEventSessionHandoffDoneDurable `json:"durable"`
	Data          EventSubscribeEventSessionHandoffDoneData    `json:"data"`
}

func (v EventSubscribeEventSessionHandoffDone) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionHandoffDone) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionRenamed struct {
	EventId       string                                   `json:"eventId"`
	CreatedAt     int64                                    `json:"createdAt"`
	EnvironmentID EnvironmentID                            `json:"environmentId"`
	Durable       EventSubscribeEventSessionRenamedDurable `json:"durable"`
	Data          EventSubscribeEventSessionRenamedData    `json:"data"`
}

func (v EventSubscribeEventSessionRenamed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionRenamed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionDirectoryChanged struct {
	EventId       string                                            `json:"eventId"`
	CreatedAt     int64                                             `json:"createdAt"`
	EnvironmentID EnvironmentID                                     `json:"environmentId"`
	Durable       EventSubscribeEventSessionDirectoryChangedDurable `json:"durable"`
	Data          EventSubscribeEventSessionDirectoryChangedData    `json:"data"`
}

func (v EventSubscribeEventSessionDirectoryChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionDirectoryChanged) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionArchived struct {
	EventId       string                                    `json:"eventId"`
	CreatedAt     int64                                     `json:"createdAt"`
	EnvironmentID EnvironmentID                             `json:"environmentId"`
	Durable       EventSubscribeEventSessionArchivedDurable `json:"durable"`
	Data          EventSubscribeEventSessionArchivedData    `json:"data"`
}

func (v EventSubscribeEventSessionArchived) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionArchived) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionLinked struct {
	EventId       string                                  `json:"eventId"`
	CreatedAt     int64                                   `json:"createdAt"`
	EnvironmentID EnvironmentID                           `json:"environmentId"`
	Durable       EventSubscribeEventSessionLinkedDurable `json:"durable"`
	Data          EventSubscribeEventSessionLinkedData    `json:"data"`
}

func (v EventSubscribeEventSessionLinked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionLinked) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionUnlinked struct {
	EventId       string                                    `json:"eventId"`
	CreatedAt     int64                                     `json:"createdAt"`
	EnvironmentID EnvironmentID                             `json:"environmentId"`
	Durable       EventSubscribeEventSessionUnlinkedDurable `json:"durable"`
	Data          EventSubscribeEventSessionUnlinkedData    `json:"data"`
}

func (v EventSubscribeEventSessionUnlinked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionUnlinked) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionStarted struct {
	EventId       string                                            `json:"eventId"`
	CreatedAt     int64                                             `json:"createdAt"`
	EnvironmentID EnvironmentID                                     `json:"environmentId"`
	Durable       EventSubscribeEventSessionExecutionStartedDurable `json:"durable"`
	Data          EventSubscribeEventSessionExecutionStartedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionStarted) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionStarted) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionCompleted struct {
	EventId       string                                              `json:"eventId"`
	CreatedAt     int64                                               `json:"createdAt"`
	EnvironmentID EnvironmentID                                       `json:"environmentId"`
	Durable       EventSubscribeEventSessionExecutionCompletedDurable `json:"durable"`
	Data          EventSubscribeEventSessionExecutionCompletedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionCompleted) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionCompleted) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionFailed struct {
	EventId       string                                           `json:"eventId"`
	CreatedAt     int64                                            `json:"createdAt"`
	EnvironmentID EnvironmentID                                    `json:"environmentId"`
	Durable       EventSubscribeEventSessionExecutionFailedDurable `json:"durable"`
	Data          EventSubscribeEventSessionExecutionFailedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionInterrupted struct {
	EventId       string                                                `json:"eventId"`
	CreatedAt     int64                                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                                         `json:"environmentId"`
	Durable       EventSubscribeEventSessionExecutionInterruptedDurable `json:"durable"`
	Data          EventSubscribeEventSessionExecutionInterruptedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionInterrupted) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionInterrupted) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionExecutionUnresolved struct {
	EventId       string                                               `json:"eventId"`
	CreatedAt     int64                                                `json:"createdAt"`
	EnvironmentID EnvironmentID                                        `json:"environmentId"`
	Durable       EventSubscribeEventSessionExecutionUnresolvedDurable `json:"durable"`
	Data          EventSubscribeEventSessionExecutionUnresolvedData    `json:"data"`
}

func (v EventSubscribeEventSessionExecutionUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionExecutionUnresolved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxEnqueued struct {
	EventId       string                                         `json:"eventId"`
	CreatedAt     int64                                          `json:"createdAt"`
	EnvironmentID EnvironmentID                                  `json:"environmentId"`
	Durable       EventSubscribeEventSessionInboxEnqueuedDurable `json:"durable"`
	Data          EventSubscribeEventSessionInboxEnqueuedData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxEnqueued) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxEnqueued) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDelivered struct {
	EventId       string                                          `json:"eventId"`
	CreatedAt     int64                                           `json:"createdAt"`
	EnvironmentID EnvironmentID                                   `json:"environmentId"`
	Durable       EventSubscribeEventSessionInboxDeliveredDurable `json:"durable"`
	Data          EventSubscribeEventSessionInboxDeliveredData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxDelivered) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDelivered) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxFailed struct {
	EventId       string                                       `json:"eventId"`
	CreatedAt     int64                                        `json:"createdAt"`
	EnvironmentID EnvironmentID                                `json:"environmentId"`
	Durable       EventSubscribeEventSessionInboxFailedDurable `json:"durable"`
	Data          EventSubscribeEventSessionInboxFailedData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxFailed) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventSessionInboxDropped struct {
	EventId       string                                        `json:"eventId"`
	CreatedAt     int64                                         `json:"createdAt"`
	EnvironmentID EnvironmentID                                 `json:"environmentId"`
	Durable       EventSubscribeEventSessionInboxDroppedDurable `json:"durable"`
	Data          EventSubscribeEventSessionInboxDroppedData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxDropped) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventSessionInboxDropped) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventEnvironmentAdded struct {
	EventId       string                                     `json:"eventId"`
	CreatedAt     int64                                      `json:"createdAt"`
	EnvironmentID EnvironmentID                              `json:"environmentId"`
	Durable       EventSubscribeEventEnvironmentAddedDurable `json:"durable"`
	Data          EventSubscribeEventEnvironmentAddedData    `json:"data"`
}

func (v EventSubscribeEventEnvironmentAdded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentAdded) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEventEnvironmentRemoved struct {
	EventId       string                                       `json:"eventId"`
	CreatedAt     int64                                        `json:"createdAt"`
	EnvironmentID EnvironmentID                                `json:"environmentId"`
	Durable       EventSubscribeEventEnvironmentRemovedDurable `json:"durable"`
	Data          EventSubscribeEventEnvironmentRemovedData    `json:"data"`
}

func (v EventSubscribeEventEnvironmentRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *EventSubscribeEventEnvironmentRemoved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type EventSubscribeEvent struct {
	ServerConnected             *EventSubscribeEventServerConnected
	ProjectUpdated              *EventSubscribeEventProjectUpdated
	ProjectRemoved              *EventSubscribeEventProjectRemoved
	SessionUpdated              *EventSubscribeEventSessionUpdated
	SessionRemoved              *EventSubscribeEventSessionRemoved
	SessionStatus               *EventSubscribeEventSessionStatus
	SessionTranscriptChanged    *EventSubscribeEventSessionTranscriptChanged
	SessionRequestChanged       *EventSubscribeEventSessionRequestChanged
	SessionChatChanged          *EventSubscribeEventSessionChatChanged
	EnvironmentUpdated          *EventSubscribeEventEnvironmentUpdated
	RuntimeStatus               *EventSubscribeEventRuntimeStatus
	HarnessUpdated              *EventSubscribeEventHarnessUpdated
	IssueUpdated                *EventSubscribeEventIssueUpdated
	AttentionUpdated            *EventSubscribeEventAttentionUpdated
	AutomationUpdated           *EventSubscribeEventAutomationUpdated
	AutomationRemoved           *EventSubscribeEventAutomationRemoved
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
	SessionExecutionStarted     *EventSubscribeEventSessionExecutionStarted
	SessionExecutionCompleted   *EventSubscribeEventSessionExecutionCompleted
	SessionExecutionFailed      *EventSubscribeEventSessionExecutionFailed
	SessionExecutionInterrupted *EventSubscribeEventSessionExecutionInterrupted
	SessionExecutionUnresolved  *EventSubscribeEventSessionExecutionUnresolved
	SessionInboxEnqueued        *EventSubscribeEventSessionInboxEnqueued
	SessionInboxDelivered       *EventSubscribeEventSessionInboxDelivered
	SessionInboxFailed          *EventSubscribeEventSessionInboxFailed
	SessionInboxDropped         *EventSubscribeEventSessionInboxDropped
	EnvironmentAdded            *EventSubscribeEventEnvironmentAdded
	EnvironmentRemoved          *EventSubscribeEventEnvironmentRemoved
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
	case v.SessionStatus != nil:
		return marshalTagged("type", "session.status", v.SessionStatus)
	case v.SessionTranscriptChanged != nil:
		return marshalTagged("type", "session.transcript.changed", v.SessionTranscriptChanged)
	case v.SessionRequestChanged != nil:
		return marshalTagged("type", "session.request.changed", v.SessionRequestChanged)
	case v.SessionChatChanged != nil:
		return marshalTagged("type", "session.chat.changed", v.SessionChatChanged)
	case v.EnvironmentUpdated != nil:
		return marshalTagged("type", "environment.updated", v.EnvironmentUpdated)
	case v.RuntimeStatus != nil:
		return marshalTagged("type", "runtime.status", v.RuntimeStatus)
	case v.HarnessUpdated != nil:
		return marshalTagged("type", "harness.updated", v.HarnessUpdated)
	case v.IssueUpdated != nil:
		return marshalTagged("type", "issue.updated", v.IssueUpdated)
	case v.AttentionUpdated != nil:
		return marshalTagged("type", "attention.updated", v.AttentionUpdated)
	case v.AutomationUpdated != nil:
		return marshalTagged("type", "automation.updated", v.AutomationUpdated)
	case v.AutomationRemoved != nil:
		return marshalTagged("type", "automation.removed", v.AutomationRemoved)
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
	case v.SessionExecutionStarted != nil:
		return marshalTagged("type", "session.execution.started", v.SessionExecutionStarted)
	case v.SessionExecutionCompleted != nil:
		return marshalTagged("type", "session.execution.completed", v.SessionExecutionCompleted)
	case v.SessionExecutionFailed != nil:
		return marshalTagged("type", "session.execution.failed", v.SessionExecutionFailed)
	case v.SessionExecutionInterrupted != nil:
		return marshalTagged("type", "session.execution.interrupted", v.SessionExecutionInterrupted)
	case v.SessionExecutionUnresolved != nil:
		return marshalTagged("type", "session.execution.unresolved", v.SessionExecutionUnresolved)
	case v.SessionInboxEnqueued != nil:
		return marshalTagged("type", "session.inbox.enqueued", v.SessionInboxEnqueued)
	case v.SessionInboxDelivered != nil:
		return marshalTagged("type", "session.inbox.delivered", v.SessionInboxDelivered)
	case v.SessionInboxFailed != nil:
		return marshalTagged("type", "session.inbox.failed", v.SessionInboxFailed)
	case v.SessionInboxDropped != nil:
		return marshalTagged("type", "session.inbox.dropped", v.SessionInboxDropped)
	case v.EnvironmentAdded != nil:
		return marshalTagged("type", "environment.added", v.EnvironmentAdded)
	case v.EnvironmentRemoved != nil:
		return marshalTagged("type", "environment.removed", v.EnvironmentRemoved)
	}
	return nil, emptyEnum("EventSubscribeEvent")
}

func (v EventSubscribeEvent) serdeEnum() serdeEnum {
	return serdeEnum{name: "EventSubscribeEvent", tag: "type", variants: []string{"server.connected", "project.updated", "project.removed", "session.updated", "session.removed", "session.status", "session.transcript.changed", "session.request.changed", "session.chat.changed", "environment.updated", "runtime.status", "harness.updated", "issue.updated", "attention.updated", "automation.updated", "automation.removed", "project.created", "project.moved", "project.repositories.changed", "project.archived", "project.unarchived", "session.created", "session.handoff.done", "session.renamed", "session.directory.changed", "session.archived", "session.linked", "session.unlinked", "session.execution.started", "session.execution.completed", "session.execution.failed", "session.execution.interrupted", "session.execution.unresolved", "session.inbox.enqueued", "session.inbox.delivered", "session.inbox.failed", "session.inbox.dropped", "environment.added", "environment.removed"}}
}

func (v *EventSubscribeEvent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalAgentOutdatedQueryCurrent string

const ExperimentalAgentOutdatedQueryCurrentTrue ExperimentalAgentOutdatedQueryCurrent = "true"
const ExperimentalAgentOutdatedQueryCurrentFalse ExperimentalAgentOutdatedQueryCurrent = "false"

func (v ExperimentalAgentOutdatedQueryCurrent) serdeEnum() serdeEnum {
	return serdeEnum{name: "ExperimentalAgentOutdatedQueryCurrent", variants: []string{"true", "false"}}
}

func (v *ExperimentalAgentOutdatedQueryCurrent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalAgentOutdatedQuery struct {
	Current *ExperimentalAgentOutdatedQueryCurrent `json:"current,omitzero"`
}

func (v ExperimentalAgentOutdatedQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalAgentOutdatedQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalAgentOutdatedResponse = OutdatedAgentPage

type ExperimentalAgentRestartRequest = AgentRestartInput

type ExperimentalAttentionUiResponse = AttentionUiMessages

type ExperimentalCodemodeDeclarationsQuery struct {
	Server *string `json:"server,omitzero"`
}

func (v ExperimentalCodemodeDeclarationsQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalCodemodeDeclarationsQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalCodemodeDeclarationsResponse = CodeModeDeclarationsResult

type ExperimentalCodemodeExecuteRequest = CodeModeExecuteBody

type ExperimentalCodemodeExecuteResponse = CodeModeExecutionResult

type ExperimentalEnvironmentLoadResponseCpu struct {
	Count       Float  `json:"count"`
	Utilization *Float `json:"utilization" vibest:"nullable"`
}

func (v ExperimentalEnvironmentLoadResponseCpu) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalEnvironmentLoadResponseCpu) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalEnvironmentLoadResponseMemory struct {
	Total     Float `json:"total"`
	Available Float `json:"available"`
}

func (v ExperimentalEnvironmentLoadResponseMemory) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalEnvironmentLoadResponseMemory) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalEnvironmentLoadResponseExecutions struct {
	Working Float `json:"working"`
}

func (v ExperimentalEnvironmentLoadResponseExecutions) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalEnvironmentLoadResponseExecutions) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalEnvironmentLoadResponse struct {
	SampledAt  Float                                         `json:"sampledAt"`
	Cpu        ExperimentalEnvironmentLoadResponseCpu        `json:"cpu"`
	Memory     ExperimentalEnvironmentLoadResponseMemory     `json:"memory"`
	Executions ExperimentalEnvironmentLoadResponseExecutions `json:"executions"`
}

func (v ExperimentalEnvironmentLoadResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalEnvironmentLoadResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalGenerateDecisionsRequest = GenerateDecisionRequest

type ExperimentalGenerateDecisionsResponse = GenerateDecisionResult

type ExperimentalHarnessSetupResponse = HarnessSetupPage

type ExperimentalHarnessInstallRequest = HarnessInstallInput

type ExperimentalMcpEventsResponse = McpEventPage

type ExperimentalMcpReadRequest = McpReadInput

type ExperimentalMcpReadResponse = McpReadResourceResult

type ExperimentalMcpSkillsResponse = McpSkillPage

type ExperimentalRuntimeDoctorRequest = RuntimeCheckInput

type ExperimentalRuntimeDoctorResponse = RuntimeDoctorPage

type ExperimentalServerConcurrencyResponse = ServerConcurrency

type ExperimentalServerRequestsResponse = RequestCountPage

type ExperimentalSessionChatResponse = SessionChat

type ExperimentalSessionControlRequest = SessionChatControl

type ExperimentalSessionControlResponse = SessionChatAsked

type ExperimentalSessionTurnsQuery struct {
	Limit  *string `json:"limit,omitzero"`
	Cursor *string `json:"cursor,omitzero"`
}

func (v ExperimentalSessionTurnsQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalSessionTurnsQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalSessionTurnsResponse = TurnPage

type ExperimentalSessionTurnDiffResponse = TurnDiffPage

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

type ExperimentalSessionQueueResponse = SessionQueue

type ExperimentalSessionTakeBackResponse = SessionTakenBack

type ExperimentalSessionRequestsResponse = SessionRequests

type ExperimentalSessionAnswerRequest = SessionRequestAnswer

type ExperimentalSessionTurnRestoreRequest = TurnRestoreInput

type ExperimentalSessionTurnRestoreResponse = TurnRestore

type ExperimentalSessionTranscriptQuery struct {
	Before *string `json:"before,omitzero"`
	After  *string `json:"after,omitzero"`
	Part   *string `json:"part,omitzero"`
	Limit  *string `json:"limit,omitzero"`
}

func (v ExperimentalSessionTranscriptQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *ExperimentalSessionTranscriptQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type ExperimentalSessionTranscriptResponse = SessionTranscriptAnswer

type ExperimentalUsageListResponse = UsagePage

type FsFindQueryType string

const FsFindQueryTypeFile FsFindQueryType = "file"
const FsFindQueryTypeDirectory FsFindQueryType = "directory"

func (v FsFindQueryType) serdeEnum() serdeEnum {
	return serdeEnum{name: "FsFindQueryType", variants: []string{"file", "directory"}}
}

func (v *FsFindQueryType) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FsFindQuery struct {
	LocationSession *string          `json:"location[session],omitzero"`
	LocationProject *string          `json:"location[project],omitzero"`
	LocationFolder  *string          `json:"location[folder],omitzero"`
	Query           *string          `json:"query,omitzero"`
	Type            *FsFindQueryType `json:"type,omitzero"`
	Limit           *string          `json:"limit,omitzero"`
	Cursor          *string          `json:"cursor,omitzero"`
}

func (v FsFindQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FsFindQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type FsFindResponse = FileFindPage

type FsReadQuery struct {
	LocationSession *string `json:"location[session],omitzero"`
	LocationProject *string `json:"location[project],omitzero"`
	LocationFolder  *string `json:"location[folder],omitzero"`
	Path            string  `json:"path"`
}

func (v FsReadQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *FsReadQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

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

type HookChatRequest = SessionChatReport

type HookGuardResponse = json.RawMessage

type HookLiveRequest = SessionTranscriptLive

type HookLiveResponse = HookLive

type HookPromptResponse struct {
	ExecutionId Float `json:"executionId"`
}

func (v HookPromptResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *HookPromptResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type HookReadyRequest = HookReadyInput

type HookReadyResponse = HookReady

type HookRequestResponse = json.RawMessage

type InboxTakeRequest struct {
	Turn *bool   `json:"turn,omitzero"`
	Wake *string `json:"wake,omitzero"`
}

func (v InboxTakeRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeRequest) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItemSenderSession struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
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

type InboxTakeResponseDetailItemSenderUnresolved struct {
	SessionId       string  `json:"sessionId"`
	EnvironmentName *string `json:"environmentName,omitzero"`
	Agent           *string `json:"agent,omitzero"`
	Title           *string `json:"title,omitzero"`
}

func (v InboxTakeResponseDetailItemSenderUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxTakeResponseDetailItemSenderUnresolved) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type InboxTakeResponseDetailItemSender struct {
	Session    *InboxTakeResponseDetailItemSenderSession
	Plugin     *InboxTakeResponseDetailItemSenderPlugin
	Vibest     *InboxTakeResponseDetailItemSenderVibest
	User       *InboxTakeResponseDetailItemSenderUser
	Unresolved *InboxTakeResponseDetailItemSenderUnresolved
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
	case v.Unresolved != nil:
		return marshalTagged("type", "unresolved", v.Unresolved)
	}
	return nil, emptyEnum("InboxTakeResponseDetailItemSender")
}

func (v InboxTakeResponseDetailItemSender) serdeEnum() serdeEnum {
	return serdeEnum{name: "InboxTakeResponseDetailItemSender", tag: "type", variants: []string{"session", "plugin", "vibest", "user", "unresolved"}}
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
	Ready                bool               `json:"ready"`
	InterruptExecutionId *Float             `json:"interruptExecutionId,omitzero"`
	Controls             []SessionChatOrder `json:"controls,omitzero"`
}

func (v InboxWaitResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *InboxWaitResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type IntegrationListResponse = IntegrationPage

type IntegrationConnectKeyRequest = IntegrationConnectKeyInput

type IntegrationConnectOAuthResponse = IntegrationAttemptEncoded

type IntegrationOauthStatusResponse = IntegrationAttemptStatus

type IntegrationOauthCompleteRequest = IntegrationOAuthCompleteInput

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

type IssueGetResponse = IssueResult

type IssueUpdateRequest = IssueUpdateInput

type IssueUpdateResponse = IssueInfo

type McpListResponse = McpServerPage

type McpAddRequest = McpServerConfig

type McpAddResponse = McpServerInfo

type McpConnectResponse = McpServerInfo

type McpDescribeResponse = McpToolInfo

type McpCallRequest = McpCallInput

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

type ProjectCreateRequest = ProjectCreateInput

type ProjectCreateResponse = ProjectCreated

type ProjectCloneRequest = ProjectCloneInput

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

type ProjectCurrentResponse = ProjectFolder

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

type ProjectLocateResponse = ProjectInfo

type ProjectAddRequest = ProjectAddInput

type ProjectAddResponse = ProjectInfo

type ProjectMoveRequest = ProjectMoveInput

type ProjectMoveResponse = ProjectMoved

type ProjectArchiveRequest = ProjectArchiveInput

type ProjectArchiveResponse = ProjectArchived

type RemoteAckRequest = OutboxAck

type RemoteHelloRequest = EnvironmentHelloInput

type RemoteHelloResponse = EnvironmentReport

type RemoteLinkRequest = SessionEdges

type RemoteLinkResponse = SessionEdges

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
	Type          string        `json:"type"`
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
}

func (v RemoteOutboxEventActor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteOutboxEventActor) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteOutboxEvent struct {
	ItemId             string                  `json:"itemId"`
	RequestId          *RequestId              `json:"requestId,omitzero"`
	SessionId          string                  `json:"sessionId"`
	RecipientSessionId string                  `json:"recipientSessionId"`
	Type               RemoteOutboxEventType   `json:"type"`
	Text               string                  `json:"text"`
	Actor              *RemoteOutboxEventActor `json:"actor,omitzero"`
}

func (v RemoteOutboxEvent) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *RemoteOutboxEvent) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type RemoteRunRequest = SessionRemoteRunInput

type RemoteRunResponse = SessionAck

type RemoteUnlinkRequest = SessionEdges

type RemoteUnlinkResponse = SessionEdges

type SecretListResponse = SecretPage

type SecretReadFileRequest = SecretFileReadInput

type SecretReadFileResponse = SecretFileRead

type SecretWriteFileRequest = SecretFileWriteInput

type SecretWriteFileResponse = SecretFileWritten

type SecretGetResponse = SecretInfo

type SecretSetRequest = SecretSetInput

type ServerPingResponse = ServerInfo

type ServerStopRequest = ServerStopInput

type ServerStopResponse = ServerStopped

type ServerUpgradeRequest = ServerUpgradeInput

type ServerUpgradeResponse = ServerUpgraded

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

type SessionAttachRequest = EntryAttachInput

type SessionAttachResponse = EntryAttached

type SessionClaimRequest = EntryClaimInput

type SessionClaimResponse = EntryClaimed

type SessionLaunchRequest = EntryLaunchInput

type SessionLaunchResponse = EntryLaunched

type SessionLinkRequest = SessionLinkInput

type SessionLinkResponse = SessionEdges

type SessionRunRequest = SessionRunInput

type SessionRunResponse = SessionAck

type SessionStatusResponse = SessionStatuses

type SessionUnlinkRequest = SessionLinkInput

type SessionUnlinkResponse = SessionEdges

type SessionGetResponse = SessionResult

type SessionArchiveRequest = SessionArchiveInput

type SessionArchiveResponseProcesses string

const SessionArchiveResponseProcessesExited SessionArchiveResponseProcesses = "exited"
const SessionArchiveResponseProcessesAlive SessionArchiveResponseProcesses = "alive"
const SessionArchiveResponseProcessesUnknown SessionArchiveResponseProcesses = "unknown"

func (v SessionArchiveResponseProcesses) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponseProcesses", variants: []string{"exited", "alive", "unknown"}}
}

func (v *SessionArchiveResponseProcesses) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponsePane string

const SessionArchiveResponsePaneClosed SessionArchiveResponsePane = "closed"
const SessionArchiveResponsePaneKept SessionArchiveResponsePane = "kept"
const SessionArchiveResponsePaneNone SessionArchiveResponsePane = "none"

func (v SessionArchiveResponsePane) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponsePane", variants: []string{"closed", "kept", "none"}}
}

func (v *SessionArchiveResponsePane) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseWorkspace string

const SessionArchiveResponseWorkspaceClosed SessionArchiveResponseWorkspace = "closed"
const SessionArchiveResponseWorkspaceKept SessionArchiveResponseWorkspace = "kept"
const SessionArchiveResponseWorkspaceNone SessionArchiveResponseWorkspace = "none"

func (v SessionArchiveResponseWorkspace) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponseWorkspace", variants: []string{"closed", "kept", "none"}}
}

func (v *SessionArchiveResponseWorkspace) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseWorktree string

const SessionArchiveResponseWorktreeRemoved SessionArchiveResponseWorktree = "removed"
const SessionArchiveResponseWorktreeKept SessionArchiveResponseWorktree = "kept"
const SessionArchiveResponseWorktreeGone SessionArchiveResponseWorktree = "gone"

func (v SessionArchiveResponseWorktree) serdeEnum() serdeEnum {
	return serdeEnum{name: "SessionArchiveResponseWorktree", variants: []string{"removed", "kept", "gone"}}
}

func (v *SessionArchiveResponseWorktree) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponseBranchesItem struct {
	Repository string `json:"repository"`
	Branch     string `json:"branch"`
}

func (v SessionArchiveResponseBranchesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveResponseBranchesItem) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionArchiveResponse struct {
	SessionId     string                               `json:"sessionId"`
	EnvironmentID *EnvironmentID                       `json:"environmentId,omitzero"`
	Processes     SessionArchiveResponseProcesses      `json:"processes"`
	Pane          SessionArchiveResponsePane           `json:"pane"`
	Workspace     SessionArchiveResponseWorkspace      `json:"workspace"`
	Worktree      SessionArchiveResponseWorktree       `json:"worktree"`
	Path          string                               `json:"path"`
	Branches      []SessionArchiveResponseBranchesItem `json:"branches"`
	Reasons       []string                             `json:"reasons"`
}

func (v SessionArchiveResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionArchiveResponse) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionHandoffRequest = SessionHandoffInput

type SessionHandoffResponse = SessionAck

type SessionInterruptResponse = SessionAck

type SessionMarkSeenResponse = SessionAck

type SessionReadQuery struct {
	Lines *string `json:"lines,omitzero"`
}

func (v SessionReadQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *SessionReadQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type SessionReadResponse = SessionScreen

type SessionSendRequest = SessionSendInput

type SessionSendResponse = SessionAck

type SessionStopResponse = SessionAck

type VcsGetQuery struct {
	LocationSession *string `json:"location[session],omitzero"`
	LocationProject *string `json:"location[project],omitzero"`
	LocationFolder  *string `json:"location[folder],omitzero"`
}

func (v VcsGetQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsGetQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsGetResponse = VcsInfo

type VcsBaseQuery struct {
	LocationSession *string `json:"location[session],omitzero"`
	LocationProject *string `json:"location[project],omitzero"`
	LocationFolder  *string `json:"location[folder],omitzero"`
}

func (v VcsBaseQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsBaseQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsBaseResponse = VcsBaseAnswer

type VcsDiffQueryMode string

const VcsDiffQueryModeWorking VcsDiffQueryMode = "working"
const VcsDiffQueryModeBranch VcsDiffQueryMode = "branch"
const VcsDiffQueryModeCommitted VcsDiffQueryMode = "committed"

func (v VcsDiffQueryMode) serdeEnum() serdeEnum {
	return serdeEnum{name: "VcsDiffQueryMode", variants: []string{"working", "branch", "committed"}}
}

func (v *VcsDiffQueryMode) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsDiffQueryUntracked string

const VcsDiffQueryUntrackedFiles VcsDiffQueryUntracked = "files"
const VcsDiffQueryUntrackedFolders VcsDiffQueryUntracked = "folders"

func (v VcsDiffQueryUntracked) serdeEnum() serdeEnum {
	return serdeEnum{name: "VcsDiffQueryUntracked", variants: []string{"files", "folders"}}
}

func (v *VcsDiffQueryUntracked) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsDiffQuery struct {
	LocationSession *string                `json:"location[session],omitzero"`
	LocationProject *string                `json:"location[project],omitzero"`
	LocationFolder  *string                `json:"location[folder],omitzero"`
	Mode            VcsDiffQueryMode       `json:"mode"`
	Base            *string                `json:"base,omitzero"`
	Context         *string                `json:"context,omitzero"`
	Untracked       *VcsDiffQueryUntracked `json:"untracked,omitzero"`
}

func (v VcsDiffQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsDiffQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsDiffResponse = VcsDiffPage

type VcsStatusQuery struct {
	LocationSession *string `json:"location[session],omitzero"`
	LocationProject *string `json:"location[project],omitzero"`
	LocationFolder  *string `json:"location[folder],omitzero"`
}

func (v VcsStatusQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

func (v *VcsStatusQuery) UnmarshalJSON(data []byte) error {
	return serdeUnmarshal(data, v)
}

type VcsStatusResponse = VcsStatusPage

type WebOpenRequest = WebOpenInput

type WebOpenResponse = WebOpened

type WorktreeListResponse = WorktreePage
