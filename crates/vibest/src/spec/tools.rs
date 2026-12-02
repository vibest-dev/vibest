use super::{ArgSpec, CommandSpec, Count, FlagSpec, ValueKind};

const EXPOSURE_CHOICES: &[&str] = &["skill", "router", "direct"];
const AUTOMATION_STATUS_CHOICES: &[&str] = &["active", "paused", "done"];
const PROVIDER_FLAG: FlagSpec = FlagSpec::optional_string(
    "provider",
    "Only this provider's models. A harness with no provider option refuses it",
);
const AGENT_MACHINE: FlagSpec = FlagSpec::optional_string(
    "machine",
    "Ask another machine, whose own definitions its sessions run as",
);
const AUTOMATION_ID: ArgSpec = ArgSpec::required_string("id", "Automation id (aut_...)");
const SKILL_NAME: ArgSpec =
    ArgSpec::required_string("name", "A built-in skill, as vibest skill ls names it");

const HARNESS_LS_FLAGS: &[FlagSpec] = &[FlagSpec::optional_string(
    "machine",
    "List another machine's harnesses. Asked each time",
)];

const HARNESS_OPTIONAL_ARG: &[ArgSpec] =
    &[ArgSpec::optional_string("harness", "Only this harness")];

const HARNESS_MODELS_FLAGS: &[FlagSpec] = &[
    FlagSpec::optional_string("harness", "Same as the harness argument"),
    PROVIDER_FLAG,
];

const HARNESS_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "ls",
        "Each harness: its binary, whether vibest can start it, the model it runs by default (null: the harness chooses) and, when it cannot start, why. --machine lists another machine's. This is the whole machine. A repository's own harness settings can change the default model in that project; vibest does not read them",
    )
    .flags(HARNESS_LS_FLAGS),
    CommandSpec::new(
        "models",
        "The models each harness accepts, as the harness reports them. Start a session with one entry's harness, provider (null: leave it out) and model",
    )
    .args(HARNESS_OPTIONAL_ARG)
    .flags(HARNESS_MODELS_FLAGS),
    CommandSpec::new("usage", "Each harness login and its usage limits, as last read"),
    CommandSpec::new(
        "setup",
        "Set up a harness that needs a change outside vibest before vibest can start it (agy: register vibest's plugin in ~/.gemini/config/plugins.json). Shows the file and the exact change and asks before writing; a harness you decline stays unavailable. Leave the harness out to check every installed one. Only the user runs this",
    )
    .args(HARNESS_OPTIONAL_ARG),
    CommandSpec::new(
        "update",
        "Update a harness older than the minimum version vibest needs: shows the installed and required versions and the harness's own update command (agy update, claude update), asks before running it, then checks the version again, failing when the command fails or the version is still too old. A harness with no update command is left to you. Leave the harness out to check every installed one. Only the user runs this",
    )
    .args(HARNESS_OPTIONAL_ARG),
];

pub const HARNESS: CommandSpec = CommandSpec::new("harness", "The harnesses vibest runs")
    .group("Agents & Tools")
    .summary("Harnesses: list, models, usage limits, setup and update")
    .commands(HARNESS_COMMANDS);

const AGENT_MACHINE_FLAGS: &[FlagSpec] = &[AGENT_MACHINE];
const AGENT_GET_ARGS: &[ArgSpec] = &[ArgSpec::required_string("id", "")];

const AGENT_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "ls",
        "Each agent definition with its description, the plugin that added it and the harness, provider and model it starts on when a run names none; invalid lists each definition file that failed to load and why",
    )
    .flags(AGENT_MACHINE_FLAGS),
    CommandSpec::new(
        "get",
        "One agent definition with the full prompt its sessions get before their session facts",
    )
    .args(AGENT_GET_ARGS)
    .flags(AGENT_MACHINE_FLAGS),
];

pub const AGENT: CommandSpec = CommandSpec::new(
    "agent",
    "The agent definitions sessions run as: the builtin ones, one per file in ~/.vibest/agents (<id>.md) and those plugins add",
)
.group("Agents & Tools")
.summary("The agent definitions sessions run as")
.commands(AGENT_COMMANDS);

const MCP_LS_ARGS: &[ArgSpec] = &[
    ArgSpec::optional_string("server", "Optional server name"),
    ArgSpec::optional_string("tool", "Optional tool name to describe"),
];

