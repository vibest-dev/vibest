use super::{ArgSpec, CommandSpec, Count, DefaultValue, FlagSpec, ParamSpec, TEXT_DESC, ValueKind};

const ID_DESC: &str = "A session id (ses_…), or a unique prefix of one";
const SESSION_ID: ArgSpec = ArgSpec::required_string("id", ID_DESC);
const SESSION_MACHINE: FlagSpec = FlagSpec::optional_string(
    "machine",
    "Target a session on another machine (vibest machine ls)",
);
const SESSION_FLAG: FlagSpec = FlagSpec::optional_string(
    "session",
    "The runtime's session to use, instead of the one this terminal is in. Bare vibest refuses it inside a runtime's terminal",
);

pub const ENTRY_PARAMS: &[ParamSpec] = &[
    ParamSpec::Flag(FlagSpec::boolean(
        "new",
        "Start a new conversation instead of reopening the current one",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "harness",
        "The harness for the entry session. Leave it out to keep the current one. On a project's first start, leave it out to use Claude when Claude can start",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "provider",
        "The provider for --model. Used only when you pass it; leaving it out does not keep the previous one",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "model",
        "The model for the entry session. Used only when you pass it. Leaving it out, including with --new, does not keep the previous model",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "agent",
        "The agent definition a new entry conversation runs as (default coordinator; see vibest agent ls). A conversation keeps the agent it started with: naming another needs --new",
    )),
    ParamSpec::Flag(SESSION_FLAG),
    ParamSpec::Flag(
        FlagSpec::boolean(
            "detach",
            "Open the entry session in a new background pane without attaching to it",
        )
        .aliases(&["d"]),
    ),
    ParamSpec::Flag(FlagSpec::optional_string(
        "runtime",
        "The terminal runtime the entry session runs in. Overrides what this terminal's environment detects; required when none is detected",
    )),
];

const RUN_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(
        ArgSpec::required_string(
            "harness and prompt",
            "The harness, then the prompt. Leave the harness out to use your harness, provider and model. Name a harness to switch; then leave --provider and --model out for that harness's default. The prompt is literal text, or - for stdin. Put -- before a prompt that starts with -",
        )
        .metavar("[<harness>] <prompt>")
        .count(Count::Repeated {
            min: Some(1),
            max: Some(2),
            optional: false,
        }),
    ),
    ParamSpec::Flag(FlagSpec::optional_string(
        "title",
        "A few words for what the agent does: its pane title, and the line its results show. Default: the start of the task",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "provider",
        "The provider. With the harness left out, leave this out to use the caller's provider. With a harness named, leave it out for that harness's default. A harness with no provider option refuses it",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "model",
        "The model. With the harness left out, leave this out to use the caller's model. With a harness named, leave it out for that harness's default. See vibest harness models",
    )),
    ParamSpec::Flag(FlagSpec::new(
        "env",
        "KEY=VALUE for the harness. Not saved: pass it again when the session opens a new terminal",
        ValueKind::KeyValue,
        Count::Repeated {
            min: Some(1),
            max: None,
            optional: true,
        },
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "share",
        "A session id (ses_…), or a unique prefix of one. Run in its directory, on its runtime and machine, in a pane split from its pane, instead of a new worktree. The directory goes when the last live session in it is archived",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "runtime",
        "The terminal runtime for this session. Default: the --share session's, otherwise its parent's",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "machine",
        "Run it on another machine (vibest machine ls), in that machine's checkout of this repository at this commit. Results come to this project's session, or stay for vibest result <id> --machine <machine> when there is none",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "project",
        "With --machine: the project of that machine to run in, by its id (or a unique prefix of at least 8 characters) or its folder name; it must still hold this project's repositories at these commits. Needed when that machine has several such projects",
    )),
    ParamSpec::Flag(FlagSpec::new(
        "agent",
        "The agent definition: its system prompt and tool rules. An unknown id lists the registered ones. Default: general",
        ValueKind::String,
        Count::Default(DefaultValue::Text("general")),
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "file",
        "Attach this file. It is copied into the project folder for the new session, and the task ends with a line naming the copy. Repeat for each file. A file over 10 MiB, or one that cannot be read, refuses the run",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "from",
        "Allow this session to send messages to the new session. Repeat for each session",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "to",
        "Allow the new session to send messages to this session. Repeat for each session",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "with",
        "Allow bidirectional messages between this session and the new session. Repeat for each session",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "issue",
        "A project issue (1, I-1 or an iss_ id prefix) to put the new session on: it sees the issue in its session facts and gets VIBEST_ISSUE_ID. Without it the new session is on no issue",
    )),
    ParamSpec::Flag(SESSION_FLAG),
];

pub const RUN: CommandSpec = CommandSpec::new(
    "run",
    "Start a session on a task and print its id. Only an agent in a session runs this; a person opens a session with bare vibest. Leave the harness out to use your own harness, provider and model. An execution end sends nothing: the session messages with vibest send, and its latest reply is vibest result. Each session gets its own worktree, detached and on no branch; in a project of several repositories, one worktree of each, side by side. Do not tell the session to make its own worktree, clone or copy. A plugin's harness choice shows on the session in vibest ls",
)
.group("Sessions")
.summary("Start a session on a task and print its id")
.params(RUN_PARAMS);

