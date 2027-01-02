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
var EndpointDeviceList = Endpoint{ID: "device.list", Method: "GET", Path: "/api/device", SSE: false, JSON: true}
var EndpointDeviceAdd = Endpoint{ID: "device.add", Method: "POST", Path: "/api/device", SSE: false, JSON: true}
var EndpointDeviceRemove = Endpoint{ID: "device.remove", Method: "DELETE", Path: "/api/device/{deviceId}", SSE: false, JSON: true}
var EndpointDevicePushSet = Endpoint{ID: "device.push.set", Method: "PUT", Path: "/api/device/{deviceId}/push", SSE: false, JSON: true}
var EndpointDevicePushRemove = Endpoint{ID: "device.push.remove", Method: "DELETE", Path: "/api/device/{deviceId}/push", SSE: false, JSON: true}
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
var EndpointExperimentalCommandList = Endpoint{ID: "experimental.command.list", Method: "GET", Path: "/api/experimental/command", SSE: false, JSON: true}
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
var EndpointExperimentalSessionCommand = Endpoint{ID: "experimental.session.command", Method: "POST", Path: "/api/experimental/session/{sessionId}/command", SSE: false, JSON: false}
var EndpointExperimentalSessionContextUsage = Endpoint{ID: "experimental.session.contextUsage", Method: "GET", Path: "/api/experimental/session/{sessionId}/context/usage", SSE: false, JSON: true}
var EndpointExperimentalSessionFormList = Endpoint{ID: "experimental.session.form.list", Method: "GET", Path: "/api/experimental/session/{sessionId}/form", SSE: false, JSON: true}
var EndpointExperimentalSessionFormCancel = Endpoint{ID: "experimental.session.form.cancel", Method: "DELETE", Path: "/api/experimental/session/{sessionId}/form/{formId}", SSE: false, JSON: false}
var EndpointExperimentalSessionFormReply = Endpoint{ID: "experimental.session.form.reply", Method: "POST", Path: "/api/experimental/session/{sessionId}/form/{formId}/reply", SSE: false, JSON: false}
var EndpointExperimentalSessionInboxList = Endpoint{ID: "experimental.session.inbox.list", Method: "GET", Path: "/api/experimental/session/{sessionId}/inbox", SSE: false, JSON: true}
var EndpointExperimentalSessionInboxUpdate = Endpoint{ID: "experimental.session.inbox.update", Method: "PATCH", Path: "/api/experimental/session/{sessionId}/inbox/{inboxId}", SSE: false, JSON: false}
var EndpointExperimentalSessionInboxCancel = Endpoint{ID: "experimental.session.inbox.cancel", Method: "DELETE", Path: "/api/experimental/session/{sessionId}/inbox/{inboxId}", SSE: false, JSON: true}
var EndpointExperimentalSessionLog = Endpoint{ID: "experimental.session.log", Method: "GET", Path: "/api/experimental/session/{sessionId}/log", SSE: false, JSON: true}
var EndpointExperimentalSessionMessageList = Endpoint{ID: "experimental.session.message.list", Method: "GET", Path: "/api/experimental/session/{sessionId}/message", SSE: false, JSON: true}
var EndpointExperimentalSessionMessageGet = Endpoint{ID: "experimental.session.message.get", Method: "GET", Path: "/api/experimental/session/{sessionId}/message/{messageId}", SSE: false, JSON: true}
var EndpointExperimentalSessionMessageResend = Endpoint{ID: "experimental.session.message.resend", Method: "POST", Path: "/api/experimental/session/{sessionId}/message/{messageId}/resend", SSE: false, JSON: false}
var EndpointExperimentalSessionSwitchModel = Endpoint{ID: "experimental.session.switchModel", Method: "POST", Path: "/api/experimental/session/{sessionId}/model", SSE: false, JSON: false}
var EndpointExperimentalSessionPermissionList = Endpoint{ID: "experimental.session.permission.list", Method: "GET", Path: "/api/experimental/session/{sessionId}/permission", SSE: false, JSON: true}
var EndpointExperimentalSessionPermissionReply = Endpoint{ID: "experimental.session.permission.reply", Method: "POST", Path: "/api/experimental/session/{sessionId}/permission/{requestId}/reply", SSE: false, JSON: false}
var EndpointExperimentalUsageList = Endpoint{ID: "experimental.usage.list", Method: "GET", Path: "/api/experimental/usage", SSE: false, JSON: true}
var EndpointExperimentalWorkflowList = Endpoint{ID: "experimental.workflow.list", Method: "GET", Path: "/api/experimental/workflow", SSE: false, JSON: true}
var EndpointExperimentalWorkflowRun = Endpoint{ID: "experimental.workflow.run", Method: "POST", Path: "/api/experimental/workflow", SSE: false, JSON: true}
var EndpointExperimentalWorkflowSubmit = Endpoint{ID: "experimental.workflow.submit", Method: "POST", Path: "/api/experimental/workflow/submit", SSE: false, JSON: false}
var EndpointExperimentalWorkflowGet = Endpoint{ID: "experimental.workflow.get", Method: "GET", Path: "/api/experimental/workflow/{workflowRunId}", SSE: false, JSON: true}
var EndpointExperimentalWorkflowStop = Endpoint{ID: "experimental.workflow.stop", Method: "POST", Path: "/api/experimental/workflow/{workflowRunId}/stop", SSE: false, JSON: true}
var EndpointFsDirectoryList = Endpoint{ID: "fs.directory.list", Method: "GET", Path: "/api/fs/directory", SSE: false, JSON: true}
var EndpointFsFind = Endpoint{ID: "fs.find", Method: "GET", Path: "/api/fs/find", SSE: false, JSON: true}
var EndpointFsRead = Endpoint{ID: "fs.read", Method: "GET", Path: "/api/fs/read", SSE: false, JSON: false}
var EndpointHarnessList = Endpoint{ID: "harness.list", Method: "GET", Path: "/api/harness", SSE: false, JSON: true}
var EndpointHarnessGet = Endpoint{ID: "harness.get", Method: "GET", Path: "/api/harness/{harness}", SSE: false, JSON: true}
var EndpointHarnessModels = Endpoint{ID: "harness.models", Method: "GET", Path: "/api/harness/{harness}/model", SSE: false, JSON: true}
var EndpointHookExecutionEnd = Endpoint{ID: "hook.executionEnd", Method: "POST", Path: "/api/hook/{harness}/execution-end", SSE: false, JSON: false}
var EndpointHookGuard = Endpoint{ID: "hook.guard", Method: "POST", Path: "/api/hook/{harness}/guard", SSE: false, JSON: true}
var EndpointHookLive = Endpoint{ID: "hook.live", Method: "POST", Path: "/api/hook/{harness}/live", SSE: false, JSON: true}
var EndpointHookPrompt = Endpoint{ID: "hook.prompt", Method: "POST", Path: "/api/hook/{harness}/prompt", SSE: false, JSON: true}
var EndpointHookReady = Endpoint{ID: "hook.ready", Method: "POST", Path: "/api/hook/{harness}/ready", SSE: false, JSON: true}
var EndpointHookRequest = Endpoint{ID: "hook.request", Method: "POST", Path: "/api/hook/{harness}/request", SSE: false, JSON: true}
var EndpointHookState = Endpoint{ID: "hook.state", Method: "POST", Path: "/api/hook/{harness}/state", SSE: false, JSON: false}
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
var EndpointProjectSuggestionList = Endpoint{ID: "project.suggestion.list", Method: "GET", Path: "/api/project/suggestion", SSE: false, JSON: true}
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
	EndpointDeviceList,
	EndpointDeviceAdd,
	EndpointDeviceRemove,
	EndpointDevicePushSet,
	EndpointDevicePushRemove,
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
	EndpointExperimentalCommandList,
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
	EndpointExperimentalSessionCommand,
	EndpointExperimentalSessionContextUsage,
	EndpointExperimentalSessionFormList,
	EndpointExperimentalSessionFormCancel,
	EndpointExperimentalSessionFormReply,
	EndpointExperimentalSessionInboxList,
	EndpointExperimentalSessionInboxUpdate,
	EndpointExperimentalSessionInboxCancel,
	EndpointExperimentalSessionLog,
	EndpointExperimentalSessionMessageList,
	EndpointExperimentalSessionMessageGet,
	EndpointExperimentalSessionMessageResend,
	EndpointExperimentalSessionSwitchModel,
	EndpointExperimentalSessionPermissionList,
	EndpointExperimentalSessionPermissionReply,
	EndpointExperimentalUsageList,
	EndpointExperimentalWorkflowList,
	EndpointExperimentalWorkflowRun,
	EndpointExperimentalWorkflowSubmit,
	EndpointExperimentalWorkflowGet,
	EndpointExperimentalWorkflowStop,
	EndpointFsDirectoryList,
	EndpointFsFind,
	EndpointFsRead,
	EndpointHarnessList,
	EndpointHarnessGet,
	EndpointHarnessModels,
	EndpointHookExecutionEnd,
	EndpointHookGuard,
	EndpointHookLive,
	EndpointHookPrompt,
	EndpointHookReady,
	EndpointHookRequest,
	EndpointHookState,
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
	EndpointProjectSuggestionList,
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
var RouteDeviceList = Route[DeviceListResponse]{EndpointDeviceList}
var RouteDeviceAdd = Route[DeviceAddResponse]{EndpointDeviceAdd}
var RouteDeviceRemove = Route[DeviceRemoveResponse]{EndpointDeviceRemove}
var RouteDevicePushSet = Route[DevicePushSetResponse]{EndpointDevicePushSet}
var RouteDevicePushRemove = Route[DevicePushRemoveResponse]{EndpointDevicePushRemove}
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
var RouteExperimentalCommandList = Route[ExperimentalCommandListResponse]{EndpointExperimentalCommandList}
var RouteExperimentalEnvironmentLoad = Route[ExperimentalEnvironmentLoadResponse]{EndpointExperimentalEnvironmentLoad}
var RouteExperimentalGenerateDecisions = Route[ExperimentalGenerateDecisionsResponse]{EndpointExperimentalGenerateDecisions}
var RouteExperimentalHarnessSetup = Route[ExperimentalHarnessSetupResponse]{EndpointExperimentalHarnessSetup}
var RouteExperimentalMcpEvents = Route[ExperimentalMcpEventsResponse]{EndpointExperimentalMcpEvents}
var RouteExperimentalMcpRead = Route[ExperimentalMcpReadResponse]{EndpointExperimentalMcpRead}
var RouteExperimentalMcpSkills = Route[ExperimentalMcpSkillsResponse]{EndpointExperimentalMcpSkills}
var RouteExperimentalRuntimeDoctor = Route[ExperimentalRuntimeDoctorResponse]{EndpointExperimentalRuntimeDoctor}
var RouteExperimentalServerConcurrency = Route[ExperimentalServerConcurrencyResponse]{EndpointExperimentalServerConcurrency}
var RouteExperimentalServerRequests = Route[ExperimentalServerRequestsResponse]{EndpointExperimentalServerRequests}
var RouteExperimentalSessionContextUsage = Route[ExperimentalSessionContextUsageResponse]{EndpointExperimentalSessionContextUsage}
var RouteExperimentalSessionFormList = Route[ExperimentalSessionFormListResponse]{EndpointExperimentalSessionFormList}
var RouteExperimentalSessionInboxList = Route[ExperimentalSessionInboxListResponse]{EndpointExperimentalSessionInboxList}
var RouteExperimentalSessionInboxCancel = Route[ExperimentalSessionInboxCancelResponse]{EndpointExperimentalSessionInboxCancel}
var RouteExperimentalSessionLog = Route[ExperimentalSessionLogResponse]{EndpointExperimentalSessionLog}
var RouteExperimentalSessionMessageList = Route[ExperimentalSessionMessageListResponse]{EndpointExperimentalSessionMessageList}
var RouteExperimentalSessionMessageGet = Route[ExperimentalSessionMessageGetResponse]{EndpointExperimentalSessionMessageGet}
var RouteExperimentalSessionPermissionList = Route[ExperimentalSessionPermissionListResponse]{EndpointExperimentalSessionPermissionList}
var RouteExperimentalUsageList = Route[ExperimentalUsageListResponse]{EndpointExperimentalUsageList}
var RouteExperimentalWorkflowList = Route[ExperimentalWorkflowListResponse]{EndpointExperimentalWorkflowList}
var RouteExperimentalWorkflowRun = Route[ExperimentalWorkflowRunResponse]{EndpointExperimentalWorkflowRun}
var RouteExperimentalWorkflowGet = Route[ExperimentalWorkflowGetResponse]{EndpointExperimentalWorkflowGet}
var RouteExperimentalWorkflowStop = Route[ExperimentalWorkflowStopResponse]{EndpointExperimentalWorkflowStop}
var RouteFsDirectoryList = Route[FsDirectoryListResponse]{EndpointFsDirectoryList}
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
var RouteProjectSuggestionList = Route[ProjectSuggestionListResponse]{EndpointProjectSuggestionList}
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
	return Decode(data, &decoded)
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
	case "device.list":
		return true, RouteDeviceList.Decode(data)
	case "device.add":
		return true, RouteDeviceAdd.Decode(data)
	case "device.remove":
		return true, RouteDeviceRemove.Decode(data)
	case "device.push.set":
		return true, RouteDevicePushSet.Decode(data)
	case "device.push.remove":
		return true, RouteDevicePushRemove.Decode(data)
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
	case "experimental.command.list":
		return true, RouteExperimentalCommandList.Decode(data)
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
	case "experimental.session.contextUsage":
		return true, RouteExperimentalSessionContextUsage.Decode(data)
	case "experimental.session.form.list":
		return true, RouteExperimentalSessionFormList.Decode(data)
	case "experimental.session.inbox.list":
		return true, RouteExperimentalSessionInboxList.Decode(data)
	case "experimental.session.inbox.cancel":
		return true, RouteExperimentalSessionInboxCancel.Decode(data)
	case "experimental.session.log":
		return true, RouteExperimentalSessionLog.Decode(data)
	case "experimental.session.message.list":
		return true, RouteExperimentalSessionMessageList.Decode(data)
	case "experimental.session.message.get":
		return true, RouteExperimentalSessionMessageGet.Decode(data)
	case "experimental.session.permission.list":
		return true, RouteExperimentalSessionPermissionList.Decode(data)
	case "experimental.usage.list":
		return true, RouteExperimentalUsageList.Decode(data)
	case "experimental.workflow.list":
		return true, RouteExperimentalWorkflowList.Decode(data)
	case "experimental.workflow.run":
		return true, RouteExperimentalWorkflowRun.Decode(data)
	case "experimental.workflow.get":
		return true, RouteExperimentalWorkflowGet.Decode(data)
	case "experimental.workflow.stop":
		return true, RouteExperimentalWorkflowStop.Decode(data)
	case "fs.directory.list":
		return true, RouteFsDirectoryList.Decode(data)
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
	case "project.suggestion.list":
		return true, RouteProjectSuggestionList.Decode(data)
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

type AgentPageInvalidItem struct {
	AgentId *string `json:"agentId,omitzero"`
	Source  string  `json:"source"`
	Error   string  `json:"error"`
	Plugin  string  `json:"plugin"`
}

