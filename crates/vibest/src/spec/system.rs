use super::{ArgSpec, CommandSpec, Count, DefaultValue, FlagSpec, ParamSpec, ValueKind};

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

pub const STATUS: CommandSpec = CommandSpec::new(
    "status",
    "This vibest, whether vibestd is running, this machine's load when vibestd is running, and the terminal runtimes it has. Does not start vibestd",
)
.group("System")
.summary("This vibest, vibestd and the terminal runtimes");

const SERVER_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "start",
        "Start vibestd in the background. Exits 0 when it is already running",
    ),
    CommandSpec::new(
        "stop",
        "Stop vibestd. Agents keep running in their terminals. May refuse while work is still finishing. Exits 0 when it is not running",
    ),
    CommandSpec::new(
        "status",
        "Whether vibestd is running, with its pid, version, socket and log file. Does not start vibestd",
    ),
    CommandSpec::new(
        "restart",
        "Replace the running vibestd with this vibest, after you confirm. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations",
    ),
];

pub const SERVER: CommandSpec = CommandSpec::new(
    "server",
    "Start, stop, restart or inspect vibestd, the background process every vibest command talks to",
)
.group("System")
.summary("Start, stop, restart or inspect vibestd")
.commands(SERVER_COMMANDS);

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

const AUTH_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new("list", "list integrations and credentials").params(AUTH_LIST_PARAMS),
    CommandSpec::new("login", "connect an integration").params(AUTH_LOGIN_PARAMS),
    CommandSpec::new("logout", "log out of a saved account").params(AUTH_ACCOUNT_PARAMS),
    CommandSpec::new("switch", "switch the active account for an integration")
        .params(AUTH_ACCOUNT_PARAMS),
];

pub const AUTH: CommandSpec = CommandSpec::new("auth", "manage integrations and credentials")
    .group("System")
    .summary("Model provider integrations and saved keys")
    .commands(AUTH_COMMANDS);

const SECRET_FORMATS: &[&str] = &["default", "json"];

const SECRET_FORMAT: ParamSpec = ParamSpec::Flag(FlagSpec::new(
    "format",
    "Output format",
    ValueKind::Choice(SECRET_FORMATS),
    Count::Default(DefaultValue::Text("default")),
));

const SECRET_NAME: ParamSpec = ParamSpec::Arg(ArgSpec::required_string(
    "name",
    "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)",
));

const SECRET_LIST_PARAMS: &[ParamSpec] = &[SECRET_FORMAT];

const SECRET_HAS_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(
        ArgSpec::required_string("names", "Secret names").count(Count::Repeated {
            min: Some(1),
            max: None,
            optional: false,
        }),
    ),
    SECRET_FORMAT,
];

const SECRET_GET_PARAMS: &[ParamSpec] = &[
    SECRET_NAME,
    ParamSpec::Flag(FlagSpec::boolean(
        "reveal",
        "Print the value (the user only; refused in agent sessions)",
    )),
];

const SECRET_SET_PARAMS: &[ParamSpec] = &[
    SECRET_NAME,
    ParamSpec::Flag(FlagSpec::optional_string(
        "description",
        "What the secret is for",
    )),
];

const SECRET_RM_PARAMS: &[ParamSpec] = &[SECRET_NAME];

const SECRET_IMPORT_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::required_string(
    "file",
    ".env file to import",
))];

const SECRET_READ_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::required_string(
    "file",
    "File to read",
))];

const SECRET_WRITE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("file", "File to write")),
    ParamSpec::Flag(FlagSpec::optional_string(
        "content",
        "Content with <vibest-secret:NAME> placeholders (default: stdin)",
    )),
];

const SECRET_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new("list", "list secret names, never values").params(SECRET_LIST_PARAMS),
    CommandSpec::new("has", "check that secrets exist (exit 0 only when all do)")
        .params(SECRET_HAS_PARAMS),
    CommandSpec::new(
        "get",
        "show a secret's description; --reveal prints the value",
    )
    .params(SECRET_GET_PARAMS),
    CommandSpec::new("set", "store a secret, read with echo off or from stdin")
        .params(SECRET_SET_PARAMS),
    CommandSpec::new("rm", "remove a secret").params(SECRET_RM_PARAMS),
    CommandSpec::new("import", "import the values of a .env file").params(SECRET_IMPORT_PARAMS),
    CommandSpec::new(
        "read",
        "print a file with stored values shown as <vibest-secret:NAME> placeholders",
    )
    .params(SECRET_READ_PARAMS),
    CommandSpec::new(
        "write",
        "write a file, replacing <vibest-secret:NAME> placeholders with stored values",
    )
    .params(SECRET_WRITE_PARAMS),
];

pub const SECRET: CommandSpec = CommandSpec::new("secret", "manage secrets agents use by name")
    .group("System")
    .summary("Secrets stored by the user and used by name")
    .commands(SECRET_COMMANDS);

pub const LOGIN: CommandSpec =
    CommandSpec::new("login", "Connect an integration (alias for auth login)")
        .hidden()
        .params(AUTH_LOGIN_PARAMS);
