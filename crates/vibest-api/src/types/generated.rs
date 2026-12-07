#![allow(clippy::large_enum_variant)]

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub mod headers {
    pub const PROTOCOL: &str = "vibest-protocol";
    pub const TOKEN: &str = "vibest-token";
    pub const CALLER: &str = "vibest-caller";
    pub const SESSION_ID: &str = "vibest-session-id";
    pub const REPOSITORY: &str = "vibest-repository";
    pub const PROJECT_ID: &str = "vibest-project-id";
    pub const HARNESS_SESSION_ID: &str = "vibest-harness-session-id";
    pub const HARNESS: &str = "vibest-harness";
    pub const CWD: &str = "vibest-cwd";
    pub const RUNTIME: &str = "vibest-runtime";
    pub const PLUGIN_VERSION: &str = "vibest-plugin-version";
    pub const PROCESS: &str = "vibest-process";
    pub const REMOTE: &str = "vibest-remote";
    pub const REMOTE_PROJECT: &str = "vibest-remote-project";
    pub const REMOTE_BY: &str = "vibest-remote-by";
    pub const REMOTE_BY_USER: &str = "user";
}

pub mod capabilities {
    pub const AGENTS: &str = "agents";
    pub const AUTOMATION: &str = "automation";
    pub const CODEMODE: &str = "codemode";
    pub const EVENTS: &str = "events";
    pub const HARNESS_SETUP: &str = "harnessSetup";
    pub const HEAP_DUMP: &str = "heapDump";
    pub const HTTP: &str = "http";
    pub const LOAD: &str = "load";
    pub const MCP: &str = "mcp";
    pub const PROJECT_CLONE: &str = "projectClone";
    pub const PROJECTS: &str = "projects";
    pub const REMOTE_WATCH: &str = "remoteWatch";
    pub const REQUESTS: &str = "requests";
    pub const STOP: &str = "stop";
    pub const WATCH: &str = "watch";
    pub const WORKTREES: &str = "worktrees";
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HttpMethod {
    Get,
    Post,
    Put,
    Patch,
    Delete,
}

impl HttpMethod {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Put => "PUT",
            Self::Patch => "PATCH",
            Self::Delete => "DELETE",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Endpoint {
    pub id: &'static str,
    pub method: HttpMethod,
    pub path: &'static str,
    pub sse: bool,
}

pub mod endpoints {
    use super::{Endpoint, HttpMethod};