const MCP_LS_FLAGS: &[FlagSpec] = &[
    FlagSpec::boolean("events", "List only SEP-3415 event types for the server"),
    FlagSpec::boolean("skills", "List only SEP-2640 skills for the server"),
    FlagSpec::boolean(
        "types",
        "Print TypeScript declarations for CodeMode (all servers or one server)",
    ),
];

const MCP_ADD_ARGS: &[ArgSpec] = &[
    ArgSpec::required_string("server", "Server name"),
    ArgSpec::required_string(
        "command",
        "Local MCP server command and arguments after -- (for example: vibest mcp add fs -- npx -y @modelcontextprotocol/server-filesystem /dir)",
    )
    .metavar("[-- <command> <args...>]")
    .count(Count::Repeated {
        min: Some(0),
        max: None,
        optional: false,
    }),
];

const MCP_ADD_FLAGS: &[FlagSpec] = &[
    FlagSpec::optional_string("url", "Remote MCP server URL"),
    FlagSpec::repeated_string(
        "command",
        "Local MCP server command and arguments (repeat for each arg)",
    ),
    FlagSpec::optional_string("cwd", "Working directory for a local MCP server"),
    FlagSpec::new(
        "exposure",
        "Tool exposure mode: skill, router, or direct (default skill)",
        ValueKind::Choice(EXPOSURE_CHOICES),
        Count::Optional,
    ),
    FlagSpec::optional_string(
        "bearer-token",
        "Bearer token or !command for a remote MCP server",
    ),
    FlagSpec::optional_int(
        "idle-timeout",
        "Idle timeout in milliseconds before scale-to-zero eviction",
    ),
];

const MCP_SERVER_ARG: &[ArgSpec] = &[ArgSpec::required_string("server", "Server name")];
const MCP_SEARCH_ARGS: &[ArgSpec] = &[ArgSpec::required_string("query", "Search text")];
const MCP_READ_ARGS: &[ArgSpec] = &[
    ArgSpec::required_string("server", "Server name"),
    ArgSpec::required_string("uri", "Resource or skill:// URI"),
];

const MCP_CALL_ARGS: &[ArgSpec] = &[
    ArgSpec::required_string("server", "Server name or server.tool"),
    ArgSpec::optional_string("tool", "Tool name (or JSON object when using server.tool)"),
    ArgSpec::optional_string("json", "JSON object of tool arguments"),
];

const MCP_EXEC_ARGS: &[ArgSpec] = &[ArgSpec::optional_string(
    "code",
    "JavaScript async body to execute",
)];

const MCP_EXEC_FLAGS: &[FlagSpec] = &[
    FlagSpec::optional_string("file", "Read JavaScript source from a file path"),
    FlagSpec::optional_string("input", "JSON value bound to the global `input` variable"),
    FlagSpec::repeated_string(
        "server",
        "Restrict mounted MCP servers (repeat for multiple servers)",
    ),
    FlagSpec::optional_int(
        "timeout",
        "Execution timeout in milliseconds (default 30000)",
    ),
];

const MCP_AUTH_COMPLETE_ARGS: &[ArgSpec] = &[
    ArgSpec::required_string("server", "Server name"),
    ArgSpec::required_string(
        "redirect-url-or-code",
        "Full callback URL or authorization code",
    ),
];

const MCP_AUTH_COMPLETE_FLAGS: &[FlagSpec] = &[FlagSpec::optional_string(
    "state",
    "Explicit OAuth state when passing only the code",
)];

const MCP_AUTH_SET_TOKEN_ARGS: &[ArgSpec] = &[
    ArgSpec::required_string("server", "Server name"),
    ArgSpec::required_string("token", "Access token"),
];

const MCP_AUTH_SET_TOKEN_FLAGS: &[FlagSpec] = &[
    FlagSpec::optional_string("refresh-token", ""),
    FlagSpec::optional_string("scope", ""),
];

const MCP_AUTH_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "start",
        "Start an OAuth 2.1 PKCE login flow for a remote MCP server",
    )
    .args(MCP_SERVER_ARG),
    CommandSpec::new(
        "complete",
        "Complete a pending OAuth flow by pasting the callback URL or authorization code",
    )
    .args(MCP_AUTH_COMPLETE_ARGS)
    .flags(MCP_AUTH_COMPLETE_FLAGS),
    CommandSpec::new(
        "set-token",
        "Store an access token in the encrypted MCP credential vault",
    )
    .args(MCP_AUTH_SET_TOKEN_ARGS)
    .flags(MCP_AUTH_SET_TOKEN_FLAGS),
    CommandSpec::new(
        "logout",
        "Remove stored OAuth credentials for a remote MCP server",
    )
    .args(MCP_SERVER_ARG),
];

