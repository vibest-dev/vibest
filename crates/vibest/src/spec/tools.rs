use vibest_sock::Method;

use super::{ArgSpec, Call, CommandSpec, Count, FlagSpec, Out, ParamSpec, To, ValueKind, wire};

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

const HARNESS_LS_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::optional_string(
    "machine",
    "List another machine's harnesses. Asked each time",
))];

const HARNESS_OPTIONAL_ARG: ArgSpec = ArgSpec::optional_string("harness", "Only this harness");
const HARNESS_OPTIONAL_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(HARNESS_OPTIONAL_ARG)];

const HARNESS_MODELS_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(HARNESS_OPTIONAL_ARG),
    ParamSpec::Flag(PROVIDER_FLAG),
];

const HARNESS_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "ls",
        "Each harness: its binary, whether vibest can start it, the model it runs by default (null: the harness chooses) and, when it cannot start, why. --machine lists another machine's. This is the whole machine. A repository's own harness settings can change the default model in that project; vibest does not read them",
    )
    .params(HARNESS_LS_PARAMS),
    CommandSpec::new(
        "models",
        "The models each harness accepts, as the harness reports them. Start a session with one entry's harness, provider (null: leave it out) and model",
    )
    .params(HARNESS_MODELS_PARAMS),
    CommandSpec::new(
        "setup",
        "Set up a harness that needs a change outside vibest before vibest can start it (agy: register vibest's plugin in ~/.gemini/config/plugins.json). Shows the file and the exact change and asks before writing; a harness you decline stays unavailable. Leave the harness out to check every installed one. Only the user runs this",
    )
    .params(HARNESS_OPTIONAL_PARAMS),
];

pub const HARNESS: CommandSpec = CommandSpec::new("harness", "The harnesses vibest runs")
    .group("Agents & Tools")
    .summary("Harnesses: list, models and setup")
    .commands(HARNESS_COMMANDS);

const AGENT_LS_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(AGENT_MACHINE)];

const AGENT_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "ls",
        "Each agent definition with its description, the plugin that added it and the harness, provider and model it starts on when a run names none; invalid lists each definition file that failed to load and why",
    )
    .params(AGENT_LS_PARAMS),
];

pub const AGENT: CommandSpec = CommandSpec::new(
    "agent",
    "The agent definitions sessions run as: the builtin ones, one per file in ~/.vibest/agents (<id>.md) and those plugins add",
)
.group("Agents & Tools")
.summary("The agent definitions sessions run as")
.commands(AGENT_COMMANDS);

const MCP_LS_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::optional_string("server", "Optional server name")),
    ParamSpec::Arg(ArgSpec::optional_string(
        "tool",
        "Optional tool name to describe",
    )),
    ParamSpec::Flag(FlagSpec::boolean(
        "events",
        "List only SEP-3415 event types for the server",
    )),
    ParamSpec::Flag(FlagSpec::boolean(
        "skills",
        "List only SEP-2640 skills for the server",
    )),
    ParamSpec::Flag(FlagSpec::boolean(
        "types",
        "Print TypeScript declarations for CodeMode (all servers or one server)",
    )),
];

const MCP_ADD_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("server", "Server name")),
    ParamSpec::Arg(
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
    ),
    ParamSpec::Flag(FlagSpec::optional_string("url", "Remote MCP server URL")),
    ParamSpec::Flag(FlagSpec::optional_string(
        "cwd",
        "Working directory for a local MCP server",
    )),
    ParamSpec::Flag(FlagSpec::new(
        "exposure",
        "Tool exposure mode: skill, router, or direct (default skill)",
        ValueKind::Choice(EXPOSURE_CHOICES),
        Count::Optional,
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "bearer-token",
        "Bearer token or !command for a remote MCP server",
    )),
    ParamSpec::Flag(FlagSpec::optional_int(
        "idle-timeout",
        "Idle timeout in milliseconds before scale-to-zero eviction",
    )),
];

const MCP_SERVER_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::required_string(
    "server",
    "Server name",
))];
const MCP_SEARCH_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::required_string(
    "query",
    "Search text",
))];
const MCP_READ_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("server", "Server name")),
    ParamSpec::Arg(ArgSpec::required_string("uri", "Resource or skill:// URI")),
];

