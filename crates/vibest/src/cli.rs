use std::ffi::OsString;
use std::process::ExitCode;

use clap::{Arg, ArgAction, ArgMatches, Args, CommandFactory, FromArgMatches, Parser, Subcommand};

use crate::commands::auth::{AuthCommand, LoginArgs};
use crate::commands::automation::{
    AutomationCreateOptions, AutomationUpdateOptions, run_create, run_update,
};
use crate::commands::catalog::CatalogCommand;
use crate::commands::default::DefaultCommand;
use crate::commands::machine::MachineCommand;
use crate::commands::mcp::McpCommand;
use crate::commands::project::ProjectCommand;
use crate::commands::resources::ResourceCommand;
use crate::commands::run::RunCommand;
use crate::commands::secret::SecretCommand;
use crate::commands::server::ServerCommand;
use crate::commands::session_links::SessionCommand;
use crate::commands::skill::SkillCommand;
use crate::commands::update::UpdateCommand;
use crate::commands::{
    auth, catalog, default, doctor, harness_setup, machine, mcp, onboard, project, resources, run,
    secret, server, session_links, skill, status, update,
};
use crate::{endpoint, run_connect, write_stdout};

const ROOT_HELP_FOOTER: &str = "PATHS\n  Home      ~/.vibest (override with VIBEST_HOME)\n  Config    ~/.vibest/vibest.json\n  Logs      ~/.vibest/vibestd.log\n\nFOR AI AGENTS\n  Skills matching this vibest ship inside it. SKIP if the relevant vibest skill is already in your context.\n  Otherwise read a skill instead of guessing flags:\n  vibest skill ls                    List built-in skills\n  vibest skill get core              Core workflow guide (routes to delegate, pipeline, mcp)\n  vibest skill get <name>            Load a skill";

const GROUPS: &[(&str, &str, &str)] = &[
    (
        "issue",
        "The project's numbered issues",
        "The project's issues: numbered work items (I-1, I-2, …) with a status, the sessions working on them and their artifacts. Prints JSON",
    ),
    (
        "attention",
        "The user's queue of decisions, reviews and blockers",
        "The user's attention queue: decisions, reviews and blockers that need a person. An agent has one open item at a time; opening another updates it. Prints JSON",
    ),
];

#[derive(Parser)]
#[command(
    name = "vibest",
    about = "In a project directory, open its entry session in this terminal. --new starts a new conversation",
    after_help = ROOT_HELP_FOOTER,
    disable_version_flag = true,
    args_conflicts_with_subcommands = true
)]
struct Cli {
    #[command(flatten)]
    entry: DefaultCommand,
    #[command(subcommand)]
    command: Option<Special>,
}