const MCP_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "ls",
        "List MCP servers, inspect a server (tools/skills/events), or describe one tool",
    )
    .args(MCP_LS_ARGS)
    .flags(MCP_LS_FLAGS),
    CommandSpec::new(
        "add",
        "Add or update a local or remote MCP server in ~/.vibest/mcp.json",
    )
    .args(MCP_ADD_ARGS)
    .flags(MCP_ADD_FLAGS),
    CommandSpec::new(
        "remove",
        "Remove a configured MCP server and stop its connection",
    )
    .alias("rm")
    .args(MCP_SERVER_ARG),
    CommandSpec::new(
        "search",
        "Search cached MCP tools across all configured servers",
    )
    .args(MCP_SEARCH_ARGS),
    CommandSpec::new(
        "read",
        "Read a SEP-2640 skill:// URI (with SHA-256 verification) or MCP resource",
    )
    .args(MCP_READ_ARGS),
    CommandSpec::new(
        "call",
        "Invoke an MCP tool (<server> <tool> [json] or <server.tool> [json])",
    )
    .args(MCP_CALL_ARGS),
    CommandSpec::new(
        "exec",
        "Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools",
    )
    .args(MCP_EXEC_ARGS)
    .flags(MCP_EXEC_FLAGS),
    CommandSpec::new(
        "auth",
        "Manage OAuth and static token credentials for remote MCP servers",
    )
    .commands(MCP_AUTH_COMMANDS),
];

pub const MCP: CommandSpec = CommandSpec::new(
    "mcp",
    "Manage MCP servers, tools, SEP-2640 skills, SEP-3415 events, resources, and OAuth credentials",
)
.group("Agents & Tools")
.summary("MCP servers, tools, resources and CodeMode")
.commands(MCP_COMMANDS);

const AUTOMATION_CREATE_ARGS: &[ArgSpec] = &[ArgSpec::required_string(
    "name",
    "Short label for this automation",
)];

const AUTOMATION_CREATE_FLAGS: &[FlagSpec] = &[
    FlagSpec::optional_string(
        "at",
        "Run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"",
    ),
    FlagSpec::optional_string(
        "every",
        "Run periodically on a duration such as \"30 seconds\" or \"5 minutes\"",
    ),
    FlagSpec::optional_string("cron", "Run on a cron schedule such as \"0 9 * * 1-5\""),
    FlagSpec::optional_string(
        "event-server",
        "MCP server name for a SEP-3415 push event trigger",
    ),
    FlagSpec::optional_string("event", "MCP event name for a SEP-3415 push event trigger"),
    FlagSpec::optional_string(
        "event-args",
        "JSON object of arguments for an MCP event subscription",
    ),
    FlagSpec::optional_string("tz", "IANA time zone"),
    FlagSpec::optional_string(
        "expires",
        "Expiration time (ISO, zoned wall-clock, or \"in 8 hours\")",
    ),
    FlagSpec::optional_string("prompt", "Prompt text to deliver when triggered"),
    FlagSpec::optional_string(
        "code",
        "CodeMode JavaScript gate body to run with 0 LLM tokens",
    ),
    FlagSpec::optional_string(
        "code-file",
        "Read CodeMode JavaScript gate body from a file",
    ),
    FlagSpec::optional_string("args", "JSON value passed to CodeMode gate as input.args"),
    FlagSpec::optional_string("session", "Target existing session id"),
    FlagSpec::optional_string("agent", "Target agent definition to spawn a child session"),
];

const AUTOMATION_LS_FLAGS: &[FlagSpec] = &[
    FlagSpec::new(
        "status",
        "Filter by status: active, paused, or done",
        ValueKind::Choice(AUTOMATION_STATUS_CHOICES),
        Count::Optional,
    ),
    FlagSpec::optional_string("session", "Filter by creating session id"),
    FlagSpec::optional_string("project", "Filter by project id"),
];

const AUTOMATION_ID_ARGS: &[ArgSpec] = &[AUTOMATION_ID];