const MCP_CALL_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string(
        "server",
        "Server name or server.tool",
    )),
    ParamSpec::Arg(ArgSpec::optional_string(
        "tool",
        "Tool name (or JSON object when using server.tool)",
    )),
    ParamSpec::Arg(ArgSpec::optional_string(
        "json",
        "JSON object of tool arguments",
    )),
];

const MCP_EXEC_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::optional_string(
        "code",
        "JavaScript async body to execute",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "file",
        "Read JavaScript source from a file path",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "input",
        "JSON value bound to the global `input` variable",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "server",
        "Restrict mounted MCP servers (repeat for multiple servers)",
    )),
    ParamSpec::Flag(FlagSpec::optional_int(
        "timeout",
        "Execution timeout in milliseconds (default 30000)",
    )),
];

const MCP_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "ls",
        "List MCP servers, inspect a server (tools/skills/events), or describe one tool",
    )
    .params(MCP_LS_PARAMS),
    CommandSpec::new(
        "add",
        "Add or update a local or remote MCP server in ~/.vibest/mcp.json",
    )
    .params(MCP_ADD_PARAMS),
    CommandSpec::new(
        "remove",
        "Remove a configured MCP server and stop its connection",
    )
    .alias("rm")
    .params(MCP_SERVER_PARAMS),
    CommandSpec::new(
        "search",
        "Search cached MCP tools across all configured servers",
    )
    .params(MCP_SEARCH_PARAMS),
    CommandSpec::new(
        "read",
        "Read a SEP-2640 skill:// URI (with SHA-256 verification) or MCP resource",
    )
    .params(MCP_READ_PARAMS),
    CommandSpec::new(
        "call",
        "Invoke an MCP tool (<server> <tool> [json] or <server.tool> [json])",
    )
    .params(MCP_CALL_PARAMS),
    CommandSpec::new(
        "exec",
        "Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools",
    )
    .params(MCP_EXEC_PARAMS),
];

pub const MCP: CommandSpec = CommandSpec::new(
    "mcp",
    "Manage MCP servers, tools, SEP-2640 skills, SEP-3415 events, and resources",
)
.group("Agents & Tools")
.summary("MCP servers, tools, resources and CodeMode")
.commands(MCP_COMMANDS);

const AUTOMATION_CREATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string(
        "name",
        "Short label for this automation",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "at",
        "Run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "every",
        "Run periodically on a duration such as \"30 seconds\" or \"5 minutes\"",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "cron",
        "Run on a cron schedule such as \"0 9 * * 1-5\"",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "event-server",
        "MCP server name for a SEP-3415 push event trigger",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "event",
        "MCP event name for a SEP-3415 push event trigger",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "event-args",
        "JSON object of arguments for an MCP event subscription",
    )),
    ParamSpec::Flag(FlagSpec::optional_string("tz", "IANA time zone")),
    ParamSpec::Flag(FlagSpec::optional_string(
        "expires",
        "Expiration time (ISO, zoned wall-clock, or \"in 8 hours\")",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "prompt",
        "Prompt text to deliver when triggered",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "code",
        "CodeMode JavaScript gate body to run with 0 LLM tokens",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "code-file",
        "Read CodeMode JavaScript gate body from a file",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "args",
        "JSON value passed to CodeMode gate as input.args",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "session",
        "Target existing session id",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "agent",
        "Target agent definition to spawn a child session",
    )),
];

const AUTOMATION_LS_PARAMS: &[ParamSpec] = &[
    ParamSpec::Flag(FlagSpec::new(
        "status",
        "Filter by status: active, paused, or done",
        ValueKind::Choice(AUTOMATION_STATUS_CHOICES),
        Count::Optional,
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "session",
        "Filter by creating session id",
    )),
    ParamSpec::Flag(FlagSpec::optional_string("project", "Filter by project id")),
];

const AUTOMATION_ID_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(AUTOMATION_ID)];

const AUTOMATION_UPDATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(AUTOMATION_ID),
    ParamSpec::Flag(FlagSpec::optional_string(
        "at",
        "New trigger: run once at an ISO time, zoned wall-clock time, or \"in 10 minutes\"",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "every",
        "New trigger: run periodically on a duration such as \"5 minutes\"",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "cron",
        "New trigger: run on a cron schedule such as \"0 9 * * 1-5\"",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "tz",
        "IANA time zone of the new trigger",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "prompt",
        "New prompt text of a prompt automation",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "code",
        "New CodeMode JavaScript gate body of a code automation",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "code-file",
        "Read the new CodeMode JavaScript gate body from a file",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "session",
        "New target: deliver to this session",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "agent",
        "New target: deliver to a new session of this agent",
    )),
];

