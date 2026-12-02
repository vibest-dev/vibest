use super::{ArgSpec, CommandSpec, Count, FlagSpec, ParamSpec, ValueKind};

const COMPLETION_SHELLS: &[&str] = &["bash", "zsh", "fish"];

pub const ONBOARD: CommandSpec = CommandSpec::new(
    "onboard",
    "Set up where vibest runs agents and which coding agent it starts: pick a terminal runtime (offering to install herdr-core when none is found) and a harness, and save both as defaults in vibest.json; an installed harness that needs a change outside vibest is offered as in vibest harness setup. Works outside a git repository. Only the user runs this",
)
.group("System")
.summary("Choose the default runtime and harness");

pub const DOCTOR: CommandSpec = CommandSpec::new(
    "doctor",
    "Check that vibest can work here: the harnesses, vibestd, the runtimes agents run in, and plugins. Each problem says how to fix it. Starts vibestd when it is not running",
)
.group("System")
.summary("Check that vibest can work here");

const COMPLETION_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec {
    name: "shell",
    description: "The shell to complete in",
    kind: ValueKind::Choice(COMPLETION_SHELLS),
    metavar: None,
    count: Count::Required,
})];

pub const COMPLETION: CommandSpec = CommandSpec::new(
    "completion",
    "Print the completion script for bash, zsh or fish to stdout, the same one --completions <shell> prints. Hidden commands are left out. Install it once: vibest completion zsh > ~/.zfunc/_vibest (with ~/.zfunc in fpath before compinit), vibest completion bash > ~/.local/share/bash-completion/completions/vibest, or vibest completion fish > ~/.config/fish/completions/vibest.fish",
)
.group("System")
.summary("Print a shell completion script")
.params(COMPLETION_PARAMS);

const UPDATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Flag(FlagSpec::boolean(
        "beta",
        "Update to the newest release, beta or stable",
    )),
    ParamSpec::Flag(FlagSpec::boolean(
        "stable",
        "Update to the newest stable release only",
    )),
    ParamSpec::Flag(FlagSpec::boolean(
        "yes",
        "Restart agents still on the old version without asking. For a shell with no terminal",
    )),
    ParamSpec::Flag(FlagSpec::optional_int("restart-agents-after", "").hidden()),
];

pub const UPDATE: CommandSpec = CommandSpec::new(
    "update",
    "Update vibest the way it was installed. install.sh takes a GitHub release; npm takes that exact version from the registry, with the package manager that installed it. The new one is tried aside first and must open the database. Then replaces the running vibestd and asks whether to restart agents still on the old version, keeping their conversations. A stable install updates to the newest stable release; a beta install updates to the newest release of either channel",
)
.group("System")
.summary("Update vibest the way it was installed")
.alias("upgrade")
.params(UPDATE_PARAMS);

const HERDR_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "startup",
        "Ask vibestd for live sessions and republish their pane metadata",
    ),
    CommandSpec::new(
        "open-entry",
        "Open or focus the entry session of the project in the herdr context",
    ),
    CommandSpec::new(
        "run",
        "Read a prompt from this pane and start a subagent in that project",
    ),
    CommandSpec::new("stop", "Stop the session in the focused pane"),
    CommandSpec::new(
        "runs",
        "Print live sessions for the project in the herdr context",
    ),
    CommandSpec::new(
        "subscriptions",
        "Print subscription usage, or unknown when it is not available",
    ),
    CommandSpec::new("palette", "A numbered menu of the herdr plugin actions"),
];

pub const HERDR: CommandSpec = CommandSpec::new(
    "herdr",
    "Commands the herdr plugin runs. The project directory comes from HERDR_PLUGIN_CONTEXT_JSON, not the working directory.",
)
.hidden()
.commands(HERDR_COMMANDS);

const DAEMON_PARAMS: &[ParamSpec] = &[
    ParamSpec::Flag(FlagSpec::boolean(
        "foreground",
        "Run vibestd in this process. Its log is vibestd.log in the vibest home",
    )),
    ParamSpec::Flag(FlagSpec::boolean("import", "").hidden()),
];

const DAEMON_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "restart",
        "Replace the running vibestd with this vibest, after you confirm. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations",
    ),
    CommandSpec::new(
        "import-check",
        "Check that this vibest can open the current database",
    ),
];

pub const DAEMON: CommandSpec = CommandSpec::new(
    "daemon",
    "Start vibestd in the background. Exits 0 when it is already running",
)
.group("System")
.summary("Start, restart or check vibestd")
.params(DAEMON_PARAMS)
.commands(DAEMON_COMMANDS);

pub const CONNECT: CommandSpec = CommandSpec::new(
    "connect",
    "What another machine's vibestd runs over ssh. Joins stdin and stdout to this machine's vibestd, and starts it when it is not running. Not for direct use",
)
.hidden();