const AUTOMATION_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "create",
        "Create a scheduled (at/every/cron) or MCP event automation",
    )
    .args(AUTOMATION_CREATE_ARGS)
    .flags(AUTOMATION_CREATE_FLAGS),
    CommandSpec::new("ls", "List automations as JSON").flags(AUTOMATION_LS_FLAGS),
    CommandSpec::new("get", "Show one automation as JSON").args(AUTOMATION_ID_ARGS),
    CommandSpec::new("pause", "Pause an active automation").args(AUTOMATION_ID_ARGS),
    CommandSpec::new("resume", "Resume a paused automation").args(AUTOMATION_ID_ARGS),
    CommandSpec::new("remove", "Delete an automation")
        .alias("rm")
        .args(AUTOMATION_ID_ARGS),
    CommandSpec::new("run-now", "Execute an automation immediately once").args(AUTOMATION_ID_ARGS),
];

pub const AUTOMATION: CommandSpec =
    CommandSpec::new("automation", "Manage scheduled and MCP event automations")
        .group("Agents & Tools")
        .summary("Scheduled and MCP event automations")
        .commands(AUTOMATION_COMMANDS);

const PLUGIN_COMMANDS: &[CommandSpec] = &[CommandSpec::new(
    "ls",
    "Plugins loaded from ~/.vibest/plugins and vibest.json, with hook counts since vibestd started",
)];

pub const PLUGIN: CommandSpec = CommandSpec::new(
    "plugin",
    "Plugins loaded from ~/.vibest/plugins and vibest.json",
)
.group("Agents & Tools")
.summary("The plugins vibestd loaded")
.commands(PLUGIN_COMMANDS);

const MACHINE_ADD_ARGS: &[ArgSpec] = &[
    ArgSpec::required_string("name", "The name --machine uses"),
    ArgSpec::required_string(
        "target",
        "An ssh target: user@host, user@host:port, or a Host from the ssh config",
    ),
];

const MACHINE_REMOVE_ARGS: &[ArgSpec] = &[ArgSpec::required_string("name", "")];

const MACHINE_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new("add", "Connect to a machine's vibestd over ssh and keep it")
        .args(MACHINE_ADD_ARGS),
    CommandSpec::new(
        "ls",
        "The machines this vibestd connects to: connection, runtimes, whether this machine shows their terminals, and their load (cores, CPU in use, memory, working executions; loadError when it cannot be read). JSON",
    ),
    CommandSpec::new(
        "remove",
        "Forget a machine and stop its connection. Agents there keep running; adding it again delivers their results",
    )
    .alias("rm")
    .args(MACHINE_REMOVE_ARGS),
];

pub const MACHINE: CommandSpec = CommandSpec::new(
    "machine",
    "Machines this vibestd connects to over ssh, so vibest run --machine can run agents there. Only the user runs these",
)
.group("Agents & Tools")
.summary("Machines vibestd reaches over ssh")
.commands(MACHINE_COMMANDS);

const EVENT_LS_FLAGS: &[FlagSpec] = &[
    FlagSpec::optional_string(
        "session",
        "Only this session: its id (ses_…), or a unique prefix of it",
    ),
    FlagSpec::optional_int(
        "after",
        "With --session: only events after this seq, the seq of the last one already seen",
    ),
    FlagSpec::boolean(
        "follow",
        "Keep running and print events as they are recorded",
    ),
];

const EVENT_COMMANDS: &[CommandSpec] = &[CommandSpec::new(
    "ls",
    "Print the event log as JSON lines, for one session (--session) or all of them. --follow keeps printing new ones. Only the user runs this",
)
.flags(EVENT_LS_FLAGS)];

pub const EVENT: CommandSpec = CommandSpec::new("event", "The event log vibestd records")
    .group("Agents & Tools")
    .summary("The event log vibestd records")
    .commands(EVENT_COMMANDS);

const SKILL_GET_ARGS: &[ArgSpec] = &[SKILL_NAME];
const SKILL_PATH_ARGS: &[ArgSpec] = &[SKILL_NAME.count(Count::Optional)];

const SKILL_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new("ls", "Each built-in skill with its description, as JSON"),
    CommandSpec::new("get", "Print a skill's SKILL.md as Markdown").args(SKILL_GET_ARGS),
    CommandSpec::new(
        "path",
        "Print the directory the built-in skills are in, or one skill's directory",
    )
    .args(SKILL_PATH_ARGS),
];

pub const SKILL: CommandSpec = CommandSpec::new(
    "skill",
    "The skills built into this vibest, the same version as the CLI: how agents use vibest. Works without vibestd and outside a repository",
)
.group("Agents & Tools")
.summary("Built-in skills: list, read and locate them")
.commands(SKILL_COMMANDS);
