use vibest_sock::Method;

use super::To::{Body, BodyList, BodyStdin, BodyTrue, Path, Query, QueryBool};
use super::{
    ArgSpec, Call, CommandSpec, Count, DefaultValue, FlagSpec, Out, ParamSpec, TEXT_DESC,
    ValueKind, wire,
};

const ISSUE_STATUS_CHOICES: &[&str] = &[
    "backlog",
    "todo",
    "in_progress",
    "in_review",
    "blocked",
    "done",
    "canceled",
];
const ISSUE_REF: ArgSpec = ArgSpec::required_string(
    "issue",
    "An issue: its number (1 or I-1) in this project, its id (iss_…), or a unique prefix of the id",
);
const ATTENTION_REF: ArgSpec = ArgSpec::required_string(
    "id",
    "An attention item id (att_…), or a unique prefix of one",
);

const PROJECT_CREATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string(
        "directory",
        "The project directory to create, or an empty directory to use",
    )),
    ParamSpec::Flag(FlagSpec::new(
        "from",
        "A git repository to copy in, as a folder named after it. Repeat for each repository",
        ValueKind::String,
        Count::Repeated {
            min: Some(1),
            max: None,
            optional: false,
        },
    )),
];

const PROJECT_CLONE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("url", "")),
    ParamSpec::Flag(FlagSpec::optional_string(
        "machine",
        "Clone on this machine (vibest machine ls) instead of here",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "dir",
        "The folder to clone into; with --machine a relative folder is under that machine's cloneDirectory",
    )),
];

const PROJECT_ADD_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(
    ArgSpec::required_string("directory", "").count(Count::Default(DefaultValue::Text("."))),
)];

const PROJECT_MOVE_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::required_string(
    "old-directory",
    "",
))];

const PROJECT_ARCHIVE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(
        ArgSpec::required_string(
            "project",
            "The project: its id (prj_…), a unique prefix of it, or its directory. Default: here",
        )
        .count(Count::Default(DefaultValue::Text("."))),
    ),
    ParamSpec::Flag(FlagSpec::boolean(
        "force",
        "Archive the project's live sessions too",
    )),
];

const PROJECT_LS_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::boolean(
    "all",
    "Include archived projects",
))];

const PROJECT_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "create",
        "For working on several repositories together. One git repository is already a project: cd into it and run vibest. Copies each repository into a new directory, one folder each, and leaves your originals untouched. The new directory must not be inside a git repository. Example: vibest project create ~/work/combo --from ~/code/shop --from ~/code/admin. Only the user runs this",
    )
    .params(PROJECT_CREATE_PARAMS),
    CommandSpec::new(
        "clone",
        "Clone a git repository (any URL: ssh or https, any host) and record it as a project, here or with --machine on another machine; it clones the default branch, and vibest run --machine still needs the exact commit there. The folder is --dir, or the repository name under cloneDirectory in vibest.json (default ~/code) of the machine that clones; a folder that is not empty is refused. Prints git's progress on stderr, then the project id and folder",
    )
    .params(PROJECT_CLONE_PARAMS),
    CommandSpec::new(
        "add",
        "Record a checkout as a project without opening an entry session, so another machine can run agents in it. Only the user runs this",
    )
    .params(PROJECT_ADD_PARAMS),
    CommandSpec::new(
        "move",
        "Continue, here, the project recorded at an old directory: same id, memories and sessions. Run it inside the repository at its new place, and only when the old directory is gone. Prints git worktree repair for each of your worktrees outside vibest's. Only the user runs this",
    )
    .params(PROJECT_MOVE_PARAMS),
    CommandSpec::new(
        "archive",
        "Hide a project from vibest: its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list. Its repository and its project folder (memories, notes, artifacts, issues) are kept, and running vibest in it again brings it back. Refused while it has live sessions, unless --force archives them first. Only the user runs this",
    )
    .params(PROJECT_ARCHIVE_PARAMS),
    CommandSpec::new(
        "ls",
        "The projects on this machine as JSON: id, directory and archivedAt. --all includes archived projects. Only the user runs this",
    )
    .params(PROJECT_LS_PARAMS),
];

pub const PROJECT: CommandSpec = CommandSpec::new(
    "project",
    "This repository's project folder (VIBEST_PROJECT_DIR for agents): preferences.md, notes.md, memories/ and artifacts/. Read and write them with your file tools",
)
.group("Project")
.summary("Projects: create, clone, add, move, archive, ls")
.commands(PROJECT_COMMANDS);

const ISSUE_CREATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("title", "")),
    ParamSpec::Flag(FlagSpec::new(
        "status",
        "backlog, todo, in_progress, in_review, blocked, done or canceled",
        ValueKind::Choice(ISSUE_STATUS_CHOICES),
        Count::Optional,
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "session",
        "A session working on it (ses_… or a unique prefix). Repeat for each",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "artifact",
        "An artifact of it: artifacts/<path> in the project folder, or an http(s) URL. Repeat for each",
    )),
];

const ISSUE_REF_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ISSUE_REF)];