    pub const AGENT_LIST: Endpoint = Endpoint {
        id: "agent.list",
        method: HttpMethod::Get,
        path: "/api/agent",
        sse: false,
    };
    pub const AGENT_OUTDATED: Endpoint = Endpoint {
        id: "agent.outdated",
        method: HttpMethod::Get,
        path: "/api/agent/outdated",
        sse: false,
    };
    pub const AGENT_RESTART: Endpoint = Endpoint {
        id: "agent.restart",
        method: HttpMethod::Post,
        path: "/api/agent/restart",
        sse: false,
    };
    pub const ATTENTION_LIST: Endpoint = Endpoint {
        id: "attention.list",
        method: HttpMethod::Get,
        path: "/api/attention",
        sse: false,
    };
    pub const ATTENTION_OPEN: Endpoint = Endpoint {
        id: "attention.open",
        method: HttpMethod::Post,
        path: "/api/attention",
        sse: false,
    };
    pub const ATTENTION_RESOLVE: Endpoint = Endpoint {
        id: "attention.resolve",
        method: HttpMethod::Post,
        path: "/api/attention/resolve",
        sse: false,
    };
    pub const ATTENTION_REPLY: Endpoint = Endpoint {
        id: "attention.reply",
        method: HttpMethod::Post,
        path: "/api/attention/{ref}/reply",
        sse: false,
    };
    pub const AUTOMATION_LIST: Endpoint = Endpoint {
        id: "automation.list",
        method: HttpMethod::Get,
        path: "/api/automation",
        sse: false,
    };
    pub const AUTOMATION_CREATE: Endpoint = Endpoint {
        id: "automation.create",
        method: HttpMethod::Post,
        path: "/api/automation",
        sse: false,
    };
    pub const AUTOMATION_TICK: Endpoint = Endpoint {
        id: "automation.tick",
        method: HttpMethod::Post,
        path: "/api/automation/tick",
        sse: false,
    };
    pub const AUTOMATION_GET: Endpoint = Endpoint {
        id: "automation.get",
        method: HttpMethod::Get,
        path: "/api/automation/{id}",
        sse: false,
    };
    pub const AUTOMATION_UPDATE: Endpoint = Endpoint {
        id: "automation.update",
        method: HttpMethod::Patch,
        path: "/api/automation/{id}",
        sse: false,
    };
    pub const AUTOMATION_REMOVE: Endpoint = Endpoint {
        id: "automation.remove",
        method: HttpMethod::Delete,
        path: "/api/automation/{id}",
        sse: false,
    };
    pub const AUTOMATION_PAUSE: Endpoint = Endpoint {
        id: "automation.pause",
        method: HttpMethod::Post,
        path: "/api/automation/{id}/pause",
        sse: false,
    };
    pub const AUTOMATION_RESUME: Endpoint = Endpoint {
        id: "automation.resume",
        method: HttpMethod::Post,
        path: "/api/automation/{id}/resume",
        sse: false,
    };
    pub const AUTOMATION_RUN_NOW: Endpoint = Endpoint {
        id: "automation.runNow",
        method: HttpMethod::Post,
        path: "/api/automation/{id}/run-now",
        sse: false,
    };
    pub const CODEMODE_DECLARATIONS: Endpoint = Endpoint {
        id: "codemode.declarations",
        method: HttpMethod::Get,
        path: "/api/codemode/declarations",
        sse: false,
    };
    pub const CODEMODE_EXECUTE: Endpoint = Endpoint {
        id: "codemode.execute",
        method: HttpMethod::Post,
        path: "/api/codemode/execute",
        sse: false,
    };
    pub const CREDENTIAL_LIST: Endpoint = Endpoint {
        id: "credential.list",
        method: HttpMethod::Get,
        path: "/api/credential",
        sse: false,
    };
    pub const CREDENTIAL_REMOVE: Endpoint = Endpoint {
        id: "credential.remove",
        method: HttpMethod::Delete,
        path: "/api/credential/{credentialID}",
        sse: false,
    };
    pub const CREDENTIAL_ACTIVATE: Endpoint = Endpoint {
        id: "credential.activate",
        method: HttpMethod::Post,
        path: "/api/credential/{credentialID}/activate",
        sse: false,
    };
    pub const DAEMON_PING: Endpoint = Endpoint {
        id: "daemon.ping",
        method: HttpMethod::Get,
        path: "/api/daemon/ping",
        sse: false,
    };
    pub const DAEMON_STOP: Endpoint = Endpoint {
        id: "daemon.stop",
        method: HttpMethod::Post,
        path: "/api/daemon/stop",
        sse: false,
    };
    pub const DEBUG_HEAP_DUMP: Endpoint = Endpoint {
        id: "debug.heapDump",
        method: HttpMethod::Post,
        path: "/api/debug/heap-dump",
        sse: false,
    };
    pub const EVENT_SUBSCRIBE: Endpoint = Endpoint {
        id: "event.subscribe",
        method: HttpMethod::Get,
        path: "/api/event",
        sse: true,
    };
    pub const EXPERIMENTAL_GENERATE_DECISIONS: Endpoint = Endpoint {
        id: "experimental.generate.decisions",
        method: HttpMethod::Post,
        path: "/api/experimental/generate/decisions",
        sse: false,
    };
    pub const HARNESS_LIST: Endpoint = Endpoint {
        id: "harness.list",
        method: HttpMethod::Get,
        path: "/api/harness",
        sse: false,
    };
    pub const HARNESS_SETUP: Endpoint = Endpoint {
        id: "harness.setup",
        method: HttpMethod::Get,
        path: "/api/harness/setup",
        sse: false,
    };
    pub const HARNESS_INSTALL: Endpoint = Endpoint {
        id: "harness.install",
        method: HttpMethod::Post,
        path: "/api/harness/setup",
        sse: false,
    };
    pub const HARNESS_GET: Endpoint = Endpoint {
        id: "harness.get",
        method: HttpMethod::Get,
        path: "/api/harness/{harnessID}",
        sse: false,
    };
    pub const HARNESS_MODELS: Endpoint = Endpoint {
        id: "harness.models",
        method: HttpMethod::Get,
        path: "/api/harness/{harnessID}/model",
        sse: false,
    };
    pub const HOOK_READY: Endpoint = Endpoint {
        id: "hook.ready",
        method: HttpMethod::Post,
        path: "/api/hook/ready",
        sse: false,
    };
    pub const HOOK_EXECUTION_END: Endpoint = Endpoint {
        id: "hook.executionEnd",
        method: HttpMethod::Post,
        path: "/api/hook/{harness}/execution-end",
        sse: false,
    };
    pub const HOOK_GUARD: Endpoint = Endpoint {
        id: "hook.guard",
        method: HttpMethod::Post,
        path: "/api/hook/{harness}/guard",
        sse: false,
    };
    pub const HOOK_PROMPT: Endpoint = Endpoint {
        id: "hook.prompt",
        method: HttpMethod::Post,
        path: "/api/hook/{harness}/prompt",
        sse: false,
    };
    pub const INBOX_SUBSCRIBE: Endpoint = Endpoint {
        id: "inbox.subscribe",
        method: HttpMethod::Get,
        path: "/api/inbox/subscribe",
        sse: true,
    };
    pub const INBOX_TAKE: Endpoint = Endpoint {
        id: "inbox.take",
        method: HttpMethod::Post,
        path: "/api/inbox/take",
        sse: false,
    };
    pub const INBOX_WAIT: Endpoint = Endpoint {
        id: "inbox.wait",
        method: HttpMethod::Post,
        path: "/api/inbox/wait",
        sse: false,
    };
    pub const INTEGRATION_LIST: Endpoint = Endpoint {
        id: "integration.list",
        method: HttpMethod::Get,
        path: "/api/integration",
        sse: false,
    };
    pub const INTEGRATION_CONNECT_KEY: Endpoint = Endpoint {
        id: "integration.connectKey",
        method: HttpMethod::Post,
        path: "/api/integration/{integrationID}/connect/key",
        sse: false,
    };
    pub const INTEGRATION_OAUTH_CONNECT: Endpoint = Endpoint {
        id: "integration.oauthConnect",
        method: HttpMethod::Post,
        path: "/api/integration/{integrationID}/connect/oauth",
        sse: false,
    };
    pub const INTEGRATION_OAUTH_STATUS: Endpoint = Endpoint {
        id: "integration.oauthStatus",
        method: HttpMethod::Get,
        path: "/api/integration/{integrationID}/connect/oauth/{attemptID}",
        sse: false,
    };
    pub const INTEGRATION_OAUTH_CANCEL: Endpoint = Endpoint {
        id: "integration.oauthCancel",
        method: HttpMethod::Delete,
        path: "/api/integration/{integrationID}/connect/oauth/{attemptID}",
        sse: false,
    };
    pub const INTEGRATION_OAUTH_COMPLETE: Endpoint = Endpoint {
        id: "integration.oauthComplete",
        method: HttpMethod::Post,
        path: "/api/integration/{integrationID}/connect/oauth/{attemptID}/complete",
        sse: false,
    };
    pub const ISSUE_LIST: Endpoint = Endpoint {
        id: "issue.list",
        method: HttpMethod::Get,
        path: "/api/issue",
        sse: false,
    };
    pub const ISSUE_CREATE: Endpoint = Endpoint {
        id: "issue.create",
        method: HttpMethod::Post,
        path: "/api/issue",
        sse: false,
    };
    pub const ISSUE_GET: Endpoint = Endpoint {
        id: "issue.get",
        method: HttpMethod::Get,
        path: "/api/issue/{ref}",
        sse: false,
    };
    pub const ISSUE_UPDATE: Endpoint = Endpoint {
        id: "issue.update",
        method: HttpMethod::Patch,
        path: "/api/issue/{ref}",
        sse: false,
    };
    pub const MACHINE_LIST: Endpoint = Endpoint {
        id: "machine.list",
        method: HttpMethod::Get,
        path: "/api/machine",
        sse: false,
    };
    pub const MACHINE_ADD: Endpoint = Endpoint {
        id: "machine.add",
        method: HttpMethod::Post,
        path: "/api/machine",
        sse: false,
    };
    pub const MACHINE_LOAD: Endpoint = Endpoint {
        id: "machine.load",
        method: HttpMethod::Get,
        path: "/api/machine/load",
        sse: false,
    };
    pub const MACHINE_REMOVE: Endpoint = Endpoint {
        id: "machine.remove",
        method: HttpMethod::Delete,
        path: "/api/machine/{name}",
        sse: false,
    };
    pub const MCP_LIST: Endpoint = Endpoint {
        id: "mcp.list",
        method: HttpMethod::Get,
        path: "/api/mcp",
        sse: false,
    };
    pub const MCP_SEARCH: Endpoint = Endpoint {
        id: "mcp.search",
        method: HttpMethod::Get,
        path: "/api/mcp/search",
        sse: false,
    };
    pub const MCP_TOOLS: Endpoint = Endpoint {
        id: "mcp.tools",
        method: HttpMethod::Get,
        path: "/api/mcp/tools",
        sse: false,
    };
    pub const MCP_ADD: Endpoint = Endpoint {
        id: "mcp.add",
        method: HttpMethod::Put,
        path: "/api/mcp/{server}",
        sse: false,
    };
    pub const MCP_REMOVE: Endpoint = Endpoint {
        id: "mcp.remove",
        method: HttpMethod::Delete,
        path: "/api/mcp/{server}",
        sse: false,
    };
    pub const MCP_CONNECT: Endpoint = Endpoint {
        id: "mcp.connect",
        method: HttpMethod::Post,
        path: "/api/mcp/{server}/connect",
        sse: false,
    };
    pub const MCP_DISCONNECT: Endpoint = Endpoint {
        id: "mcp.disconnect",
        method: HttpMethod::Post,
        path: "/api/mcp/{server}/disconnect",
        sse: false,
    };
    pub const MCP_EVENTS: Endpoint = Endpoint {
        id: "mcp.events",
        method: HttpMethod::Get,
        path: "/api/mcp/{server}/events",
        sse: false,
    };
    pub const MCP_READ: Endpoint = Endpoint {
        id: "mcp.read",
        method: HttpMethod::Post,
        path: "/api/mcp/{server}/resources/read",
        sse: false,
    };
    pub const MCP_SKILLS: Endpoint = Endpoint {
        id: "mcp.skills",
        method: HttpMethod::Get,
        path: "/api/mcp/{server}/skills",
        sse: false,
    };
    pub const MCP_DESCRIBE: Endpoint = Endpoint {
        id: "mcp.describe",
        method: HttpMethod::Get,
        path: "/api/mcp/{server}/tools/{tool}",
        sse: false,
    };
    pub const MCP_CALL: Endpoint = Endpoint {
        id: "mcp.call",
        method: HttpMethod::Post,
        path: "/api/mcp/{server}/tools/{tool}/call",
        sse: false,
    };
    pub const PLUGIN_LIST: Endpoint = Endpoint {
        id: "plugin.list",
        method: HttpMethod::Get,
        path: "/api/plugin",
        sse: false,
    };
    pub const PROJECT_ARCHIVE: Endpoint = Endpoint {
        id: "project.archive",
        method: HttpMethod::Post,
        path: "/api/project/archive",
        sse: false,
    };
    pub const PROJECT_CLONE: Endpoint = Endpoint {
        id: "project.clone",
        method: HttpMethod::Post,
        path: "/api/project/clone",
        sse: true,
    };
    pub const PROJECT_CREATE: Endpoint = Endpoint {
        id: "project.create",
        method: HttpMethod::Post,
        path: "/api/project/create",
        sse: false,
    };
    pub const PROJECT_INFO: Endpoint = Endpoint {
        id: "project.info",
        method: HttpMethod::Get,
        path: "/api/project/info",
        sse: false,
    };
    pub const PROJECT_LIST: Endpoint = Endpoint {
        id: "project.list",
        method: HttpMethod::Get,
        path: "/api/project/list",
        sse: false,
    };
    pub const PROJECT_MOVE: Endpoint = Endpoint {
        id: "project.move",
        method: HttpMethod::Post,
        path: "/api/project/move",
        sse: false,
    };
    pub const PROJECT_OPEN: Endpoint = Endpoint {
        id: "project.open",
        method: HttpMethod::Post,
        path: "/api/project/open",
        sse: false,
    };
    pub const PROJECT_SEARCH: Endpoint = Endpoint {
        id: "project.search",
        method: HttpMethod::Get,
        path: "/api/project/search",
        sse: false,
    };
    pub const REMOTE_ACK: Endpoint = Endpoint {
        id: "remote.ack",
        method: HttpMethod::Post,
        path: "/api/remote/ack",
        sse: false,
    };
    pub const REMOTE_HELLO: Endpoint = Endpoint {
        id: "remote.hello",
        method: HttpMethod::Post,
        path: "/api/remote/hello",
        sse: false,
    };
    pub const REMOTE_LINK: Endpoint = Endpoint {
        id: "remote.link",
        method: HttpMethod::Post,
        path: "/api/remote/link",
        sse: false,
    };
    pub const REMOTE_OUTBOX: Endpoint = Endpoint {
        id: "remote.outbox",
        method: HttpMethod::Get,
        path: "/api/remote/outbox",
        sse: true,
    };
    pub const REMOTE_SESSION_RECONCILE: Endpoint = Endpoint {
        id: "remote.sessionReconcile",
        method: HttpMethod::Post,
        path: "/api/remote/session/reconcile",
        sse: false,
    };
    pub const REMOTE_SESSION_SYNC: Endpoint = Endpoint {
        id: "remote.sessionSync",
        method: HttpMethod::Post,
        path: "/api/remote/session/sync",
        sse: false,
    };
    pub const REMOTE_UNLINK: Endpoint = Endpoint {
        id: "remote.unlink",
        method: HttpMethod::Post,
        path: "/api/remote/unlink",
        sse: false,
    };
    pub const RUNTIME_DOCTOR: Endpoint = Endpoint {
        id: "runtime.doctor",
        method: HttpMethod::Post,
        path: "/api/runtime/doctor",
        sse: false,
    };
    pub const SECRET_LIST: Endpoint = Endpoint {
        id: "secret.list",
        method: HttpMethod::Get,
        path: "/api/secret",
        sse: false,
    };
    pub const SECRET_READ: Endpoint = Endpoint {
        id: "secret.read",
        method: HttpMethod::Post,
        path: "/api/secret/read",
        sse: false,
    };
    pub const SECRET_WRITE: Endpoint = Endpoint {
        id: "secret.write",
        method: HttpMethod::Post,
        path: "/api/secret/write",
        sse: false,
    };
    pub const SECRET_SET: Endpoint = Endpoint {
        id: "secret.set",
        method: HttpMethod::Put,
        path: "/api/secret/{name}",
        sse: false,
    };
    pub const SECRET_REMOVE: Endpoint = Endpoint {
        id: "secret.remove",
        method: HttpMethod::Delete,
        path: "/api/secret/{name}",
        sse: false,
    };
    pub const SECRET_REVEAL: Endpoint = Endpoint {
        id: "secret.reveal",
        method: HttpMethod::Get,
        path: "/api/secret/{name}/value",
        sse: false,
    };
    pub const SERVER_CONCURRENCY: Endpoint = Endpoint {
        id: "server.concurrency",
        method: HttpMethod::Get,
        path: "/api/server/concurrency",
        sse: false,
    };
    pub const SERVER_REQUESTS: Endpoint = Endpoint {
        id: "server.requests",
        method: HttpMethod::Get,
        path: "/api/server/requests",
        sse: false,
    };
    pub const SESSION_LIST: Endpoint = Endpoint {
        id: "session.list",
        method: HttpMethod::Get,
        path: "/api/session",
        sse: false,
    };
    pub const SESSION_ATTACH: Endpoint = Endpoint {
        id: "session.attach",
        method: HttpMethod::Post,
        path: "/api/session/attach",
        sse: false,
    };
    pub const SESSION_CLAIM: Endpoint = Endpoint {
        id: "session.claim",
        method: HttpMethod::Post,
        path: "/api/session/claim",
        sse: false,
    };
    pub const SESSION_LAUNCH: Endpoint = Endpoint {
        id: "session.launch",
        method: HttpMethod::Post,
        path: "/api/session/launch",
        sse: false,
    };
    pub const SESSION_LINK: Endpoint = Endpoint {
        id: "session.link",
        method: HttpMethod::Post,
        path: "/api/session/link",
        sse: false,
    };
    pub const SESSION_RUN: Endpoint = Endpoint {
        id: "session.run",
        method: HttpMethod::Post,
        path: "/api/session/run",
        sse: false,
    };
    pub const SESSION_UNLINK: Endpoint = Endpoint {
        id: "session.unlink",
        method: HttpMethod::Post,
        path: "/api/session/unlink",
        sse: false,
    };
    pub const SESSION_GET: Endpoint = Endpoint {
        id: "session.get",
        method: HttpMethod::Get,
        path: "/api/session/{id}",
        sse: false,
    };
    pub const SESSION_ARCHIVE: Endpoint = Endpoint {
        id: "session.archive",
        method: HttpMethod::Post,
        path: "/api/session/{id}/archive",
        sse: false,
    };
    pub const SESSION_HANDOFF: Endpoint = Endpoint {
        id: "session.handoff",
        method: HttpMethod::Post,
        path: "/api/session/{id}/handoff",
        sse: false,
    };
    pub const SESSION_INTERRUPT: Endpoint = Endpoint {
        id: "session.interrupt",
        method: HttpMethod::Post,
        path: "/api/session/{id}/interrupt",
        sse: false,
    };
    pub const SESSION_PEEK: Endpoint = Endpoint {
        id: "session.peek",
        method: HttpMethod::Get,
        path: "/api/session/{id}/peek",
        sse: false,
    };
    pub const SESSION_SEEN: Endpoint = Endpoint {
        id: "session.seen",
        method: HttpMethod::Post,
        path: "/api/session/{id}/seen",
        sse: false,
    };
    pub const SESSION_SEND: Endpoint = Endpoint {
        id: "session.send",
        method: HttpMethod::Post,
        path: "/api/session/{id}/send",
        sse: false,
    };
    pub const SESSION_STOP: Endpoint = Endpoint {
        id: "session.stop",
        method: HttpMethod::Post,
        path: "/api/session/{id}/stop",
        sse: false,
    };
    pub const SUBSCRIPTION_LIST: Endpoint = Endpoint {
        id: "subscription.list",
        method: HttpMethod::Get,
        path: "/api/subscription",
        sse: false,
    };
    pub const WATCH_SUBSCRIBE: Endpoint = Endpoint {
        id: "watch.subscribe",
        method: HttpMethod::Get,
        path: "/api/watch",
        sse: true,
    };
    pub const WORKTREE_LIST: Endpoint = Endpoint {
        id: "worktree.list",
        method: HttpMethod::Get,
        path: "/api/worktree",
        sse: false,
    };

