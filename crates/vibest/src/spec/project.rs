use super::{ArgSpec, CommandSpec, Count, DefaultValue, FlagSpec, ParamSpec, ValueKind};

const PROJECT_KIND_CHOICES: &[&str] = &["memories", "artifacts"];
const TASK_STATUS_CHOICES: &[&str] = &[
    "backlog",
    "todo",
    "in_progress",
    "in_review",
    "blocked",
    "done",
    "canceled",
];
const TEXT_DESC: &str =
    "The text, or - to read it from stdin. Put -- before it when it starts with -";
const TASK_REF: ArgSpec = ArgSpec::required_string(
    "task",
    "A task: its number (1 or T-1) in this project, its id (tsk_…), or a unique prefix of the id",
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

const PROJECT_UNARCHIVE_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ArgSpec::required_string(
    "project",
    "The project: its id (prj_…) or a unique prefix of it",
))];

const PROJECT_LS_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::boolean(
    "all",
    "Include archived projects",
))];

const PROJECT_SEARCH_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("query", "")),
    ParamSpec::Flag(FlagSpec::new(
        "kind",
        "Only this kind: memories or artifacts",
        ValueKind::Choice(PROJECT_KIND_CHOICES),
        Count::Optional,
    )),
];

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
        "Hide a project from vibest: its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list. Its repository and its project folder (memories, notes, artifacts, tasks) are kept, and running vibest in it again brings it back. Refused while it has live sessions, unless --force archives them first. Only the user runs this",
    )
    .params(PROJECT_ARCHIVE_PARAMS),
    CommandSpec::new(
        "unarchive",
        "Bring back an archived project with the same id, memories, tasks and history. Its paused automations stay paused. Only the user runs this",
    )
    .params(PROJECT_UNARCHIVE_PARAMS),
    CommandSpec::new(
        "ls",
        "The projects on this machine as JSON: id, directory and archivedAt. --all includes archived projects. Only the user runs this",
    )
    .params(PROJECT_LS_PARAMS),
    CommandSpec::new(
        "get",
        "The paths of the project folder and of its preferences.md, notes.md, memories and artifacts",
    ),
    CommandSpec::new(
        "search",
        "Search the project folder, ignoring case. Each hit is kind/path:line: text",
    )
    .params(PROJECT_SEARCH_PARAMS),
];

pub const PROJECT: CommandSpec = CommandSpec::new(
    "project",
    "This repository's project folder (VIBEST_PROJECT_DIR for agents): preferences.md, notes.md, memories/ and artifacts/. Read and write them with your file tools",
)
.group("Project")
.summary("The project folder: create, clone, add, move, archive, ls, get, search")
.commands(PROJECT_COMMANDS);

const TASK_CREATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string("title", "")),
    ParamSpec::Flag(FlagSpec::new(
        "status",
        "backlog, todo, in_progress, in_review, blocked, done or canceled",
        ValueKind::Choice(TASK_STATUS_CHOICES),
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

const TASK_UPDATE_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(TASK_REF),
    ParamSpec::Flag(FlagSpec::optional_string("title", "Its new title")),
    ParamSpec::Flag(FlagSpec::new(
        "status",
        "Its new status",
        ValueKind::Choice(TASK_STATUS_CHOICES),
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

const TASK_LS_PARAMS: &[ParamSpec] = &[ParamSpec::Flag(FlagSpec::new(
    "status",
    "Only tasks with this status",
    ValueKind::Choice(TASK_STATUS_CHOICES),
    Count::Optional,
))];

const TASK_GET_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(TASK_REF)];

const TASK_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "create",
        "Create a task in this project; its status is todo unless --status says otherwise",
    )
    .params(TASK_CREATE_PARAMS),
    CommandSpec::new(
        "update",
        "Change a task's title, status, sessions or artifacts. A task changes only when told",
    )
    .params(TASK_UPDATE_PARAMS),
    CommandSpec::new("ls", "This project's tasks, by number").params(TASK_LS_PARAMS),
    CommandSpec::new("get", "One task").params(TASK_GET_PARAMS),
];

pub const TASK: CommandSpec = CommandSpec::new(
    "task",
    "The project's tasks: numbered work items (T-1, T-2, …) with a status, the sessions working on them and their artifacts. Prints JSON",
)
.group("Project")
.summary("The project's numbered tasks")
.commands(TASK_COMMANDS);

const ATTENTION_OPEN_PARAMS: &[ParamSpec] = &[
    ParamSpec::Arg(ArgSpec::required_string(
        "summary",
        "What the user needs to decide or do",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "task",
        "The task it is about: its number (1 or T-1) or id (tsk_…)",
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

const ATTENTION_GET_PARAMS: &[ParamSpec] = &[ParamSpec::Arg(ATTENTION_REF)];

const ATTENTION_COMMANDS: &[CommandSpec] = &[
    CommandSpec::new(
        "open",
        "Ask the user for a decision, a review or help with a blocker. From a session the item names that session, and the user's answer comes to it as a message",
    )
    .params(ATTENTION_OPEN_PARAMS),
    CommandSpec::new(
        "reply",
        "Answer an open item: the message goes to its session as yours, and the item is resolved. Only the user runs this",
    )
    .params(ATTENTION_REPLY_PARAMS),
    CommandSpec::new(
        "resolve",
        "Close an item without answering it (an agent withdraws its own question once it no longer needs it), or, for the user, every open item with --all",
    )
    .params(ATTENTION_RESOLVE_PARAMS),
    CommandSpec::new(
        "ls",
        "This project's open items, the most recently changed first",
    )
    .params(ATTENTION_LS_PARAMS),
    CommandSpec::new("get", "One attention item").params(ATTENTION_GET_PARAMS),
];

pub const ATTENTION: CommandSpec = CommandSpec::new(
    "attention",
    "The user's attention queue: decisions, reviews and blockers that need a person. An agent has one open item at a time; opening another updates it. Prints JSON",
)
.group("Project")
.summary("The user's queue of decisions, reviews and blockers")
.commands(ATTENTION_COMMANDS);

const WORKTREE_LS_PARAMS: &[ParamSpec] = &[
    ParamSpec::Flag(FlagSpec::optional_string(
        "project",
        "Only this project: its id, or its folder (on --machine, a path on that machine)",
    )),
    ParamSpec::Flag(FlagSpec::optional_string(
        "machine",
        "Ask another machine (vibest machine ls); it lists its own worktrees",
    )),
];

const WORKTREE_COMMANDS: &[CommandSpec] = &[CommandSpec::new(
    "ls",
    "The worktrees vibest made, grouped by project, as JSON. Each has its path, and for every repository in it (one, or one folder each in a project of several) that repository's folder, its branch or detached commit, and its state computed now with git: dirty with the number of changed files, unsaved (commits on no branch, lost if the worktree is removed), or clean. Sessions whose recorded directory is that worktree are listed with their id, title, and whether they are live or archived. --project limits the list to one project. --machine asks another machine, which answers for its own projects",
)
.params(WORKTREE_LS_PARAMS)];

pub const WORKTREE: CommandSpec = CommandSpec::new(
    "worktree",
    "Worktrees vibest made for projects on this machine",
)
.group("Project")
.summary("The worktrees vibest made for sessions")
.commands(WORKTREE_COMMANDS);