const ISSUE_UPDATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ISSUE_REF),
    ParamSpec::Flag(FlagSpec::optional_string("title", "Its new title")),
    ParamSpec::Flag(FlagSpec::new(
        "status",
        "Its new status",
        ValueKind::Choice(ISSUE_STATUS_CHOICES),
        Count::Optional,
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "add-session",
        "Link a session to it. Repeat for each",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "remove-session",
        "Unlink a session from it. Repeat for each",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "add-artifact",
        "Add an artifact: artifacts/<path> in the project folder, or an http(s) URL. Repeat for each",
    )),
    ParamSpec::Flag(FlagSpec::repeated_string(
        "remove-artifact",
        "Remove an artifact. Repeat for each",
    )),
];

const ISSUE_LS_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::new(
    "status",
    "Only issues with this status",
    ValueKind::Choice(ISSUE_STATUS_CHOICES),
    Count::Optional,
))];

const ISSUE_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "create",
        "Create an issue in this project; its status is todo unless --status says otherwise",
    )
    .params(ISSUE_CREATE_PARAMS)
    .call(Call::new(
        Method::Post,
        "/api/issue",
        &[
            wire("title", "title", Body),
            wire("status", "status", Body),
            wire("session", "sessions", BodyList),
            wire("artifact", "artifacts", BodyList),
        ],
        Out::Object,
    )),
    CommandSpec::new(
        "update",
        "Change an issue's title, status, sessions or artifacts. An issue changes only when told",
    )
    .params(ISSUE_UPDATE_PARAMS)
    .call(Call::new(
        Method::Patch,
        "/api/issue/{issue}",
        &[
            wire("issue", "issue", Path),
            wire("title", "title", Body),
            wire("status", "status", Body),
            wire("add-session", "addSessions", BodyList),
            wire("remove-session", "removeSessions", BodyList),
            wire("add-artifact", "addArtifacts", BodyList),
            wire("remove-artifact", "removeArtifacts", BodyList),
        ],
        Out::Object,
    )),
    CommandSpec::new("ls", "This project's issues, by number")
        .params(ISSUE_LS_PARAMS)
        .call(Call::new(
            Method::Get,
            "/api/issue",
            &[wire("status", "status", Query)],
            Out::Array,
        )),
    CommandSpec::new("get", "One issue")
        .params(ISSUE_REF_PARAMS)
        .call(Call::new(
            Method::Get,
            "/api/issue/{issue}",
            &[wire("issue", "issue", Path)],
            Out::Object,
        )),
];

pub const ISSUE: CommandSpec = CommandSpec::new(
    "issue",
    "The project's issues: numbered work items (I-1, I-2, …) with a status, the sessions working on them and their artifacts. Prints JSON",
)
.group("Project")
.summary("The project's numbered issues")
.commands(ISSUE_COMMANDS);

const ATTENTION_OPEN_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string(
        "summary",
        "What the user needs to decide or do",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "issue",
        "The issue it is about: its number (1 or I-1) or id (iss_…)",
    )),
];

const ATTENTION_REPLY_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ATTENTION_REF),
    ParamSpec::Arg(ArgSpec::required_string("message", TEXT_DESC)),
];

const ATTENTION_RESOLVE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ATTENTION_REF.count(Count::Optional)),
    ParamSpec::Flag(FlagSpec::boolean(
        "all",
        "Every open item of this project (the user only)",
    )),
];

const ATTENTION_LS_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::boolean(
    "all",
    "Resolved items too",
))];

const ATTENTION_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "open",
        "Ask the user for a decision, a review or help with a blocker. From a session the item names that session, and the user's answer comes to it as a message",
    )
    .params(ATTENTION_OPEN_PARAMS)
    .call(Call::new(
        Method::Post,
        "/api/attention",
        &[
            wire("summary", "summary", Body),
            wire("issue", "issue", Body),
        ],
        Out::Object,
    )),
    CommandSpec::new(
        "reply",
        "Answer an open item: the message goes to its session as yours, and the item is resolved. Only the user runs this",
    )
    .params(ATTENTION_REPLY_PARAMS)
    .call(Call::new(
        Method::Post,
        "/api/attention/{id}/reply",
        &[
            wire("id", "id", Path),
            wire("message", "message", BodyStdin),
        ],
        Out::Object,
    )),
    CommandSpec::new(
        "resolve",
        "Close an item without answering it (an agent withdraws its own question once it no longer needs it), or, for the user, every open item with --all",
    )
    .params(ATTENTION_RESOLVE_PARAMS)
    .call(Call::new(
        Method::Post,
        "/api/attention/resolve",
        &[wire("id", "id", Body), wire("all", "all", BodyTrue)],
        Out::Array,
    )),
    CommandSpec::new(
        "ls",
        "This project's open items, the most recently changed first",
    )
    .params(ATTENTION_LS_PARAMS)
    .call(Call::new(
        Method::Get,
        "/api/attention",
        &[wire("all", "all", QueryBool)],
        Out::Array,
    )),
];

pub const ATTENTION: CommandSpec = CommandSpec::new(
    "attention",
    "The user's attention queue: decisions, reviews and blockers that need a person. An agent has one open item at a time; opening another updates it. Prints JSON",
)
.group("Project")
.summary("The user's queue of decisions, reviews and blockers")
.commands(ATTENTION_COMMANDS);