const LS_PARAMS: &[ParamSpec] = &[
    ParamSpec::Flag(
        FlagSpec::boolean(
            "all",
            "Include sessions that are not running, archived ones too",
        )
        .aliases(&["a"]),
    ),
    ParamSpec::Flag(FlagSpec::optional_string(
        "issue",
        "Only the sessions on this issue (1, I-1 or an iss_ id prefix), whatever their state",
    )),
];

pub const LS: CommandSpec = CommandSpec::new(
    "ls",
    "Sessions that have not exited, as JSON: each session's agent, the issues it is on, its state (waiting for a slot, running, idle, stopped, refused or archived), its harness, provider and model, its task cut to 500 characters, and its latest result. vibest result has the full task",
)
.group("Sessions")
.summary("List sessions that have not exited, as JSON")
.params(LS_PARAMS);

const SESSION_TARGET_PARAMS: &[ParamSpec] =
    &[ParamSpec::Arg(SESSION_ID), ParamSpec::Flag(SESSION_MACHINE)];

const SEND_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(SESSION_ID),
    ParamSpec::Flag(SESSION_MACHINE),
    ParamSpec::Arg(ArgSpec::required_string("message", TEXT_DESC)),
];

pub const SEND: CommandSpec = CommandSpec::new(
    "send",
    "Queue a message for a session and print at once. It is delivered when the session is idle, and does not interrupt a running execution. For a resumable session started with vibest run, sending after its pane closes or its harness exits reopens the conversation in a new pane",
)
.group("Sessions")
.summary("Queue a message for a session")
.params(SEND_PARAMS);

pub const RESULT: CommandSpec = CommandSpec::new(
    "result",
    "A session, as JSON. For an id that exists the object is always returned; reply is null until the first result. Test reply, not the object",
)
.group("Sessions")
.summary("A session and its latest reply, as JSON")
.params(SESSION_TARGET_PARAMS);

const PEEK_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(SESSION_ID),
    ParamSpec::Flag(SESSION_MACHINE),
    ParamSpec::Flag(
        FlagSpec::optional_int(
            "lines",
            "How many of the last lines to print, at most 500. Default 30",
        )
        .aliases(&["n"]),
    ),
];

pub const PEEK: CommandSpec = CommandSpec::new(
    "peek",
    "Print the last lines of a session's terminal, as plain text, read now. Look here when a result says the execution ended without a reply or did not start. Not the entry session",
)
.group("Sessions")
.summary("Print the last lines of a session's terminal")
.params(PEEK_PARAMS);

pub const INTERRUPT: CommandSpec = CommandSpec::new(
    "interrupt",
    "Stop a session's running execution. The session stays, and that execution sends no reply. Not the entry session: end that one in its terminal",
)
.group("Sessions")
.summary("Stop a session's running execution")
.params(SESSION_TARGET_PARAMS);

pub const STOP: CommandSpec = CommandSpec::new(
    "stop",
    "End the session process and keep the session; the next vibest send resumes it",
)
.group("Sessions")
.summary("End a session process; the next send resumes it")
.params(SESSION_TARGET_PARAMS);

const HANDOFF_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(SESSION_ID),
    ParamSpec::Flag(FlagSpec::optional_string(
        "harness",
        "The harness to run the session on. Leave it out to keep the current one; then --provider and --model change only what you pass",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "provider",
        "The provider. With --harness, leave it out for that harness's default",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "model",
        "The model. With --harness or --provider, leave it out for the default. See vibest harness models",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "machine",
        "The machine to run the session on (vibest machine ls)",
    )),
];

pub const HANDOFF: CommandSpec = CommandSpec::new(
    "handoff",
    "hand this session over to another harness, provider, model or machine; the session id and conversation continue",
)
.group("Sessions")
.summary("hand this session over to another harness, provider, model or machine; the session id and conversation continue")
.params(HANDOFF_PARAMS);

const ARCHIVE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(SESSION_ID),
    ParamSpec::Flag(SESSION_MACHINE),
    ParamSpec::Flag(FlagSpec::boolean(
        "keep-worktree",
        "End the session and keep its worktree",
    )),
];

pub const ARCHIVE: CommandSpec = CommandSpec::new(
    "archive",
    "End a session for good. Closes its terminal and removes a clean worktree. Keeps the record, its messages, replies and branch. Not the entry session: end that one in its terminal",
)
.group("Sessions")
.summary("End a session for good and remove its clean worktree")
.params(ARCHIVE_PARAMS);

const LINK_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(
        ArgSpec::required_string("id", "Session ids (ses_…), or unique prefixes of them").count(
            Count::Repeated {
                min: Some(1),
                max: None,
                optional: false,
            },
        ),
    ),
    ParamSpec::Flag(SESSION_MACHINE),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "to",
        "Link or unlink directed edges from the positional sessions to each --to session",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "to-machine",
        "With --to: target --to sessions on another machine",
    )),
    ParamSpec::Flag(FlagSpec::boolean(
        "chain",
        "Link or unlink directed edges in sequence: id1 -> id2 -> id3",
    )),
];

const SESSION_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "link",
        "Add messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
    )
    .params(LINK_PARAMS),
    CommandSpec::new(
        "unlink",
        "Remove messaging links between sessions: positional ids for all-to-all mutual links, --to for directed links, or --chain for a directed chain",
    )
    .params(LINK_PARAMS),
];

pub const SESSION: CommandSpec = CommandSpec::new(
    "session",
    "Manage messaging links between sessions in a project",
)
.group("Sessions")
.summary("Messaging links between sessions")
.commands(SESSION_COMMANDS);