func (v AgentPageInvalidItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgentPage struct {
	Data    []AgentPageDataItem    `json:"data"`
	Cursor  PageCursor             `json:"cursor"`
	Invalid []AgentPageInvalidItem `json:"invalid"`
}

func (v AgentPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgentRestartInput struct {
	SessionIds []string `json:"sessionIds"`
	AfterPid   *Float   `json:"afterPid,omitzero"`
}

func (v AgentRestartInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgyAskQuestionInputQuestionsItem struct {
	Question      string   `json:"question"`
	Options       []string `json:"options"`
	IsMultiSelect *bool    `json:"is_multi_select,omitzero"`
}

func (v AgyAskQuestionInputQuestionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgyAskQuestionInput struct {
	Questions []AgyAskQuestionInputQuestionsItem `json:"questions"`
}

func (v AgyAskQuestionInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgyAskQuestionOutput struct {
	Answers []*string `json:"answers"`
}

func (v AgyAskQuestionOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgyUpdateStepsInputStepsItemStatus string

const AgyUpdateStepsInputStepsItemStatusPending AgyUpdateStepsInputStepsItemStatus = "pending"
const AgyUpdateStepsInputStepsItemStatusInProgress AgyUpdateStepsInputStepsItemStatus = "in_progress"
const AgyUpdateStepsInputStepsItemStatusDone AgyUpdateStepsInputStepsItemStatus = "done"

func (v AgyUpdateStepsInputStepsItemStatus) union() union {
	return union{variants: []string{"pending", "in_progress", "done"}}
}

func (v *AgyUpdateStepsInputStepsItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AgyUpdateStepsInputStepsItem struct {
	Title  string                             `json:"title"`
	Status AgyUpdateStepsInputStepsItemStatus `json:"status"`
}

func (v AgyUpdateStepsInputStepsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgyUpdateStepsInput struct {
	Steps []AgyUpdateStepsInputStepsItem `json:"steps"`
}

func (v AgyUpdateStepsInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type AttentionOpenInput struct {
	Summary string       `json:"summary"`
	IssueId *string      `json:"issueId,omitzero"`
	Ui      *AttentionUi `json:"ui,omitzero"`
}

func (v AttentionOpenInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AttentionPage struct {
	Data   []AttentionInfo `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v AttentionPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AttentionResolveInput struct {
	AttentionId *string `json:"attentionId,omitzero"`
	All         *bool   `json:"all,omitzero"`
	Message     *string `json:"message,omitzero"`
}

func (v AttentionResolveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AttentionResolvePage struct {
	Data   []AttentionInfo `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v AttentionResolvePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AttentionUi struct {
	Type   string `json:"type"`
	Source string `json:"source"`
}

func (v AttentionUi) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AttentionUiMessages struct {
	Type     string            `json:"type"`
	Messages []json.RawMessage `json:"messages"`
}

func (v AttentionUiMessages) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationActionPromptVariant struct {
	Prompt string `json:"prompt"`
}

func (v AutomationActionPromptVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationActionCodeVariant struct {
	CodeFile CodeFile        `json:"codeFile"`
	CodeArgs json.RawMessage `json:"codeArgs,omitzero"`
}

func (v AutomationActionCodeVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v AutomationAction) union() union {
	return union{tag: "type", variants: []string{"prompt", "code"}}
}

func (v *AutomationAction) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AutomationActionCode struct {
	Type     string          `json:"type"`
	CodeFile CodeFile        `json:"codeFile"`
	CodeArgs json.RawMessage `json:"codeArgs,omitzero"`
}

func (v AutomationActionCode) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationActionPrompt struct {
	Type   string `json:"type"`
	Prompt string `json:"prompt"`
}

func (v AutomationActionPrompt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type AutomationActorUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v AutomationActorUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v AutomationActor) union() union {
	return union{tag: "type", variants: []string{"session", "user"}}
}

func (v *AutomationActor) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type AutomationDuration = string

type AutomationEventPosition struct {
	Cursor  *string `json:"cursor,omitzero"`
	EventId *string `json:"eventId,omitzero"`
}

func (v AutomationEventPosition) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationId = string

type AutomationInfo struct {
	AutomationId   AutomationId             `json:"automationId"`
	Name           string                   `json:"name"`
	ProjectId      string                   `json:"projectId"`
	Actor          AutomationActor          `json:"actor"`
	Trigger        AutomationTrigger        `json:"trigger"`
	TimeZone       string                   `json:"timeZone"`
	Action         AutomationStoredAction   `json:"action"`
	Target         *AutomationTarget        `json:"target,omitzero"`
	InvalidTarget  *string                  `json:"invalidTarget,omitzero"`
	AgentSessionId *string                  `json:"agentSessionId,omitzero"`
	ExpiresAt      *Float                   `json:"expiresAt,omitzero"`
	Status         AutomationStatus         `json:"status"`
	NextDueAt      *Float                   `json:"nextDueAt,omitzero"`
	RunCount       int64                    `json:"runCount"`
	Failures       int64                    `json:"failures"`
	LastRunAt      *Float                   `json:"lastRunAt,omitzero"`
	LastOutcome    *AutomationOutcome       `json:"lastOutcome,omitzero"`
	LastOutput     *string                  `json:"lastOutput,omitzero"`
	RetryAt        *Float                   `json:"retryAt,omitzero"`
	State          json.RawMessage          `json:"state,omitzero"`
	EventPosition  *AutomationEventPosition `json:"eventPosition,omitzero"`
	CreatedAt      Float                    `json:"createdAt"`
	UpdatedAt      Float                    `json:"updatedAt"`
}

func (v AutomationInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type AutomationOutcome string

const AutomationOutcomeFired AutomationOutcome = "fired"
const AutomationOutcomeLate AutomationOutcome = "late"
const AutomationOutcomeSkipped AutomationOutcome = "skipped"
const AutomationOutcomeDisabled AutomationOutcome = "disabled"
const AutomationOutcomeFailed AutomationOutcome = "failed"
const AutomationOutcomeExpired AutomationOutcome = "expired"

func (v AutomationOutcome) union() union {
	return union{variants: []string{"fired", "late", "skipped", "disabled", "failed", "expired"}}
}

func (v *AutomationOutcome) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AutomationPage struct {
	Data   []AutomationInfo `json:"data"`
	Cursor PageCursor       `json:"cursor"`
}

func (v AutomationPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationRunSession string

const AutomationRunSessionSame AutomationRunSession = "same"
const AutomationRunSessionNew AutomationRunSession = "new"

func (v AutomationRunSession) union() union {
	return union{variants: []string{"same", "new"}}
}

func (v *AutomationRunSession) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AutomationScheduleTriggerAt struct {
	At       string  `json:"at"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationScheduleTriggerAt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationScheduleTriggerEvery struct {
	Every    AutomationDuration `json:"every"`
	TimeZone *string            `json:"timeZone,omitzero"`
}

func (v AutomationScheduleTriggerEvery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationScheduleTriggerCron struct {
	Cron     string  `json:"cron"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationScheduleTriggerCron) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v AutomationScheduleTrigger) union() union {
	return union{tag: "type", variants: []string{"at", "every", "cron"}}
}

func (v *AutomationScheduleTrigger) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AutomationStatus string

const AutomationStatusActive AutomationStatus = "active"
const AutomationStatusPaused AutomationStatus = "paused"
const AutomationStatusDone AutomationStatus = "done"

func (v AutomationStatus) union() union {
	return union{variants: []string{"active", "paused", "done"}}
}

func (v *AutomationStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AutomationStoredActionPrompt struct {
	Prompt string `json:"prompt"`
}

func (v AutomationStoredActionPrompt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationStoredActionCodeVariant struct {
	CodeFile *CodeFile       `json:"codeFile,omitzero"`
	Code     string          `json:"code"`
	CodeArgs json.RawMessage `json:"codeArgs,omitzero"`
}

func (v AutomationStoredActionCodeVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v AutomationStoredAction) union() union {
	return union{tag: "type", variants: []string{"prompt", "code"}}
}

func (v *AutomationStoredAction) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type AutomationTargetSendVariant struct {
	SessionId string `json:"sessionId"`
}

func (v AutomationTargetSendVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationTargetRunVariant struct {
	Agent   string                `json:"agent"`
	Session *AutomationRunSession `json:"session,omitzero"`
}

func (v AutomationTargetRunVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v AutomationTarget) union() union {
	return union{tag: "type", variants: []string{"send", "run"}}
}

func (v *AutomationTarget) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AutomationTargetRun struct {
	Type    string                `json:"type"`
	Agent   string                `json:"agent"`
	Session *AutomationRunSession `json:"session,omitzero"`
}

func (v AutomationTargetRun) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationTargetSend struct {
	Type      string `json:"type"`
	SessionId string `json:"sessionId"`
}

func (v AutomationTargetSend) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationTriggerAtVariant struct {
	At       string  `json:"at"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerAtVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationTriggerEveryVariant struct {
	Every    AutomationDuration `json:"every"`
	TimeZone *string            `json:"timeZone,omitzero"`
}

func (v AutomationTriggerEveryVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationTriggerCronVariant struct {
	Cron     string  `json:"cron"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerCronVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationTriggerEventVariant struct {
	Server string                     `json:"server"`
	Event  string                     `json:"event"`
	Args   map[string]json.RawMessage `json:"args,omitzero"`
}

func (v AutomationTriggerEventVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v AutomationTrigger) union() union {
	return union{tag: "type", variants: []string{"at", "every", "cron", "event"}}
}

func (v *AutomationTrigger) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AutomationTriggerAt struct {
	Type     string  `json:"type"`
	At       string  `json:"at"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerAt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AutomationTriggerCron struct {
	Type     string  `json:"type"`
	Cron     string  `json:"cron"`
	TimeZone *string `json:"timeZone,omitzero"`
}

func (v AutomationTriggerCron) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type AutomationTriggerEvery struct {
	Type     string             `json:"type"`
	Every    AutomationDuration `json:"every"`
	TimeZone *string            `json:"timeZone,omitzero"`
}

func (v AutomationTriggerEvery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ClaudeAskUserQuestionInput struct {
	Questions []ClaudeQuestion `json:"questions"`
}

func (v ClaudeAskUserQuestionInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeAskUserQuestionOutputAnnotationsValue struct {
	Preview    *string `json:"preview,omitzero"`
	Notes      *string `json:"notes,omitzero"`
	Unanswered *string `json:"unanswered,omitzero"`
}

func (v ClaudeAskUserQuestionOutputAnnotationsValue) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeAskUserQuestionOutput struct {
	Questions   []ClaudeQuestion                                       `json:"questions"`
	Answers     map[string]string                                      `json:"answers"`
	Response    *string                                                `json:"response,omitzero"`
	Annotations map[string]ClaudeAskUserQuestionOutputAnnotationsValue `json:"annotations,omitzero"`
}

func (v ClaudeAskUserQuestionOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeExitPlanModeInput struct {
	Plan         *string `json:"plan,omitzero"`
	PlanFilePath *string `json:"planFilePath,omitzero"`
}

func (v ClaudeExitPlanModeInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeExitPlanModeOutput struct {
	Plan          *string `json:"plan" vibest:"nullable"`
	FilePath      *string `json:"filePath,omitzero"`
	PlanWasEdited *bool   `json:"planWasEdited,omitzero"`
}

func (v ClaudeExitPlanModeOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeQuestionOptionsItem struct {
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
	Preview     *string `json:"preview,omitzero"`
}

func (v ClaudeQuestionOptionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeQuestion struct {
	Question    string                      `json:"question"`
	Header      *string                     `json:"header,omitzero"`
	Options     []ClaudeQuestionOptionsItem `json:"options"`
	MultiSelect *bool                       `json:"multiSelect,omitzero"`
}

func (v ClaudeQuestion) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeTodoStatus string

const ClaudeTodoStatusPending ClaudeTodoStatus = "pending"
const ClaudeTodoStatusInProgress ClaudeTodoStatus = "in_progress"
const ClaudeTodoStatusCompleted ClaudeTodoStatus = "completed"

func (v ClaudeTodoStatus) union() union {
	return union{variants: []string{"pending", "in_progress", "completed"}}
}

func (v *ClaudeTodoStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ClaudeTodo struct {
	Content    string           `json:"content"`
	Status     ClaudeTodoStatus `json:"status"`
	ActiveForm *string          `json:"activeForm,omitzero"`
}

func (v ClaudeTodo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeTodoWriteInput struct {
	Todos []ClaudeTodo `json:"todos"`
}

func (v ClaudeTodoWriteInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ClaudeTodoWriteOutput struct {
	NewTodos []ClaudeTodo `json:"newTodos"`
}

func (v ClaudeTodoWriteOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type CodeModeDeclarationsResult struct {
	Declarations string   `json:"declarations"`
	Servers      []string `json:"servers"`
	ToolCount    Float    `json:"toolCount"`
	Problems     []string `json:"problems"`
}

func (v CodeModeDeclarationsResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v CodeModeErrorKind) union() union {
	return union{variants: []string{"parse_error", "script_error", "timeout", "memory_limit", "aborted", "tool_limit", "tool_denied", "sandbox_error"}}
}

func (v *CodeModeErrorKind) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type CodeModeExecutionError struct {
	Kind    CodeModeErrorKind `json:"kind"`
	Name    *string           `json:"name,omitzero"`
	Message string            `json:"message"`
	Stack   *string           `json:"stack,omitzero"`
}

func (v CodeModeExecutionError) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type CodeModeExecutionLimits struct {
	TimeoutMs    *int64 `json:"timeoutMs,omitzero"`
	MaxToolCalls *int64 `json:"maxToolCalls,omitzero"`
}

func (v CodeModeExecutionLimits) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v CodeModeExecutionResult) union() union {
	return union{tag: "outcome", variants: []string{"succeeded", "failed"}}
}

func (v *CodeModeExecutionResult) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type CodeModeStoreWrites struct {
	Set    map[string]json.RawMessage `json:"set"`
	Delete []string                   `json:"delete"`
}

func (v CodeModeStoreWrites) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type CodeModeToolCallStatus string

const CodeModeToolCallStatusOk CodeModeToolCallStatus = "ok"
const CodeModeToolCallStatusError CodeModeToolCallStatus = "error"
const CodeModeToolCallStatusCancelled CodeModeToolCallStatus = "cancelled"

func (v CodeModeToolCallStatus) union() union {
	return union{variants: []string{"ok", "error", "cancelled"}}
}

func (v *CodeModeToolCallStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type CommandNeedsTerminalEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	Command   string         `json:"command"`
}

func (v CommandNeedsTerminalEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type CommandNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	Command   string         `json:"command"`
}

func (v CommandNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ConnectionCredentialInfoMethod string

const ConnectionCredentialInfoMethodKey ConnectionCredentialInfoMethod = "key"
const ConnectionCredentialInfoMethodOauth ConnectionCredentialInfoMethod = "oauth"
const ConnectionCredentialInfoMethodExternal ConnectionCredentialInfoMethod = "external"

func (v ConnectionCredentialInfoMethod) union() union {
	return union{variants: []string{"key", "oauth", "external"}}
}

func (v *ConnectionCredentialInfoMethod) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ConnectionCredentialInfoExperimental struct {
	Identity *string `json:"identity,omitzero"`
}

func (v ConnectionCredentialInfoExperimental) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ConnectionEnvInfo struct {
	Type   string            `json:"type"`
	Name   string            `json:"name"`
	Status *ConnectionStatus `json:"status,omitzero"`
}

func (v ConnectionEnvInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ConnectionInfoCredentialMethod string

const ConnectionInfoCredentialMethodKey ConnectionInfoCredentialMethod = "key"
const ConnectionInfoCredentialMethodOauth ConnectionInfoCredentialMethod = "oauth"
const ConnectionInfoCredentialMethodExternal ConnectionInfoCredentialMethod = "external"

func (v ConnectionInfoCredentialMethod) union() union {
	return union{variants: []string{"key", "oauth", "external"}}
}

func (v *ConnectionInfoCredentialMethod) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ConnectionInfoCredentialExperimental struct {
	Identity *string `json:"identity,omitzero"`
}

func (v ConnectionInfoCredentialExperimental) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ConnectionInfoEnv struct {
	Name   string            `json:"name"`
	Status *ConnectionStatus `json:"status,omitzero"`
}

func (v ConnectionInfoEnv) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v ConnectionInfo) union() union {
	return union{tag: "type", variants: []string{"credential", "env"}}
}

func (v *ConnectionInfo) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ConnectionStatus struct {
	Status  string  `json:"status"`
	Message string  `json:"message"`
	Url     *string `json:"url,omitzero"`
}

func (v ConnectionStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type CredentialPage struct {
	Data   []CredentialSummary `json:"data"`
	Cursor PageCursor          `json:"cursor"`
}

func (v CredentialPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DebugHeapDump struct {
	Path string `json:"path"`
}

func (v DebugHeapDump) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DebugHeapDumpInput struct {
	Path *string `json:"path,omitzero"`
}

func (v DebugHeapDumpInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type Device struct {
	DeviceId  EnvironmentID `json:"deviceId"`
	Name      string        `json:"name"`
	Connected bool          `json:"connected"`
	CreatedAt Float         `json:"createdAt"`
	UsedAt    *Float        `json:"usedAt,omitzero"`
}

func (v Device) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DeviceAddInput struct {
	PublicKey string `json:"publicKey"`
	Name      string `json:"name"`
}

func (v DeviceAddInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DeviceAdded struct {
	DeviceId      EnvironmentID `json:"deviceId"`
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
}

func (v DeviceAdded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DeviceNotFoundEncoded struct {
	Tag      string          `json:"_tag"`
	Message  string          `json:"message"`
	Action   *string         `json:"action,omitzero"`
	ActionBy *ErrorActionBy  `json:"actionBy,omitzero"`
	DeviceId EnvironmentID   `json:"deviceId"`
	Known    []EnvironmentID `json:"known"`
}

func (v DeviceNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DevicePage struct {
	Data   []Device   `json:"data"`
	Cursor PageCursor `json:"cursor"`
}

func (v DevicePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DevicePushInput struct {
	Type      string `json:"type"`
	Token     string `json:"token"`
	PublicKey string `json:"publicKey"`
}

func (v DevicePushInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DeviceRemoved struct {
	DeviceId EnvironmentID `json:"deviceId"`
	Name     string        `json:"name"`
}

func (v DeviceRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DirectoryEntry struct {
	Name       string `json:"name"`
	Repository bool   `json:"repository"`
}

func (v DirectoryEntry) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DirectoryNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	Directory string         `json:"directory"`
}

func (v DirectoryNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DirectoryPage struct {
	Data      []DirectoryEntry `json:"data"`
	Cursor    PageCursor       `json:"cursor"`
	Directory string           `json:"directory"`
	UserHome  string           `json:"userHome"`
}

func (v DirectoryPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type DirectoryUnreadableEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	Directory string         `json:"directory"`
}

func (v DirectoryUnreadableEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EntryAttachedPlaceTerminal struct {
	Runtime  string            `json:"runtime"`
	Terminal map[string]string `json:"terminal"`
}

func (v EntryAttachedPlaceTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EntryAttachedPlaceLaunch struct {
	Runtime string `json:"runtime"`
}

func (v EntryAttachedPlaceLaunch) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EntryAttachedPlace) union() union {
	return union{tag: "type", variants: []string{"terminal", "launch"}}
}

func (v *EntryAttachedPlace) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EntryAttached struct {
	ProjectId string                `json:"projectId"`
	Directory string                `json:"directory"`
	Place     EntryAttachedPlace    `json:"place"`
	Running   *EntryAttachedRunning `json:"running" vibest:"nullable"`
}

func (v EntryAttached) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EntryClaimedCommand struct {
	File string            `json:"file"`
	Args []string          `json:"args"`
	Env  map[string]string `json:"env"`
}

func (v EntryClaimedCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EntryHarnessSession string

const EntryHarnessSessionContinue EntryHarnessSession = "continue"
const EntryHarnessSessionNew EntryHarnessSession = "new"
const EntryHarnessSessionMove EntryHarnessSession = "move"

func (v EntryHarnessSession) union() union {
	return union{variants: []string{"continue", "new", "move"}}
}

func (v *EntryHarnessSession) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EntryLaunchInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v EntryLaunchInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EntryLaunchInput struct {
	SessionId        *string                     `json:"sessionId,omitzero"`
	HarnessSession   *EntryHarnessSession        `json:"harnessSession,omitzero"`
	Harness          *string                     `json:"harness,omitzero"`
	Provider         *string                     `json:"provider,omitzero"`
	Model            *string                     `json:"model,omitzero"`
	Agent            *string                     `json:"agent,omitzero"`
	Focus            *bool                       `json:"focus,omitzero"`
	CallerEnv        map[string]string           `json:"callerEnv,omitzero"`
	RuntimeSessionId *string                     `json:"runtimeSessionId,omitzero"`
	Runtime          *string                     `json:"runtime,omitzero"`
	Title            *string                     `json:"title,omitzero"`
	Prompt           *string                     `json:"prompt,omitzero"`
	Files            []EntryLaunchInputFilesItem `json:"files,omitzero"`
}

func (v EntryLaunchInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EnvironmentAddInput struct {
	Name   string                 `json:"name"`
	Target EnvironmentDestination `json:"target"`
}

func (v EnvironmentAddInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentAddedNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v EnvironmentAddedNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentAdded struct {
	Environment EnvironmentInfo             `json:"environment"`
	Notes       []EnvironmentAddedNotesItem `json:"notes"`
}

func (v EnvironmentAdded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EnvironmentDestinationSsh struct {
	Destination string `json:"destination"`
}

func (v EnvironmentDestinationSsh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentDestinationIroh struct {
	Code string `json:"code"`
}

func (v EnvironmentDestinationIroh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EnvironmentDestination) union() union {
	return union{tag: "type", variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentDestination) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EnvironmentGuest struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
	Connected     bool          `json:"connected"`
	CreatedAt     Float         `json:"createdAt"`
}

func (v EnvironmentGuest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentHelloInput struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
	CallsMe       string        `json:"callsMe"`
}

func (v EnvironmentHelloInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentID = string

type EnvironmentIncompatibleEncodedTargetType string

const EnvironmentIncompatibleEncodedTargetTypeSsh EnvironmentIncompatibleEncodedTargetType = "ssh"
const EnvironmentIncompatibleEncodedTargetTypeIroh EnvironmentIncompatibleEncodedTargetType = "iroh"

func (v EnvironmentIncompatibleEncodedTargetType) union() union {
	return union{variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentIncompatibleEncodedTargetType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EnvironmentInfoStatus string

const EnvironmentInfoStatusConnecting EnvironmentInfoStatus = "connecting"
const EnvironmentInfoStatusConnected EnvironmentInfoStatus = "connected"
const EnvironmentInfoStatusNeedsLogin EnvironmentInfoStatus = "needs_login"
const EnvironmentInfoStatusNeedsUpgrade EnvironmentInfoStatus = "needs_upgrade"
const EnvironmentInfoStatusUnreachable EnvironmentInfoStatus = "unreachable"

func (v EnvironmentInfoStatus) union() union {
	return union{variants: []string{"connecting", "connected", "needs_login", "needs_upgrade", "unreachable"}}
}

func (v *EnvironmentInfoStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EnvironmentInfoKind string

const EnvironmentInfoKindServer EnvironmentInfoKind = "server"
const EnvironmentInfoKindCloud EnvironmentInfoKind = "cloud"
const EnvironmentInfoKindLinux EnvironmentInfoKind = "linux"
const EnvironmentInfoKindDesktop EnvironmentInfoKind = "desktop"
const EnvironmentInfoKindLaptop EnvironmentInfoKind = "laptop"
const EnvironmentInfoKindMacMini EnvironmentInfoKind = "mac-mini"
const EnvironmentInfoKindMacStudio EnvironmentInfoKind = "mac-studio"

func (v EnvironmentInfoKind) union() union {
	return union{variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *EnvironmentInfoKind) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EnvironmentInviteFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v EnvironmentInviteFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentInviteTarget struct {
	Type string `json:"type"`
	Code string `json:"code"`
}

func (v EnvironmentInviteTarget) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentInvited struct {
	Code      string  `json:"code"`
	Name      string  `json:"name"`
	ExpiresAt Float   `json:"expiresAt"`
	Url       *string `json:"url,omitzero"`
}

func (v EnvironmentInvited) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentIrohTarget struct {
	Type string `json:"type"`
}

func (v EnvironmentIrohTarget) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EnvironmentPage struct {
	Data          []EnvironmentInfo  `json:"data"`
	Cursor        PageCursor         `json:"cursor"`
	EnvironmentID EnvironmentID      `json:"environmentId"`
	Guests        []EnvironmentGuest `json:"guests"`
}

func (v EnvironmentPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentRemovedNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v EnvironmentRemovedNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentRemoved struct {
	EnvironmentID EnvironmentID                 `json:"environmentId"`
	Name          string                        `json:"name"`
	Notes         []EnvironmentRemovedNotesItem `json:"notes"`
}

func (v EnvironmentRemoved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentReportKind string

const EnvironmentReportKindServer EnvironmentReportKind = "server"
const EnvironmentReportKindCloud EnvironmentReportKind = "cloud"
const EnvironmentReportKindLinux EnvironmentReportKind = "linux"
const EnvironmentReportKindDesktop EnvironmentReportKind = "desktop"
const EnvironmentReportKindLaptop EnvironmentReportKind = "laptop"
const EnvironmentReportKindMacMini EnvironmentReportKind = "mac-mini"
const EnvironmentReportKindMacStudio EnvironmentReportKind = "mac-studio"

func (v EnvironmentReportKind) union() union {
	return union{variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *EnvironmentReportKind) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EnvironmentRevoked struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
}

func (v EnvironmentRevoked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EnvironmentSshTarget struct {
	Type        string `json:"type"`
	Destination string `json:"destination"`
}

func (v EnvironmentSshTarget) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentTargetSsh struct {
	Destination string `json:"destination"`
}

func (v EnvironmentTargetSsh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentTargetIroh struct{}

func (v EnvironmentTargetIroh) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EnvironmentTarget) union() union {
	return union{tag: "type", variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentTarget) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EnvironmentUnavailableEncodedStatus string

const EnvironmentUnavailableEncodedStatusConnecting EnvironmentUnavailableEncodedStatus = "connecting"
const EnvironmentUnavailableEncodedStatusConnected EnvironmentUnavailableEncodedStatus = "connected"
const EnvironmentUnavailableEncodedStatusNeedsLogin EnvironmentUnavailableEncodedStatus = "needs_login"
const EnvironmentUnavailableEncodedStatusNeedsUpgrade EnvironmentUnavailableEncodedStatus = "needs_upgrade"
const EnvironmentUnavailableEncodedStatusUnreachable EnvironmentUnavailableEncodedStatus = "unreachable"

func (v EnvironmentUnavailableEncodedStatus) union() union {
	return union{variants: []string{"connecting", "connected", "needs_login", "needs_upgrade", "unreachable"}}
}

func (v *EnvironmentUnavailableEncodedStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EnvironmentUnavailableEncodedTargetType string

const EnvironmentUnavailableEncodedTargetTypeSsh EnvironmentUnavailableEncodedTargetType = "ssh"
const EnvironmentUnavailableEncodedTargetTypeIroh EnvironmentUnavailableEncodedTargetType = "iroh"

func (v EnvironmentUnavailableEncodedTargetType) union() union {
	return union{variants: []string{"ssh", "iroh"}}
}

func (v *EnvironmentUnavailableEncodedTargetType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EnvironmentUpgradeFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v EnvironmentUpgradeFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EnvironmentUpgradeInput struct {
	RestartAgents bool `json:"restartAgents"`
}

func (v EnvironmentUpgradeInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ErrorActionBy string

const ErrorActionByCaller ErrorActionBy = "caller"
const ErrorActionByUser ErrorActionBy = "user"

func (v ErrorActionBy) union() union {
	return union{variants: []string{"caller", "user"}}
}

func (v *ErrorActionBy) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EventDeliveryFailedEncodedReason string

const EventDeliveryFailedEncodedReasonLagged EventDeliveryFailedEncodedReason = "lagged"
const EventDeliveryFailedEncodedReasonUnreadable EventDeliveryFailedEncodedReason = "unreadable"

func (v EventDeliveryFailedEncodedReason) union() union {
	return union{variants: []string{"lagged", "unreadable"}}
}

func (v *EventDeliveryFailedEncodedReason) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type ExecutionAllocationFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v ExecutionAllocationFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type FileEntryType string

const FileEntryTypeFile FileEntryType = "file"
const FileEntryTypeDirectory FileEntryType = "directory"

func (v FileEntryType) union() union {
	return union{variants: []string{"file", "directory"}}
}

func (v *FileEntryType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type FileFindPage struct {
	Data     []FileEntry  `json:"data"`
	Cursor   PageCursor   `json:"cursor"`
	Location LocationInfo `json:"location"`
}

func (v FileFindPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type FilesTooLargeEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	Size     int64          `json:"size"`
	Limit    int64          `json:"limit"`
}

func (v FilesTooLargeEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type FormAnswer = map[string]FormValue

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

type FormFieldStringFormat string

const FormFieldStringFormatEmail FormFieldStringFormat = "email"
const FormFieldStringFormatUri FormFieldStringFormat = "uri"
const FormFieldStringFormatDate FormFieldStringFormat = "date"
const FormFieldStringFormatDateTime FormFieldStringFormat = "date-time"

func (v FormFieldStringFormat) union() union {
	return union{variants: []string{"email", "uri", "date", "date-time"}}
}

func (v *FormFieldStringFormat) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type FormFieldExternal struct {
	Key         string  `json:"key"`
	Url         string  `json:"url"`
	Title       *string `json:"title,omitzero"`
	Description *string `json:"description,omitzero"`
}

func (v FormFieldExternal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v FormField) union() union {
	return union{tag: "type", variants: []string{"string", "number", "integer", "boolean", "multiselect", "external"}}
}

func (v *FormField) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type FormOption struct {
	Value       string  `json:"value"`
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
}

func (v FormOption) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type FormStringFieldFormat string

const FormStringFieldFormatEmail FormStringFieldFormat = "email"
const FormStringFieldFormatUri FormStringFieldFormat = "uri"
const FormStringFieldFormatDate FormStringFieldFormat = "date"
const FormStringFieldFormatDateTime FormStringFieldFormat = "date-time"

func (v FormStringFieldFormat) union() union {
	return union{variants: []string{"email", "uri", "date", "date-time"}}
}

func (v *FormStringFieldFormat) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type FormValueString2 string

const FormValueString2Infinity FormValueString2 = "Infinity"
const FormValueString2Infinity2 FormValueString2 = "-Infinity"
const FormValueString2NaN FormValueString2 = "NaN"

func (v FormValueString2) union() union {
	return union{variants: []string{"Infinity", "-Infinity", "NaN"}}
}

func (v *FormValueString2) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type FormValue struct {
	String   *string
	Number   *Float
	String2  *FormValueString2
	Bool     *bool
	Variant5 *[]string
}

func (v FormValue) MarshalJSON() ([]byte, error) {
	switch {
	case v.String != nil:
		return json.Marshal(v.String)
	case v.Number != nil:
		return json.Marshal(v.Number)
	case v.String2 != nil:
		return json.Marshal(v.String2)
	case v.Bool != nil:
		return json.Marshal(v.Bool)
	case v.Variant5 != nil:
		return json.Marshal(v.Variant5)
	}
	return nil, emptyEnum("FormValue")
}

func (v FormValue) union() union {
	return union{}
}

func (v *FormValue) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type FormWhenOp string

const FormWhenOpEq FormWhenOp = "eq"
const FormWhenOpNeq FormWhenOp = "neq"

func (v FormWhenOp) union() union {
	return union{variants: []string{"eq", "neq"}}
}

func (v *FormWhenOp) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type FormWhenValueString2 string

const FormWhenValueString2Infinity FormWhenValueString2 = "Infinity"
const FormWhenValueString2Infinity2 FormWhenValueString2 = "-Infinity"
const FormWhenValueString2NaN FormWhenValueString2 = "NaN"

func (v FormWhenValueString2) union() union {
	return union{variants: []string{"Infinity", "-Infinity", "NaN"}}
}

func (v *FormWhenValueString2) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

func (v FormWhenValue) union() union {
	return union{}
}

func (v *FormWhenValue) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type FormWhen struct {
	Key   string        `json:"key"`
	Op    FormWhenOp    `json:"op"`
	Value FormWhenValue `json:"value"`
}

func (v FormWhen) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type FormNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	FormId    string         `json:"formId"`
}

func (v FormNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateChoiceAnswerProbabilitiesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Probability Float               `json:"probability"`
}

func (v GenerateChoiceAnswerProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type GenerateChoiceQuestionChoicesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Description *string             `json:"description,omitzero"`
}

func (v GenerateChoiceQuestionChoicesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v GenerateChoiceValue) union() union {
	return union{}
}

func (v *GenerateChoiceValue) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type GenerateDecisionAnswerChoiceProbabilitiesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Probability Float               `json:"probability"`
}

func (v GenerateDecisionAnswerChoiceProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionAnswerScoreProbabilitiesItem struct {
	Value       int64  `json:"value"`
	Label       string `json:"label"`
	Probability Float  `json:"probability"`
}

func (v GenerateDecisionAnswerScoreProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionAnswerPredicate struct {
	Name        string `json:"name"`
	Probability Float  `json:"probability"`
}

func (v GenerateDecisionAnswerPredicate) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type GenerateDecisionAnswerScore struct {
	Name          string                                         `json:"name"`
	Score         Float                                          `json:"score"`
	Probabilities []GenerateDecisionAnswerScoreProbabilitiesItem `json:"probabilities"`
	Confidence    Float                                          `json:"confidence"`
}

func (v GenerateDecisionAnswerScore) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionAnswerError struct {
	Name    string  `json:"name"`
	Reason  string  `json:"reason"`
	Message *string `json:"message,omitzero"`
}

func (v GenerateDecisionAnswerError) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v GenerateDecisionAnswer) union() union {
	return union{tag: "type", variants: []string{"predicate", "choice", "score", "error"}}
}

func (v *GenerateDecisionAnswer) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type GenerateDecisionJsonPart struct {
	Type  string          `json:"type"`
	Value json.RawMessage `json:"value"`
}

func (v GenerateDecisionJsonPart) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionPartText struct {
	Text string `json:"text"`
}

func (v GenerateDecisionPartText) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionPartJson struct {
	Value json.RawMessage `json:"value"`
}

func (v GenerateDecisionPartJson) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionPartFile struct {
	Data PromptBase64 `json:"data"`
	Mime string       `json:"mime"`
	Name *string      `json:"name,omitzero"`
}

func (v GenerateDecisionPartFile) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v GenerateDecisionPart) union() union {
	return union{tag: "type", variants: []string{"text", "json", "file"}}
}

func (v *GenerateDecisionPart) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type GenerateDecisionQuestionPredicateCriteria struct {
	True  *string `json:"true,omitzero"`
	False *string `json:"false,omitzero"`
}

func (v GenerateDecisionQuestionPredicateCriteria) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionQuestionChoiceChoicesItem struct {
	Value       GenerateChoiceValue `json:"value"`
	Description *string             `json:"description,omitzero"`
}

func (v GenerateDecisionQuestionChoiceChoicesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionQuestionScoreLevelsItem struct {
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
}

func (v GenerateDecisionQuestionScoreLevelsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionQuestionPredicate struct {
	Name         string                                     `json:"name"`
	Instructions string                                     `json:"instructions"`
	Criteria     *GenerateDecisionQuestionPredicateCriteria `json:"criteria,omitzero"`
}

func (v GenerateDecisionQuestionPredicate) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionQuestionChoice struct {
	Name         string                                      `json:"name"`
	Instructions string                                      `json:"instructions"`
	Choices      []GenerateDecisionQuestionChoiceChoicesItem `json:"choices"`
}

func (v GenerateDecisionQuestionChoice) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GenerateDecisionQuestionScore struct {
	Name         string                                    `json:"name"`
	Instructions string                                    `json:"instructions"`
	Levels       []GenerateDecisionQuestionScoreLevelsItem `json:"levels"`
}

func (v GenerateDecisionQuestionScore) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v GenerateDecisionQuestion) union() union {
	return union{tag: "type", variants: []string{"predicate", "choice", "score"}}
}

func (v *GenerateDecisionQuestion) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type GenerateDecisionRequest struct {
	Model     ModelRef                   `json:"model"`
	Input     []GenerateDecisionPart     `json:"input"`
	Questions []GenerateDecisionQuestion `json:"questions"`
}

func (v GenerateDecisionRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type GenerateDecisionTextPart struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func (v GenerateDecisionTextPart) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type GenerateNative = map[string]json.RawMessage

type GeneratePredicateAnswer struct {
	Type        string `json:"type"`
	Name        string `json:"name"`
	Probability Float  `json:"probability"`
}

func (v GeneratePredicateAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GeneratePredicateQuestionCriteria struct {
	True  *string `json:"true,omitzero"`
	False *string `json:"false,omitzero"`
}

func (v GeneratePredicateQuestionCriteria) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type GenerateScoreAnswerProbabilitiesItem struct {
	Value       int64  `json:"value"`
	Label       string `json:"label"`
	Probability Float  `json:"probability"`
}

func (v GenerateScoreAnswerProbabilitiesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type GenerateScoreQuestionLevelsItem struct {
	Label       string  `json:"label"`
	Description *string `json:"description,omitzero"`
}

func (v GenerateScoreQuestionLevelsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type GenerateUsage struct {
	Input  *Float `json:"input,omitzero"`
	Output *Float `json:"output,omitzero"`
}

func (v GenerateUsage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokAskQuestionInputQuestionsItemOptionsItem struct {
	Id    string `json:"id"`
	Label string `json:"label"`
}

func (v GrokAskQuestionInputQuestionsItemOptionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokAskQuestionInputQuestionsItem struct {
	Id      string                                         `json:"id"`
	Prompt  string                                         `json:"prompt"`
	Options []GrokAskQuestionInputQuestionsItemOptionsItem `json:"options"`
}

func (v GrokAskQuestionInputQuestionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokAskQuestionInput struct {
	Title     *string                             `json:"title,omitzero"`
	Questions []GrokAskQuestionInputQuestionsItem `json:"questions"`
}

func (v GrokAskQuestionInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokAskQuestionOutputAnswersItem struct {
	Question     string   `json:"question"`
	Chosen       []string `json:"chosen"`
	FreeformText *string  `json:"freeformText,omitzero"`
}

func (v GrokAskQuestionOutputAnswersItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokAskQuestionOutput struct {
	Answers []GrokAskQuestionOutputAnswersItem `json:"answers"`
}

func (v GrokAskQuestionOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokCreatePlanInput struct {
	Name *string `json:"name,omitzero"`
	Plan *string `json:"plan,omitzero"`
}

func (v GrokCreatePlanInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokTodosOutputTodosItemStatus string

const GrokTodosOutputTodosItemStatusPending GrokTodosOutputTodosItemStatus = "pending"
const GrokTodosOutputTodosItemStatusInProgress GrokTodosOutputTodosItemStatus = "in_progress"
const GrokTodosOutputTodosItemStatusCompleted GrokTodosOutputTodosItemStatus = "completed"
const GrokTodosOutputTodosItemStatusCancelled GrokTodosOutputTodosItemStatus = "cancelled"

func (v GrokTodosOutputTodosItemStatus) union() union {
	return union{variants: []string{"pending", "in_progress", "completed", "cancelled"}}
}

func (v *GrokTodosOutputTodosItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type GrokTodosOutputTodosItem struct {
	Content string                         `json:"content"`
	Status  GrokTodosOutputTodosItemStatus `json:"status"`
}

func (v GrokTodosOutputTodosItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokTodosOutput struct {
	Todos []GrokTodosOutputTodosItem `json:"todos"`
}

func (v GrokTodosOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokUpdateTodosInputTodosItemStatus string

const GrokUpdateTodosInputTodosItemStatusPending GrokUpdateTodosInputTodosItemStatus = "pending"
const GrokUpdateTodosInputTodosItemStatusInProgress GrokUpdateTodosInputTodosItemStatus = "in_progress"
const GrokUpdateTodosInputTodosItemStatusCompleted GrokUpdateTodosInputTodosItemStatus = "completed"
const GrokUpdateTodosInputTodosItemStatusCancelled GrokUpdateTodosInputTodosItemStatus = "cancelled"

func (v GrokUpdateTodosInputTodosItemStatus) union() union {
	return union{variants: []string{"pending", "in_progress", "completed", "cancelled"}}
}

func (v *GrokUpdateTodosInputTodosItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type GrokUpdateTodosInputTodosItem struct {
	Id      string                              `json:"id"`
	Content *string                             `json:"content,omitzero"`
	Status  GrokUpdateTodosInputTodosItemStatus `json:"status"`
}

func (v GrokUpdateTodosInputTodosItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type GrokUpdateTodosInput struct {
	Todos []GrokUpdateTodosInputTodosItem `json:"todos"`
}

func (v GrokUpdateTodosInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type HarnessInfo struct {
	HarnessId    string              `json:"harnessId"`
	Binary       string              `json:"binary"`
	Version      *string             `json:"version,omitzero"`
	MinVersion   *string             `json:"minVersion,omitzero"`
	Status       HarnessStatus       `json:"status"`
	Listing      HarnessListing      `json:"listing"`
	Upgrade      *HarnessUpgradePlan `json:"upgrade,omitzero"`
	SwitchModel  *HarnessSwitchModel `json:"switchModel,omitzero"`
	EditMessages *bool               `json:"editMessages,omitzero"`
}

func (v HarnessInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessListingPending struct{}

func (v HarnessListingPending) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessListingListed struct {
	ListedAt int64 `json:"listedAt"`
}

func (v HarnessListingListed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v HarnessListing) union() union {
	return union{tag: "type", variants: []string{"pending", "listed", "failed"}}
}

func (v *HarnessListing) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type HarnessListingReason string

const HarnessListingReasonTimeout HarnessListingReason = "timeout"
const HarnessListingReasonNoList HarnessListingReason = "no_list"
const HarnessListingReasonFailed HarnessListingReason = "failed"

func (v HarnessListingReason) union() union {
	return union{variants: []string{"timeout", "no_list", "failed"}}
}

func (v *HarnessListingReason) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type HarnessModel struct {
	ModelId  string           `json:"modelId"`
	Name     string           `json:"name"`
	Default  bool             `json:"default"`
	Provider *string          `json:"provider,omitzero"`
	Variants []HarnessVariant `json:"variants,omitzero"`
}

func (v HarnessModel) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessStatusAvailable struct{}

func (v HarnessStatusAvailable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessStatusMissing struct {
	Message string `json:"message"`
}

func (v HarnessStatusMissing) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessStatusOutdated struct {
	Message string   `json:"message"`
	Update  []string `json:"update"`
}

func (v HarnessStatusOutdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessStatusSetup struct {
	Message string   `json:"message"`
	Setup   []string `json:"setup"`
}

func (v HarnessStatusSetup) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessStatusPlugin struct {
	Message string `json:"message"`
}

func (v HarnessStatusPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v HarnessStatus) union() union {
	return union{tag: "type", variants: []string{"available", "missing", "outdated", "setup", "plugin"}}
}

func (v *HarnessStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type HarnessSwitchModel string

const HarnessSwitchModelSession HarnessSwitchModel = "session"
const HarnessSwitchModelDefault HarnessSwitchModel = "default"

func (v HarnessSwitchModel) union() union {
	return union{variants: []string{"session", "default"}}
}

func (v *HarnessSwitchModel) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type HarnessUpgradeMethod string

const HarnessUpgradeMethodMise HarnessUpgradeMethod = "mise"
const HarnessUpgradeMethodBun HarnessUpgradeMethod = "bun"
const HarnessUpgradeMethodPnpm HarnessUpgradeMethod = "pnpm"
const HarnessUpgradeMethodNpm HarnessUpgradeMethod = "npm"
const HarnessUpgradeMethodBrew HarnessUpgradeMethod = "brew"
const HarnessUpgradeMethodSelf HarnessUpgradeMethod = "self"

func (v HarnessUpgradeMethod) union() union {
	return union{variants: []string{"mise", "bun", "pnpm", "npm", "brew", "self"}}
}

func (v *HarnessUpgradeMethod) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type HarnessUpgradePlanRunEnvItem struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

func (v HarnessUpgradePlanRunEnvItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type HarnessUpgradePlanUnknown struct {
	Path string `json:"path"`
	Fix  string `json:"fix"`
}

func (v HarnessUpgradePlanUnknown) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v HarnessUpgradePlan) union() union {
	return union{tag: "type", variants: []string{"run", "unknown"}}
}

func (v *HarnessUpgradePlan) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type HarnessVariant struct {
	Id string `json:"id"`
}

func (v HarnessVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessInstallInput struct {
	Reviewed *string `json:"reviewed" vibest:"nullable"`
}

func (v HarnessInstallInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type HarnessModelPage struct {
	Data   []HarnessModel `json:"data"`
	Cursor PageCursor     `json:"cursor"`
}

func (v HarnessModelPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type HarnessPage struct {
	Data   []HarnessInfo `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v HarnessPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type HarnessSetupPage struct {
	Data   []HarnessSetupPageDataItem `json:"data"`
	Cursor PageCursor                 `json:"cursor"`
}

func (v HarnessSetupPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type HookLive struct {
	Watched bool `json:"watched"`
}

func (v HookLive) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookLiveInputPartsItemType string

const HookLiveInputPartsItemTypeText HookLiveInputPartsItemType = "text"
const HookLiveInputPartsItemTypeReasoning HookLiveInputPartsItemType = "reasoning"

func (v HookLiveInputPartsItemType) union() union {
	return union{variants: []string{"text", "reasoning"}}
}

func (v *HookLiveInputPartsItemType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type HookLiveInputPartsItem struct {
	Type HookLiveInputPartsItemType `json:"type"`
	Text string                     `json:"text"`
}

func (v HookLiveInputPartsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookLiveInput struct {
	Parts []HookLiveInputPartsItem `json:"parts"`
}

func (v HookLiveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookReady struct {
	ProcessId   *Float `json:"processId,omitzero"`
	ExecutionId *Float `json:"executionId,omitzero"`
}

func (v HookReady) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookReadyInput struct {
	Pid              *int64  `json:"pid,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
}

func (v HookReadyInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookStateVariantsItem struct {
	ProviderId string   `json:"providerId"`
	Id         string   `json:"id"`
	Name       string   `json:"name"`
	Variants   []string `json:"variants"`
}

func (v HookStateVariantsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookStateSwitched struct {
	SwitchId string  `json:"switchId"`
	Failure  *string `json:"failure" vibest:"nullable"`
}

func (v HookStateSwitched) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookStateRewound struct {
	RewindId string  `json:"rewindId"`
	Failure  *string `json:"failure" vibest:"nullable"`
}

func (v HookStateRewound) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookState struct {
	Model    *SessionModel           `json:"model,omitzero"`
	Usage    *SessionContextUsage    `json:"usage,omitzero"`
	Commands []SessionCommand        `json:"commands,omitzero"`
	Variants []HookStateVariantsItem `json:"variants,omitzero"`
	Switched *HookStateSwitched      `json:"switched,omitzero"`
	Rewound  *HookStateRewound       `json:"rewound,omitzero"`
}

func (v HookState) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxSignalWake struct {
	SwitchModel json.RawMessage `json:"switchModel,omitzero"`
	Rewind      json.RawMessage `json:"rewind,omitzero"`
}

func (v InboxSignalWake) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxSignalInterrupt struct {
	ExecutionId Float `json:"executionId"`
}

func (v InboxSignalInterrupt) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v InboxSignal) union() union {
	return union{tag: "type", variants: []string{"wake", "interrupt"}}
}

func (v *InboxSignal) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type InboxSignalEncoded = string

type InboxItemNotWaitingEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	InboxId   int64          `json:"inboxId"`
}

func (v InboxItemNotWaitingEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxRewind struct {
	RewindId string `json:"rewindId"`
	Anchor   string `json:"anchor"`
}

func (v InboxRewind) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxSwitchModelModel struct {
	ProviderId *string `json:"providerId" vibest:"nullable"`
	Id         string  `json:"id"`
}

func (v InboxSwitchModelModel) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxSwitchModel struct {
	SwitchId string                 `json:"switchId"`
	Model    *InboxSwitchModelModel `json:"model" vibest:"nullable"`
	Variant  *string                `json:"variant" vibest:"nullable"`
}

func (v InboxSwitchModel) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptEncodedMode string

const IntegrationAttemptEncodedModeAuto IntegrationAttemptEncodedMode = "auto"
const IntegrationAttemptEncodedModeCode IntegrationAttemptEncodedMode = "code"

func (v IntegrationAttemptEncodedMode) union() union {
	return union{variants: []string{"auto", "code"}}
}

func (v *IntegrationAttemptEncodedMode) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type IntegrationAttemptEncodedTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptEncodedTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type IntegrationAttemptID = string

type IntegrationAttemptStatusPendingTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusPendingTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptStatusCompleteTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusCompleteTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptStatusFailedTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusFailedTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptStatusExpiredTime struct {
	Created Float `json:"created"`
	Expires Float `json:"expires"`
}

func (v IntegrationAttemptStatusExpiredTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptStatusPending struct {
	Time IntegrationAttemptStatusPendingTime `json:"time"`
}

func (v IntegrationAttemptStatusPending) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptStatusComplete struct {
	Time IntegrationAttemptStatusCompleteTime `json:"time"`
}

func (v IntegrationAttemptStatusComplete) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptStatusFailed struct {
	Message string                             `json:"message"`
	Time    IntegrationAttemptStatusFailedTime `json:"time"`
}

func (v IntegrationAttemptStatusFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationAttemptStatusExpired struct {
	Time IntegrationAttemptStatusExpiredTime `json:"time"`
}

func (v IntegrationAttemptStatusExpired) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v IntegrationAttemptStatus) union() union {
	return union{tag: "status", variants: []string{"pending", "complete", "failed", "expired"}}
}

func (v *IntegrationAttemptStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type IntegrationEnvMethod struct {
	Type  string   `json:"type"`
	Names []string `json:"names"`
}

func (v IntegrationEnvMethod) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type IntegrationID = string

type IntegrationInfoExperimental struct {
	Status *ConnectionStatus `json:"status,omitzero"`
}

func (v IntegrationInfoExperimental) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type IntegrationKeyMethod struct {
	Type  string     `json:"type"`
	Label *string    `json:"label,omitzero"`
	Form  FormFields `json:"form,omitzero"`
}

func (v IntegrationKeyMethod) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationMethodOauth struct {
	Id    IntegrationMethodID `json:"id"`
	Label string              `json:"label"`
	Form  FormFields          `json:"form,omitzero"`
}

func (v IntegrationMethodOauth) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationMethodCommand struct {
	Id      IntegrationMethodID `json:"id"`
	Label   string              `json:"label"`
	Command []string            `json:"command"`
}

func (v IntegrationMethodCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationMethodKey struct {
	Label *string    `json:"label,omitzero"`
	Form  FormFields `json:"form,omitzero"`
}

func (v IntegrationMethodKey) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationMethodExternal struct {
	Id    IntegrationMethodID `json:"id"`
	Label string              `json:"label"`
	Form  FormFields          `json:"form,omitzero"`
}

func (v IntegrationMethodExternal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationMethodEnv struct {
	Names []string `json:"names"`
}

func (v IntegrationMethodEnv) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v IntegrationMethod) union() union {
	return union{tag: "type", variants: []string{"oauth", "command", "key", "external", "env"}}
}

func (v *IntegrationMethod) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type IntegrationConnectKeyInput struct {
	Key   string  `json:"key"`
	Label *string `json:"label,omitzero"`
}

func (v IntegrationConnectKeyInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type IntegrationOAuthCompleteInput struct {
	Code *string `json:"code,omitzero"`
}

func (v IntegrationOAuthCompleteInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IntegrationPage struct {
	Data   []IntegrationInfo `json:"data"`
	Cursor PageCursor        `json:"cursor"`
}

func (v IntegrationPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type InvalidAutomationEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v InvalidAutomationEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type InvalidFormAnswerEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	FormId    string         `json:"formId"`
}

func (v InvalidFormAnswerEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type InvalidMcpConfigEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v InvalidMcpConfigEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type InvalidWorkflowEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
	CodeFile string         `json:"codeFile"`
}

func (v InvalidWorkflowEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InvalidWorkflowOutputEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v InvalidWorkflowOutputEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type IssuePage struct {
	Data   []IssueInfo `json:"data"`
	Cursor PageCursor  `json:"cursor"`
}

func (v IssuePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IssueResult struct {
	Issue    IssueInfo     `json:"issue"`
	Sessions []SessionInfo `json:"sessions"`
}

func (v IssueResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type IssueStatus string

const IssueStatusBacklog IssueStatus = "backlog"
const IssueStatusTodo IssueStatus = "todo"
const IssueStatusInProgress IssueStatus = "in_progress"
const IssueStatusInReview IssueStatus = "in_review"
const IssueStatusBlocked IssueStatus = "blocked"
const IssueStatusDone IssueStatus = "done"
const IssueStatusCanceled IssueStatus = "canceled"

func (v IssueStatus) union() union {
	return union{variants: []string{"backlog", "todo", "in_progress", "in_review", "blocked", "done", "canceled"}}
}

func (v *IssueStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type LocationInfoSession struct {
	SessionId string `json:"sessionId"`
	Directory string `json:"directory"`
}

func (v LocationInfoSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type LocationInfoProject struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v LocationInfoProject) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type LocationInfoFolder struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v LocationInfoFolder) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v LocationInfo) union() union {
	return union{tag: "type", variants: []string{"session", "project", "folder"}}
}

func (v *LocationInfo) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type McpCallContentTextVariant struct {
	Text string `json:"text"`
}

func (v McpCallContentTextVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpCallContentMediaVariant struct {
	Data     string  `json:"data"`
	MimeType string  `json:"mimeType"`
	Uri      *string `json:"uri,omitzero"`
}

func (v McpCallContentMediaVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v McpCallContent) union() union {
	return union{tag: "type", variants: []string{"text", "media"}}
}

func (v *McpCallContent) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type McpCallContentText struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func (v McpCallContentText) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpCallInput struct {
	Arguments map[string]json.RawMessage `json:"arguments,omitzero"`
	MaxBytes  *Float                     `json:"maxBytes,omitzero"`
}

func (v McpCallInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type McpEventPage struct {
	Data   []McpEventType `json:"data"`
	Cursor PageCursor     `json:"cursor"`
}

func (v McpEventPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type McpExposureMode string

const McpExposureModeSkill McpExposureMode = "skill"
const McpExposureModeRouter McpExposureMode = "router"
const McpExposureModeDirect McpExposureMode = "direct"

func (v McpExposureMode) union() union {
	return union{variants: []string{"skill", "router", "direct"}}
}

func (v *McpExposureMode) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type McpProtocol string

const McpProtocolLegacy McpProtocol = "legacy"
const McpProtocolAuto McpProtocol = "auto"
const McpProtocolV20260728 McpProtocol = "2026-07-28"

func (v McpProtocol) union() union {
	return union{variants: []string{"legacy", "auto", "2026-07-28"}}
}

func (v *McpProtocol) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type McpReadInput struct {
	Uri      string `json:"uri"`
	MaxBytes *Float `json:"maxBytes,omitzero"`
}

func (v McpReadInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v McpRemoteServerConfigOauth) union() union {
	return union{}
}

func (v *McpRemoteServerConfigOauth) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type McpResourceContent struct {
	Uri      string  `json:"uri"`
	MimeType *string `json:"mimeType,omitzero"`
	Text     *string `json:"text,omitzero"`
	Blob     *string `json:"blob,omitzero"`
}

func (v McpResourceContent) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v McpServerConfigRemoteOauth) union() union {
	return union{}
}

func (v *McpServerConfigRemoteOauth) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

func (v McpServerConfig) union() union {
	return union{tag: "type", variants: []string{"local", "remote"}}
}

func (v *McpServerConfig) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type McpServerInfoType string

const McpServerInfoTypeLocal McpServerInfoType = "local"
const McpServerInfoTypeRemote McpServerInfoType = "remote"

func (v McpServerInfoType) union() union {
	return union{variants: []string{"local", "remote"}}
}

func (v *McpServerInfoType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type McpServerPage struct {
	Data     []McpServerInfo `json:"data"`
	Cursor   PageCursor      `json:"cursor"`
	Problems []string        `json:"problems"`
}

func (v McpServerPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpSkillEntry struct {
	Uri         string              `json:"uri"`
	Frontmatter McpSkillFrontmatter `json:"frontmatter"`
	Resources   []McpSkillResource  `json:"resources"`
}

func (v McpSkillEntry) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpSkillFrontmatter struct {
	Name        string  `json:"name"`
	Description *string `json:"description,omitzero"`
}

func (v McpSkillFrontmatter) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpSkillPage struct {
	Data   []McpSkillEntry `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v McpSkillPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpSkillResource struct {
	Uri    string  `json:"uri"`
	Digest *string `json:"digest,omitzero"`
	Size   *Float  `json:"size,omitzero"`
}

func (v McpSkillResource) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusConnectedVariant struct{}

func (v McpStatusConnectedVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusPendingVariant struct{}

func (v McpStatusPendingVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusIdleVariant struct{}

func (v McpStatusIdleVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusDisabledVariant struct{}

func (v McpStatusDisabledVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusFailedVariant struct {
	Error string `json:"error"`
}

func (v McpStatusFailedVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusNeedsAuthVariant struct {
	Error         string  `json:"error"`
	RequiredScope *string `json:"requiredScope,omitzero"`
}

func (v McpStatusNeedsAuthVariant) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v McpStatus) union() union {
	return union{tag: "type", variants: []string{"connected", "pending", "idle", "disabled", "failed", "needs_auth"}}
}

func (v *McpStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type McpStatusConnected struct {
	Type string `json:"type"`
}

func (v McpStatusConnected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusDisabled struct {
	Type string `json:"type"`
}

func (v McpStatusDisabled) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusFailed struct {
	Type  string `json:"type"`
	Error string `json:"error"`
}

func (v McpStatusFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusIdle struct {
	Type string `json:"type"`
}

func (v McpStatusIdle) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusNeedsAuth struct {
	Type          string  `json:"type"`
	Error         string  `json:"error"`
	RequiredScope *string `json:"requiredScope,omitzero"`
}

func (v McpStatusNeedsAuth) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpStatusPending struct {
	Type string `json:"type"`
}

func (v McpStatusPending) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpTimeoutConfig struct {
	StartupMs   *Float `json:"startupMs,omitzero"`
	CatalogMs   *Float `json:"catalogMs,omitzero"`
	ExecutionMs *Float `json:"executionMs,omitzero"`
}

func (v McpTimeoutConfig) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type McpToolPage struct {
	Data   []McpToolInfo `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v McpToolPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type MessageNotEditedEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v MessageNotEditedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type MessageNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	MessageId string         `json:"messageId"`
}

func (v MessageNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ModelRef struct {
	Id         string     `json:"id"`
	ProviderId ProviderID `json:"providerID"`
	Variant    *string    `json:"variant,omitzero"`
}

func (v ModelRef) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ModelNotSwitchedEncoded struct {
	Tag       string         `json:"_tag"`
	Message   string         `json:"message"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
}

func (v ModelNotSwitchedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type NoCommitEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v NoCommitEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type NoOpenWorkflowStepEncoded struct {
	Tag      string         `json:"_tag"`
	Message  *string        `json:"message,omitzero"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v NoOpenWorkflowStepEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type NoRuntimeEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v NoRuntimeEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type OpenCodeQuestionInputQuestionsItemOptionsItem struct {
	Label       string `json:"label"`
	Description string `json:"description"`
}

func (v OpenCodeQuestionInputQuestionsItemOptionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OpenCodeQuestionInputQuestionsItem struct {
	Question string                                          `json:"question"`
	Header   string                                          `json:"header"`
	Options  []OpenCodeQuestionInputQuestionsItemOptionsItem `json:"options"`
	Multiple *bool                                           `json:"multiple,omitzero"`
}

func (v OpenCodeQuestionInputQuestionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OpenCodeQuestionInput struct {
	Questions []OpenCodeQuestionInputQuestionsItem `json:"questions"`
}

func (v OpenCodeQuestionInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OpenCodeQuestionOutput struct {
	Answers [][]string `json:"answers"`
}

func (v OpenCodeQuestionOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OpenCodeTodoWriteInputTodosItemStatus string

const OpenCodeTodoWriteInputTodosItemStatusPending OpenCodeTodoWriteInputTodosItemStatus = "pending"
const OpenCodeTodoWriteInputTodosItemStatusInProgress OpenCodeTodoWriteInputTodosItemStatus = "in_progress"
const OpenCodeTodoWriteInputTodosItemStatusCompleted OpenCodeTodoWriteInputTodosItemStatus = "completed"
const OpenCodeTodoWriteInputTodosItemStatusCancelled OpenCodeTodoWriteInputTodosItemStatus = "cancelled"

func (v OpenCodeTodoWriteInputTodosItemStatus) union() union {
	return union{variants: []string{"pending", "in_progress", "completed", "cancelled"}}
}

func (v *OpenCodeTodoWriteInputTodosItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type OpenCodeTodoWriteInputTodosItem struct {
	Content string                                `json:"content"`
	Status  OpenCodeTodoWriteInputTodosItemStatus `json:"status"`
}

func (v OpenCodeTodoWriteInputTodosItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OpenCodeTodoWriteInput struct {
	Todos []OpenCodeTodoWriteInputTodosItem `json:"todos"`
}

func (v OpenCodeTodoWriteInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OpenCodeTodoWriteOutputTodosItemStatus string

const OpenCodeTodoWriteOutputTodosItemStatusPending OpenCodeTodoWriteOutputTodosItemStatus = "pending"
const OpenCodeTodoWriteOutputTodosItemStatusInProgress OpenCodeTodoWriteOutputTodosItemStatus = "in_progress"
const OpenCodeTodoWriteOutputTodosItemStatusCompleted OpenCodeTodoWriteOutputTodosItemStatus = "completed"
const OpenCodeTodoWriteOutputTodosItemStatusCancelled OpenCodeTodoWriteOutputTodosItemStatus = "cancelled"

func (v OpenCodeTodoWriteOutputTodosItemStatus) union() union {
	return union{variants: []string{"pending", "in_progress", "completed", "cancelled"}}
}

func (v *OpenCodeTodoWriteOutputTodosItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type OpenCodeTodoWriteOutputTodosItem struct {
	Content string                                 `json:"content"`
	Status  OpenCodeTodoWriteOutputTodosItemStatus `json:"status"`
}

func (v OpenCodeTodoWriteOutputTodosItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OpenCodeTodoWriteOutput struct {
	Todos []OpenCodeTodoWriteOutputTodosItem `json:"todos"`
}

func (v OpenCodeTodoWriteOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OutboxAck struct {
	ItemIds []string `json:"itemIds"`
}

func (v OutboxAck) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type OutdatedAgentPage struct {
	Data   []AgentOutdated `json:"data"`
	Cursor PageCursor      `json:"cursor"`
}

func (v OutdatedAgentPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type PageCursor struct {
	Next *string `json:"next,omitzero"`
}

func (v PageCursor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type PermissionNotFoundEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	SessionId string         `json:"sessionId"`
	RequestId string         `json:"requestId"`
}

func (v PermissionNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type PiTodoInput struct {
	Action string  `json:"action"`
	Text   *string `json:"text,omitzero"`
	Id     *int64  `json:"id,omitzero"`
}

func (v PiTodoInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type PiTodoOutputTodosItem struct {
	Id   int64  `json:"id"`
	Text string `json:"text"`
	Done bool   `json:"done"`
}

func (v PiTodoOutputTodosItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type PiTodoOutput struct {
	Todos []PiTodoOutputTodosItem `json:"todos"`
}

func (v PiTodoOutput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type PluginPageDataItemStatus string

const PluginPageDataItemStatusActive PluginPageDataItemStatus = "active"
const PluginPageDataItemStatusFailed PluginPageDataItemStatus = "failed"

func (v PluginPageDataItemStatus) union() union {
	return union{variants: []string{"active", "failed"}}
}

func (v *PluginPageDataItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type PluginPage struct {
	Data     []PluginPageDataItem `json:"data"`
	Cursor   PageCursor           `json:"cursor"`
	Problems []string             `json:"problems"`
}

func (v PluginPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectAddInput struct {
	Directory string `json:"directory"`
}

func (v ProjectAddInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectArchiveInput struct {
	Force *bool `json:"force,omitzero"`
}

func (v ProjectArchiveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectArchiveReasonLiveSessions struct {
	SessionIds []string `json:"sessionIds"`
}

func (v ProjectArchiveReasonLiveSessions) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectArchiveReasonSessionArchiveFailed struct {
	SessionId string `json:"sessionId"`
}

func (v ProjectArchiveReasonSessionArchiveFailed) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v ProjectArchiveReason) union() union {
	return union{tag: "type", variants: []string{"live_sessions", "session_archive_failed"}}
}

func (v *ProjectArchiveReason) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type ProjectArchivedKeptWorktreesItem struct {
	SessionId string   `json:"sessionId"`
	Path      string   `json:"path"`
	Reasons   []string `json:"reasons"`
}

func (v ProjectArchivedKeptWorktreesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectCloneFailedEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v ProjectCloneFailedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectCloneInput struct {
	Url       string  `json:"url"`
	Directory *string `json:"directory,omitzero"`
}

func (v ProjectCloneInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectCreateInput struct {
	Directory    string   `json:"directory"`
	Repositories []string `json:"repositories"`
}

func (v ProjectCreateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectCreated struct {
	Directory string                      `json:"directory"`
	Folders   []ProjectCreatedFoldersItem `json:"folders"`
}

func (v ProjectCreated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectFolderRefusedEncoded struct {
	Tag       string         `json:"_tag"`
	Message   *string        `json:"message,omitzero"`
	Action    *string        `json:"action,omitzero"`
	ActionBy  *ErrorActionBy `json:"actionBy,omitzero"`
	Directory string         `json:"directory"`
}

func (v ProjectFolderRefusedEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectMoveInput struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func (v ProjectMoveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectPage struct {
	Data   []ProjectInfo `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v ProjectPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectRepository struct {
	Path     string  `json:"path"`
	Identity *string `json:"identity" vibest:"nullable"`
}

func (v ProjectRepository) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectSearchPage struct {
	Data   []string   `json:"data"`
	Cursor PageCursor `json:"cursor"`
}

func (v ProjectSearchPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectSuggestion struct {
	Directory string `json:"directory"`
}

func (v ProjectSuggestion) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectSuggestionPage struct {
	Data   []ProjectSuggestion `json:"data"`
	Cursor PageCursor          `json:"cursor"`
}

func (v ProjectSuggestionPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProviderID = string

type ProviderRequestFailedEncodedReason string

const ProviderRequestFailedEncodedReasonAuthentication ProviderRequestFailedEncodedReason = "authentication"
const ProviderRequestFailedEncodedReasonRateLimit ProviderRequestFailedEncodedReason = "rate_limit"
const ProviderRequestFailedEncodedReasonContentFilter ProviderRequestFailedEncodedReason = "content_filter"
const ProviderRequestFailedEncodedReasonInvalidRequest ProviderRequestFailedEncodedReason = "invalid_request"
const ProviderRequestFailedEncodedReasonOverloaded ProviderRequestFailedEncodedReason = "overloaded"
const ProviderRequestFailedEncodedReasonProvider ProviderRequestFailedEncodedReason = "provider"

func (v ProviderRequestFailedEncodedReason) union() union {
	return union{variants: []string{"authentication", "rate_limit", "content_filter", "invalid_request", "overloaded", "provider"}}
}

func (v *ProviderRequestFailedEncodedReason) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type RequestConflictEncoded struct {
	Tag      string         `json:"_tag"`
	Message  string         `json:"message"`
	Action   *string        `json:"action,omitzero"`
	ActionBy *ErrorActionBy `json:"actionBy,omitzero"`
}

func (v RequestConflictEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type RequestCountPage struct {
	Data   []ServerRequestCount `json:"data"`
	Cursor PageCursor           `json:"cursor"`
}

func (v RequestCountPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type RequestId = string

type RuntimeCheckChecksItem struct {
	Ok      bool    `json:"ok"`
	Subject *string `json:"subject,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v RuntimeCheckChecksItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type RuntimeCheckInput struct {
	Harnesses []string `json:"harnesses"`
}

func (v RuntimeCheckInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type RuntimeDoctorPage struct {
	Data   []RuntimeCheck `json:"data"`
	Cursor PageCursor     `json:"cursor"`
}

func (v RuntimeDoctorPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type RuntimeStatusStatus string

const RuntimeStatusStatusOnline RuntimeStatusStatus = "online"
const RuntimeStatusStatusOffline RuntimeStatusStatus = "offline"
const RuntimeStatusStatusBlocked RuntimeStatusStatus = "blocked"

func (v RuntimeStatusStatus) union() union {
	return union{variants: []string{"online", "offline", "blocked"}}
}

func (v *RuntimeStatusStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type SecretFileRead struct {
	Content string `json:"content"`
}

func (v SecretFileRead) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SecretFileReadInput struct {
	Path string `json:"path"`
}

func (v SecretFileReadInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SecretFileWriteInput struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

func (v SecretFileWriteInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SecretFileWritten struct {
	Restored Float `json:"restored"`
}

func (v SecretFileWritten) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SecretInfo struct {
	Name        string  `json:"name"`
	Description *string `json:"description,omitzero"`
	UpdatedAt   *Float  `json:"updatedAt,omitzero"`
}

func (v SecretInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SecretPage struct {
	Data   []SecretInfo `json:"data"`
	Cursor PageCursor   `json:"cursor"`
}

func (v SecretPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SecretSetInput struct {
	Value       string  `json:"value"`
	Description *string `json:"description,omitzero"`
}

func (v SecretSetInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ServerBusyEncodedBlockersItem struct {
	Id     string `json:"id"`
	Reason string `json:"reason"`
}

func (v ServerBusyEncodedBlockersItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ServerConcurrency struct {
	Max         *Float   `json:"max" vibest:"nullable"`
	Problems    []string `json:"problems"`
	Unsupported []string `json:"unsupported"`
}

func (v ServerConcurrency) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ServerInfoKind string

const ServerInfoKindServer ServerInfoKind = "server"
const ServerInfoKindCloud ServerInfoKind = "cloud"
const ServerInfoKindLinux ServerInfoKind = "linux"
const ServerInfoKindDesktop ServerInfoKind = "desktop"
const ServerInfoKindLaptop ServerInfoKind = "laptop"
const ServerInfoKindMacMini ServerInfoKind = "mac-mini"
const ServerInfoKindMacStudio ServerInfoKind = "mac-studio"

func (v ServerInfoKind) union() union {
	return union{variants: []string{"server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"}}
}

func (v *ServerInfoKind) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type ServerRequestCount struct {
	Method string `json:"method"`
	Route  string `json:"route"`
	Status Float  `json:"status"`
	Count  Float  `json:"count"`
}

func (v ServerRequestCount) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ServerRuntime struct {
	Kind   string  `json:"kind"`
	Status string  `json:"status"`
	Reason *string `json:"reason,omitzero"`
}

func (v ServerRuntime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ServerStopInput struct {
	Instance string `json:"instance"`
}

func (v ServerStopInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ServerStopped struct {
	Instance string `json:"instance"`
}

func (v ServerStopped) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ServerUpdate struct {
	Checked  *Float  `json:"checked" vibest:"nullable"`
	Latest   *string `json:"latest" vibest:"nullable"`
	Checking bool    `json:"checking"`
}

func (v ServerUpdate) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ServerUpgradeInput struct {
	Version       string `json:"version"`
	RestartAgents bool   `json:"restartAgents"`
}

func (v ServerUpgradeInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ServerUpgraded struct {
	Version string `json:"version"`
}

func (v ServerUpgraded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionAckNotesItem struct {
	Plugin  *string `json:"plugin,omitzero"`
	Message string  `json:"message"`
	Fix     *string `json:"fix,omitzero"`
}

func (v SessionAckNotesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionArchiveInput struct {
	KeepWorktree *bool `json:"keepWorktree,omitzero"`
	Yes          *bool `json:"yes,omitzero"`
}

func (v SessionArchiveInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionArchiveRefusedEncodedQueuedItem struct {
	Sender  string `json:"sender"`
	Excerpt string `json:"excerpt"`
}

func (v SessionArchiveRefusedEncodedQueuedItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionCommand struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Terminal    bool   `json:"terminal"`
}

func (v SessionCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionCommandInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionCommandInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionCommandInputDelivery string

const SessionCommandInputDeliverySteer SessionCommandInputDelivery = "steer"
const SessionCommandInputDeliveryQueue SessionCommandInputDelivery = "queue"

func (v SessionCommandInputDelivery) union() union {
	return union{variants: []string{"steer", "queue"}}
}

func (v *SessionCommandInputDelivery) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionCommandInput struct {
	Name     string                         `json:"name"`
	Text     string                         `json:"text"`
	Files    []SessionCommandInputFilesItem `json:"files,omitzero"`
	Delivery *SessionCommandInputDelivery   `json:"delivery,omitzero"`
}

func (v SessionCommandInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionCommandPage struct {
	Data   []SessionCommand `json:"data"`
	Cursor PageCursor       `json:"cursor"`
}

func (v SessionCommandPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionContextUsageWindow struct {
	Measured int64 `json:"measured"`
	Limit    int64 `json:"limit"`
}

func (v SessionContextUsageWindow) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionContextUsage struct {
	Window SessionContextUsageWindow `json:"window"`
	Turn   *SessionTurnUsage         `json:"turn,omitzero"`
}

func (v SessionContextUsage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionContextUsageAnswer struct {
	Data *SessionContextUsage `json:"data" vibest:"nullable"`
}

func (v SessionContextUsageAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageSenderSession struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
}

func (v SessionDeliveredMessageSenderSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v SessionDeliveredMessageSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageSenderVibest struct{}

func (v SessionDeliveredMessageSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageSenderUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v SessionDeliveredMessageSenderUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageSenderUnresolved struct {
	SessionId       string  `json:"sessionId"`
	EnvironmentName *string `json:"environmentName,omitzero"`
	Agent           *string `json:"agent,omitzero"`
	Title           *string `json:"title,omitzero"`
}

func (v SessionDeliveredMessageSenderUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageSender struct {
	Session    *SessionDeliveredMessageSenderSession
	Plugin     *SessionDeliveredMessageSenderPlugin
	Vibest     *SessionDeliveredMessageSenderVibest
	User       *SessionDeliveredMessageSenderUser
	Unresolved *SessionDeliveredMessageSenderUnresolved
}

func (v SessionDeliveredMessageSender) MarshalJSON() ([]byte, error) {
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
	return nil, emptyEnum("SessionDeliveredMessageSender")
}

func (v SessionDeliveredMessageSender) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user", "unresolved"}}
}

func (v *SessionDeliveredMessageSender) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionDeliveredMessageFilesItemProviderMetadataVibest struct {
	Ref  string `json:"ref"`
	Size int64  `json:"size"`
}

func (v SessionDeliveredMessageFilesItemProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageFilesItemProviderMetadata struct {
	Vibest SessionDeliveredMessageFilesItemProviderMetadataVibest `json:"vibest"`
}

func (v SessionDeliveredMessageFilesItemProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessageFilesItem struct {
	Type             string                                           `json:"type"`
	MediaType        string                                           `json:"mediaType"`
	Filename         *string                                          `json:"filename,omitzero"`
	Url              string                                           `json:"url"`
	ProviderMetadata SessionDeliveredMessageFilesItemProviderMetadata `json:"providerMetadata"`
}

func (v SessionDeliveredMessageFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionDeliveredMessage struct {
	MessageId int64                              `json:"messageId"`
	Text      string                             `json:"text"`
	Sender    *SessionDeliveredMessageSender     `json:"sender,omitzero"`
	Files     []SessionDeliveredMessageFilesItem `json:"files,omitzero"`
}

func (v SessionDeliveredMessage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionEdge struct {
	From SessionRef `json:"from"`
	To   SessionRef `json:"to"`
}

func (v SessionEdge) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionEdges struct {
	Edges []SessionEdge `json:"edges"`
}

func (v SessionEdges) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionExecutionOutcome string

const SessionExecutionOutcomeCompleted SessionExecutionOutcome = "completed"
const SessionExecutionOutcomeFailed SessionExecutionOutcome = "failed"
const SessionExecutionOutcomeInterrupted SessionExecutionOutcome = "interrupted"
const SessionExecutionOutcomeLost SessionExecutionOutcome = "lost"
const SessionExecutionOutcomeNotStarted SessionExecutionOutcome = "not_started"

func (v SessionExecutionOutcome) union() union {
	return union{variants: []string{"completed", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionExecutionOutcome) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type SessionFormMetadata struct {
	Kind     string  `json:"kind"`
	Subagent *string `json:"subagent,omitzero"`
}

func (v SessionFormMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionForm struct {
	Id          string              `json:"id"`
	Title       string              `json:"title"`
	Description *string             `json:"description,omitzero"`
	Metadata    SessionFormMetadata `json:"metadata"`
	Facts       []string            `json:"facts"`
	Fields      []SessionFormField  `json:"fields"`
}

func (v SessionForm) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionFormFieldStringFormat string

const SessionFormFieldStringFormatEmail SessionFormFieldStringFormat = "email"
const SessionFormFieldStringFormatUri SessionFormFieldStringFormat = "uri"
const SessionFormFieldStringFormatDate SessionFormFieldStringFormat = "date"
const SessionFormFieldStringFormatDateTime SessionFormFieldStringFormat = "date-time"

func (v SessionFormFieldStringFormat) union() union {
	return union{variants: []string{"email", "uri", "date", "date-time"}}
}

func (v *SessionFormFieldStringFormat) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionFormFieldString struct {
	Key         string                        `json:"key"`
	Title       *string                       `json:"title,omitzero"`
	Description *string                       `json:"description,omitzero"`
	Required    *bool                         `json:"required,omitzero"`
	Hidden      *bool                         `json:"hidden,omitzero"`
	When        []FormWhen                    `json:"when,omitzero"`
	Format      *SessionFormFieldStringFormat `json:"format,omitzero"`
	MinLength   *int64                        `json:"minLength,omitzero"`
	MaxLength   *int64                        `json:"maxLength,omitzero"`
	Pattern     *string                       `json:"pattern,omitzero"`
	Placeholder *string                       `json:"placeholder,omitzero"`
	Default     *string                       `json:"default,omitzero"`
	Options     []FormOption                  `json:"options,omitzero"`
	Custom      *bool                         `json:"custom,omitzero"`
}

func (v SessionFormFieldString) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionFormFieldMultiselect struct {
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

func (v SessionFormFieldMultiselect) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionFormField struct {
	String      *SessionFormFieldString
	Multiselect *SessionFormFieldMultiselect
}

func (v SessionFormField) MarshalJSON() ([]byte, error) {
	switch {
	case v.String != nil:
		return marshalTagged("type", "string", v.String)
	case v.Multiselect != nil:
		return marshalTagged("type", "multiselect", v.Multiselect)
	}
	return nil, emptyEnum("SessionFormField")
}

func (v SessionFormField) union() union {
	return union{tag: "type", variants: []string{"string", "multiselect"}}
}

func (v *SessionFormField) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionFormPage struct {
	Data   []SessionForm `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v SessionFormPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionFormReply struct {
	Answer json.RawMessage `json:"answer"`
}

func (v SessionFormReply) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionGitUnknown struct {
	Error string `json:"error"`
}

func (v SessionGitUnknown) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v SessionGit) union() union {
	return union{tag: "type", variants: []string{"known", "unknown"}}
}

func (v *SessionGit) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionHandoffInput struct {
	Harness  *string `json:"harness,omitzero"`
	Provider *string `json:"provider,omitzero"`
	Model    *string `json:"model,omitzero"`
}

func (v SessionHandoffInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionIdleOutcome string

const SessionIdleOutcomeCompleted SessionIdleOutcome = "completed"
const SessionIdleOutcomeFailed SessionIdleOutcome = "failed"
const SessionIdleOutcomeInterrupted SessionIdleOutcome = "interrupted"
const SessionIdleOutcomeLost SessionIdleOutcome = "lost"
const SessionIdleOutcomeNotStarted SessionIdleOutcome = "not_started"

func (v SessionIdleOutcome) union() union {
	return union{variants: []string{"completed", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionIdleOutcome) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionIdleError struct {
	Message string `json:"message"`
}

func (v SessionIdleError) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionIdleFilesItem struct {
	Path    string `json:"path"`
	Added   *int64 `json:"added,omitzero"`
	Removed *int64 `json:"removed,omitzero"`
}

func (v SessionIdleFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionIdleCommands struct {
	Total  int64 `json:"total"`
	Failed int64 `json:"failed"`
}

func (v SessionIdleCommands) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionIdle struct {
	Outcome     SessionIdleOutcome     `json:"outcome"`
	Error       *SessionIdleError      `json:"error,omitzero"`
	AllocatedAt int64                  `json:"allocatedAt"`
	EndedAt     *int64                 `json:"endedAt" vibest:"nullable"`
	Files       []SessionIdleFilesItem `json:"files"`
	Commands    SessionIdleCommands    `json:"commands"`
}

func (v SessionIdle) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxCancelledAnswer struct {
	Data SessionInboxItemCancelled `json:"data"`
}

func (v SessionInboxCancelledAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemPayloadFilesItem struct {
	Name      string `json:"name"`
	MediaType string `json:"mediaType"`
	Size      int64  `json:"size"`
}

func (v SessionInboxItemPayloadFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemPayload struct {
	Text  string                             `json:"text"`
	Files []SessionInboxItemPayloadFilesItem `json:"files"`
}

func (v SessionInboxItemPayload) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemDelivery string

const SessionInboxItemDeliverySteer SessionInboxItemDelivery = "steer"
const SessionInboxItemDeliveryQueue SessionInboxItemDelivery = "queue"

func (v SessionInboxItemDelivery) union() union {
	return union{variants: []string{"steer", "queue"}}
}

func (v *SessionInboxItemDelivery) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionInboxItemSenderSession struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
}

func (v SessionInboxItemSenderSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v SessionInboxItemSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemSenderVibest struct{}

func (v SessionInboxItemSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemSenderUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v SessionInboxItemSenderUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemSenderUnresolved struct {
	SessionId       string  `json:"sessionId"`
	EnvironmentName *string `json:"environmentName,omitzero"`
	Agent           *string `json:"agent,omitzero"`
	Title           *string `json:"title,omitzero"`
}

func (v SessionInboxItemSenderUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemSender struct {
	Session    *SessionInboxItemSenderSession
	Plugin     *SessionInboxItemSenderPlugin
	Vibest     *SessionInboxItemSenderVibest
	User       *SessionInboxItemSenderUser
	Unresolved *SessionInboxItemSenderUnresolved
}

func (v SessionInboxItemSender) MarshalJSON() ([]byte, error) {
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
	return nil, emptyEnum("SessionInboxItemSender")
}

func (v SessionInboxItemSender) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user", "unresolved"}}
}

func (v *SessionInboxItemSender) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionInboxItemTime struct {
	Created int64 `json:"created"`
}

func (v SessionInboxItemTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItem struct {
	Id       int64                    `json:"id"`
	Type     string                   `json:"type"`
	Payload  SessionInboxItemPayload  `json:"payload"`
	Delivery SessionInboxItemDelivery `json:"delivery"`
	Sender   SessionInboxItemSender   `json:"sender"`
	Failed   *string                  `json:"failed,omitzero"`
	Time     SessionInboxItemTime     `json:"time"`
}

func (v SessionInboxItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledPayloadFilesItem struct {
	Name      string `json:"name"`
	MediaType string `json:"mediaType"`
	Size      int64  `json:"size"`
	Content   string `json:"content"`
}

func (v SessionInboxItemCancelledPayloadFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledPayload struct {
	Text  string                                      `json:"text"`
	Files []SessionInboxItemCancelledPayloadFilesItem `json:"files"`
}

func (v SessionInboxItemCancelledPayload) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledDelivery string

const SessionInboxItemCancelledDeliverySteer SessionInboxItemCancelledDelivery = "steer"
const SessionInboxItemCancelledDeliveryQueue SessionInboxItemCancelledDelivery = "queue"

func (v SessionInboxItemCancelledDelivery) union() union {
	return union{variants: []string{"steer", "queue"}}
}

func (v *SessionInboxItemCancelledDelivery) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionInboxItemCancelledSenderSession struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
	Agent         *string       `json:"agent,omitzero"`
	Title         *string       `json:"title,omitzero"`
}

func (v SessionInboxItemCancelledSenderSession) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v SessionInboxItemCancelledSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledSenderVibest struct{}

func (v SessionInboxItemCancelledSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledSenderUser struct {
	Harness          *string `json:"harness,omitzero"`
	HarnessSessionId *string `json:"harnessSessionId,omitzero"`
	App              *string `json:"app,omitzero"`
	AppSessionId     *string `json:"appSessionId,omitzero"`
}

func (v SessionInboxItemCancelledSenderUser) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledSenderUnresolved struct {
	SessionId       string  `json:"sessionId"`
	EnvironmentName *string `json:"environmentName,omitzero"`
	Agent           *string `json:"agent,omitzero"`
	Title           *string `json:"title,omitzero"`
}

func (v SessionInboxItemCancelledSenderUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelledSender struct {
	Session    *SessionInboxItemCancelledSenderSession
	Plugin     *SessionInboxItemCancelledSenderPlugin
	Vibest     *SessionInboxItemCancelledSenderVibest
	User       *SessionInboxItemCancelledSenderUser
	Unresolved *SessionInboxItemCancelledSenderUnresolved
}

func (v SessionInboxItemCancelledSender) MarshalJSON() ([]byte, error) {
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
	return nil, emptyEnum("SessionInboxItemCancelledSender")
}

func (v SessionInboxItemCancelledSender) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user", "unresolved"}}
}

func (v *SessionInboxItemCancelledSender) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionInboxItemCancelledTime struct {
	Created int64 `json:"created"`
}

func (v SessionInboxItemCancelledTime) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxItemCancelled struct {
	Id       int64                             `json:"id"`
	Type     string                            `json:"type"`
	Payload  SessionInboxItemCancelledPayload  `json:"payload"`
	Delivery SessionInboxItemCancelledDelivery `json:"delivery"`
	Sender   SessionInboxItemCancelledSender   `json:"sender"`
	Failed   *string                           `json:"failed,omitzero"`
	Time     SessionInboxItemCancelledTime     `json:"time"`
}

func (v SessionInboxItemCancelled) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxPage struct {
	Data   []SessionInboxItem `json:"data"`
	Cursor PageCursor         `json:"cursor"`
}

func (v SessionInboxPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInboxUpdateInputDelivery string

const SessionInboxUpdateInputDeliverySteer SessionInboxUpdateInputDelivery = "steer"
const SessionInboxUpdateInputDeliveryQueue SessionInboxUpdateInputDelivery = "queue"

func (v SessionInboxUpdateInputDelivery) union() union {
	return union{variants: []string{"steer", "queue"}}
}

func (v *SessionInboxUpdateInputDelivery) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionInboxUpdateInput struct {
	Delivery SessionInboxUpdateInputDelivery `json:"delivery"`
}

func (v SessionInboxUpdateInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInfoRoutingTraceItemOutcome string

const SessionInfoRoutingTraceItemOutcomeOk SessionInfoRoutingTraceItemOutcome = "ok"
const SessionInfoRoutingTraceItemOutcomeRefused SessionInfoRoutingTraceItemOutcome = "refused"
const SessionInfoRoutingTraceItemOutcomeCrashed SessionInfoRoutingTraceItemOutcome = "crashed"
const SessionInfoRoutingTraceItemOutcomeTimeout SessionInfoRoutingTraceItemOutcome = "timeout"

func (v SessionInfoRoutingTraceItemOutcome) union() union {
	return union{variants: []string{"ok", "refused", "crashed", "timeout"}}
}

func (v *SessionInfoRoutingTraceItemOutcome) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type SessionInfoRouting struct {
	Decisions map[string]string             `json:"decisions"`
	Trace     []SessionInfoRoutingTraceItem `json:"trace"`
}

func (v SessionInfoRouting) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInfoTerminal struct {
	Runtime       string            `json:"runtime"`
	EnvironmentID *EnvironmentID    `json:"environmentId,omitzero"`
	Target        map[string]string `json:"target"`
}

func (v SessionInfoTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionInfo struct {
	EnvironmentID   EnvironmentID        `json:"environmentId"`
	SessionId       string               `json:"sessionId"`
	ProjectId       string               `json:"projectId"`
	ParentSessionId *string              `json:"parentSessionId" vibest:"nullable"`
	RemoteParent    *SessionRef          `json:"remoteParent,omitzero"`
	Title           string               `json:"title"`
	Agent           string               `json:"agent"`
	Harness         string               `json:"harness"`
	Provider        *string              `json:"provider" vibest:"nullable"`
	Model           *string              `json:"model" vibest:"nullable"`
	Variant         *string              `json:"variant,omitzero"`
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
	TurnStartedAt   *Float               `json:"turnStartedAt,omitzero"`
}

func (v SessionInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionLinkInputSpecMutual struct {
	Sessions []SessionRef `json:"sessions"`
}

func (v SessionLinkInputSpecMutual) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionLinkInputSpecDirected struct {
	From []SessionRef `json:"from"`
	To   []SessionRef `json:"to"`
}

func (v SessionLinkInputSpecDirected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionLinkInputSpecChain struct {
	Sessions []SessionRef `json:"sessions"`
}

func (v SessionLinkInputSpecChain) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v SessionLinkInputSpec) union() union {
	return union{tag: "type", variants: []string{"mutual", "directed", "chain"}}
}

func (v *SessionLinkInputSpec) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionLinkInput struct {
	Spec SessionLinkInputSpec `json:"spec"`
}

func (v SessionLinkInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionLog struct {
	Data   []StoredEvent `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v SessionLog) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessageAnswer struct {
	Data VibestUIMessage `json:"data"`
}

func (v SessionMessageAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessageCursor struct {
	Previous *string `json:"previous,omitzero"`
	Next     *string `json:"next,omitzero"`
}

func (v SessionMessageCursor) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessageEditInput struct {
	Text string `json:"text"`
}

func (v SessionMessageEditInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePage struct {
	Data   []VibestUIMessage    `json:"data"`
	Cursor SessionMessageCursor `json:"cursor"`
}

func (v SessionMessagePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func (v SessionMessagePartType) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType2ProviderMetadataVibest struct {
	Ref  string `json:"ref"`
	Size int64  `json:"size"`
}

func (v SessionMessagePartType2ProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType2ProviderMetadata struct {
	Vibest SessionMessagePartType2ProviderMetadataVibest `json:"vibest"`
}

func (v SessionMessagePartType2ProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType2 struct {
	Type             string                                  `json:"type"`
	Text             string                                  `json:"text"`
	ProviderMetadata SessionMessagePartType2ProviderMetadata `json:"providerMetadata"`
}

func (v SessionMessagePartType2) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType3CallProviderMetadataVibest struct {
	Ref       string           `json:"ref"`
	Size      int64            `json:"size"`
	Title     string           `json:"title"`
	Kind      *SessionStepKind `json:"kind,omitzero"`
	StartedAt *int64           `json:"startedAt,omitzero"`
	EndedAt   *int64           `json:"endedAt,omitzero"`
	ExitCode  *int64           `json:"exitCode,omitzero"`
}

func (v SessionMessagePartType3CallProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType3CallProviderMetadata struct {
	Vibest SessionMessagePartType3CallProviderMetadataVibest `json:"vibest"`
}

func (v SessionMessagePartType3CallProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType3 struct {
	Type                 string                                      `json:"type"`
	ToolName             string                                      `json:"toolName"`
	ToolCallId           string                                      `json:"toolCallId"`
	Input                json.RawMessage                             `json:"input"`
	CallProviderMetadata SessionMessagePartType3CallProviderMetadata `json:"callProviderMetadata"`
	State                string                                      `json:"state"`
}

func (v SessionMessagePartType3) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType4CallProviderMetadataVibest struct {
	Ref       string           `json:"ref"`
	Size      int64            `json:"size"`
	Title     string           `json:"title"`
	Kind      *SessionStepKind `json:"kind,omitzero"`
	StartedAt *int64           `json:"startedAt,omitzero"`
	EndedAt   *int64           `json:"endedAt,omitzero"`
	ExitCode  *int64           `json:"exitCode,omitzero"`
}

func (v SessionMessagePartType4CallProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType4CallProviderMetadata struct {
	Vibest SessionMessagePartType4CallProviderMetadataVibest `json:"vibest"`
}

func (v SessionMessagePartType4CallProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType4 struct {
	Type                 string                                      `json:"type"`
	ToolName             string                                      `json:"toolName"`
	ToolCallId           string                                      `json:"toolCallId"`
	Input                json.RawMessage                             `json:"input"`
	CallProviderMetadata SessionMessagePartType4CallProviderMetadata `json:"callProviderMetadata"`
	State                string                                      `json:"state"`
	Output               json.RawMessage                             `json:"output"`
}

func (v SessionMessagePartType4) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType5CallProviderMetadataVibest struct {
	Ref       string           `json:"ref"`
	Size      int64            `json:"size"`
	Title     string           `json:"title"`
	Kind      *SessionStepKind `json:"kind,omitzero"`
	StartedAt *int64           `json:"startedAt,omitzero"`
	EndedAt   *int64           `json:"endedAt,omitzero"`
	ExitCode  *int64           `json:"exitCode,omitzero"`
}

func (v SessionMessagePartType5CallProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType5CallProviderMetadata struct {
	Vibest SessionMessagePartType5CallProviderMetadataVibest `json:"vibest"`
}

func (v SessionMessagePartType5CallProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType5 struct {
	Type                 string                                      `json:"type"`
	ToolName             string                                      `json:"toolName"`
	ToolCallId           string                                      `json:"toolCallId"`
	Input                json.RawMessage                             `json:"input"`
	CallProviderMetadata SessionMessagePartType5CallProviderMetadata `json:"callProviderMetadata"`
	State                string                                      `json:"state"`
	ErrorText            string                                      `json:"errorText"`
}

func (v SessionMessagePartType5) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType6CallProviderMetadataVibest struct {
	Ref       string           `json:"ref"`
	Size      int64            `json:"size"`
	Title     string           `json:"title"`
	Kind      *SessionStepKind `json:"kind,omitzero"`
	StartedAt *int64           `json:"startedAt,omitzero"`
	EndedAt   *int64           `json:"endedAt,omitzero"`
	ExitCode  *int64           `json:"exitCode,omitzero"`
}

func (v SessionMessagePartType6CallProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType6CallProviderMetadata struct {
	Vibest SessionMessagePartType6CallProviderMetadataVibest `json:"vibest"`
}

func (v SessionMessagePartType6CallProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType6Approval struct {
	Id       string  `json:"id"`
	Approved bool    `json:"approved"`
	Reason   *string `json:"reason,omitzero"`
}

func (v SessionMessagePartType6Approval) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType6 struct {
	Type                 string                                      `json:"type"`
	ToolName             string                                      `json:"toolName"`
	ToolCallId           string                                      `json:"toolCallId"`
	Input                json.RawMessage                             `json:"input"`
	CallProviderMetadata SessionMessagePartType6CallProviderMetadata `json:"callProviderMetadata"`
	State                string                                      `json:"state"`
	Approval             SessionMessagePartType6Approval             `json:"approval"`
}

func (v SessionMessagePartType6) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType7Data struct {
	ToolCallId *string `json:"toolCallId,omitzero"`
	Path       string  `json:"path"`
	Added      *int64  `json:"added,omitzero"`
	Removed    *int64  `json:"removed,omitzero"`
}

func (v SessionMessagePartType7Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType7 struct {
	Type string                      `json:"type"`
	Data SessionMessagePartType7Data `json:"data"`
}

func (v SessionMessagePartType7) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType8Data struct {
	SessionId     string  `json:"sessionId"`
	EnvironmentID *string `json:"environmentId" vibest:"nullable"`
	Title         *string `json:"title" vibest:"nullable"`
}

func (v SessionMessagePartType8Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType8 struct {
	Type string                      `json:"type"`
	Data SessionMessagePartType8Data `json:"data"`
}

func (v SessionMessagePartType8) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType9DataKind string

const SessionMessagePartType9DataKindCompacted SessionMessagePartType9DataKind = "compacted"
const SessionMessagePartType9DataKindCleared SessionMessagePartType9DataKind = "cleared"
const SessionMessagePartType9DataKindUnsupported SessionMessagePartType9DataKind = "unsupported"

func (v SessionMessagePartType9DataKind) union() union {
	return union{variants: []string{"compacted", "cleared", "unsupported"}}
}

func (v *SessionMessagePartType9DataKind) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionMessagePartType9Data struct {
	Kind SessionMessagePartType9DataKind `json:"kind"`
	Text string                          `json:"text"`
}

func (v SessionMessagePartType9Data) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType9 struct {
	Type string                      `json:"type"`
	Data SessionMessagePartType9Data `json:"data"`
}

func (v SessionMessagePartType9) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType10ProviderMetadataVibest struct {
	Ref  string `json:"ref"`
	Size int64  `json:"size"`
}

func (v SessionMessagePartType10ProviderMetadataVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType10ProviderMetadata struct {
	Vibest SessionMessagePartType10ProviderMetadataVibest `json:"vibest"`
}

func (v SessionMessagePartType10ProviderMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType10 struct {
	Type             string                                   `json:"type"`
	MediaType        string                                   `json:"mediaType"`
	Filename         *string                                  `json:"filename,omitzero"`
	Url              string                                   `json:"url"`
	ProviderMetadata SessionMessagePartType10ProviderMetadata `json:"providerMetadata"`
}

func (v SessionMessagePartType10) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePartType11 struct {
	Type string      `json:"type"`
	Data SessionIdle `json:"data"`
}

func (v SessionMessagePartType11) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionMessagePart struct {
	Type   *SessionMessagePartType
	Type2  *SessionMessagePartType2
	Type3  *SessionMessagePartType3
	Type4  *SessionMessagePartType4
	Type5  *SessionMessagePartType5
	Type6  *SessionMessagePartType6
	Type7  *SessionMessagePartType7
	Type8  *SessionMessagePartType8
	Type9  *SessionMessagePartType9
	Type10 *SessionMessagePartType10
	Type11 *SessionMessagePartType11
}

func (v SessionMessagePart) MarshalJSON() ([]byte, error) {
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
	return nil, emptyEnum("SessionMessagePart")
}

func (v SessionMessagePart) union() union {
	return union{}
}

func (v *SessionMessagePart) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionModel struct {
	ProviderId *string `json:"providerId" vibest:"nullable"`
	Id         string  `json:"id"`
	Variant    *string `json:"variant" vibest:"nullable"`
}

func (v SessionModel) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionModelChoice struct {
	ProviderId *string `json:"providerId" vibest:"nullable"`
	Id         string  `json:"id"`
	Variant    *string `json:"variant,omitzero"`
}

func (v SessionModelChoice) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionNeeds string

const SessionNeedsAnswer SessionNeeds = "answer"
const SessionNeedsLook SessionNeeds = "look"

func (v SessionNeeds) union() union {
	return union{variants: []string{"answer", "look"}}
}

func (v *SessionNeeds) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type SessionPage struct {
	Data         []SessionInfo     `json:"data"`
	Cursor       PageCursor        `json:"cursor"`
	Environments []EnvironmentInfo `json:"environments"`
}

func (v SessionPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionPermission struct {
	Id       string   `json:"id"`
	Action   string   `json:"action"`
	Title    string   `json:"title"`
	Detail   string   `json:"detail"`
	Facts    []string `json:"facts"`
	Always   *string  `json:"always" vibest:"nullable"`
	Subagent *string  `json:"subagent,omitzero"`
}

func (v SessionPermission) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionPermissionDecision string

const SessionPermissionDecisionOnce SessionPermissionDecision = "once"
const SessionPermissionDecisionAlways SessionPermissionDecision = "always"
const SessionPermissionDecisionReject SessionPermissionDecision = "reject"

func (v SessionPermissionDecision) union() union {
	return union{variants: []string{"once", "always", "reject"}}
}

func (v *SessionPermissionDecision) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionPermissionPage struct {
	Data   []SessionPermission `json:"data"`
	Cursor PageCursor          `json:"cursor"`
}

func (v SessionPermissionPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionPermissionReply struct {
	Decision SessionPermissionDecision `json:"decision"`
	Message  *string                   `json:"message,omitzero"`
}

func (v SessionPermissionReply) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionRef struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	SessionId     string        `json:"sessionId"`
}

func (v SessionRef) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionRemoteRunInputStartRepositoriesItem struct {
	Folder     string  `json:"folder"`
	Repository string  `json:"repository"`
	Identity   *string `json:"identity,omitzero"`
	Commit     string  `json:"commit"`
}

func (v SessionRemoteRunInputStartRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionRemoteRunInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionRemoteRunInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionReplyOutcome string

const SessionReplyOutcomeCompleted SessionReplyOutcome = "completed"
const SessionReplyOutcomeFailed SessionReplyOutcome = "failed"
const SessionReplyOutcomeInterrupted SessionReplyOutcome = "interrupted"
const SessionReplyOutcomeLost SessionReplyOutcome = "lost"
const SessionReplyOutcomeNotStarted SessionReplyOutcome = "not_started"

func (v SessionReplyOutcome) union() union {
	return union{variants: []string{"completed", "failed", "interrupted", "lost", "not_started"}}
}

func (v *SessionReplyOutcome) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type SessionResult struct {
	Session SessionInfo   `json:"session"`
	Reply   *SessionReply `json:"reply" vibest:"nullable"`
}

func (v SessionResult) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionRunInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionRunInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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
	WorktreeBase      *string                    `json:"worktreeBase,omitzero"`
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

type SessionScreenTerminal struct {
	Runtime       string            `json:"runtime"`
	EnvironmentID *EnvironmentID    `json:"environmentId,omitzero"`
	Target        map[string]string `json:"target"`
}

func (v SessionScreenTerminal) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionScreen struct {
	Text     string                 `json:"text"`
	Terminal *SessionScreenTerminal `json:"terminal,omitzero"`
	View     *string                `json:"view,omitzero"`
}

func (v SessionScreen) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionSendInputDelivery string

const SessionSendInputDeliverySteer SessionSendInputDelivery = "steer"
const SessionSendInputDeliveryQueue SessionSendInputDelivery = "queue"

func (v SessionSendInputDelivery) union() union {
	return union{variants: []string{"steer", "queue"}}
}

func (v *SessionSendInputDelivery) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionSendInputFilesItem struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

func (v SessionSendInputFilesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type SessionState string

const SessionStateQueued SessionState = "queued"
const SessionStateRunning SessionState = "running"
const SessionStateOpen SessionState = "open"
const SessionStateStopped SessionState = "stopped"
const SessionStateArchived SessionState = "archived"

func (v SessionState) union() union {
	return union{variants: []string{"queued", "running", "open", "stopped", "archived"}}
}

func (v *SessionState) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionStatusStatus string

const SessionStatusStatusIdle SessionStatusStatus = "idle"
const SessionStatusStatusWorking SessionStatusStatus = "working"
const SessionStatusStatusBlocked SessionStatusStatus = "blocked"
const SessionStatusStatusDone SessionStatusStatus = "done"
const SessionStatusStatusError SessionStatusStatus = "error"
const SessionStatusStatusUnknown SessionStatusStatus = "unknown"

func (v SessionStatusStatus) union() union {
	return union{variants: []string{"idle", "working", "blocked", "done", "error", "unknown"}}
}

func (v *SessionStatusStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type SessionStatuses = map[string]json.RawMessage

type SessionStepKind string

const SessionStepKindCommand SessionStepKind = "command"
const SessionStepKindEdit SessionStepKind = "edit"
const SessionStepKindRead SessionStepKind = "read"
const SessionStepKindSearch SessionStepKind = "search"
const SessionStepKindWeb SessionStepKind = "web"
const SessionStepKindAgent SessionStepKind = "agent"
const SessionStepKindOther SessionStepKind = "other"

func (v SessionStepKind) union() union {
	return union{variants: []string{"command", "edit", "read", "search", "web", "agent", "other"}}
}

func (v *SessionStepKind) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionSwitchModelInput struct {
	Model SessionModelChoice `json:"model"`
}

func (v SessionSwitchModelInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type SessionTurnUsage struct {
	Written int64  `json:"written"`
	Cached  int64  `json:"cached"`
	Cost    *Float `json:"cost,omitzero"`
}

func (v SessionTurnUsage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type StoredEventDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v StoredEventDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type UsagePageDataItemAccountType string

const UsagePageDataItemAccountTypeSubscription UsagePageDataItemAccountType = "subscription"
const UsagePageDataItemAccountTypeApiKey UsagePageDataItemAccountType = "api_key"
const UsagePageDataItemAccountTypeNone UsagePageDataItemAccountType = "none"

func (v UsagePageDataItemAccountType) union() union {
	return union{variants: []string{"subscription", "api_key", "none"}}
}

func (v *UsagePageDataItemAccountType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type UsagePageDataItemAccount struct {
	Type     UsagePageDataItemAccountType `json:"type"`
	Plan     *string                      `json:"plan,omitzero"`
	Provider *string                      `json:"provider,omitzero"`
}

func (v UsagePageDataItemAccount) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type UsagePageDataItemLimitsItemStatus string

const UsagePageDataItemLimitsItemStatusAvailable UsagePageDataItemLimitsItemStatus = "available"
const UsagePageDataItemLimitsItemStatusLimited UsagePageDataItemLimitsItemStatus = "limited"

func (v UsagePageDataItemLimitsItemStatus) union() union {
	return union{variants: []string{"available", "limited"}}
}

func (v *UsagePageDataItemLimitsItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type UsagePage struct {
	Data   []UsagePageDataItem `json:"data"`
	Cursor PageCursor          `json:"cursor"`
}

func (v UsagePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsBaseSource string

const VcsBaseSourceReflog VcsBaseSource = "reflog"
const VcsBaseSourceDefault VcsBaseSource = "default"

func (v VcsBaseSource) union() union {
	return union{variants: []string{"reflog", "default"}}
}

func (v *VcsBaseSource) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type VcsBase struct {
	Name   string        `json:"name"`
	Ref    string        `json:"ref"`
	Source VcsBaseSource `json:"source"`
}

func (v VcsBase) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsBaseAnswer struct {
	Location LocationInfo `json:"location"`
	Base     *VcsBase     `json:"base" vibest:"nullable"`
}

func (v VcsBaseAnswer) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsDiffPage struct {
	Data     []VcsFileDiff `json:"data"`
	Cursor   PageCursor    `json:"cursor"`
	Location LocationInfo  `json:"location"`
}

func (v VcsDiffPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsFileDiffStatus string

const VcsFileDiffStatusAdded VcsFileDiffStatus = "added"
const VcsFileDiffStatusDeleted VcsFileDiffStatus = "deleted"
const VcsFileDiffStatusModified VcsFileDiffStatus = "modified"

func (v VcsFileDiffStatus) union() union {
	return union{variants: []string{"added", "deleted", "modified"}}
}

func (v *VcsFileDiffStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type VcsFileStatusStatus string

const VcsFileStatusStatusAdded VcsFileStatusStatus = "added"
const VcsFileStatusStatusDeleted VcsFileStatusStatus = "deleted"
const VcsFileStatusStatusModified VcsFileStatusStatus = "modified"

func (v VcsFileStatusStatus) union() union {
	return union{variants: []string{"added", "deleted", "modified"}}
}

func (v *VcsFileStatusStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type VcsInfoBranch struct {
	Current *string `json:"current,omitzero"`
	Default *string `json:"default,omitzero"`
}

func (v VcsInfoBranch) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsInfo struct {
	Location LocationInfo  `json:"location"`
	Provider string        `json:"provider"`
	Branch   VcsInfoBranch `json:"branch"`
}

func (v VcsInfo) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsStatusPage struct {
	Data     []VcsFileStatus `json:"data"`
	Cursor   PageCursor      `json:"cursor"`
	Location LocationInfo    `json:"location"`
}

func (v VcsStatusPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VibestUIMessageRole string

const VibestUIMessageRoleUser VibestUIMessageRole = "user"
const VibestUIMessageRoleAssistant VibestUIMessageRole = "assistant"
const VibestUIMessageRoleSystem VibestUIMessageRole = "system"

func (v VibestUIMessageRole) union() union {
	return union{variants: []string{"user", "assistant", "system"}}
}

func (v *VibestUIMessageRole) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type VibestUIMessageMetadata struct {
	Harness     string                    `json:"harness"`
	Editable    *bool                     `json:"editable,omitzero"`
	Time        *Float                    `json:"time,omitzero"`
	ExecutionId *int64                    `json:"executionId,omitzero"`
	Delivered   []SessionDeliveredMessage `json:"delivered,omitzero"`
}

func (v VibestUIMessageMetadata) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VibestUIMessage struct {
	Id       string                  `json:"id"`
	Role     VibestUIMessageRole     `json:"role"`
	Metadata VibestUIMessageMetadata `json:"metadata"`
	Parts    []SessionMessagePart    `json:"parts"`
}

func (v VibestUIMessage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WebOpenInput struct {
	Next string `json:"next"`
}

func (v WebOpenInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WebOpened struct {
	Url string `json:"url"`
}

func (v WebOpened) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorkflowRun struct {
	WorkflowRunId    string          `json:"workflowRunId"`
	CreatorSessionId string          `json:"creatorSessionId"`
	Title            *string         `json:"title" vibest:"nullable"`
	Status           WorkflowStatus  `json:"status"`
	Output           json.RawMessage `json:"output,omitzero"`
	Error            *string         `json:"error,omitzero"`
	CreatedAt        Float           `json:"createdAt"`
	UpdatedAt        Float           `json:"updatedAt"`
	Steps            []WorkflowStep  `json:"steps"`
}

func (v WorkflowRun) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorkflowRunInput struct {
	CodeFile CodeFile `json:"codeFile"`
}

func (v WorkflowRunInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorkflowRunNotFoundEncoded struct {
	Tag           string         `json:"_tag"`
	Message       *string        `json:"message,omitzero"`
	Action        *string        `json:"action,omitzero"`
	ActionBy      *ErrorActionBy `json:"actionBy,omitzero"`
	WorkflowRunId string         `json:"workflowRunId"`
}

func (v WorkflowRunNotFoundEncoded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorkflowRunPage struct {
	Data   []WorkflowRun `json:"data"`
	Cursor PageCursor    `json:"cursor"`
}

func (v WorkflowRunPage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorkflowStatus string

const WorkflowStatusRunning WorkflowStatus = "running"
const WorkflowStatusCompleted WorkflowStatus = "completed"
const WorkflowStatusFailed WorkflowStatus = "failed"
const WorkflowStatusStopped WorkflowStatus = "stopped"

func (v WorkflowStatus) union() union {
	return union{variants: []string{"running", "completed", "failed", "stopped"}}
}

func (v *WorkflowStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type WorkflowStep struct {
	WorkflowStepId string          `json:"workflowStepId"`
	SessionId      *string         `json:"sessionId,omitzero"`
	Title          *string         `json:"title,omitzero"`
	Task           *string         `json:"task,omitzero"`
	Status         WorkflowStatus  `json:"status"`
	Output         json.RawMessage `json:"output,omitzero"`
	Error          *string         `json:"error,omitzero"`
	CreatedAt      Float           `json:"createdAt"`
	UpdatedAt      Float           `json:"updatedAt"`
}

func (v WorkflowStep) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorkflowSubmitInput struct {
	Output string `json:"output"`
}

func (v WorkflowSubmitInput) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorktreePageDataItemWorktreesItemRepositoriesItemStatus string

const WorktreePageDataItemWorktreesItemRepositoriesItemStatusClean WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "clean"
const WorktreePageDataItemWorktreesItemRepositoriesItemStatusDirty WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "dirty"
const WorktreePageDataItemWorktreesItemRepositoriesItemStatusUnsaved WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "unsaved"
const WorktreePageDataItemWorktreesItemRepositoriesItemStatusUnknown WorktreePageDataItemWorktreesItemRepositoriesItemStatus = "unknown"

func (v WorktreePageDataItemWorktreesItemRepositoriesItemStatus) union() union {
	return union{variants: []string{"clean", "dirty", "unsaved", "unknown"}}
}

func (v *WorktreePageDataItemWorktreesItemRepositoriesItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type WorktreePageDataItemWorktreesItemSessionsItemStatus string

const WorktreePageDataItemWorktreesItemSessionsItemStatusLive WorktreePageDataItemWorktreesItemSessionsItemStatus = "live"
const WorktreePageDataItemWorktreesItemSessionsItemStatusArchived WorktreePageDataItemWorktreesItemSessionsItemStatus = "archived"

func (v WorktreePageDataItemWorktreesItemSessionsItemStatus) union() union {
	return union{variants: []string{"live", "archived"}}
}

func (v *WorktreePageDataItemWorktreesItemSessionsItemStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type WorktreePageDataItemWorktreesItemSessionsItem struct {
	SessionId string                                              `json:"sessionId"`
	Title     string                                              `json:"title"`
	Status    WorktreePageDataItemWorktreesItemSessionsItemStatus `json:"status"`
}

func (v WorktreePageDataItemWorktreesItemSessionsItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorktreePageDataItemWorktreesItem struct {
	Path         string                                              `json:"path"`
	Repositories []WorktreePageDataItemWorktreesItemRepositoriesItem `json:"repositories"`
	Sessions     []WorktreePageDataItemWorktreesItemSessionsItem     `json:"sessions"`
}

func (v WorktreePageDataItemWorktreesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorktreePageDataItem struct {
	ProjectId string                              `json:"projectId"`
	Directory string                              `json:"directory"`
	Worktrees []WorktreePageDataItemWorktreesItem `json:"worktrees"`
}

func (v WorktreePageDataItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type WorktreePage struct {
	Data   []WorktreePageDataItem `json:"data"`
	Cursor PageCursor             `json:"cursor"`
}

func (v WorktreePage) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ConfigDefaults struct {
	MaxMessagesPerTurn   *int64  `json:"maxMessagesPerTurn,omitzero"`
	DefaultVibestHarness *string `json:"defaultVibestHarness,omitzero"`
	DefaultVibestRuntime *string `json:"defaultVibestRuntime,omitzero"`
	DefaultVibestAgent   *string `json:"defaultVibestAgent,omitzero"`
}

func (v ConfigDefaults) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type AgentListResponse = AgentPage

type AttentionListQueryResolved string

const AttentionListQueryResolvedTrue AttentionListQueryResolved = "true"
const AttentionListQueryResolvedFalse AttentionListQueryResolved = "false"

func (v AttentionListQueryResolved) union() union {
	return union{variants: []string{"true", "false"}}
}

func (v *AttentionListQueryResolved) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type AttentionListQuery struct {
	Resolved *AttentionListQueryResolved `json:"resolved,omitzero"`
	Limit    *string                     `json:"limit,omitzero"`
	Cursor   *string                     `json:"cursor,omitzero"`
}

func (v AttentionListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type DeviceListResponse = DevicePage

type DeviceAddRequest = DeviceAddInput

type DeviceAddResponse = DeviceAdded

type DeviceRemoveResponse = DeviceRemoved

type DevicePushSetRequest = DevicePushInput

type DevicePushSetResponse = DeviceRemoved

type DevicePushRemoveResponse = DeviceRemoved

type EnvironmentListResponse = EnvironmentPage

type EnvironmentAddRequest = EnvironmentAddInput

type EnvironmentAddResponse = EnvironmentAdded

type EnvironmentRevokeResponse = EnvironmentRevoked

type EnvironmentInviteResponse = EnvironmentInvited

type EnvironmentRemoveResponse = EnvironmentRemoved

type EnvironmentConnectResponse = EnvironmentInfo

type EnvironmentUpgradeRequest = EnvironmentUpgradeInput

type EnvironmentUpgradeResponse = EnvironmentInfo

type EventSubscribeQueryTypes struct {
	String   *string
	Variant2 *[]string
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

func (v EventSubscribeQueryTypes) union() union {
	return union{}
}

func (v *EventSubscribeQueryTypes) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EventSubscribeQuery struct {
	Types     *EventSubscribeQueryTypes `json:"types,omitzero"`
	SessionId *string                   `json:"sessionId,omitzero"`
}

func (v EventSubscribeQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventServerConnectedData struct {
	Stream string `json:"stream"`
}

func (v EventSubscribeEventServerConnectedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectUpdatedData struct {
	Project ProjectInfo `json:"project"`
}

func (v EventSubscribeEventProjectUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectRemovedData struct {
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventProjectRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionUpdatedData struct {
	Session SessionInfo `json:"session"`
}

func (v EventSubscribeEventSessionUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionRemovedData struct {
	SessionId string `json:"sessionId"`
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventSessionRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionStatusData struct {
	Status SessionStatus `json:"status"`
}

func (v EventSubscribeEventSessionStatusData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionMessageUpdatedData struct {
	SessionId string `json:"sessionId"`
}

func (v EventSubscribeEventSessionMessageUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionTextStartedData struct {
	SessionId string `json:"sessionId"`
	Ordinal   int64  `json:"ordinal"`
}

func (v EventSubscribeEventSessionTextStartedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionTextDeltaData struct {
	SessionId string `json:"sessionId"`
	Ordinal   int64  `json:"ordinal"`
	Delta     string `json:"delta"`
}

func (v EventSubscribeEventSessionTextDeltaData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionTextEndedData struct {
	SessionId string `json:"sessionId"`
	Ordinal   int64  `json:"ordinal"`
}

func (v EventSubscribeEventSessionTextEndedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionReasoningStartedData struct {
	SessionId string `json:"sessionId"`
	Ordinal   int64  `json:"ordinal"`
}

func (v EventSubscribeEventSessionReasoningStartedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionReasoningEndedData struct {
	SessionId string `json:"sessionId"`
	Ordinal   int64  `json:"ordinal"`
}

func (v EventSubscribeEventSessionReasoningEndedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionModelSelectedData struct {
	SessionId string       `json:"sessionId"`
	Model     SessionModel `json:"model"`
}

func (v EventSubscribeEventSessionModelSelectedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionUsageUpdatedData struct {
	SessionId string               `json:"sessionId"`
	Usage     *SessionContextUsage `json:"usage" vibest:"nullable"`
}

func (v EventSubscribeEventSessionUsageUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventPermissionAskedData struct {
	SessionId  string            `json:"sessionId"`
	Permission SessionPermission `json:"permission"`
}

func (v EventSubscribeEventPermissionAskedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventPermissionRepliedData struct {
	SessionId string          `json:"sessionId"`
	RequestId string          `json:"requestId"`
	Reply     json.RawMessage `json:"reply,omitzero"`
}

func (v EventSubscribeEventPermissionRepliedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventFormCreatedData struct {
	SessionId string      `json:"sessionId"`
	Form      SessionForm `json:"form"`
}

func (v EventSubscribeEventFormCreatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventFormRepliedData struct {
	SessionId string          `json:"sessionId"`
	FormId    string          `json:"formId"`
	Answer    json.RawMessage `json:"answer,omitzero"`
}

func (v EventSubscribeEventFormRepliedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventFormCancelledData struct {
	SessionId string `json:"sessionId"`
	FormId    string `json:"formId"`
}

func (v EventSubscribeEventFormCancelledData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventCommandUpdatedData struct {
	SessionId string `json:"sessionId"`
}

func (v EventSubscribeEventCommandUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventEnvironmentUpdatedData struct {
	Environment EnvironmentInfo `json:"environment"`
}

func (v EventSubscribeEventEnvironmentUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventRuntimeStatusDataStatus string

const EventSubscribeEventRuntimeStatusDataStatusOnline EventSubscribeEventRuntimeStatusDataStatus = "online"
const EventSubscribeEventRuntimeStatusDataStatusOffline EventSubscribeEventRuntimeStatusDataStatus = "offline"
const EventSubscribeEventRuntimeStatusDataStatusBlocked EventSubscribeEventRuntimeStatusDataStatus = "blocked"

func (v EventSubscribeEventRuntimeStatusDataStatus) union() union {
	return union{variants: []string{"online", "offline", "blocked"}}
}

func (v *EventSubscribeEventRuntimeStatusDataStatus) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EventSubscribeEventHarnessUpdatedData struct {
	Harness HarnessInfo `json:"harness"`
}

func (v EventSubscribeEventHarnessUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventIssueUpdatedData struct {
	Issue IssueInfo `json:"issue"`
}

func (v EventSubscribeEventIssueUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventAttentionUpdatedData struct {
	Attention AttentionInfo `json:"attention"`
}

func (v EventSubscribeEventAttentionUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventAutomationUpdatedData struct {
	Automation AutomationInfo `json:"automation"`
}

func (v EventSubscribeEventAutomationUpdatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventAutomationRemovedData struct {
	AutomationId AutomationId `json:"automationId"`
	ProjectId    string       `json:"projectId"`
}

func (v EventSubscribeEventAutomationRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectCreatedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectCreatedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectCreatedDataRepositoriesItem struct {
	Path string  `json:"path"`
	Url  *string `json:"url,omitzero"`
}

func (v EventSubscribeEventProjectCreatedDataRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectCreatedData struct {
	ProjectId    string                                                  `json:"projectId"`
	Directory    *string                                                 `json:"directory,omitzero"`
	Repositories []EventSubscribeEventProjectCreatedDataRepositoriesItem `json:"repositories"`
}

func (v EventSubscribeEventProjectCreatedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectMovedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectMovedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectMovedDataRepositoriesItem struct {
	Path string  `json:"path"`
	Url  *string `json:"url,omitzero"`
}

func (v EventSubscribeEventProjectMovedDataRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventProjectRepositoriesChangedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectRepositoriesChangedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectRepositoriesChangedDataRepositoriesItem struct {
	Path string  `json:"path"`
	Url  *string `json:"url,omitzero"`
}

func (v EventSubscribeEventProjectRepositoriesChangedDataRepositoriesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectRepositoriesChangedData struct {
	ProjectId    string                                                              `json:"projectId"`
	Repositories []EventSubscribeEventProjectRepositoriesChangedDataRepositoriesItem `json:"repositories"`
}

func (v EventSubscribeEventProjectRepositoriesChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectArchivedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectArchivedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectArchivedData struct {
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventProjectArchivedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectUnarchivedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventProjectUnarchivedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventProjectUnarchivedData struct {
	ProjectId string `json:"projectId"`
}

func (v EventSubscribeEventProjectUnarchivedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionCreatedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionCreatedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionHandoffDoneDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionHandoffDoneDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionHandoffDoneDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionHandoffDoneDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionHandoffDoneDataActorVibest struct{}

func (v EventSubscribeEventSessionHandoffDoneDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EventSubscribeEventSessionHandoffDoneDataActor) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionHandoffDoneDataActor) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EventSubscribeEventSessionRenamedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionRenamedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionRenamedData struct {
	SessionId string `json:"sessionId"`
	Title     string `json:"title"`
}

func (v EventSubscribeEventSessionRenamedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionDirectoryChangedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionDirectoryChangedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionDirectoryChangedData struct {
	SessionId string `json:"sessionId"`
	Directory string `json:"directory"`
}

func (v EventSubscribeEventSessionDirectoryChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionArchivedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionArchivedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionArchivedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionArchivedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionArchivedDataActorVibest struct{}

func (v EventSubscribeEventSessionArchivedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EventSubscribeEventSessionArchivedDataActor) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionArchivedDataActor) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EventSubscribeEventSessionArchivedData struct {
	SessionId string                                       `json:"sessionId"`
	Actor     *EventSubscribeEventSessionArchivedDataActor `json:"actor,omitzero"`
}

func (v EventSubscribeEventSessionArchivedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionLinkedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionLinkedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionLinkedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionLinkedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionLinkedDataActorVibest struct{}

func (v EventSubscribeEventSessionLinkedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EventSubscribeEventSessionLinkedDataActor) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionLinkedDataActor) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EventSubscribeEventSessionUnlinkedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionUnlinkedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionUnlinkedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionUnlinkedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionUnlinkedDataActorVibest struct{}

func (v EventSubscribeEventSessionUnlinkedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EventSubscribeEventSessionUnlinkedDataActor) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionUnlinkedDataActor) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EventSubscribeEventSessionExecutionStartedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionStartedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionExecutionStartedData struct {
	SessionId   string `json:"sessionId"`
	ExecutionId int64  `json:"executionId"`
}

func (v EventSubscribeEventSessionExecutionStartedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionExecutionCompletedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionCompletedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionExecutionCompletedData struct {
	SessionId   string  `json:"sessionId"`
	ExecutionId int64   `json:"executionId"`
	Reply       *string `json:"reply,omitzero"`
}

func (v EventSubscribeEventSessionExecutionCompletedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionExecutionFailedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionFailedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionExecutionFailedDataFailure struct {
	Message string  `json:"message"`
	Kind    *string `json:"kind,omitzero"`
	ResetAt *Float  `json:"resetAt,omitzero"`
}

func (v EventSubscribeEventSessionExecutionFailedDataFailure) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionExecutionInterruptedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionInterruptedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionExecutionInterruptedDataActorPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionExecutionInterruptedDataActorPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionExecutionInterruptedDataActorVibest struct{}

func (v EventSubscribeEventSessionExecutionInterruptedDataActorVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EventSubscribeEventSessionExecutionInterruptedDataActor) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionExecutionInterruptedDataActor) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EventSubscribeEventSessionExecutionUnresolvedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionExecutionUnresolvedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionExecutionUnresolvedDataObservation string

const EventSubscribeEventSessionExecutionUnresolvedDataObservationLost EventSubscribeEventSessionExecutionUnresolvedDataObservation = "lost"
const EventSubscribeEventSessionExecutionUnresolvedDataObservationNotStarted EventSubscribeEventSessionExecutionUnresolvedDataObservation = "not_started"

func (v EventSubscribeEventSessionExecutionUnresolvedDataObservation) union() union {
	return union{variants: []string{"lost", "not_started"}}
}

func (v *EventSubscribeEventSessionExecutionUnresolvedDataObservation) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EventSubscribeEventSessionExecutionUnresolvedDataFailure struct {
	Message string  `json:"message"`
	Kind    *string `json:"kind,omitzero"`
	ResetAt *Float  `json:"resetAt,omitzero"`
}

func (v EventSubscribeEventSessionExecutionUnresolvedDataFailure) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionInboxEnqueuedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxEnqueuedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionInboxEnqueuedDataSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v EventSubscribeEventSessionInboxEnqueuedDataSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxEnqueuedDataSenderVibest struct{}

func (v EventSubscribeEventSessionInboxEnqueuedDataSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v EventSubscribeEventSessionInboxEnqueuedDataSender) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user"}}
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataSender) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EventSubscribeEventSessionInboxEnqueuedDataDelivery string

const EventSubscribeEventSessionInboxEnqueuedDataDeliverySteer EventSubscribeEventSessionInboxEnqueuedDataDelivery = "steer"
const EventSubscribeEventSessionInboxEnqueuedDataDeliveryQueue EventSubscribeEventSessionInboxEnqueuedDataDelivery = "queue"

func (v EventSubscribeEventSessionInboxEnqueuedDataDelivery) union() union {
	return union{variants: []string{"steer", "queue"}}
}

func (v *EventSubscribeEventSessionInboxEnqueuedDataDelivery) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type EventSubscribeEventSessionInboxDeliveryChangedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxDeliveryChangedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxDeliveryChangedDataDelivery string

const EventSubscribeEventSessionInboxDeliveryChangedDataDeliverySteer EventSubscribeEventSessionInboxDeliveryChangedDataDelivery = "steer"
const EventSubscribeEventSessionInboxDeliveryChangedDataDeliveryQueue EventSubscribeEventSessionInboxDeliveryChangedDataDelivery = "queue"

func (v EventSubscribeEventSessionInboxDeliveryChangedDataDelivery) union() union {
	return union{variants: []string{"steer", "queue"}}
}

func (v *EventSubscribeEventSessionInboxDeliveryChangedDataDelivery) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type EventSubscribeEventSessionInboxDeliveryChangedData struct {
	SessionId string                                                     `json:"sessionId"`
	MessageId int64                                                      `json:"messageId"`
	Delivery  EventSubscribeEventSessionInboxDeliveryChangedDataDelivery `json:"delivery"`
}

func (v EventSubscribeEventSessionInboxDeliveryChangedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxDeliveredDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxDeliveredDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxDeliveredData struct {
	SessionId            string `json:"sessionId"`
	MessageId            int64  `json:"messageId"`
	RecipientExecutionId int64  `json:"recipientExecutionId"`
}

func (v EventSubscribeEventSessionInboxDeliveredData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxFailedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxFailedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxFailedData struct {
	SessionId string `json:"sessionId"`
	MessageId int64  `json:"messageId"`
	Reason    string `json:"reason"`
}

func (v EventSubscribeEventSessionInboxFailedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxDroppedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventSessionInboxDroppedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionInboxDroppedData struct {
	SessionId string `json:"sessionId"`
	MessageId int64  `json:"messageId"`
	Reason    string `json:"reason"`
}

func (v EventSubscribeEventSessionInboxDroppedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventEnvironmentAddedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventEnvironmentAddedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventEnvironmentAddedData struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
	Name          string        `json:"name"`
}

func (v EventSubscribeEventEnvironmentAddedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventEnvironmentRemovedDurable struct {
	AggregateId string `json:"aggregateId"`
	Seq         int64  `json:"seq"`
	Version     int64  `json:"version"`
}

func (v EventSubscribeEventEnvironmentRemovedDurable) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventEnvironmentRemovedData struct {
	EnvironmentID EnvironmentID `json:"environmentId"`
}

func (v EventSubscribeEventEnvironmentRemovedData) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventProjectUpdated struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventProjectUpdatedData `json:"data"`
}

func (v EventSubscribeEventProjectUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionUpdated struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventSessionUpdatedData `json:"data"`
}

func (v EventSubscribeEventSessionUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionStatus struct {
	EventId       string                               `json:"eventId"`
	CreatedAt     int64                                `json:"createdAt"`
	EnvironmentID EnvironmentID                        `json:"environmentId"`
	Data          EventSubscribeEventSessionStatusData `json:"data"`
}

func (v EventSubscribeEventSessionStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionMessageUpdated struct {
	EventId       string                                       `json:"eventId"`
	CreatedAt     int64                                        `json:"createdAt"`
	EnvironmentID EnvironmentID                                `json:"environmentId"`
	Data          EventSubscribeEventSessionMessageUpdatedData `json:"data"`
}

func (v EventSubscribeEventSessionMessageUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionTextStarted struct {
	EventId       string                                    `json:"eventId"`
	CreatedAt     int64                                     `json:"createdAt"`
	EnvironmentID EnvironmentID                             `json:"environmentId"`
	Data          EventSubscribeEventSessionTextStartedData `json:"data"`
}

func (v EventSubscribeEventSessionTextStarted) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionTextDelta struct {
	EventId       string                                  `json:"eventId"`
	CreatedAt     int64                                   `json:"createdAt"`
	EnvironmentID EnvironmentID                           `json:"environmentId"`
	Data          EventSubscribeEventSessionTextDeltaData `json:"data"`
}

func (v EventSubscribeEventSessionTextDelta) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionTextEnded struct {
	EventId       string                                  `json:"eventId"`
	CreatedAt     int64                                   `json:"createdAt"`
	EnvironmentID EnvironmentID                           `json:"environmentId"`
	Data          EventSubscribeEventSessionTextEndedData `json:"data"`
}

func (v EventSubscribeEventSessionTextEnded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionReasoningStarted struct {
	EventId       string                                         `json:"eventId"`
	CreatedAt     int64                                          `json:"createdAt"`
	EnvironmentID EnvironmentID                                  `json:"environmentId"`
	Data          EventSubscribeEventSessionReasoningStartedData `json:"data"`
}

func (v EventSubscribeEventSessionReasoningStarted) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionReasoningEnded struct {
	EventId       string                                       `json:"eventId"`
	CreatedAt     int64                                        `json:"createdAt"`
	EnvironmentID EnvironmentID                                `json:"environmentId"`
	Data          EventSubscribeEventSessionReasoningEndedData `json:"data"`
}

func (v EventSubscribeEventSessionReasoningEnded) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionModelSelected struct {
	EventId       string                                      `json:"eventId"`
	CreatedAt     int64                                       `json:"createdAt"`
	EnvironmentID EnvironmentID                               `json:"environmentId"`
	Data          EventSubscribeEventSessionModelSelectedData `json:"data"`
}

func (v EventSubscribeEventSessionModelSelected) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventSessionUsageUpdated struct {
	EventId       string                                     `json:"eventId"`
	CreatedAt     int64                                      `json:"createdAt"`
	EnvironmentID EnvironmentID                              `json:"environmentId"`
	Data          EventSubscribeEventSessionUsageUpdatedData `json:"data"`
}

func (v EventSubscribeEventSessionUsageUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventPermissionAsked struct {
	EventId       string                                 `json:"eventId"`
	CreatedAt     int64                                  `json:"createdAt"`
	EnvironmentID EnvironmentID                          `json:"environmentId"`
	Data          EventSubscribeEventPermissionAskedData `json:"data"`
}

func (v EventSubscribeEventPermissionAsked) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventPermissionReplied struct {
	EventId       string                                   `json:"eventId"`
	CreatedAt     int64                                    `json:"createdAt"`
	EnvironmentID EnvironmentID                            `json:"environmentId"`
	Data          EventSubscribeEventPermissionRepliedData `json:"data"`
}

func (v EventSubscribeEventPermissionReplied) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventFormCreated struct {
	EventId       string                             `json:"eventId"`
	CreatedAt     int64                              `json:"createdAt"`
	EnvironmentID EnvironmentID                      `json:"environmentId"`
	Data          EventSubscribeEventFormCreatedData `json:"data"`
}

func (v EventSubscribeEventFormCreated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventFormReplied struct {
	EventId       string                             `json:"eventId"`
	CreatedAt     int64                              `json:"createdAt"`
	EnvironmentID EnvironmentID                      `json:"environmentId"`
	Data          EventSubscribeEventFormRepliedData `json:"data"`
}

func (v EventSubscribeEventFormReplied) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventFormCancelled struct {
	EventId       string                               `json:"eventId"`
	CreatedAt     int64                                `json:"createdAt"`
	EnvironmentID EnvironmentID                        `json:"environmentId"`
	Data          EventSubscribeEventFormCancelledData `json:"data"`
}

func (v EventSubscribeEventFormCancelled) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type EventSubscribeEventCommandUpdated struct {
	EventId       string                                `json:"eventId"`
	CreatedAt     int64                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                         `json:"environmentId"`
	Data          EventSubscribeEventCommandUpdatedData `json:"data"`
}

func (v EventSubscribeEventCommandUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventRuntimeStatus struct {
	EventId       string                               `json:"eventId"`
	CreatedAt     int64                                `json:"createdAt"`
	EnvironmentID EnvironmentID                        `json:"environmentId"`
	Data          EventSubscribeEventRuntimeStatusData `json:"data"`
}

func (v EventSubscribeEventRuntimeStatus) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventIssueUpdated struct {
	EventId       string                              `json:"eventId"`
	CreatedAt     int64                               `json:"createdAt"`
	EnvironmentID EnvironmentID                       `json:"environmentId"`
	Data          EventSubscribeEventIssueUpdatedData `json:"data"`
}

func (v EventSubscribeEventIssueUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventAutomationUpdated struct {
	EventId       string                                   `json:"eventId"`
	CreatedAt     int64                                    `json:"createdAt"`
	EnvironmentID EnvironmentID                            `json:"environmentId"`
	Data          EventSubscribeEventAutomationUpdatedData `json:"data"`
}

func (v EventSubscribeEventAutomationUpdated) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEventSessionInboxDeliveryChanged struct {
	EventId       string                                                `json:"eventId"`
	CreatedAt     int64                                                 `json:"createdAt"`
	EnvironmentID EnvironmentID                                         `json:"environmentId"`
	Durable       EventSubscribeEventSessionInboxDeliveryChangedDurable `json:"durable"`
	Data          EventSubscribeEventSessionInboxDeliveryChangedData    `json:"data"`
}

func (v EventSubscribeEventSessionInboxDeliveryChanged) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type EventSubscribeEvent struct {
	ServerConnected             *EventSubscribeEventServerConnected
	ProjectUpdated              *EventSubscribeEventProjectUpdated
	ProjectRemoved              *EventSubscribeEventProjectRemoved
	SessionUpdated              *EventSubscribeEventSessionUpdated
	SessionRemoved              *EventSubscribeEventSessionRemoved
	SessionStatus               *EventSubscribeEventSessionStatus
	SessionMessageUpdated       *EventSubscribeEventSessionMessageUpdated
	SessionTextStarted          *EventSubscribeEventSessionTextStarted
	SessionTextDelta            *EventSubscribeEventSessionTextDelta
	SessionTextEnded            *EventSubscribeEventSessionTextEnded
	SessionReasoningStarted     *EventSubscribeEventSessionReasoningStarted
	SessionReasoningEnded       *EventSubscribeEventSessionReasoningEnded
	SessionModelSelected        *EventSubscribeEventSessionModelSelected
	SessionUsageUpdated         *EventSubscribeEventSessionUsageUpdated
	PermissionAsked             *EventSubscribeEventPermissionAsked
	PermissionReplied           *EventSubscribeEventPermissionReplied
	FormCreated                 *EventSubscribeEventFormCreated
	FormReplied                 *EventSubscribeEventFormReplied
	FormCancelled               *EventSubscribeEventFormCancelled
	CommandUpdated              *EventSubscribeEventCommandUpdated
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
	SessionInboxDeliveryChanged *EventSubscribeEventSessionInboxDeliveryChanged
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
	case v.SessionMessageUpdated != nil:
		return marshalTagged("type", "session.message.updated", v.SessionMessageUpdated)
	case v.SessionTextStarted != nil:
		return marshalTagged("type", "session.text.started", v.SessionTextStarted)
	case v.SessionTextDelta != nil:
		return marshalTagged("type", "session.text.delta", v.SessionTextDelta)
	case v.SessionTextEnded != nil:
		return marshalTagged("type", "session.text.ended", v.SessionTextEnded)
	case v.SessionReasoningStarted != nil:
		return marshalTagged("type", "session.reasoning.started", v.SessionReasoningStarted)
	case v.SessionReasoningEnded != nil:
		return marshalTagged("type", "session.reasoning.ended", v.SessionReasoningEnded)
	case v.SessionModelSelected != nil:
		return marshalTagged("type", "session.model.selected", v.SessionModelSelected)
	case v.SessionUsageUpdated != nil:
		return marshalTagged("type", "session.usage.updated", v.SessionUsageUpdated)
	case v.PermissionAsked != nil:
		return marshalTagged("type", "permission.asked", v.PermissionAsked)
	case v.PermissionReplied != nil:
		return marshalTagged("type", "permission.replied", v.PermissionReplied)
	case v.FormCreated != nil:
		return marshalTagged("type", "form.created", v.FormCreated)
	case v.FormReplied != nil:
		return marshalTagged("type", "form.replied", v.FormReplied)
	case v.FormCancelled != nil:
		return marshalTagged("type", "form.cancelled", v.FormCancelled)
	case v.CommandUpdated != nil:
		return marshalTagged("type", "command.updated", v.CommandUpdated)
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
	case v.SessionInboxDeliveryChanged != nil:
		return marshalTagged("type", "session.inbox.delivery.changed", v.SessionInboxDeliveryChanged)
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

func (v EventSubscribeEvent) union() union {
	return union{tag: "type", variants: []string{"server.connected", "project.updated", "project.removed", "session.updated", "session.removed", "session.status", "session.message.updated", "session.text.started", "session.text.delta", "session.text.ended", "session.reasoning.started", "session.reasoning.ended", "session.model.selected", "session.usage.updated", "permission.asked", "permission.replied", "form.created", "form.replied", "form.cancelled", "command.updated", "environment.updated", "runtime.status", "harness.updated", "issue.updated", "attention.updated", "automation.updated", "automation.removed", "project.created", "project.moved", "project.repositories.changed", "project.archived", "project.unarchived", "session.created", "session.handoff.done", "session.renamed", "session.directory.changed", "session.archived", "session.linked", "session.unlinked", "session.execution.started", "session.execution.completed", "session.execution.failed", "session.execution.interrupted", "session.execution.unresolved", "session.inbox.enqueued", "session.inbox.delivery.changed", "session.inbox.delivered", "session.inbox.failed", "session.inbox.dropped", "environment.added", "environment.removed"}}
}

func (v *EventSubscribeEvent) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ExperimentalAgentOutdatedQueryCurrent string

const ExperimentalAgentOutdatedQueryCurrentTrue ExperimentalAgentOutdatedQueryCurrent = "true"
const ExperimentalAgentOutdatedQueryCurrentFalse ExperimentalAgentOutdatedQueryCurrent = "false"

func (v ExperimentalAgentOutdatedQueryCurrent) union() union {
	return union{variants: []string{"true", "false"}}
}

func (v *ExperimentalAgentOutdatedQueryCurrent) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ExperimentalAgentOutdatedQuery struct {
	Current *ExperimentalAgentOutdatedQueryCurrent `json:"current,omitzero"`
}

func (v ExperimentalAgentOutdatedQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ExperimentalCodemodeDeclarationsResponse = CodeModeDeclarationsResult

type ExperimentalCodemodeExecuteRequest = CodeModeExecuteBody

type ExperimentalCodemodeExecuteResponse = CodeModeExecutionResult

type ExperimentalCommandListQuery struct {
	SessionId string `json:"sessionId"`
}

func (v ExperimentalCommandListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalCommandListResponse = SessionCommandPage

type ExperimentalEnvironmentLoadResponseCpu struct {
	Count       Float  `json:"count"`
	Utilization *Float `json:"utilization" vibest:"nullable"`
}

func (v ExperimentalEnvironmentLoadResponseCpu) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalEnvironmentLoadResponseMemory struct {
	Total     Float `json:"total"`
	Available Float `json:"available"`
}

func (v ExperimentalEnvironmentLoadResponseMemory) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalEnvironmentLoadResponseExecutions struct {
	Working Float `json:"working"`
}

func (v ExperimentalEnvironmentLoadResponseExecutions) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ExperimentalSessionCommandRequest = SessionCommandInput

type ExperimentalSessionContextUsageResponse = SessionContextUsageAnswer

type ExperimentalSessionFormListResponse = SessionFormPage

type ExperimentalSessionFormCancelQuery struct {
	Message *string `json:"message,omitzero"`
}

func (v ExperimentalSessionFormCancelQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalSessionFormReplyRequest = SessionFormReply

type ExperimentalSessionInboxListResponse = SessionInboxPage

type ExperimentalSessionInboxUpdateRequest = SessionInboxUpdateInput

type ExperimentalSessionInboxCancelResponse = SessionInboxCancelledAnswer

type ExperimentalSessionLogQuery struct {
	After *string `json:"after,omitzero"`
	Limit *string `json:"limit,omitzero"`
}

func (v ExperimentalSessionLogQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalSessionLogResponse = SessionLog

type ExperimentalSessionMessageListQuery struct {
	Limit  *string `json:"limit,omitzero"`
	Cursor *string `json:"cursor,omitzero"`
}

func (v ExperimentalSessionMessageListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalSessionMessageListResponse = SessionMessagePage

type ExperimentalSessionMessageGetQuery struct {
	Part *string `json:"part,omitzero"`
}

func (v ExperimentalSessionMessageGetQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalSessionMessageGetResponse = SessionMessageAnswer

type ExperimentalSessionMessageResendRequest = SessionMessageEditInput

type ExperimentalSessionSwitchModelRequest = SessionSwitchModelInput

type ExperimentalSessionPermissionListResponse = SessionPermissionPage

type ExperimentalSessionPermissionReplyRequest = SessionPermissionReply

type ExperimentalUsageListResponse = UsagePage

type ExperimentalWorkflowListQuery struct {
	SessionId *string `json:"sessionId,omitzero"`
	Limit     *string `json:"limit,omitzero"`
	Cursor    *string `json:"cursor,omitzero"`
}

func (v ExperimentalWorkflowListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ExperimentalWorkflowListResponse = WorkflowRunPage

type ExperimentalWorkflowRunRequest = WorkflowRunInput

type ExperimentalWorkflowRunResponse = WorkflowRun

type ExperimentalWorkflowSubmitRequest = WorkflowSubmitInput

type ExperimentalWorkflowGetResponse = WorkflowRun

type ExperimentalWorkflowStopResponse = WorkflowRun

type FsDirectoryListQuery struct {
	Directory *string `json:"directory,omitzero"`
}

func (v FsDirectoryListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type FsDirectoryListResponse = DirectoryPage

type FsFindQueryType string

const FsFindQueryTypeFile FsFindQueryType = "file"
const FsFindQueryTypeDirectory FsFindQueryType = "directory"

func (v FsFindQueryType) union() union {
	return union{variants: []string{"file", "directory"}}
}

func (v *FsFindQueryType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type HarnessListResponse = HarnessPage

type HarnessGetResponse = HarnessInfo

type HarnessModelsQuery struct {
	Provider *string `json:"provider,omitzero"`
}

func (v HarnessModelsQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HarnessModelsResponse = HarnessModelPage

type HookGuardResponse = json.RawMessage

type HookLiveRequest = HookLiveInput

type HookLiveResponse = HookLive

type HookPromptResponse struct {
	ExecutionId Float `json:"executionId"`
}

func (v HookPromptResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type HookReadyRequest = HookReadyInput

type HookReadyResponse = HookReady

type HookRequestResponse = json.RawMessage

type HookStateRequest = HookState

type InboxTakeRequest struct {
	Turn *bool   `json:"turn,omitzero"`
	Wake *string `json:"wake,omitzero"`
}

func (v InboxTakeRequest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type InboxTakeResponseDetailItemSenderPlugin struct {
	Plugin string `json:"plugin"`
}

func (v InboxTakeResponseDetailItemSenderPlugin) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxTakeResponseDetailItemSenderVibest struct{}

func (v InboxTakeResponseDetailItemSenderVibest) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type InboxTakeResponseDetailItemSenderUnresolved struct {
	SessionId       string  `json:"sessionId"`
	EnvironmentName *string `json:"environmentName,omitzero"`
	Agent           *string `json:"agent,omitzero"`
	Title           *string `json:"title,omitzero"`
}

func (v InboxTakeResponseDetailItemSenderUnresolved) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v InboxTakeResponseDetailItemSender) union() union {
	return union{tag: "type", variants: []string{"session", "plugin", "vibest", "user", "unresolved"}}
}

func (v *InboxTakeResponseDetailItemSender) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type InboxTakeResponseDetailItem struct {
	Sender  InboxTakeResponseDetailItemSender `json:"sender"`
	Text    string                            `json:"text"`
	Written *bool                             `json:"written,omitzero"`
}

func (v InboxTakeResponseDetailItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxTakeResponseCommand struct {
	Name string `json:"name"`
	Text string `json:"text"`
}

func (v InboxTakeResponseCommand) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxTakeResponse struct {
	MessageIds []Float                       `json:"messageIds"`
	Content    string                        `json:"content"`
	Detail     []InboxTakeResponseDetailItem `json:"detail"`
	Command    *InboxTakeResponseCommand     `json:"command,omitzero"`
}

func (v InboxTakeResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type InboxWaitResponse struct {
	Ready                bool              `json:"ready"`
	InterruptExecutionId *Float            `json:"interruptExecutionId,omitzero"`
	SwitchModel          *InboxSwitchModel `json:"switchModel,omitzero"`
	Rewind               *InboxRewind      `json:"rewind,omitzero"`
}

func (v InboxWaitResponse) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type McpToolsResponse = McpToolPage

type McpSearchQuery struct {
	Query string `json:"query"`
}

func (v McpSearchQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type McpSearchResponse = McpToolPage

type PluginListResponse = PluginPage

type ProjectListQueryArchived string

const ProjectListQueryArchivedTrue ProjectListQueryArchived = "true"
const ProjectListQueryArchivedFalse ProjectListQueryArchived = "false"

func (v ProjectListQueryArchived) union() union {
	return union{variants: []string{"true", "false"}}
}

func (v *ProjectListQueryArchived) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ProjectListQuery struct {
	Archived *ProjectListQueryArchived `json:"archived,omitzero"`
	Limit    *string                   `json:"limit,omitzero"`
	Cursor   *string                   `json:"cursor,omitzero"`
}

func (v ProjectListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type ProjectCloneEventProjectId struct {
	ProjectId string `json:"projectId"`
	Directory string `json:"directory"`
}

func (v ProjectCloneEventProjectId) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v ProjectCloneEvent) union() union {
	return union{}
}

func (v *ProjectCloneEvent) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ProjectCurrentResponse = ProjectFolder

type ProjectSearchQueryKind string

const ProjectSearchQueryKindMemory ProjectSearchQueryKind = "memory"
const ProjectSearchQueryKindArtifacts ProjectSearchQueryKind = "artifacts"

func (v ProjectSearchQueryKind) union() union {
	return union{variants: []string{"memory", "artifacts"}}
}

func (v *ProjectSearchQueryKind) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type ProjectSearchQuery struct {
	Query string                  `json:"query"`
	Kind  *ProjectSearchQueryKind `json:"kind,omitzero"`
}

func (v ProjectSearchQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectSearchResponse = ProjectSearchPage

type ProjectLocateQuery struct {
	Directory string `json:"directory"`
}

func (v ProjectLocateQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type ProjectLocateResponse = ProjectInfo

type ProjectAddRequest = ProjectAddInput

type ProjectAddResponse = ProjectInfo

type ProjectMoveRequest = ProjectMoveInput

type ProjectMoveResponse = ProjectMoved

type ProjectSuggestionListResponse = ProjectSuggestionPage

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

func (v RemoteOutboxEventType) union() union {
	return union{variants: []string{"send", "notice"}}
}

func (v *RemoteOutboxEventType) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

func (v SessionListQueryStopped) union() union {
	return union{variants: []string{"true", "false"}}
}

func (v *SessionListQueryStopped) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionListQueryArchived string

const SessionListQueryArchivedTrue SessionListQueryArchived = "true"
const SessionListQueryArchivedFalse SessionListQueryArchived = "false"

func (v SessionListQueryArchived) union() union {
	return union{variants: []string{"true", "false"}}
}

func (v *SessionListQueryArchived) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionListQueryAllProjects string

const SessionListQueryAllProjectsTrue SessionListQueryAllProjects = "true"
const SessionListQueryAllProjectsFalse SessionListQueryAllProjects = "false"

func (v SessionListQueryAllProjects) union() union {
	return union{variants: []string{"true", "false"}}
}

func (v *SessionListQueryAllProjects) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionListQuery struct {
	Stopped     *SessionListQueryStopped     `json:"stopped,omitzero"`
	Archived    *SessionListQueryArchived    `json:"archived,omitzero"`
	AllProjects *SessionListQueryAllProjects `json:"allProjects,omitzero"`
	Limit       *string                      `json:"limit,omitzero"`
	Cursor      *string                      `json:"cursor,omitzero"`
}

func (v SessionListQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

func (v SessionArchiveResponseProcesses) union() union {
	return union{variants: []string{"exited", "alive", "unknown"}}
}

func (v *SessionArchiveResponseProcesses) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionArchiveResponsePane string

const SessionArchiveResponsePaneClosed SessionArchiveResponsePane = "closed"
const SessionArchiveResponsePaneKept SessionArchiveResponsePane = "kept"
const SessionArchiveResponsePaneNone SessionArchiveResponsePane = "none"

func (v SessionArchiveResponsePane) union() union {
	return union{variants: []string{"closed", "kept", "none"}}
}

func (v *SessionArchiveResponsePane) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionArchiveResponseWorkspace string

const SessionArchiveResponseWorkspaceClosed SessionArchiveResponseWorkspace = "closed"
const SessionArchiveResponseWorkspaceKept SessionArchiveResponseWorkspace = "kept"
const SessionArchiveResponseWorkspaceNone SessionArchiveResponseWorkspace = "none"

func (v SessionArchiveResponseWorkspace) union() union {
	return union{variants: []string{"closed", "kept", "none"}}
}

func (v *SessionArchiveResponseWorkspace) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionArchiveResponseWorktree string

const SessionArchiveResponseWorktreeRemoved SessionArchiveResponseWorktree = "removed"
const SessionArchiveResponseWorktreeKept SessionArchiveResponseWorktree = "kept"
const SessionArchiveResponseWorktreeGone SessionArchiveResponseWorktree = "gone"

func (v SessionArchiveResponseWorktree) union() union {
	return union{variants: []string{"removed", "kept", "gone"}}
}

func (v *SessionArchiveResponseWorktree) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type SessionArchiveResponseBranchesItem struct {
	Repository string `json:"repository"`
	Branch     string `json:"branch"`
}

func (v SessionArchiveResponseBranchesItem) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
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

type VcsGetResponse = VcsInfo

type VcsBaseQuery struct {
	LocationSession *string `json:"location[session],omitzero"`
	LocationProject *string `json:"location[project],omitzero"`
	LocationFolder  *string `json:"location[folder],omitzero"`
}

func (v VcsBaseQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsBaseResponse = VcsBaseAnswer

type VcsDiffQueryMode string

const VcsDiffQueryModeWorking VcsDiffQueryMode = "working"
const VcsDiffQueryModeBranch VcsDiffQueryMode = "branch"
const VcsDiffQueryModeCommitted VcsDiffQueryMode = "committed"

func (v VcsDiffQueryMode) union() union {
	return union{variants: []string{"working", "branch", "committed"}}
}

func (v *VcsDiffQueryMode) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
}

type VcsDiffQueryUntracked string

const VcsDiffQueryUntrackedFiles VcsDiffQueryUntracked = "files"
const VcsDiffQueryUntrackedFolders VcsDiffQueryUntracked = "folders"

func (v VcsDiffQueryUntracked) union() union {
	return union{variants: []string{"files", "folders"}}
}

func (v *VcsDiffQueryUntracked) UnmarshalJSON(data []byte) error {
	return Decode(data, v)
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

type VcsDiffResponse = VcsDiffPage

type VcsStatusQuery struct {
	LocationSession *string `json:"location[session],omitzero"`
	LocationProject *string `json:"location[project],omitzero"`
	LocationFolder  *string `json:"location[folder],omitzero"`
}

func (v VcsStatusQuery) MarshalJSON() ([]byte, error) {
	return marshalStruct(v)
}

type VcsStatusResponse = VcsStatusPage

type WebOpenRequest = WebOpenInput

type WebOpenResponse = WebOpened

type WorktreeListResponse = WorktreePage