#[derive(Subcommand)]
enum Special {
    #[command(
        about = "Start a session on a task and print its id",
        long_about = "Start a session on a task and print its id. Only an agent in a session runs this; a person opens a session with bare vibest. Leave the harness out to use your own harness, provider and model. An execution end sends nothing: the session messages with vibest send, and its latest reply is vibest result. Each session gets its own worktree, detached and on no branch; in a project of several repositories, one worktree of each, side by side. Do not tell the session to make its own worktree, clone or copy. A plugin's harness choice shows on the session in vibest ls"
    )]
    Run(Box<RunCommand>),
    #[command(about = "Messaging links between sessions in a project", subcommand)]
    Session(SessionCommand),
    #[command(
        about = "Projects: create, clone, add, move, archive, ls",
        long_about = "This repository's project folder (VIBEST_PROJECT_DIR for agents): preferences.md, notes.md, memories/ and artifacts/. Read and write them with your file tools",
        subcommand
    )]
    Project(ProjectCommand),
    #[command(about = "Harnesses: list, models and setup", subcommand)]
    Harness(HarnessCommand),
    #[command(
        about = "The agent definitions sessions run as",
        long_about = "The agent definitions sessions run as: the builtin ones, one per file in ~/.vibest/agents (<id>.md) and those plugins add",
        subcommand
    )]
    Agent(AgentCommand),
    #[command(about = "MCP servers, tools, resources and CodeMode", subcommand)]
    Mcp(McpCommand),
    #[command(about = "Scheduled and MCP event automations", subcommand)]
    Automation(AutomationCommand),
    #[command(
        about = "Machines vibestd reaches over ssh",
        long_about = "Machines this vibestd connects to over ssh, so vibest run --machine can run agents there. Only the user runs these",
        subcommand
    )]
    Machine(MachineCommand),
    #[command(
        about = "Built-in skills: list and read them",
        long_about = "The skills built into this vibest, the same version as the CLI: how agents use vibest. Works without vibestd and outside a repository",
        subcommand
    )]
    Skill(SkillCommand),
    #[command(
        about = "This vibest, vibestd and the terminal runtimes",
        long_about = "This vibest, whether vibestd is running, this machine's load when vibestd is running, and the terminal runtimes it has. Does not start vibestd"
    )]
    Status,
    #[command(
        about = "Choose the default runtime and harness",
        long_about = "Set up where vibest runs agents and which coding agent it starts: pick a terminal runtime (offering to install herdr-core when none is found) and a harness, and save both as defaults in vibest.json; an installed harness that needs a change outside vibest is offered as in vibest harness setup. Works outside a git repository. Only the user runs this"
    )]
    Onboard,
    #[command(
        about = "Check that vibest can work here",
        long_about = "Check that vibest can work here: the harnesses, vibestd, the runtimes agents run in, and plugins. Each problem says how to fix it. Starts vibestd when it is not running"
    )]
    Doctor,
    #[command(
        about = "Print a shell completion script",
        long_about = "Print the completion script for bash, zsh or fish to stdout. Hidden commands are left out. Install it once: vibest completion zsh > ~/.zfunc/_vibest (with ~/.zfunc in fpath before compinit), vibest completion bash > ~/.local/share/bash-completion/completions/vibest, or vibest completion fish > ~/.config/fish/completions/vibest.fish"
    )]
    Completion {
        #[arg(value_enum, help = "The shell to complete in")]
        shell: Shell,
    },
    #[command(
        about = "Update vibest the way it was installed",
        long_about = "Update vibest the way it was installed. install.sh takes a GitHub release; npm takes that exact version from the registry, with the package manager that installed it. Then replaces the running vibestd and asks whether to restart agents still on the old version, keeping their conversations. A stable install updates to the newest stable release; a beta install updates to the newest release of either channel"
    )]
    Update(UpdateCommand),
    #[command(
        about = "Start, stop, restart or inspect vibestd",
        long_about = "Start, stop, restart or inspect vibestd, the background process every vibest command talks to",
        subcommand
    )]
    Server(ServerCommand),
    #[command(about = "Model provider integrations and saved keys", subcommand)]
    Auth(AuthCommand),
    #[command(about = "Secrets stored by the user and used by name", subcommand)]
    Secret(SecretCommand),
}

#[derive(Clone, Copy, clap::ValueEnum)]
enum Shell {
    Bash,
    Zsh,
    Fish,
}

#[derive(Subcommand)]
enum HarnessCommand {
    #[command(
        about = "Each harness: its binary, whether vibest can start it, the model it runs by default (null: the harness chooses) and, when it cannot start, why. --machine lists another machine's. This is the whole machine. A repository's own harness settings can change the default model in that project; vibest does not read them"
    )]
    Ls {
        #[arg(long, help = "List another machine's harnesses. Asked each time")]
        machine: Option<String>,
    },
    #[command(
        about = "The models each harness accepts, as the harness reports them. Start a session with one entry's harness, provider (null: leave it out) and model"
    )]
    Models {
        #[arg(help = "Only this harness")]
        harness: Option<String>,
        #[arg(
            long,
            help = "Only this provider's models. A harness with no provider option refuses it"
        )]
        provider: Option<String>,
    },
    #[command(
        about = "Set up a harness that needs a change outside vibest before vibest can start it (agy: register vibest's plugin in ~/.gemini/config/plugins.json). Shows the file and the exact change and asks before writing; a harness you decline stays unavailable. Leave the harness out to check every installed one. Only the user runs this"
    )]
    Setup {
        #[arg(help = "Only this harness")]
        harness: Option<String>,
    },
}

