use super::{ArgSpec, CommandSpec, Count, DefaultValue, FlagSpec, ParamSpec, ValueKind};

const COMPLETION_SHELLS: &[&str] = &["bash", "zsh", "fish"];

pub const STATUS: CommandSpec = CommandSpec::new(
    "status",
    "This vibest, whether vibestd is running, this machine's load when vibestd is running, and the terminal runtimes it has. Does not start vibestd",
)
.group("System")
.summary("This vibest, vibestd and the terminal runtimes");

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
    "Print the completion script for bash, zsh or fish to stdout. Hidden commands are left out. Install it once: vibest completion zsh > ~/.zfunc/_vibest (with ~/.zfunc in fpath before compinit), vibest completion bash > ~/.local/share/bash-completion/completions/vibest, or vibest completion fish > ~/.config/fish/completions/vibest.fish",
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
    "Update vibest the way it was installed. install.sh takes a GitHub release; npm takes that exact version from the registry, with the package manager that installed it. Then replaces the running vibestd and asks whether to restart agents still on the old version, keeping their conversations. A stable install updates to the newest stable release; a beta install updates to the newest release of either channel",
)
.group("System")
.summary("Update vibest the way it was installed")
.params(UPDATE_PARAMS);

const DAEMON_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::boolean(
    "foreground",
    "Run vibestd in this process. Its log is vibestd.log in the vibest home",
))];

const DAEMON_COMMANDS: &[CommandSpec] = &[CommandSpec::new(
    "restart",
    "Replace the running vibestd with this vibest, after you confirm. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations",
)];

pub const DAEMON: CommandSpec = CommandSpec::new(
    "daemon",
    "Start vibestd in the background. Exits 0 when it is already running",
)
.group("System")
.summary("Start or restart vibestd")
.params(DAEMON_PARAMS)
.commands(DAEMON_COMMANDS);

pub const CONNECT: CommandSpec = CommandSpec::new(
    "connect",
    "What another machine's vibestd runs over ssh. Joins stdin and stdout to this machine's vibestd, and starts it when it is not running. Not for direct use",
)
.hidden();

const AUTH_TARGET_DESC: &str = "Integration ID or name";
const AUTH_CREDENTIAL_DESC: &str = "Credential ID or label (opens an account picker when omitted)";
const AUTH_FORMATS: &[&str] = &["default", "json"];

const AUTH_LIST_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::new(
    "format",
    "Output format",
    ValueKind::Choice(AUTH_FORMATS),
    Count::Default(DefaultValue::Text("default")),
))];

pub(super) const AUTH_LOGIN_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::optional_string("target", AUTH_TARGET_DESC)),
    ParamSpec::Flag(FlagSpec::optional_string(
        "method",
        "Authentication method ID",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "answer",
        "Provider form answer (key=value; repeat for multiple fields)",
    )),
];

const AUTH_ACCOUNT_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::optional_string("target", AUTH_TARGET_DESC)),
    ParamSpec::Arg(ArgSpec::optional_string("credential", AUTH_CREDENTIAL_DESC)),
];

const AUTH_EXPORT_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::optional_string(
    "target",
    "Integration ID or name (exports every integration when omitted)",
))];

const AUTH_IMPORT_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::optional_string(
    "file",
    "JSON file to import (reads stdin when omitted)",
))];

const AUTH_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new("list", "list integrations and credentials").params(AUTH_LIST_PARAMS),
    CommandSpec::new("login", "connect an integration").params(AUTH_LOGIN_PARAMS),
    CommandSpec::new("logout", "log out of a saved account").params(AUTH_ACCOUNT_PARAMS),
    CommandSpec::new(
        "export",
        "print stored credentials, including secrets, as JSON",
    )
    .params(AUTH_EXPORT_PARAMS),
    CommandSpec::new("import", "import credentials exported by auth export")
        .params(AUTH_IMPORT_PARAMS),
    CommandSpec::new("switch", "switch the active account for an integration")
        .params(AUTH_ACCOUNT_PARAMS),
];

pub const AUTH: CommandSpec = CommandSpec::new("auth", "manage integrations and credentials")
    .group("System")
    .summary("Model provider integrations and saved keys")
    .commands(AUTH_COMMANDS);

pub const LOGIN: CommandSpec =
    CommandSpec::new("login", "Connect an integration (alias for auth login)")
        .hidden()
        .params(AUTH_LOGIN_PARAMS);