    pub const ALL: &[Endpoint] = &[
        AGENT_LIST,
        AGENT_OUTDATED,
        AGENT_RESTART,
        ATTENTION_LIST,
        ATTENTION_OPEN,
        ATTENTION_RESOLVE,
        ATTENTION_REPLY,
        AUTOMATION_LIST,
        AUTOMATION_CREATE,
        AUTOMATION_TICK,
        AUTOMATION_GET,
        AUTOMATION_UPDATE,
        AUTOMATION_REMOVE,
        AUTOMATION_PAUSE,
        AUTOMATION_RESUME,
        AUTOMATION_RUN_NOW,
        CODEMODE_DECLARATIONS,
        CODEMODE_EXECUTE,
        CREDENTIAL_LIST,
        CREDENTIAL_REMOVE,
        CREDENTIAL_ACTIVATE,
        DAEMON_PING,
        DAEMON_STOP,
        DEBUG_HEAP_DUMP,
        EVENT_SUBSCRIBE,
        EXPERIMENTAL_GENERATE_DECISIONS,
        HARNESS_LIST,
        HARNESS_SETUP,
        HARNESS_INSTALL,
        HARNESS_GET,
        HARNESS_MODELS,
        HOOK_READY,
        HOOK_EXECUTION_END,
        HOOK_GUARD,
        HOOK_PROMPT,
        INBOX_SUBSCRIBE,
        INBOX_TAKE,
        INBOX_WAIT,
        INTEGRATION_LIST,
        INTEGRATION_CONNECT_KEY,
        INTEGRATION_OAUTH_CONNECT,
        INTEGRATION_OAUTH_STATUS,
        INTEGRATION_OAUTH_CANCEL,
        INTEGRATION_OAUTH_COMPLETE,
        ISSUE_LIST,
        ISSUE_CREATE,
        ISSUE_GET,
        ISSUE_UPDATE,
        MACHINE_LIST,
        MACHINE_ADD,
        MACHINE_LOAD,
        MACHINE_REMOVE,
        MCP_LIST,
        MCP_SEARCH,
        MCP_TOOLS,
        MCP_ADD,
        MCP_REMOVE,
        MCP_CONNECT,
        MCP_DISCONNECT,
        MCP_EVENTS,
        MCP_READ,
        MCP_SKILLS,
        MCP_DESCRIBE,
        MCP_CALL,
        PLUGIN_LIST,
        PROJECT_ARCHIVE,
        PROJECT_CLONE,
        PROJECT_CREATE,
        PROJECT_INFO,
        PROJECT_LIST,
        PROJECT_MOVE,
        PROJECT_OPEN,
        PROJECT_SEARCH,
        REMOTE_ACK,
        REMOTE_HELLO,
        REMOTE_LINK,
        REMOTE_OUTBOX,
        REMOTE_SESSION_RECONCILE,
        REMOTE_SESSION_SYNC,
        REMOTE_UNLINK,
        RUNTIME_DOCTOR,
        SECRET_LIST,
        SECRET_READ,
        SECRET_WRITE,
        SECRET_SET,
        SECRET_REMOVE,
        SECRET_REVEAL,
        SERVER_CONCURRENCY,
        SERVER_REQUESTS,
        SESSION_LIST,
        SESSION_ATTACH,
        SESSION_CLAIM,
        SESSION_LAUNCH,
        SESSION_LINK,
        SESSION_RUN,
        SESSION_UNLINK,
        SESSION_GET,
        SESSION_ARCHIVE,
        SESSION_HANDOFF,
        SESSION_INTERRUPT,
        SESSION_PEEK,
        SESSION_SEEN,
        SESSION_SEND,
        SESSION_STOP,
        SUBSCRIPTION_LIST,
        WATCH_SUBSCRIBE,
        WORKTREE_LIST,
    ];
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AllocationFailedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AlreadyAddedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub machine: String,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AmbiguousAttentionEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub prefix: String,
    pub matches: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AmbiguousIssueEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub prefix: String,
    pub matches: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AmbiguousSessionEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub prefix: String,
    pub matches: Vec<String>,
}

pub type AttentionId = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttentionInfo {
    pub id: AttentionId,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "sessionId")]
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(rename = "issueId")]
    #[serde(default)]
    pub issue_id: Option<IssueId>,
    pub summary: String,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "updatedAt")]
    pub updated_at: f64,
    #[serde(rename = "resolvedAt")]
    #[serde(default)]
    pub resolved_at: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttentionOpenInput {
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum AutomationAction {
    #[serde(rename = "prompt")]
    Prompt {
        prompt: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        to: Option<AutomationTarget>,
    },
    #[serde(rename = "code")]
    Code {
        code: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        args: Option<serde_json::Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        to: Option<AutomationTarget>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationActionCode {
    #[serde(rename = "type")]
    pub r#type: String,
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<AutomationTarget>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationActionPrompt {
    #[serde(rename = "type")]
    pub r#type: String,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<AutomationTarget>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationCreateInput {
    pub name: String,
    pub trigger: AutomationTrigger,
    pub action: AutomationAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(rename = "projectId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(rename = "sessionId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires: Option<String>,
}

pub type AutomationDuration = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationEventPosition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

pub type AutomationId = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationInfo {
    pub id: AutomationId,
    pub name: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "sessionId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    pub directory: String,
    pub trigger: AutomationTrigger,
    pub tz: String,
    pub action: AutomationAction,
    #[serde(rename = "expiresAt")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<f64>,
    pub status: AutomationStatus,
    #[serde(rename = "nextDueAt")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_due_at: Option<f64>,
    #[serde(rename = "runCount")]
    pub run_count: i64,
    pub failures: i64,
    #[serde(rename = "lastRunAt")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_at: Option<f64>,
    #[serde(rename = "lastOutcome")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_outcome: Option<AutomationOutcome>,
    #[serde(rename = "lastOutput")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_output: Option<String>,
    #[serde(rename = "retryAt")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<serde_json::Value>,
    #[serde(rename = "eventPosition")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event_position: Option<AutomationEventPosition>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "updatedAt")]
    pub updated_at: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationInvalidErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "automationId")]
    pub automation_id: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AutomationOutcome {
    #[serde(rename = "fired")]
    Fired,
    #[serde(rename = "late")]
    Late,
    #[serde(rename = "skipped")]
    Skipped,
    #[serde(rename = "disabled")]
    Disabled,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "expired")]
    Expired,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum AutomationScheduleTrigger {
    #[serde(rename = "at")]
    At {
        at: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tz: Option<String>,
    },
    #[serde(rename = "every")]
    Every {
        every: AutomationDuration,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tz: Option<String>,
    },
    #[serde(rename = "cron")]
    Cron {
        cron: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tz: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AutomationStatus {
    #[serde(rename = "active")]
    Active,
    #[serde(rename = "paused")]
    Paused,
    #[serde(rename = "done")]
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AutomationTarget {
    AutomationTargetSession(AutomationTargetSession),
    AutomationTargetAgent(AutomationTargetAgent),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationTargetAgent {
    pub agent: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationTargetSession {
    #[serde(rename = "sessionId")]
    pub session_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum AutomationTrigger {
    #[serde(rename = "at")]
    At {
        at: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tz: Option<String>,
    },
    #[serde(rename = "every")]
    Every {
        every: AutomationDuration,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tz: Option<String>,
    },
    #[serde(rename = "cron")]
    Cron {
        cron: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tz: Option<String>,
    },
    #[serde(rename = "event")]
    Event {
        server: String,
        event: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        args: Option<BTreeMap<String, serde_json::Value>>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationTriggerAt {
    #[serde(rename = "type")]
    pub r#type: String,
    pub at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tz: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationTriggerCron {
    #[serde(rename = "type")]
    pub r#type: String,
    pub cron: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tz: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationTriggerEvent {
    #[serde(rename = "type")]
    pub r#type: String,
    pub server: String,
    pub event: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args: Option<BTreeMap<String, serde_json::Value>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationTriggerEvery {
    #[serde(rename = "type")]
    pub r#type: String,
    pub every: AutomationDuration,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tz: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationUpdateInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<AutomationScheduleTrigger>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<AutomationTarget>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeDeclarationsResult {
    pub declarations: String,
    pub servers: Vec<String>,
    #[serde(rename = "toolCount")]
    pub tool_count: f64,
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CodeModeErrorKind {
    ParseError,
    ScriptError,
    Timeout,
    MemoryLimit,
    Aborted,
    ToolLimit,
    ToolDenied,
    SandboxError,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeExecuteRequest {
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub servers: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bindings: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<CodeModeExecutionLimits>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeExecutionError {
    pub kind: CodeModeErrorKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeExecutionFailure {
    pub ok: bool,
    pub error: CodeModeExecutionError,
    pub logs: Vec<String>,
    pub calls: Vec<CodeModeToolCallRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(rename = "outputFile")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_file: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeExecutionLimits {
    #[serde(rename = "timeoutMs")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<i64>,
    #[serde(rename = "maxToolCalls")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tool_calls: Option<i64>,
    #[serde(rename = "maxLogBytes")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_log_bytes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum CodeModeExecutionResult {
    CodeModeExecutionSuccess(CodeModeExecutionSuccess),
    CodeModeExecutionFailure(CodeModeExecutionFailure),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeExecutionSuccess {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<serde_json::Value>,
    pub logs: Vec<String>,
    pub calls: Vec<CodeModeToolCallRecord>,
    #[serde(rename = "storeWrites")]
    pub store_writes: CodeModeStoreWrites,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(rename = "outputFile")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_file: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeStoreWrites {
    pub set: BTreeMap<String, serde_json::Value>,
    pub delete: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodeModeToolCallRecord {
    pub server: String,
    pub tool: String,
    pub path: String,
    pub status: CodeModeToolCallStatus,
    #[serde(rename = "durationMs")]
    pub duration_ms: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CodeModeToolCallStatus {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "error")]
    Error,
    #[serde(rename = "cancelled")]
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ConnectionCredentialInfoMethod {
    #[serde(rename = "key")]
    Key,
    #[serde(rename = "oauth")]
    Oauth,
    #[serde(rename = "external")]
    External,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectionCredentialInfo {
    #[serde(rename = "type")]
    pub r#type: String,
    pub id: CredentialID,
    pub label: String,
    pub method: ConnectionCredentialInfoMethod,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<ConnectionStatus>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectionEnvInfo {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<ConnectionStatus>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ConnectionInfoCredentialMethod {
    #[serde(rename = "key")]
    Key,
    #[serde(rename = "oauth")]
    Oauth,
    #[serde(rename = "external")]
    External,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum ConnectionInfo {
    #[serde(rename = "credential")]
    Credential {
        id: CredentialID,
        label: String,
        method: ConnectionInfoCredentialMethod,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        status: Option<ConnectionStatus>,
    },
    #[serde(rename = "env")]
    Env {
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        status: Option<ConnectionStatus>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectionStatus {
    pub status: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

pub type CredentialID = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CredentialSummary {
    pub id: CredentialID,
    #[serde(rename = "integrationID")]
    pub integration_id: IntegrationID,
    pub label: String,
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonBusyEncodedBlockersItem {
    pub id: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonBusyEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub blockers: Vec<DaemonBusyEncodedBlockersItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonStoppingEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub method: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ForbiddenEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub method: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormBooleanField {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<Vec<FormWhen>>,
    #[serde(rename = "type")]
    pub r#type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormExternalField {
    pub key: String,
    #[serde(rename = "type")]
    pub r#type: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum FormFieldStringFormat {
    #[serde(rename = "email")]
    Email,
    #[serde(rename = "uri")]
    Uri,
    #[serde(rename = "date")]
    Date,
    #[serde(rename = "date-time")]
    DateTime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum FormField {
    #[serde(rename = "string")]
    String {
        key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        required: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        when: Option<Vec<FormWhen>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        format: Option<FormFieldStringFormat>,
        #[serde(rename = "minLength")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        min_length: Option<i64>,
        #[serde(rename = "maxLength")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_length: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pattern: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        placeholder: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        options: Option<Vec<FormOption>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        custom: Option<bool>,
    },
    #[serde(rename = "number")]
    Number {
        key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        required: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        when: Option<Vec<FormWhen>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        minimum: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        maximum: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<f64>,
    },
    #[serde(rename = "integer")]
    Integer {
        key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        required: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        when: Option<Vec<FormWhen>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        minimum: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        maximum: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<f64>,
    },
    #[serde(rename = "boolean")]
    Boolean {
        key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        required: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        when: Option<Vec<FormWhen>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<bool>,
    },
    #[serde(rename = "multiselect")]
    Multiselect {
        key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        required: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        when: Option<Vec<FormWhen>>,
        options: Vec<FormOption>,
        #[serde(rename = "minItems")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        min_items: Option<i64>,
        #[serde(rename = "maxItems")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_items: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        custom: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        default: Option<Vec<String>>,
    },
    #[serde(rename = "external")]
    External {
        key: String,
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        description: Option<String>,
    },
}

pub type FormFields = Vec<FormField>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormIntegerField {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<Vec<FormWhen>>,
    #[serde(rename = "type")]
    pub r#type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minimum: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maximum: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormMultiselectField {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<Vec<FormWhen>>,
    #[serde(rename = "type")]
    pub r#type: String,
    pub options: Vec<FormOption>,
    #[serde(rename = "minItems")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_items: Option<i64>,
    #[serde(rename = "maxItems")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_items: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormNumberField {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<Vec<FormWhen>>,
    #[serde(rename = "type")]
    pub r#type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minimum: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maximum: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormOption {
    pub value: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum FormStringFieldFormat {
    #[serde(rename = "email")]
    Email,
    #[serde(rename = "uri")]
    Uri,
    #[serde(rename = "date")]
    Date,
    #[serde(rename = "date-time")]
    DateTime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormStringField {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<Vec<FormWhen>>,
    #[serde(rename = "type")]
    pub r#type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<FormStringFieldFormat>,
    #[serde(rename = "minLength")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_length: Option<i64>,
    #[serde(rename = "maxLength")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_length: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<FormOption>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum FormWhenOp {
    #[serde(rename = "eq")]
    Eq,
    #[serde(rename = "neq")]
    Neq,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum FormWhenValueString2 {
    Infinity,
    #[serde(rename = "-Infinity")]
    Infinity2,
    NaN,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum FormWhenValue {
    String(String),
    Number(f64),
    String2(FormWhenValueString2),
    Bool(bool),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FormWhen {
    pub key: String,
    pub op: FormWhenOp,
    pub value: FormWhenValue,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateChoiceAnswerProbabilitiesItem {
    pub value: GenerateChoiceValue,
    pub probability: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateChoiceAnswer {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    pub choice: GenerateChoiceValue,
    pub probabilities: Vec<GenerateChoiceAnswerProbabilitiesItem>,
    pub confidence: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateChoiceQuestionChoicesItem {
    pub value: GenerateChoiceValue,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateChoiceQuestion {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    pub instructions: String,
    pub choices: Vec<GenerateChoiceQuestionChoicesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum GenerateChoiceValue {
    String(String),
    Bool(bool),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionAnswerChoiceProbabilitiesItem {
    pub value: GenerateChoiceValue,
    pub probability: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionAnswerScoreProbabilitiesItem {
    pub value: i64,
    pub label: String,
    pub probability: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum GenerateDecisionAnswer {
    #[serde(rename = "predicate")]
    Predicate { name: String, probability: f64 },
    #[serde(rename = "choice")]
    Choice {
        name: String,
        choice: GenerateChoiceValue,
        probabilities: Vec<GenerateDecisionAnswerChoiceProbabilitiesItem>,
        confidence: f64,
    },
    #[serde(rename = "score")]
    Score {
        name: String,
        score: f64,
        probabilities: Vec<GenerateDecisionAnswerScoreProbabilitiesItem>,
        confidence: f64,
    },
    #[serde(rename = "error")]
    Error {
        name: String,
        reason: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionFilePart {
    #[serde(rename = "type")]
    pub r#type: String,
    pub data: PromptBase64,
    pub mime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionJsonPart {
    #[serde(rename = "type")]
    pub r#type: String,
    pub value: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum GenerateDecisionPart {
    #[serde(rename = "text")]
    Text { text: String },
    #[serde(rename = "json")]
    Json { value: serde_json::Value },
    #[serde(rename = "file")]
    File {
        data: PromptBase64,
        mime: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionQuestionPredicateCriteria {
    #[serde(rename = "true")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#true: Option<String>,
    #[serde(rename = "false")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#false: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionQuestionChoiceChoicesItem {
    pub value: GenerateChoiceValue,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionQuestionScoreLevelsItem {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum GenerateDecisionQuestion {
    #[serde(rename = "predicate")]
    Predicate {
        name: String,
        instructions: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        criteria: Option<GenerateDecisionQuestionPredicateCriteria>,
    },
    #[serde(rename = "choice")]
    Choice {
        name: String,
        instructions: String,
        choices: Vec<GenerateDecisionQuestionChoiceChoicesItem>,
    },
    #[serde(rename = "score")]
    Score {
        name: String,
        instructions: String,
        levels: Vec<GenerateDecisionQuestionScoreLevelsItem>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionRequest {
    pub model: ModelRef,
    pub input: Vec<GenerateDecisionPart>,
    pub questions: Vec<GenerateDecisionQuestion>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionResult {
    pub answers: Vec<GenerateDecisionAnswer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost: Option<MoneyUSD>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens: Option<GenerateUsage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native: Option<GenerateNative>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionTextPart {
    #[serde(rename = "type")]
    pub r#type: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateErrorAnswer {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

pub type GenerateNative = BTreeMap<String, serde_json::Value>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GeneratePredicateAnswer {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    pub probability: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GeneratePredicateQuestionCriteria {
    #[serde(rename = "true")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#true: Option<String>,
    #[serde(rename = "false")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#false: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GeneratePredicateQuestion {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    pub instructions: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub criteria: Option<GeneratePredicateQuestionCriteria>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateScoreAnswerProbabilitiesItem {
    pub value: i64,
    pub label: String,
    pub probability: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateScoreAnswer {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    pub score: f64,
    pub probabilities: Vec<GenerateScoreAnswerProbabilitiesItem>,
    pub confidence: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateScoreQuestionLevelsItem {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateScoreQuestion {
    #[serde(rename = "type")]
    pub r#type: String,
    pub name: String,
    pub instructions: String,
    pub levels: Vec<GenerateScoreQuestionLevelsItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateUsage {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GenerateDecisionsResponse {
    pub data: GenerateDecisionResult,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HandoffRefusedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessInfo {
    pub id: String,
    pub binary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(rename = "minVersion")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_version: Option<String>,
    pub status: HarnessStatus,
    pub listing: HarnessListing,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum HarnessListing {
    #[serde(rename = "pending")]
    Pending,
    #[serde(rename = "listed")]
    Listed {
        #[serde(rename = "listedAt")]
        listed_at: i64,
    },
    #[serde(rename = "failed")]
    Failed {
        reason: HarnessListingReason,
        message: String,
        #[serde(rename = "listedAt")]
        listed_at: i64,
        #[serde(rename = "retryAt")]
        retry_at: i64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum HarnessListingReason {
    #[serde(rename = "timeout")]
    Timeout,
    #[serde(rename = "no-list")]
    NoList,
    #[serde(rename = "failed")]
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessModel {
    pub id: String,
    pub name: String,
    pub default: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum HarnessStatus {
    #[serde(rename = "available")]
    Available,
    #[serde(rename = "missing")]
    Missing { message: String },
    #[serde(rename = "outdated")]
    Outdated {
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        update: Option<Vec<String>>,
    },
    #[serde(rename = "setup")]
    Setup { message: String },
    #[serde(rename = "plugin")]
    Plugin { message: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessListingFailedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub harness: String,
    pub reason: HarnessListingReason,
    pub message: String,
    #[serde(rename = "listedAt")]
    pub listed_at: i64,
    #[serde(rename = "retryAt")]
    pub retry_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessNotFoundEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub harness: String,
    pub harnesses: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessUnavailableEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub harness: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<HarnessStatus>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeapSnapshotExistsEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeapSnapshotUnwritableEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub path: String,
    pub cause: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum IntegrationAttemptEncodedMode {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "code")]
    Code,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationAttemptEncodedTime {
    pub created: f64,
    pub expires: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationAttemptEncoded {
    #[serde(rename = "attemptID")]
    pub attempt_id: IntegrationAttemptID,
    pub url: String,
    pub instructions: String,
    pub mode: IntegrationAttemptEncodedMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paste: Option<bool>,
    pub time: IntegrationAttemptEncodedTime,
}

pub type IntegrationAttemptID = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationAttemptStatusPendingTime {
    pub created: f64,
    pub expires: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationAttemptStatusCompleteTime {
    pub created: f64,
    pub expires: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationAttemptStatusFailedTime {
    pub created: f64,
    pub expires: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationAttemptStatusExpiredTime {
    pub created: f64,
    pub expires: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status")]
pub enum IntegrationAttemptStatus {
    #[serde(rename = "pending")]
    Pending {
        time: IntegrationAttemptStatusPendingTime,
    },
    #[serde(rename = "complete")]
    Complete {
        time: IntegrationAttemptStatusCompleteTime,
    },
    #[serde(rename = "failed")]
    Failed {
        message: String,
        time: IntegrationAttemptStatusFailedTime,
    },
    #[serde(rename = "expired")]
    Expired {
        time: IntegrationAttemptStatusExpiredTime,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationCommandMethod {
    pub id: IntegrationMethodID,
    #[serde(rename = "type")]
    pub r#type: String,
    pub label: String,
    pub command: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationEnvMethod {
    #[serde(rename = "type")]
    pub r#type: String,
    pub names: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationExternalMethod {
    pub id: IntegrationMethodID,
    #[serde(rename = "type")]
    pub r#type: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub form: Option<FormFields>,
}

pub type IntegrationID = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationInfo {
    pub id: IntegrationID,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<BTreeMap<String, serde_json::Value>>,
    pub methods: Vec<IntegrationMethod>,
    pub connections: Vec<ConnectionInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationKeyMethod {
    #[serde(rename = "type")]
    pub r#type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub form: Option<FormFields>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum IntegrationMethod {
    #[serde(rename = "oauth")]
    Oauth {
        id: IntegrationMethodID,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        form: Option<FormFields>,
    },
    #[serde(rename = "command")]
    Command {
        id: IntegrationMethodID,
        label: String,
        command: Vec<String>,
    },
    #[serde(rename = "key")]
    Key {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        form: Option<FormFields>,
    },
    #[serde(rename = "external")]
    External {
        id: IntegrationMethodID,
        label: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        form: Option<FormFields>,
    },
    #[serde(rename = "env")]
    Env { names: Vec<String> },
}

pub type IntegrationMethodID = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationOAuthMethod {
    pub id: IntegrationMethodID,
    #[serde(rename = "type")]
    pub r#type: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub form: Option<FormFields>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationAttemptNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "integrationID")]
    pub integration_id: String,
    #[serde(rename = "attemptID")]
    pub attempt_id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationMethodNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "integrationID")]
    pub integration_id: String,
    #[serde(rename = "methodID")]
    pub method_id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "integrationID")]
    pub integration_id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvalidAttentionEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvalidCallerEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub method: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvalidIssueEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvalidRequestErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueCreateInput {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<IssueStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sessions: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artifacts: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum IssueDetailSessionsItemStatus {
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum IssueDetailSessionsItemExecutionState {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "open")]
    Open,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetailSessionsItemTerminal {
    pub runtime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub target: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetailSessionsItemGit {
    pub branch: String,
    pub pushed: bool,
    pub saved: bool,
    pub why: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unknown: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum IssueDetailSessionsItemRoutingTraceItemOutcome {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "crashed")]
    Crashed,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetailSessionsItemRoutingTraceItemChangesItem {
    pub field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overwrote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetailSessionsItemRoutingTraceItem {
    pub plugin: String,
    pub hook: String,
    pub outcome: IssueDetailSessionsItemRoutingTraceItemOutcome,
    pub ms: f64,
    pub changes: Vec<IssueDetailSessionsItemRoutingTraceItemChangesItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetailSessionsItemRouting {
    #[serde(rename = "decidedBy")]
    pub decided_by: BTreeMap<String, String>,
    pub trace: Vec<IssueDetailSessionsItemRoutingTraceItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum IssueDetailSessionsItemLatestStatus {
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetailSessionsItemLatest {
    pub status: IssueDetailSessionsItemLatestStatus,
    pub summary: String,
    #[serde(rename = "endedAt")]
    #[serde(default)]
    pub ended_at: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetailSessionsItem {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub issues: Vec<String>,
    pub state: SessionState,
    pub harness: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub status: IssueDetailSessionsItemStatus,
    #[serde(rename = "startedAt")]
    #[serde(default)]
    pub started_at: Option<f64>,
    #[serde(rename = "exitedAt")]
    #[serde(default)]
    pub exited_at: Option<f64>,
    #[serde(rename = "executionState")]
    pub execution_state: IssueDetailSessionsItemExecutionState,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub runtime: String,
    #[serde(default)]
    pub terminal: Option<IssueDetailSessionsItemTerminal>,
    pub worktree: String,
    #[serde(rename = "repositoryRoot")]
    #[serde(default)]
    pub repository_root: Option<String>,
    #[serde(default)]
    pub git: Option<IssueDetailSessionsItemGit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<IssueDetailSessionsItemRouting>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "lastActive")]
    pub last_active: f64,
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub latest: Option<IssueDetailSessionsItemLatest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueDetail {
    pub id: IssueId,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub number: i64,
    pub title: String,
    pub status: IssueStatus,
    pub sessions: Vec<IssueDetailSessionsItem>,
    pub artifacts: Vec<String>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "updatedAt")]
    pub updated_at: f64,
}

pub type IssueId = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueInfo {
    pub id: IssueId,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub number: i64,
    pub title: String,
    pub status: IssueStatus,
    pub sessions: Vec<String>,
    pub artifacts: Vec<String>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "updatedAt")]
    pub updated_at: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum IssueStatus {
    #[serde(rename = "backlog")]
    Backlog,
    #[serde(rename = "todo")]
    Todo,
    #[serde(rename = "in_progress")]
    InProgress,
    #[serde(rename = "in_review")]
    InReview,
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "canceled")]
    Canceled,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueUpdateInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<IssueStatus>,
    #[serde(rename = "addSessions")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub add_sessions: Option<Vec<String>>,
    #[serde(rename = "removeSessions")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remove_sessions: Option<Vec<String>>,
    #[serde(rename = "addArtifacts")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub add_artifacts: Option<Vec<String>>,
    #[serde(rename = "removeArtifacts")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remove_artifacts: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LaunchFailedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineFailedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineIncompatibleEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub machine: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineUnavailableEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub machine: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpAuthErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub server: String,
    pub message: String,
    #[serde(rename = "requiredScope")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required_scope: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum McpCallContent {
    #[serde(rename = "text")]
    Text { text: String },
    #[serde(rename = "media")]
    Media {
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        uri: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpCallContentMedia {
    #[serde(rename = "type")]
    pub r#type: String,
    pub data: String,
    #[serde(rename = "mimeType")]
    pub mime_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uri: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpCallContentText {
    #[serde(rename = "type")]
    pub r#type: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpCallResult {
    #[serde(rename = "isError")]
    pub is_error: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub structured: Option<serde_json::Value>,
    pub content: Vec<McpCallContent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(rename = "outputFile")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_file: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpConfigErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpEventType {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivery: Option<Vec<String>>,
    #[serde(rename = "inputSchema")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_schema: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(rename = "payloadSchema")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_schema: Option<BTreeMap<String, serde_json::Value>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum McpExposureMode {
    #[serde(rename = "skill")]
    Skill,
    #[serde(rename = "router")]
    Router,
    #[serde(rename = "direct")]
    Direct,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpLocalServerConfig {
    #[serde(rename = "type")]
    pub r#type: String,
    pub command: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exposure: Option<McpExposureMode>,
    #[serde(rename = "idleTimeoutMs")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_timeout_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pool: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codemode: Option<bool>,
    #[serde(rename = "includeTools")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_tools: Option<Vec<String>>,
    #[serde(rename = "excludeTools")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exclude_tools: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<McpProtocol>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout: Option<McpTimeoutConfig>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub server: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpOAuthConfig {
    #[serde(rename = "clientId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    #[serde(rename = "clientSecret")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_secret: Option<String>,
    #[serde(rename = "clientMetadataUrl")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_metadata_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(rename = "callbackPort")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub callback_port: Option<f64>,
    #[serde(rename = "redirectUri")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redirect_uri: Option<String>,
    #[serde(rename = "authServerMetadataUrl")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_server_metadata_url: Option<String>,
    #[serde(rename = "authorizationParams")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub authorization_params: Option<BTreeMap<String, String>>,
    #[serde(rename = "skipIssuerValidation")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skip_issuer_validation: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum McpProtocol {
    #[serde(rename = "legacy")]
    Legacy,
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "2026-07-28")]
    V20260728,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpReadResourceResult {
    pub uri: String,
    pub contents: Vec<McpResourceContent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(rename = "outputFile")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_file: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum McpRemoteServerConfigOauth {
    McpOAuthConfig(McpOAuthConfig),
    Bool(bool),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpRemoteServerConfig {
    #[serde(rename = "type")]
    pub r#type: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub headers: Option<BTreeMap<String, String>>,
    #[serde(rename = "bearerToken")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bearer_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth: Option<McpRemoteServerConfigOauth>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exposure: Option<McpExposureMode>,
    #[serde(rename = "idleTimeoutMs")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_timeout_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pool: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codemode: Option<bool>,
    #[serde(rename = "includeTools")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_tools: Option<Vec<String>>,
    #[serde(rename = "excludeTools")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exclude_tools: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<McpProtocol>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout: Option<McpTimeoutConfig>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpResourceContent {
    pub uri: String,
    #[serde(rename = "mimeType")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blob: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpServerCapabilities {
    pub tools: bool,
    pub resources: bool,
    pub events: bool,
    pub skills: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum McpServerConfigRemoteOauth {
    McpOAuthConfig(McpOAuthConfig),
    Bool(bool),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum McpServerConfig {
    #[serde(rename = "local")]
    Local {
        command: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cwd: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        environment: Option<BTreeMap<String, String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        disabled: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        exposure: Option<McpExposureMode>,
        #[serde(rename = "idleTimeoutMs")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        idle_timeout_ms: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pool: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        codemode: Option<bool>,
        #[serde(rename = "includeTools")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        include_tools: Option<Vec<String>>,
        #[serde(rename = "excludeTools")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        exclude_tools: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        protocol: Option<McpProtocol>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        timeout: Option<McpTimeoutConfig>,
    },
    #[serde(rename = "remote")]
    Remote {
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        headers: Option<BTreeMap<String, String>>,
        #[serde(rename = "bearerToken")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bearer_token: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        oauth: Option<McpServerConfigRemoteOauth>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        disabled: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        exposure: Option<McpExposureMode>,
        #[serde(rename = "idleTimeoutMs")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        idle_timeout_ms: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pool: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        codemode: Option<bool>,
        #[serde(rename = "includeTools")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        include_tools: Option<Vec<String>>,
        #[serde(rename = "excludeTools")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        exclude_tools: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        protocol: Option<McpProtocol>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        timeout: Option<McpTimeoutConfig>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum McpServerInfoType {
    #[serde(rename = "local")]
    Local,
    #[serde(rename = "remote")]
    Remote,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpServerInfo {
    pub name: McpServerName,
    #[serde(rename = "type")]
    pub r#type: McpServerInfoType,
    pub exposure: McpExposureMode,
    pub status: McpStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,
    #[serde(rename = "toolCount")]
    pub tool_count: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<McpServerCapabilities>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pooled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codemode: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<Vec<String>>,
}

pub type McpServerName = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpSkillEntry {
    pub uri: String,
    pub frontmatter: McpSkillFrontmatter,
    pub resources: Vec<McpSkillResource>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpSkillFrontmatter {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpSkillResource {
    pub uri: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub digest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status")]
pub enum McpStatus {
    #[serde(rename = "connected")]
    Connected,
    #[serde(rename = "pending")]
    Pending,
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "disabled")]
    Disabled,
    #[serde(rename = "failed")]
    Failed { error: String },
    #[serde(rename = "needs_auth")]
    NeedsAuth {
        error: String,
        #[serde(rename = "requiredScope")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        required_scope: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpStatusConnected {
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpStatusDisabled {
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpStatusFailed {
    pub status: String,
    pub error: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpStatusIdle {
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpStatusNeedsAuth {
    pub status: String,
    pub error: String,
    #[serde(rename = "requiredScope")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required_scope: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpStatusPending {
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpTimeoutConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub startup: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catalog: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpToolCallErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub server: String,
    pub tool: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpToolInfo {
    pub server: McpServerName,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub signature: String,
    #[serde(rename = "inputSchema")]
    pub input_schema: BTreeMap<String, serde_json::Value>,
    #[serde(rename = "outputSchema")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_schema: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub annotations: Option<BTreeMap<String, serde_json::Value>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpToolNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub server: String,
    pub tool: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelRef {
    pub id: String,
    #[serde(rename = "providerID")]
    pub provider_id: ProviderID,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "providerID")]
    pub provider_id: String,
    #[serde(rename = "modelID")]
    pub model_id: String,
    pub message: String,
}

pub type MoneyUSD = f64;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MoveRefusedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoCallingSessionEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoCommitEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoHarnessChosenEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub runnable: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoProjectEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoRuntimeEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoSuchAttentionEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "ref")]
    pub r#ref: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoSuchIssueEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "ref")]
    pub r#ref: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoSuchProjectEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub project: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NoSuchSessionEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NotInRepositoryEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginsNotActiveEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub plugins: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectArchiveRefusedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCloneFailedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCreateFailedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

pub type PromptBase64 = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PromptTooLargeEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub bytes: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProtocolRejectedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub protocol: f64,
    pub version: String,
    pub message: String,
    pub action: String,
    pub method: String,
    #[serde(rename = "callerProtocol")]
    #[serde(default)]
    pub caller_protocol: Option<String>,
}

pub type ProviderID = String;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ProviderRequestErrorEncodedReason {
    #[serde(rename = "authentication")]
    Authentication,
    #[serde(rename = "rate_limit")]
    RateLimit,
    #[serde(rename = "content_filter")]
    ContentFilter,
    #[serde(rename = "invalid_request")]
    InvalidRequest,
    #[serde(rename = "overloaded")]
    Overloaded,
    #[serde(rename = "provider")]
    Provider,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProviderRequestErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "providerID")]
    pub provider_id: String,
    pub reason: ProviderRequestErrorEncodedReason,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<i64>,
    #[serde(rename = "retryAfterMs")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_after_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeIncompatibleEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub session: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeUnreachableEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub session: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretInfo {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(rename = "updatedAt")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<f64>,
}

pub type SecretName = String;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretNotFoundErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub name: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ServiceUnavailableErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionBusyEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRefusedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub plugin: String,
    pub reason: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionState {
    #[serde(rename = "waiting for a slot")]
    WaitingForASlot,
    #[serde(rename = "waiting for machine")]
    WaitingForMachine,
    #[serde(rename = "running")]
    Running,
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "stopped")]
    Stopped,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "archived")]
    Archived,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UnknownAgentEncodedKnownItem {
    pub id: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UnknownAgentEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub agent: String,
    pub known: Vec<UnknownAgentEncodedKnownItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invalid: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UnknownMachineEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub machine: String,
    pub machines: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UnsupportedModelErrorEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    #[serde(rename = "providerID")]
    pub provider_id: String,
    #[serde(rename = "modelID")]
    pub model_id: String,
    pub capability: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchLaggedEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WrongInstanceEncoded {
    #[serde(rename = "_tag")]
    pub tag: String,
    pub expected: String,
    #[serde(default)]
    pub actual: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentListResponseAgentsItem {
    pub id: String,
    pub description: String,
    pub plugin: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(rename = "mcpServers")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_servers: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warnings: Option<Vec<String>>,
    pub system: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentListResponseInvalidItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub source: String,
    pub error: String,
    pub plugin: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentListResponse {
    pub agents: Vec<AgentListResponseAgentsItem>,
    pub invalid: Vec<AgentListResponseInvalidItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentOutdatedResponseItem {
    pub id: String,
    pub agent: String,
    pub harness: String,
    #[serde(default)]
    pub integration: Option<String>,
    pub working: bool,
    #[serde(default)]
    pub blocked: Option<String>,
}

pub type AgentOutdatedResponse = Vec<AgentOutdatedResponseItem>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentRestartRequest {
    pub ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AttentionListQueryAll {
    #[serde(rename = "true")]
    True,
    #[serde(rename = "false")]
    False,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttentionListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub all: Option<AttentionListQueryAll>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type AttentionListResponse = Vec<AttentionInfo>;

pub type AttentionOpenRequest = AttentionOpenInput;

pub type AttentionOpenResponse = AttentionInfo;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttentionResolveRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub all: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type AttentionResolveResponse = Vec<AttentionInfo>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttentionReplyRequest {
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type AttentionReplyResponse = AttentionInfo;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutomationListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<AutomationStatus>,
    #[serde(rename = "sessionId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(rename = "projectId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

pub type AutomationListResponse = Vec<AutomationInfo>;

pub type AutomationCreateRequest = AutomationCreateInput;

pub type AutomationCreateResponse = AutomationInfo;

pub type AutomationGetResponse = AutomationInfo;

pub type AutomationUpdateRequest = AutomationUpdateInput;

pub type AutomationUpdateResponse = AutomationInfo;

pub type AutomationPauseResponse = AutomationInfo;

pub type AutomationResumeResponse = AutomationInfo;

pub type AutomationRunNowResponse = AutomationInfo;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CodemodeDeclarationsQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<String>,
}

pub type CodemodeDeclarationsResponse = CodeModeDeclarationsResult;

pub type CodemodeExecuteRequest = CodeModeExecuteRequest;

pub type CodemodeExecuteResponse = CodeModeExecutionResult;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CredentialListResponse {
    pub data: Vec<CredentialSummary>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum DaemonPingResponseMachineKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonPingResponseRuntimesItem {
    pub kind: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonPingResponseUpdate {
    #[serde(default)]
    pub checked: Option<f64>,
    #[serde(default)]
    pub latest: Option<String>,
    pub checking: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonPingResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<f64>,
    pub version: String,
    #[serde(rename = "machineKind")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_kind: Option<DaemonPingResponseMachineKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtimes: Option<Vec<DaemonPingResponseRuntimesItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub update: Option<DaemonPingResponseUpdate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pid: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<Vec<String>>,
    #[serde(rename = "startedAt")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<BTreeMap<String, bool>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonStopRequest {
    pub instance: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DaemonStopResponse {
    pub instance: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DebugHeapDumpRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DebugHeapDumpResponse {
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EventSubscribeQueryFollow {
    #[serde(rename = "true")]
    True,
    #[serde(rename = "false")]
    False,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventSubscribeQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follow: Option<EventSubscribeQueryFollow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventSubscribeEventDurable {
    #[serde(rename = "aggregateId")]
    pub aggregate_id: String,
    pub seq: i64,
    pub version: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventSubscribeEvent {
    pub id: String,
    #[serde(rename = "type")]
    pub r#type: String,
    pub created: i64,
    pub durable: EventSubscribeEventDurable,
    pub data: serde_json::Value,
}

pub type ExperimentalGenerateDecisionsRequest = GenerateDecisionRequest;

pub type ExperimentalGenerateDecisionsResponse = GenerateDecisionsResponse;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessListResponse {
    pub data: Vec<HarnessInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessSetupQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessSetupResponseItem {
    pub harness: String,
    pub description: String,
    pub file: String,
    #[serde(default)]
    pub before: Option<String>,
    pub after: String,
}

pub type HarnessSetupResponse = Vec<HarnessSetupResponseItem>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessInstallRequest {
    pub harness: String,
    #[serde(default)]
    pub reviewed: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessGetQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessGetResponse {
    pub data: HarnessInfo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessModelsQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HarnessModelsResponse {
    pub data: Vec<HarnessModel>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HookReadyRequestConversation {
    pub harness: String,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HookReadyRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pid: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conversation: Option<HookReadyRequestConversation>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HookReadyResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process: Option<f64>,
}

pub type HookGuardResponse = serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HookPromptResponse {
    pub execution: f64,
}

pub type InboxSubscribeEvent = ();

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum InboxTakeResponseDetailItemSender {
    #[serde(rename = "agent")]
    Agent {
        session: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        machine: Option<String>,
    },
    #[serde(rename = "plugin")]
    Plugin { plugin: String },
    #[serde(rename = "vibest")]
    Vibest,
    #[serde(rename = "user")]
    User,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InboxTakeResponseDetailItem {
    pub sender: InboxTakeResponseDetailItemSender,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InboxTakeResponse {
    pub ids: Vec<f64>,
    pub content: String,
    pub detail: Vec<InboxTakeResponseDetailItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InboxWaitResponse {
    pub ready: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationListResponse {
    pub data: Vec<IntegrationInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationConnectKeyRequest {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

pub type IntegrationOauthConnectResponse = IntegrationAttemptEncoded;

pub type IntegrationOauthStatusResponse = IntegrationAttemptStatus;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntegrationOauthCompleteRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<IssueStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type IssueListResponse = Vec<IssueInfo>;

pub type IssueCreateRequest = IssueCreateInput;

pub type IssueCreateResponse = IssueInfo;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IssueGetQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type IssueGetResponse = IssueDetail;

pub type IssueUpdateRequest = IssueUpdateInput;

pub type IssueUpdateResponse = IssueInfo;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MachineListResponseItemState {
    #[serde(rename = "connecting")]
    Connecting,
    #[serde(rename = "connected")]
    Connected,
    #[serde(rename = "unreachable")]
    Unreachable,
    #[serde(rename = "incompatible")]
    Incompatible,
    #[serde(rename = "different")]
    Different,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MachineListResponseItemKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MachineListResponseItemRuntimesItemStatus {
    #[serde(rename = "online")]
    Online,
    #[serde(rename = "offline")]
    Offline,
    #[serde(rename = "blocked")]
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineListResponseItemRuntimesItemHere {
    pub visible: bool,
    #[serde(rename = "as")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#as: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineListResponseItemRuntimesItem {
    pub kind: String,
    pub status: MachineListResponseItemRuntimesItemStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub here: MachineListResponseItemRuntimesItemHere,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineListResponseItemNotesItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
    pub at: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineListResponseItem {
    pub name: String,
    pub target: String,
    pub id: String,
    pub state: MachineListResponseItemState,
    pub since: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(rename = "connectedAt")]
    pub connected_at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vibestd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<MachineListResponseItemKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtimes: Option<Vec<MachineListResponseItemRuntimesItem>>,
    #[serde(rename = "runtimesAt")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtimes_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Vec<MachineListResponseItemNotesItem>>,
}

pub type MachineListResponse = Vec<MachineListResponseItem>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineAddRequest {
    pub name: String,
    pub target: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MachineAddResponseKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineAddResponseNotesItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineAddResponse {
    pub name: String,
    pub id: String,
    pub vibestd: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<MachineAddResponseKind>,
    pub notes: Vec<MachineAddResponseNotesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineLoadQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineLoadResponseCpu {
    pub count: f64,
    #[serde(default)]
    pub utilization: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineLoadResponseMemory {
    pub total: f64,
    pub available: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineLoadResponseExecutions {
    pub working: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineLoadResponse {
    #[serde(rename = "sampledAt")]
    pub sampled_at: f64,
    pub cpu: MachineLoadResponseCpu,
    pub memory: MachineLoadResponseMemory,
    pub executions: MachineLoadResponseExecutions,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineRemoveResponseNotesItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MachineRemoveResponse {
    pub notes: Vec<MachineRemoveResponseNotesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type McpListResponse = Vec<McpServerInfo>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpSearchQuery {
    pub q: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type McpSearchResponse = Vec<McpToolInfo>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpToolsQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type McpToolsResponse = Vec<McpToolInfo>;

pub type McpAddRequest = McpServerConfig;

pub type McpAddResponse = McpServerInfo;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpConnectRequestValue {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type McpConnectRequest = Option<McpConnectRequestValue>;

pub type McpConnectResponse = McpServerInfo;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpEventsQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type McpEventsResponse = Vec<McpEventType>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpReadRequest {
    pub uri: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(rename = "maxBytes")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_bytes: Option<f64>,
}

pub type McpReadResponse = McpReadResourceResult;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpSkillsQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type McpSkillsResponse = Vec<McpSkillEntry>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpDescribeQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

pub type McpDescribeResponse = McpToolInfo;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpCallRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arguments: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(rename = "maxBytes")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_bytes: Option<f64>,
}

pub type McpCallResponse = McpCallResult;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PluginListResponseItemStatus {
    #[serde(rename = "active")]
    Active,
    #[serde(rename = "failed")]
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginListResponseItem {
    pub id: String,
    pub source: String,
    pub revision: String,
    #[serde(rename = "loadedAt")]
    pub loaded_at: f64,
    pub status: PluginListResponseItemStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub calls: f64,
    pub changed: f64,
    pub crashed: f64,
    #[serde(rename = "timedOut")]
    pub timed_out: f64,
    pub refused: f64,
    #[serde(rename = "lastError")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

pub type PluginListResponse = Vec<PluginListResponseItem>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectArchiveRequest {
    pub project: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub force: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectArchiveResponse {
    pub id: String,
    #[serde(rename = "archivedSessions")]
    pub archived_sessions: Vec<String>,
    #[serde(rename = "keptWorktrees")]
    pub kept_worktrees: Vec<String>,
    #[serde(rename = "pausedAutomations")]
    pub paused_automations: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCloneRequest {
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCloneEventProgress {
    pub progress: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCloneEventProjectId {
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub directory: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ProjectCloneEvent {
    Progress(ProjectCloneEventProgress),
    ProjectId(ProjectCloneEventProjectId),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCreateRequest {
    pub directory: String,
    pub from: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCreateResponseFoldersItem {
    pub name: String,
    pub source: String,
    pub path: String,
    pub branch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    pub uncommitted: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectCreateResponse {
    pub directory: String,
    pub folders: Vec<ProjectCreateResponseFoldersItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectInfoQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectInfoResponse {
    pub directory: String,
    pub preferences: String,
    pub notes: String,
    pub memory: String,
    pub artifacts: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ProjectListQueryAll {
    #[serde(rename = "true")]
    True,
    #[serde(rename = "false")]
    False,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub all: Option<ProjectListQueryAll>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectListResponseItem {
    pub id: String,
    pub directory: String,
    #[serde(rename = "archivedAt")]
    #[serde(default)]
    pub archived_at: Option<f64>,
}

pub type ProjectListResponse = Vec<ProjectListResponseItem>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectMoveRequest {
    pub from: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectMoveResponse {
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub directory: String,
    pub from: String,
    pub repaired: Vec<String>,
    pub manual: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectOpenRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectOpenResponse {
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub directory: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ProjectSearchQueryKind {
    #[serde(rename = "memory")]
    Memory,
    #[serde(rename = "artifacts")]
    Artifacts,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectSearchQuery {
    pub query: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<ProjectSearchQueryKind>,
}

pub type ProjectSearchResponse = Vec<String>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteAckRequest {
    pub ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteHelloRequest {
    pub id: String,
    pub name: String,
    #[serde(rename = "callsMe")]
    pub calls_me: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RemoteHelloResponseKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RemoteHelloResponseRuntimesItemStatus {
    #[serde(rename = "online")]
    Online,
    #[serde(rename = "offline")]
    Offline,
    #[serde(rename = "blocked")]
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteHelloResponseRuntimesItem {
    pub kind: String,
    pub status: RemoteHelloResponseRuntimesItemStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<BTreeMap<String, String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteHelloResponse {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<RemoteHelloResponseKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtimes: Option<Vec<RemoteHelloResponseRuntimesItem>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteLinkRequestEdgesItem {
    pub from: String,
    pub to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteLinkRequest {
    pub edges: Vec<RemoteLinkRequestEdgesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteLinkResponseEdgesItem {
    pub from: String,
    pub to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteLinkResponse {
    pub edges: Vec<RemoteLinkResponseEdgesItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RemoteOutboxEventKind {
    #[serde(rename = "send")]
    Send,
    #[serde(rename = "notice")]
    Notice,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteOutboxEventFrom {
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteOutboxEvent {
    pub id: String,
    pub session: String,
    pub recipient: String,
    pub kind: RemoteOutboxEventKind,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<RemoteOutboxEventFrom>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cut: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionReconcileRequest {
    pub sessions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncRequestStartRepositoriesItem {
    pub folder: String,
    pub repository: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity: Option<String>,
    pub commit: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncRequestStart {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repositories: Option<Vec<RemoteSessionSyncRequestStartRepositoriesItem>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncRequestFilesItem {
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncRequestLinksItem {
    pub session: String,
    pub remote: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncRequestHandoff {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncRequest {
    pub session: String,
    pub agent: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    pub start: RemoteSessionSyncRequestStart,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<RemoteSessionSyncRequestFilesItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub links: Option<Vec<RemoteSessionSyncRequestLinksItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handoff: Option<RemoteSessionSyncRequestHandoff>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RemoteSessionSyncResponseChoiceTraceItemOutcome {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "crashed")]
    Crashed,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncResponseChoiceTraceItemChangesItem {
    pub field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overwrote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncResponseChoiceTraceItem {
    pub plugin: String,
    pub hook: String,
    pub outcome: RemoteSessionSyncResponseChoiceTraceItemOutcome,
    pub ms: f64,
    pub changes: Vec<RemoteSessionSyncResponseChoiceTraceItemChangesItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncResponseChoice {
    pub harness: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(rename = "decidedBy")]
    pub decided_by: BTreeMap<String, String>,
    pub trace: Vec<RemoteSessionSyncResponseChoiceTraceItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteSessionSyncResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choice: Option<RemoteSessionSyncResponseChoice>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteUnlinkRequestEdgesItem {
    pub from: String,
    pub to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteUnlinkRequest {
    pub edges: Vec<RemoteUnlinkRequestEdgesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteUnlinkResponseEdgesItem {
    pub from: String,
    pub to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteUnlinkResponse {
    pub edges: Vec<RemoteUnlinkResponseEdgesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeDoctorRequest {
    pub harnesses: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeDoctorResponseItemChecksItem {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeDoctorResponseItem {
    pub kind: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub name: String,
    pub checks: Vec<RuntimeDoctorResponseItemChecksItem>,
}

pub type RuntimeDoctorResponse = Vec<RuntimeDoctorResponseItem>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretListResponse {
    pub data: Vec<SecretInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretReadRequest {
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretReadResponse {
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretWriteRequest {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretWriteResponse {
    pub restored: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretSetRequest {
    pub value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SecretRevealResponse {
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ServerConcurrencyResponse {
    #[serde(default)]
    pub max: Option<f64>,
    pub problems: Vec<String>,
    pub unsupported: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ServerRequestsResponseItem {
    pub method: String,
    pub route: String,
    pub status: f64,
    pub count: f64,
}

pub type ServerRequestsResponse = Vec<ServerRequestsResponseItem>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListQueryStopped {
    #[serde(rename = "true")]
    True,
    #[serde(rename = "false")]
    False,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListQueryAll {
    #[serde(rename = "true")]
    True,
    #[serde(rename = "false")]
    False,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped: Option<SessionListQueryStopped>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub all: Option<SessionListQueryAll>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListResponseSessionsItemStatus {
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListResponseSessionsItemExecutionState {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "open")]
    Open,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseSessionsItemTerminal {
    pub runtime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub target: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseSessionsItemGit {
    pub branch: String,
    pub pushed: bool,
    pub saved: bool,
    pub why: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unknown: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListResponseSessionsItemRoutingTraceItemOutcome {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "crashed")]
    Crashed,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseSessionsItemRoutingTraceItemChangesItem {
    pub field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overwrote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseSessionsItemRoutingTraceItem {
    pub plugin: String,
    pub hook: String,
    pub outcome: SessionListResponseSessionsItemRoutingTraceItemOutcome,
    pub ms: f64,
    pub changes: Vec<SessionListResponseSessionsItemRoutingTraceItemChangesItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseSessionsItemRouting {
    #[serde(rename = "decidedBy")]
    pub decided_by: BTreeMap<String, String>,
    pub trace: Vec<SessionListResponseSessionsItemRoutingTraceItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListResponseSessionsItemLatestStatus {
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseSessionsItemLatest {
    pub status: SessionListResponseSessionsItemLatestStatus,
    pub summary: String,
    #[serde(rename = "endedAt")]
    #[serde(default)]
    pub ended_at: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseSessionsItem {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub issues: Vec<String>,
    pub state: SessionState,
    pub harness: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub status: SessionListResponseSessionsItemStatus,
    #[serde(rename = "startedAt")]
    #[serde(default)]
    pub started_at: Option<f64>,
    #[serde(rename = "exitedAt")]
    #[serde(default)]
    pub exited_at: Option<f64>,
    #[serde(rename = "executionState")]
    pub execution_state: SessionListResponseSessionsItemExecutionState,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub runtime: String,
    #[serde(default)]
    pub terminal: Option<SessionListResponseSessionsItemTerminal>,
    pub worktree: String,
    #[serde(rename = "repositoryRoot")]
    #[serde(default)]
    pub repository_root: Option<String>,
    #[serde(default)]
    pub git: Option<SessionListResponseSessionsItemGit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<SessionListResponseSessionsItemRouting>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "lastActive")]
    pub last_active: f64,
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub latest: Option<SessionListResponseSessionsItemLatest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListResponseMachinesItemState {
    #[serde(rename = "connecting")]
    Connecting,
    #[serde(rename = "connected")]
    Connected,
    #[serde(rename = "unreachable")]
    Unreachable,
    #[serde(rename = "incompatible")]
    Incompatible,
    #[serde(rename = "different")]
    Different,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionListResponseMachinesItemKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponseMachinesItem {
    pub name: String,
    pub state: SessionListResponseMachinesItemState,
    pub since: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<SessionListResponseMachinesItemKind>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionListResponse {
    pub sessions: Vec<SessionListResponseSessionsItem>,
    pub machines: Vec<SessionListResponseMachinesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionAttachRequest {
    #[serde(rename = "callerEnv")]
    pub caller_env: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(rename = "sessionId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fresh: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detach: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(rename = "agentNamed")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_named: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "in")]
pub enum SessionAttachResponsePlace {
    #[serde(rename = "terminal")]
    Terminal {
        runtime: String,
        terminal: BTreeMap<String, String>,
    },
    #[serde(rename = "launch")]
    Launch { runtime: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionAttachResponseRunning {
    #[serde(rename = "sessionId")]
    pub session_id: String,
    pub harness: String,
    pub place: String,
    pub runtime: String,
    pub target: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionAttachResponse {
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub directory: String,
    #[serde(rename = "hasRoot")]
    pub has_root: bool,
    pub place: SessionAttachResponsePlace,
    #[serde(default)]
    pub running: Option<SessionAttachResponseRunning>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionClaimRequest {
    #[serde(rename = "sessionId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(rename = "agentNamed")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_named: Option<bool>,
    pub fresh: bool,
    #[serde(rename = "move")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#move: Option<bool>,
    pub terminal: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pid: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionClaimResponseCommand {
    pub file: String,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionClaimResponse {
    #[serde(rename = "sessionId")]
    pub session_id: String,
    #[serde(rename = "harnessSessionId")]
    #[serde(default)]
    pub harness_session_id: Option<String>,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<String>,
    pub command: SessionClaimResponseCommand,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLaunchRequest {
    #[serde(rename = "projectId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(rename = "sessionId")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fresh: Option<bool>,
    #[serde(rename = "move")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#move: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(rename = "agentNamed")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_named: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<bool>,
    #[serde(rename = "callerEnv")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller_env: Option<BTreeMap<String, String>>,
    #[serde(rename = "runtimeSession")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLaunchResponse {
    #[serde(rename = "sessionId")]
    pub session_id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub runtime: String,
    pub terminal: BTreeMap<String, String>,
    pub place: String,
    #[serde(default)]
    pub attach: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkRequestSpecMutualIdsItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkRequestSpecDirectedFromItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkRequestSpecDirectedToItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkRequestSpecChainIdsItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "_tag")]
pub enum SessionLinkRequestSpec {
    Mutual {
        ids: Vec<SessionLinkRequestSpecMutualIdsItem>,
    },
    Directed {
        from: Vec<SessionLinkRequestSpecDirectedFromItem>,
        to: Vec<SessionLinkRequestSpecDirectedToItem>,
    },
    Chain {
        ids: Vec<SessionLinkRequestSpecChainIdsItem>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkRequest {
    pub spec: SessionLinkRequestSpec,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkResponseEdgesItemFrom {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkResponseEdgesItemTo {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkResponseEdgesItem {
    pub from: SessionLinkResponseEdgesItemFrom,
    pub to: SessionLinkResponseEdgesItemTo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionLinkResponse {
    pub edges: Vec<SessionLinkResponseEdgesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunRequestFilesItem {
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunRequestFromItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunRequestToItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunRequestWithItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(rename = "callerEnv")]
    pub caller_env: BTreeMap<String, String>,
    #[serde(rename = "runtimeSession")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub split: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<SessionRunRequestFilesItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<Vec<SessionRunRequestFromItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<Vec<SessionRunRequestToItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub with: Option<Vec<SessionRunRequestWithItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionRunResponseTraceItemOutcome {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "crashed")]
    Crashed,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunResponseTraceItemChangesItem {
    pub field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overwrote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunResponseTraceItem {
    pub plugin: String,
    pub hook: String,
    pub outcome: SessionRunResponseTraceItemOutcome,
    pub ms: f64,
    pub changes: Vec<SessionRunResponseTraceItemChangesItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunResponseNotesItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRunResponse {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub harness: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(rename = "decidedBy")]
    pub decided_by: BTreeMap<String, String>,
    pub trace: Vec<SessionRunResponseTraceItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Vec<SessionRunResponseNotesItem>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkRequestSpecMutualIdsItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkRequestSpecDirectedFromItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkRequestSpecDirectedToItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkRequestSpecChainIdsItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "_tag")]
pub enum SessionUnlinkRequestSpec {
    Mutual {
        ids: Vec<SessionUnlinkRequestSpecMutualIdsItem>,
    },
    Directed {
        from: Vec<SessionUnlinkRequestSpecDirectedFromItem>,
        to: Vec<SessionUnlinkRequestSpecDirectedToItem>,
    },
    Chain {
        ids: Vec<SessionUnlinkRequestSpecChainIdsItem>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkRequest {
    pub spec: SessionUnlinkRequestSpec,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkResponseEdgesItemFrom {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkResponseEdgesItemTo {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkResponseEdgesItem {
    pub from: SessionUnlinkResponseEdgesItemFrom,
    pub to: SessionUnlinkResponseEdgesItemTo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionUnlinkResponse {
    pub edges: Vec<SessionUnlinkResponseEdgesItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionGetResponseStatus {
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionGetResponseExecutionState {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "open")]
    Open,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponseTerminal {
    pub runtime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub target: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponseGit {
    pub branch: String,
    pub pushed: bool,
    pub saved: bool,
    pub why: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unknown: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionGetResponseRoutingTraceItemOutcome {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "crashed")]
    Crashed,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponseRoutingTraceItemChangesItem {
    pub field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overwrote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponseRoutingTraceItem {
    pub plugin: String,
    pub hook: String,
    pub outcome: SessionGetResponseRoutingTraceItemOutcome,
    pub ms: f64,
    pub changes: Vec<SessionGetResponseRoutingTraceItemChangesItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponseRouting {
    #[serde(rename = "decidedBy")]
    pub decided_by: BTreeMap<String, String>,
    pub trace: Vec<SessionGetResponseRoutingTraceItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionGetResponseLatestStatus {
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponseLatest {
    pub status: SessionGetResponseLatestStatus,
    pub summary: String,
    #[serde(rename = "endedAt")]
    #[serde(default)]
    pub ended_at: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionGetResponseReplyStatus {
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponseReply {
    pub execution: f64,
    pub status: SessionGetResponseReplyStatus,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub failure: Option<String>,
    #[serde(rename = "endedAt")]
    #[serde(default)]
    pub ended_at: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionGetResponse {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub issues: Vec<String>,
    pub state: SessionState,
    pub harness: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub status: SessionGetResponseStatus,
    #[serde(rename = "startedAt")]
    #[serde(default)]
    pub started_at: Option<f64>,
    #[serde(rename = "exitedAt")]
    #[serde(default)]
    pub exited_at: Option<f64>,
    #[serde(rename = "executionState")]
    pub execution_state: SessionGetResponseExecutionState,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub runtime: String,
    #[serde(default)]
    pub terminal: Option<SessionGetResponseTerminal>,
    pub worktree: String,
    #[serde(rename = "repositoryRoot")]
    #[serde(default)]
    pub repository_root: Option<String>,
    #[serde(default)]
    pub git: Option<SessionGetResponseGit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<SessionGetResponseRouting>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "lastActive")]
    pub last_active: f64,
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub latest: Option<SessionGetResponseLatest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply: Option<SessionGetResponseReply>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionArchiveRequest {
    #[serde(rename = "keepWorktree")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keep_worktree: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionArchiveResponseValueProcesses {
    #[serde(rename = "exited")]
    Exited,
    #[serde(rename = "alive")]
    Alive,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionArchiveResponseValuePane {
    #[serde(rename = "closed")]
    Closed,
    #[serde(rename = "kept")]
    Kept,
    #[serde(rename = "none")]
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionArchiveResponseValueWorkspace {
    #[serde(rename = "closed")]
    Closed,
    #[serde(rename = "kept")]
    Kept,
    #[serde(rename = "none")]
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SessionArchiveResponseValueWorktree {
    #[serde(rename = "removed")]
    Removed,
    #[serde(rename = "kept")]
    Kept,
    #[serde(rename = "gone")]
    Gone,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionArchiveResponseValueBranchesItem {
    pub repository: String,
    pub branch: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionArchiveResponseValue {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub processes: SessionArchiveResponseValueProcesses,
    pub pane: SessionArchiveResponseValuePane,
    pub workspace: SessionArchiveResponseValueWorkspace,
    pub worktree: SessionArchiveResponseValueWorktree,
    pub path: String,
    pub branches: Vec<SessionArchiveResponseValueBranchesItem>,
    pub reasons: Vec<String>,
}

pub type SessionArchiveResponse = Option<SessionArchiveResponseValue>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionHandoffRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionHandoffResponse {
    pub id: String,
    pub harness: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub runtime: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionInterruptResponse {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionPeekQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionPeekResponseTerminal {
    pub runtime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub target: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionPeekResponse {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal: Option<SessionPeekResponseTerminal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionSeenRequest {
    pub finished: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionSendRequestFrom {
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionSendRequest {
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<SessionSendRequestFrom>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steer: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionSendResponseNotesItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionSendResponse {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Vec<SessionSendResponseNotesItem>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionStopResponse {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SubscriptionListResponseItemAccountKind {
    #[serde(rename = "subscription")]
    Subscription,
    #[serde(rename = "api-key")]
    ApiKey,
    #[serde(rename = "none")]
    None,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubscriptionListResponseItemAccount {
    pub kind: SubscriptionListResponseItemAccountKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SubscriptionListResponseItemLimitsItemStatus {
    #[serde(rename = "available")]
    Available,
    #[serde(rename = "limited")]
    Limited,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubscriptionListResponseItemLimitsItem {
    pub window: String,
    pub percent: f64,
    pub status: SubscriptionListResponseItemLimitsItemStatus,
    #[serde(rename = "resetTime")]
    #[serde(default)]
    pub reset_time: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubscriptionListResponseItem {
    pub harness: String,
    pub provider: String,
    pub machine: String,
    pub account: SubscriptionListResponseItemAccount,
    pub limits: Vec<SubscriptionListResponseItemLimitsItem>,
    #[serde(rename = "updatedAt")]
    pub updated_at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub type SubscriptionListResponse = Vec<SubscriptionListResponseItem>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotProjectsItemActivity {
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "idle")]
    Idle,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotProjectsItemRepositoriesItem {
    pub path: String,
    #[serde(default)]
    pub identity: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotProjectsItem {
    pub id: String,
    #[serde(default)]
    pub directory: Option<String>,
    pub activity: WatchSubscribeEventSnapshotProjectsItemActivity,
    pub repositories: Vec<WatchSubscribeEventSnapshotProjectsItemRepositoriesItem>,
    #[serde(rename = "openAttentionCount")]
    pub open_attention_count: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotSessionsItemStatus {
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotSessionsItemExecutionState {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "open")]
    Open,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItemTerminal {
    pub runtime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub target: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItemGit {
    pub branch: String,
    pub pushed: bool,
    pub saved: bool,
    pub why: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unknown: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotSessionsItemRoutingTraceItemOutcome {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "crashed")]
    Crashed,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItemRoutingTraceItemChangesItem {
    pub field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overwrote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItemRoutingTraceItem {
    pub plugin: String,
    pub hook: String,
    pub outcome: WatchSubscribeEventSnapshotSessionsItemRoutingTraceItemOutcome,
    pub ms: f64,
    pub changes: Vec<WatchSubscribeEventSnapshotSessionsItemRoutingTraceItemChangesItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItemRouting {
    #[serde(rename = "decidedBy")]
    pub decided_by: BTreeMap<String, String>,
    pub trace: Vec<WatchSubscribeEventSnapshotSessionsItemRoutingTraceItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotSessionsItemLatestStatus {
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItemLatest {
    pub status: WatchSubscribeEventSnapshotSessionsItemLatestStatus,
    pub summary: String,
    #[serde(rename = "endedAt")]
    #[serde(default)]
    pub ended_at: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItemToItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotSessionsItem {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub issues: Vec<String>,
    pub state: SessionState,
    pub harness: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub status: WatchSubscribeEventSnapshotSessionsItemStatus,
    #[serde(rename = "startedAt")]
    #[serde(default)]
    pub started_at: Option<f64>,
    #[serde(rename = "exitedAt")]
    #[serde(default)]
    pub exited_at: Option<f64>,
    #[serde(rename = "executionState")]
    pub execution_state: WatchSubscribeEventSnapshotSessionsItemExecutionState,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub runtime: String,
    #[serde(default)]
    pub terminal: Option<WatchSubscribeEventSnapshotSessionsItemTerminal>,
    pub worktree: String,
    #[serde(rename = "repositoryRoot")]
    #[serde(default)]
    pub repository_root: Option<String>,
    #[serde(default)]
    pub git: Option<WatchSubscribeEventSnapshotSessionsItemGit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<WatchSubscribeEventSnapshotSessionsItemRouting>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "lastActive")]
    pub last_active: f64,
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub latest: Option<WatchSubscribeEventSnapshotSessionsItemLatest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held: Option<f64>,
    #[serde(rename = "parentId")]
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub finished: Option<f64>,
    pub to: Vec<WatchSubscribeEventSnapshotSessionsItemToItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotMachinesItemState {
    #[serde(rename = "connecting")]
    Connecting,
    #[serde(rename = "connected")]
    Connected,
    #[serde(rename = "unreachable")]
    Unreachable,
    #[serde(rename = "incompatible")]
    Incompatible,
    #[serde(rename = "different")]
    Different,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotMachinesItemKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSnapshotMachinesItem {
    pub name: String,
    pub state: WatchSubscribeEventSnapshotMachinesItemState,
    pub since: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<WatchSubscribeEventSnapshotMachinesItemKind>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSnapshotMachineKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventProjectProjectActivity {
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "idle")]
    Idle,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventProjectProjectRepositoriesItem {
    pub path: String,
    #[serde(default)]
    pub identity: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventProjectProject {
    pub id: String,
    #[serde(default)]
    pub directory: Option<String>,
    pub activity: WatchSubscribeEventProjectProjectActivity,
    pub repositories: Vec<WatchSubscribeEventProjectProjectRepositoriesItem>,
    #[serde(rename = "openAttentionCount")]
    pub open_attention_count: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSessionSessionStatus {
    #[serde(rename = "idle")]
    Idle,
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "blocked")]
    Blocked,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSessionSessionExecutionState {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "open")]
    Open,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSessionTerminal {
    pub runtime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    pub target: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSessionGit {
    pub branch: String,
    pub pushed: bool,
    pub saved: bool,
    pub why: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unknown: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSessionSessionRoutingTraceItemOutcome {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "crashed")]
    Crashed,
    #[serde(rename = "timeout")]
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSessionRoutingTraceItemChangesItem {
    pub field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overwrote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSessionRoutingTraceItem {
    pub plugin: String,
    pub hook: String,
    pub outcome: WatchSubscribeEventSessionSessionRoutingTraceItemOutcome,
    pub ms: f64,
    pub changes: Vec<WatchSubscribeEventSessionSessionRoutingTraceItemChangesItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSessionRouting {
    #[serde(rename = "decidedBy")]
    pub decided_by: BTreeMap<String, String>,
    pub trace: Vec<WatchSubscribeEventSessionSessionRoutingTraceItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventSessionSessionLatestStatus {
    #[serde(rename = "working")]
    Working,
    #[serde(rename = "completed")]
    Completed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "interrupted")]
    Interrupted,
    #[serde(rename = "lost")]
    Lost,
    #[serde(rename = "not_started")]
    NotStarted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSessionLatest {
    pub status: WatchSubscribeEventSessionSessionLatestStatus,
    pub summary: String,
    #[serde(rename = "endedAt")]
    #[serde(default)]
    pub ended_at: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSessionToItem {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventSessionSession {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub issues: Vec<String>,
    pub state: SessionState,
    pub harness: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub status: WatchSubscribeEventSessionSessionStatus,
    #[serde(rename = "startedAt")]
    #[serde(default)]
    pub started_at: Option<f64>,
    #[serde(rename = "exitedAt")]
    #[serde(default)]
    pub exited_at: Option<f64>,
    #[serde(rename = "executionState")]
    pub execution_state: WatchSubscribeEventSessionSessionExecutionState,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub runtime: String,
    #[serde(default)]
    pub terminal: Option<WatchSubscribeEventSessionSessionTerminal>,
    pub worktree: String,
    #[serde(rename = "repositoryRoot")]
    #[serde(default)]
    pub repository_root: Option<String>,
    #[serde(default)]
    pub git: Option<WatchSubscribeEventSessionSessionGit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<WatchSubscribeEventSessionSessionRouting>,
    #[serde(rename = "createdAt")]
    pub created_at: f64,
    #[serde(rename = "lastActive")]
    pub last_active: f64,
    #[serde(default)]
    pub task: Option<String>,
    #[serde(default)]
    pub latest: Option<WatchSubscribeEventSessionSessionLatest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held: Option<f64>,
    #[serde(rename = "parentId")]
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub finished: Option<f64>,
    pub to: Vec<WatchSubscribeEventSessionSessionToItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventMachineMachineState {
    #[serde(rename = "connecting")]
    Connecting,
    #[serde(rename = "connected")]
    Connected,
    #[serde(rename = "unreachable")]
    Unreachable,
    #[serde(rename = "incompatible")]
    Incompatible,
    #[serde(rename = "different")]
    Different,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WatchSubscribeEventMachineMachineKind {
    #[serde(rename = "server")]
    Server,
    #[serde(rename = "cloud")]
    Cloud,
    #[serde(rename = "linux")]
    Linux,
    #[serde(rename = "desktop")]
    Desktop,
    #[serde(rename = "laptop")]
    Laptop,
    #[serde(rename = "mac-mini")]
    MacMini,
    #[serde(rename = "mac-studio")]
    MacStudio,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WatchSubscribeEventMachineMachine {
    pub name: String,
    pub state: WatchSubscribeEventMachineMachineState,
    pub since: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<WatchSubscribeEventMachineMachineKind>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "_tag")]
pub enum WatchSubscribeEvent {
    Snapshot {
        projects: Vec<WatchSubscribeEventSnapshotProjectsItem>,
        sessions: Vec<WatchSubscribeEventSnapshotSessionsItem>,
        machines: Vec<WatchSubscribeEventSnapshotMachinesItem>,
        #[serde(rename = "machineKind")]
        #[serde(default, skip_serializing_if = "Option::is_none")]
        machine_kind: Option<WatchSubscribeEventSnapshotMachineKind>,
    },
    Project {
        project: WatchSubscribeEventProjectProject,
    },
    ProjectRemoved {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        machine: Option<String>,
    },
    Session {
        session: WatchSubscribeEventSessionSession,
    },
    SessionEnded {
        id: String,
        #[serde(rename = "projectId")]
        project_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        machine: Option<String>,
    },
    Machine {
        machine: WatchSubscribeEventMachineMachine,
    },
    MachineRemoved {
        name: String,
    },
    Harness {
        harness: HarnessInfo,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        machine: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorktreeListQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WorktreeListResponseProjectsItemWorktreesItemRepositoriesItemState {
    #[serde(rename = "clean")]
    Clean,
    #[serde(rename = "dirty")]
    Dirty,
    #[serde(rename = "unsaved")]
    Unsaved,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorktreeListResponseProjectsItemWorktreesItemRepositoriesItem {
    pub folder: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    pub state: WorktreeListResponseProjectsItemWorktreesItemRepositoriesItemState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub changed: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum WorktreeListResponseProjectsItemWorktreesItemSessionsItemState {
    #[serde(rename = "live")]
    Live,
    #[serde(rename = "archived")]
    Archived,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorktreeListResponseProjectsItemWorktreesItemSessionsItem {
    pub id: String,
    pub title: String,
    pub state: WorktreeListResponseProjectsItemWorktreesItemSessionsItemState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorktreeListResponseProjectsItemWorktreesItem {
    pub path: String,
    pub repositories: Vec<WorktreeListResponseProjectsItemWorktreesItemRepositoriesItem>,
    pub sessions: Vec<WorktreeListResponseProjectsItemWorktreesItemSessionsItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorktreeListResponseProjectsItem {
    pub id: String,
    pub directory: String,
    pub worktrees: Vec<WorktreeListResponseProjectsItemWorktreesItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorktreeListResponse {
    pub projects: Vec<WorktreeListResponseProjectsItem>,
}