#[derive(Subcommand)]
enum AgentCommand {
    #[command(
        about = "Each agent definition with its description, the plugin that added it and the harness, provider and model it starts on when a run names none; invalid lists each definition file that failed to load and why"
    )]
    Ls {
        #[arg(
            long,
            help = "Ask another machine, whose own definitions its sessions run as"
        )]
        machine: Option<String>,
    },
}

#[derive(Subcommand)]
enum AutomationCommand {
    #[command(about = "Create a scheduled (at/every/cron) or MCP event automation")]
    Create(Box<AutomationCreateOptions>),
    #[command(
        about = "Change an automation in place: its trigger, script or prompt, or target; only the given fields change. A new script is checked like create, and once it passes the failure count is cleared and a paused automation resumes"
    )]
    Update(Box<AutomationUpdateOptions>),
}

fn graft(command: clap::Command, path: &[&'static str], leaf: clap::Command) -> clap::Command {
    let Some((name, rest)) = path.split_first() else {
        return command.subcommand(leaf);
    };
    if command.find_subcommand(name).is_some() {
        return command.mut_subcommand(name, |sub| graft(sub, rest, leaf));
    }
    let (about, long_about) = GROUPS
        .iter()
        .find(|(group, ..)| group == name)
        .map(|(_, about, long_about)| (*about, *long_about))
        .unwrap_or_default();
    let group = clap::Command::new(*name)
        .about(about)
        .long_about(long_about)
        .subcommand_required(true)
        .arg_required_else_help(true);
    command.subcommand(graft(group, rest, leaf))
}

fn hidden_commands(root: clap::Command) -> clap::Command {
    root.subcommand(LoginArgs::augment_args(
        clap::Command::new("login")
            .hide(true)
            .about("Connect an integration (alias for auth login)"),
    ))
    .subcommand(clap::Command::new("connect").hide(true).about(
        "What another machine's vibestd runs over ssh. Joins stdin and stdout to this machine's vibestd, and starts it when it is not running. Not for direct use",
    ))
}

pub fn command() -> clap::Command {
    hidden_commands(visible_command())
}

const HELP_GROUPS: [(&str, &[&str]); 4] = [
    (
        "Sessions",
        &[
            "run",
            "ls",
            "send",
            "result",
            "peek",
            "interrupt",
            "stop",
            "handoff",
            "archive",
            "session",
        ],
    ),
    ("Project", &["project", "issue", "attention"]),
    (
        "Agents & Tools",
        &["harness", "agent", "mcp", "automation", "machine", "skill"],
    ),
    (
        "System",
        &[
            "onboard",
            "doctor",
            "completion",
            "update",
            "status",
            "server",
            "auth",
            "secret",
        ],
    ),
];

fn grouped_help(root: clap::Command) -> clap::Command {
    let groups: Vec<String> = HELP_GROUPS
        .iter()
        .map(|(title, names)| {
            let rows: Vec<String> = names
                .iter()
                .filter_map(|name| root.find_subcommand(name))
                .map(|command| {
                    let about = command.get_about().map(ToString::to_string);
                    format!("  {:<12}{}", command.get_name(), about.unwrap_or_default())
                })
                .collect();
            format!("{title}:\n{}\n", rows.join("\n"))
        })
        .collect();
    let template = format!(
        "{{about-with-newline}}\n{{usage-heading}} {{usage}}\n\n{}\nOptions:\n{{options}}{{after-help}}",
        groups.join("\n")
    );
    root.help_template(template)
}

fn visible_command() -> clap::Command {
    let root = Cli::command().arg(
        Arg::new("version")
            .short('v')
            .long("version")
            .action(ArgAction::Version)
            .help("Show version information"),
    );
    grouped_help(endpoint::ENDPOINTS.iter().fold(
        root.version(concat!("v", env!("VIBEST_VERSION"))),
        |root, endpoint| {
            let parents = endpoint
                .command
                .split_last()
                .map(|(_, parents)| parents)
                .unwrap_or_default();
            graft(root, parents, endpoint::command(endpoint))
        },
    ))
}

fn subcommand_path(matches: &ArgMatches) -> (Vec<&str>, &ArgMatches) {
    let mut path = Vec::new();
    let mut current = matches;
    while let Some((name, sub)) = current.subcommand() {
        path.push(name);
        current = sub;
    }
    (path, current)
}

pub fn run(args: &[OsString]) -> ExitCode {
    let argv = std::iter::once(OsString::from("vibest")).chain(args.iter().cloned());
    let matches = match command().try_get_matches_from(argv) {
        Ok(matches) => matches,
        Err(error) => {
            let _ = error.print();
            return ExitCode::from(u8::try_from(error.exit_code()).unwrap_or(2));
        }
    };
    let (path, leaf) = subcommand_path(&matches);
    if let Some(endpoint) = endpoint::find(&path) {
        return endpoint::run(endpoint, leaf);
    }
    match path.as_slice() {
        ["connect"] => return run_connect(),
        ["login"] => {
            return match LoginArgs::from_arg_matches(leaf) {
                Ok(args) => auth::run(&AuthCommand::Login(args)),
                Err(error) => {
                    let _ = error.print();
                    ExitCode::from(2)
                }
            };
        }
        _ => {}
    }
    match Cli::from_arg_matches(&matches) {
        Ok(cli) => dispatch(cli),
        Err(error) => {
            let _ = error.print();
            ExitCode::from(2)
        }
    }
}

fn dispatch(cli: Cli) -> ExitCode {
    let Some(special) = cli.command else {
        return default::run(&cli.entry);
    };
    match special {
        Special::Run(command) => run::run(&command),
        Special::Session(command) => session_links::run(&command),
        Special::Project(command) => project::run(&command),
        Special::Harness(HarnessCommand::Ls { machine }) => {
            resources::run(&ResourceCommand::HarnessLs { machine })
        }
        Special::Harness(HarnessCommand::Models { harness, provider }) => {
            catalog::run(&CatalogCommand::HarnessModels { harness, provider })
        }
        Special::Harness(HarnessCommand::Setup { harness }) => {
            harness_setup::run_setup(harness.as_deref())
        }
        Special::Agent(AgentCommand::Ls { machine }) => {
            resources::run(&ResourceCommand::AgentLs { machine })
        }
        Special::Mcp(command) => mcp::run(&command),
        Special::Automation(AutomationCommand::Create(options)) => run_create(&options),
        Special::Automation(AutomationCommand::Update(options)) => run_update(&options),
        Special::Machine(command) => machine::run(&command),
        Special::Skill(command) => skill::run(&command),
        Special::Status => status::run(),
        Special::Onboard => onboard::run(),
        Special::Doctor => doctor::run(),
        Special::Completion { shell } => {
            let mut script = Vec::new();
            let shell = match shell {
                Shell::Bash => clap_complete::Shell::Bash,
                Shell::Zsh => clap_complete::Shell::Zsh,
                Shell::Fish => clap_complete::Shell::Fish,
            };
            clap_complete::generate(shell, &mut visible_command(), "vibest", &mut script);
            let _ = write_stdout(&String::from_utf8_lossy(&script));
            ExitCode::SUCCESS
        }
        Special::Update(command) => update::run(&command),
        Special::Server(command) => server::run(&command),
        Special::Auth(command) => auth::run(&command),
        Special::Secret(command) => secret::run(&command),
    }
}