const AUTOMATION_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "create",
        "Create a scheduled (at/every/cron) or MCP event automation",
    )
    .params(AUTOMATION_CREATE_PARAMS),
    CommandSpec::new("ls", "List automations as JSON")
        .params(AUTOMATION_LS_PARAMS)
        .call(Call::new(
            Method::Get,
            "/api/automation",
            &[
                wire("status", "status", To::Query),
                wire("session", "sessionId", To::Query),
                wire("project", "projectId", To::Query),
            ],
            Out::Array,
        )),
    CommandSpec::new("get", "Show one automation as JSON")
        .params(AUTOMATION_ID_PARAMS)
        .call(automation_id_call(
            Method::Get,
            "/api/automation/{id}",
            Out::Object,
        )),
    CommandSpec::new("pause", "Pause an active automation")
        .params(AUTOMATION_ID_PARAMS)
        .call(automation_id_call(
            Method::Post,
            "/api/automation/{id}/pause",
            Out::Object,
        )),
    CommandSpec::new("resume", "Resume a paused automation")
        .params(AUTOMATION_ID_PARAMS)
        .call(automation_id_call(
            Method::Post,
            "/api/automation/{id}/resume",
            Out::Object,
        )),
    CommandSpec::new(
        "update",
        "Change an automation in place: its trigger, script or prompt, or target; only the given fields change. A new script is checked like create, and once it passes the failure count is cleared and a paused automation resumes",
    )
    .params(AUTOMATION_UPDATE_PARAMS),
    CommandSpec::new("remove", "Delete an automation")
        .alias("rm")
        .params(AUTOMATION_ID_PARAMS)
        .call(automation_id_call(
            Method::Delete,
            "/api/automation/{id}",
            Out::Removed,
        )),
    CommandSpec::new("run-now", "Execute an automation immediately once")
        .params(AUTOMATION_ID_PARAMS)
        .call(automation_id_call(
            Method::Post,
            "/api/automation/{id}/run-now",
            Out::Object,
        )),
];

const fn automation_id_call(method: Method, route: &'static str, out: Out) -> Call {
    Call::new(method, route, AUTOMATION_ID_WIRES, out)
}

const AUTOMATION_ID_WIRES: &[super::Wire] = &[wire("id", "id", To::Id)];

pub const AUTOMATION: CommandSpec =
    CommandSpec::new("automation", "Manage scheduled and MCP event automations")
        .group("Agents & Tools")
        .summary("Scheduled and MCP event automations")
        .commands(AUTOMATION_COMMANDS);

const MACHINE_ADD_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("name", "The name --machine uses")),
    ParamSpec::Arg(ArgSpec::required_string(
        "target",
        "An ssh target: user@host, user@host:port, or a Host from the ssh config",
    )),
];

const MACHINE_REMOVE_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::required_string("name", ""))];

const MACHINE_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new("add", "Connect to a machine's vibestd over ssh and keep it")
        .params(MACHINE_ADD_PARAMS),
    CommandSpec::new(
        "ls",
        "The machines this vibestd connects to: connection, runtimes, whether this machine shows their terminals, and their load (cores, CPU in use, memory, working executions; loadError when it cannot be read). JSON",
    ),
    CommandSpec::new(
        "remove",
        "Forget a machine and stop its connection. Agents there keep running; adding it again delivers their results",
    )
    .alias("rm")
    .params(MACHINE_REMOVE_PARAMS),
];

pub const MACHINE: CommandSpec = CommandSpec::new(
    "machine",
    "Machines this vibestd connects to over ssh, so vibest run --machine can run agents there. Only the user runs these",
)
.group("Agents & Tools")
.summary("Machines vibestd reaches over ssh")
.commands(MACHINE_COMMANDS);

const SKILL_GET_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(SKILL_NAME)];

const SKILL_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new("ls", "Each built-in skill with its description, as JSON"),
    CommandSpec::new("get", "Print a skill's SKILL.md as Markdown").params(SKILL_GET_PARAMS),
];

pub const SKILL: CommandSpec = CommandSpec::new(
    "skill",
    "The skills built into this vibest, the same version as the CLI: how agents use vibest. Works without vibestd and outside a repository",
)
.group("Agents & Tools")
.summary("Built-in skills: list and read them")
.commands(SKILL_COMMANDS);
