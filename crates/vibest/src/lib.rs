pub mod ask;
pub mod caller;
pub mod commands;
pub mod completions;
pub mod help;
pub mod parse;
pub mod rpc;
pub mod spec;

use std::env;
use std::ffi::{OsStr, OsString};
use std::fmt;
use std::io::{self, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command as ProcessCommand, ExitCode};

use vibest_connect::ConnectError;

use crate::commands::Command;
use crate::completions::Shell;
use crate::parse::{ParseOutcome, UsageError};
use crate::rpc::DispatchOutcome;
use crate::spec::CommandSpec;

pub const VERSION: &str = env!("VIBEST_VERSION");

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    Version,
    Help(Vec<&'static CommandSpec>),
    Completions(Shell),
    Usage {
        path: Vec<&'static CommandSpec>,
        errors: Vec<UsageError>,
    },
    InvalidArgs(String),
    HarnessHook(Vec<String>),
    Connect,
    Command(Command),
    ExecDaemon,
}

#[derive(Debug)]
pub enum DaemonExecError {
    CurrentExe(io::Error),
    NotFound { message: String },
    ExecFailed { path: PathBuf, source: io::Error },
}

impl fmt::Display for DaemonExecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::CurrentExe(error) => {
                write!(f, "vibest: could not locate current executable: {error}")
            }
            Self::NotFound { message } => write!(f, "vibest: {message}"),
            Self::ExecFailed { path, source } => {
                write!(f, "vibest: failed to exec {}: {source}", path.display())
            }
        }
    }
}

impl std::error::Error for DaemonExecError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::CurrentExe(error) | Self::ExecFailed { source: error, .. } => Some(error),
            Self::NotFound { .. } => None,
        }
    }
}

pub fn version_line() -> String {
    format!("vibest v{VERSION}\n")
}

pub fn classify(args: &[OsString]) -> Route {
    let Some(str_args) = args
        .iter()
        .map(|arg| arg.to_str())
        .collect::<Option<Vec<&str>>>()
    else {
        return Route::InvalidArgs("vibest: arguments must be valid UTF-8".to_string());
    };

    if str_args.len() == 1 {
        match str_args[0] {
            "--version" | "-v" => return Route::Version,
            "connect" => return Route::Connect,
            _ => {}
        }
    }

    if str_args.len() >= 2
        && str_args[0] == "harness"
        && str_args[1] == "hook"
        && !parse::has_builtin_flag(&str_args[2..])
    {
        return Route::HarnessHook(str_args[2..].iter().map(|s| (*s).to_owned()).collect());
    }

    match parse::parse(&str_args) {
        ParseOutcome::Help(path) => Route::Help(path),
        ParseOutcome::Version => Route::Version,
        ParseOutcome::Completions(shell) => Route::Completions(shell),
        ParseOutcome::Usage { path, errors } => Route::Usage { path, errors },
        ParseOutcome::Command(parsed) => {
            let names = parsed.subcommand_names();
            match names.as_slice() {
                ["completion"] => {
                    if let Some(shell) = parsed
                        .values
                        .arg_string("shell")
                        .and_then(|value| Shell::parse(&value))
                    {
                        return Route::Completions(shell);
                    }
                    return Route::InvalidArgs("vibest: unknown shell for completion".to_string());
                }
                ["connect"] => return Route::Connect,
                ["daemon"] if parsed.values.flag_bool("foreground") => return Route::ExecDaemon,
                ["daemon", "import-check"] => return Route::ExecDaemon,
                _ => {}
            }
            match commands::from_parsed_with_args(&parsed, &str_args) {
                Some(command) => Route::Command(command),
                None => Route::InvalidArgs("vibest: invalid command arguments".to_string()),
            }
        }
    }
}

pub fn canonical_current_exe() -> Result<PathBuf, DaemonExecError> {
    vibest_api::daemon::canonical_current_exe().map_err(DaemonExecError::CurrentExe)
}

pub fn resolve_daemon_exec_from(
    self_exe: &Path,
    override_exec: Option<&OsStr>,
) -> Result<PathBuf, DaemonExecError> {
    vibest_api::daemon::resolve_daemon_exec_from(self_exe, override_exec)
        .map_err(|message| DaemonExecError::NotFound { message })
}

fn build_daemon_command(args: &[OsString]) -> Result<(ProcessCommand, PathBuf), DaemonExecError> {
    let self_exe = canonical_current_exe()?;
    let override_exec = vibest_api::daemon_exec_override();
    let target = resolve_daemon_exec_from(&self_exe, override_exec.as_deref())?;

    let mut command = ProcessCommand::new(&target);
    command.arg0(&self_exe);
    command.args(args);
    if env::var_os("VIBEST_CLI").is_none_or(|value| value.is_empty()) {
        command.env("VIBEST_CLI", &self_exe);
    }
    Ok((command, target))
}

fn exit_code_from_io_error(error: &io::Error) -> u8 {
    if error.kind() == io::ErrorKind::NotFound {
        127
    } else {
        126
    }
}

pub fn write_stdout(text: &str) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    match stdout
        .write_all(text.as_bytes())
        .and_then(|()| stdout.flush())
    {
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => Ok(()),
        result => result,
    }
}

pub fn write_stdout_line_pipe_aware(text: &str) -> io::Result<bool> {
    let mut stdout = io::stdout().lock();
    match stdout
        .write_all(text.as_bytes())
        .and_then(|()| stdout.write_all(b"\n"))
        .and_then(|()| stdout.flush())
    {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => Ok(false),
        Err(error) => Err(error),
    }
}

pub fn write_stdout_line(text: &str) {
    let _ = write_stdout_line_pipe_aware(text);
}

pub fn write_stderr(text: &str) {
    let mut stderr = io::stderr().lock();
    let _ = stderr
        .write_all(text.as_bytes())
        .and_then(|()| stderr.flush());
}

pub fn write_stderr_line(text: &str) {
    let mut stderr = io::stderr().lock();
    let _ = stderr
        .write_all(text.as_bytes())
        .and_then(|()| stderr.write_all(b"\n"))
        .and_then(|()| stderr.flush());
}

fn report_exec_error(error: DaemonExecError, code: u8) -> ExitCode {
    write_stderr_line(&error.to_string());
    ExitCode::from(code)
}

fn report_spawn_error(target: PathBuf, error: io::Error) -> ExitCode {
    let code = exit_code_from_io_error(&error);
    report_exec_error(
        DaemonExecError::ExecFailed {
            path: target,
            source: error,
        },
        code,
    )
}

pub fn exec_daemon(args: &[OsString]) -> ExitCode {
    let (mut command, target) = match build_daemon_command(args) {
        Ok(pair) => pair,
        Err(error) => return report_exec_error(error, 127),
    };
    let error = command.exec();
    report_spawn_error(target, error)
}

fn run_connect() -> ExitCode {
    match vibest_connect::run_from_stdio() {
        Ok(()) => ExitCode::SUCCESS,
        Err(ConnectError::DaemonUnavailable(_)) => {
            let started = rpc::block_on(async {
                let options = vibest_api::DaemonOptions::from_env()?;
                vibest_api::ensure_daemon(&options).await
            });
            if let Err(error) = started {
                write_stderr_line(&error.to_string());
                return ExitCode::FAILURE;
            }
            match vibest_connect::run_from_stdio() {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    write_stderr_line(&error.to_string());
                    ExitCode::FAILURE
                }
            }
        }
        Err(error) => {
            write_stderr_line(&error.to_string());
            ExitCode::FAILURE
        }
    }
}

pub fn run(args: &[OsString]) -> ExitCode {
    match classify(args) {
        Route::Version => {
            let _ = write_stdout(&version_line());
            ExitCode::SUCCESS
        }
        Route::Help(path) => {
            write_stdout_line(&help::render(&path, help::should_color()));
            ExitCode::SUCCESS
        }
        Route::Completions(shell) => {
            write_stdout_line(&completions::render(shell));
            ExitCode::SUCCESS
        }
        Route::Usage { path, errors } => {
            let colors = help::should_color();
            let stderr_colors = help::should_color_stderr();
            write_stdout_line(&help::render(&path, colors));
            write_stderr(&help::render_error_output(&errors, colors, stderr_colors));
            ExitCode::from(2)
        }
        Route::InvalidArgs(message) => {
            write_stderr_line(&message);
            ExitCode::from(2)
        }
        Route::HarnessHook(tail) => ExitCode::from(vibest_harness_hook::run_from_stdio(&tail)),
        Route::Connect => run_connect(),
        Route::Command(command) => {
            let DispatchOutcome::Exit(code) = commands::run(&command);
            code
        }
        Route::ExecDaemon => exec_daemon(args),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = PathBuf::from(format!("/tmp/vb-unit-{}-{label}-{id}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn os_args(items: &[&str]) -> Vec<OsString> {
        items.iter().map(OsString::from).collect()
    }

    #[test]
    fn version_matches_cli_package_json() {
        let package_json = include_str!("../../../packages/cli/package.json");
        let parsed = package_json
            .lines()
            .find_map(|line| line.trim().strip_prefix("\"version\":"))
            .and_then(|rest| {
                rest.trim()
                    .trim_end_matches(',')
                    .strip_prefix('"')?
                    .strip_suffix('"')
            })
            .expect("expected version field in packages/cli/package.json");
        assert_eq!(VERSION, parsed);
        assert_eq!(version_line(), format!("vibest v{parsed}\n"));
    }

    #[test]
    fn classify_dispatches_fast_paths_and_guardrails() {
        assert_eq!(classify(&os_args(&["--version"])), Route::Version);
        assert_eq!(classify(&os_args(&["-v"])), Route::Version);
        assert_eq!(classify(&os_args(&["connect"])), Route::Connect);
        assert_eq!(
            classify(&os_args(&[
                "harness",
                "hook",
                "/api/hook/ready",
                "vibest-harness: pi"
            ])),
            Route::HarnessHook(vec![
                "/api/hook/ready".to_string(),
                "vibest-harness: pi".to_string(),
            ])
        );

        assert_eq!(
            classify(&os_args(&["ls"])),
            Route::Command(Command::Ls { all: false })
        );
        assert_eq!(
            classify(&os_args(&["ls", "-a"])),
            Route::Command(Command::Ls { all: true })
        );
        assert_eq!(
            classify(&os_args(&["result", "ses_1", "--machine", "mini"])),
            Route::Command(Command::Result {
                id: "ses_1".to_string(),
                machine: Some("mini".to_string()),
            })
        );
        assert_eq!(
            classify(&os_args(&["peek", "ses_1", "-n", "25"])),
            Route::Command(Command::Peek {
                id: "ses_1".to_string(),
                machine: None,
                lines: Some(25),
            })
        );
        assert_eq!(
            classify(&os_args(&["project", "ls"])),
            Route::Command(Command::Project(commands::project::ProjectCommand::Ls {
                all: false
            }))
        );
        assert_eq!(
            classify(&os_args(&["project", "ls", "--all"])),
            Route::Command(Command::Project(commands::project::ProjectCommand::Ls {
                all: true
            }))
        );
        assert_eq!(
            classify(&os_args(&["project", "get"])),
            Route::Command(Command::Project(commands::project::ProjectCommand::Get))
        );
        assert!(matches!(
            classify(&os_args(&["project", "create", "/tmp/c", "--from", "/a"])),
            Route::Command(Command::Project(
                commands::project::ProjectCommand::Create { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["project", "clone", "https://example.com/r.git"])),
            Route::Command(Command::Project(
                commands::project::ProjectCommand::Clone { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["project", "add"])),
            Route::Command(Command::Project(
                commands::project::ProjectCommand::Add { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["project", "move", "/old"])),
            Route::Command(Command::Project(
                commands::project::ProjectCommand::Move { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["project", "archive", "--force"])),
            Route::Command(Command::Project(
                commands::project::ProjectCommand::Archive { force: true, .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["project", "unarchive", "prj_12345678"])),
            Route::Command(Command::Project(
                commands::project::ProjectCommand::Unarchive { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["project", "search", "needle"])),
            Route::Command(Command::Project(
                commands::project::ProjectCommand::Search { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["run", "fix it"])),
            Route::Command(Command::Run(_))
        ));
        assert!(matches!(
            classify(&os_args(&["run", "claude", "fix it"])),
            Route::Command(Command::Run(_))
        ));
        assert!(matches!(
            classify(&os_args(&["send", "ses_1", "--", "hi"])),
            Route::Command(Command::Send { .. })
        ));
        assert!(matches!(
            classify(&os_args(&["interrupt", "ses_1"])),
            Route::Command(Command::Interrupt { .. })
        ));
        assert!(matches!(
            classify(&os_args(&["stop", "ses_1"])),
            Route::Command(Command::Stop { .. })
        ));
        assert!(matches!(
            classify(&os_args(&["archive", "ses_1", "--keep-worktree"])),
            Route::Command(Command::Archive {
                keep_worktree: true,
                ..
            })
        ));
        assert_eq!(
            classify(&os_args(&["task", "ls"])),
            Route::Command(Command::Task(commands::task::TaskCommand::Ls {
                status: None
            }))
        );
        assert_eq!(
            classify(&os_args(&["attention", "ls"])),
            Route::Command(Command::Attention(
                commands::attention::AttentionCommand::Ls { all: false }
            ))
        );
        assert_eq!(
            classify(&os_args(&["plugin", "ls"])),
            Route::Command(Command::Resource(
                commands::resources::ResourceCommand::PluginLs
            ))
        );
        assert!(matches!(
            classify(&os_args(&["session", "link", "ses_1", "ses_2"])),
            Route::Command(Command::SessionLink(_))
        ));
        assert!(matches!(
            classify(&os_args(&["session", "unlink", "ses_1", "ses_2"])),
            Route::Command(Command::SessionLink(_))
        ));
        assert!(matches!(
            classify(&os_args(&["event", "ls"])),
            Route::Command(Command::EventLs(commands::event::EventLsCommand {
                follow: false,
                ..
            }))
        ));
        assert!(matches!(
            classify(&os_args(&["event", "ls", "--follow"])),
            Route::Command(Command::EventLs(commands::event::EventLsCommand {
                follow: true,
                ..
            }))
        ));
        assert_eq!(
            classify(&os_args(&["agent", "get", "general"])),
            Route::Command(Command::Catalog(
                commands::catalog::CatalogCommand::AgentGet {
                    id: "general".to_string(),
                    machine: None,
                }
            ))
        );
        assert_eq!(
            classify(&os_args(&["harness", "models", "claude"])),
            Route::Command(Command::Catalog(
                commands::catalog::CatalogCommand::HarnessModels {
                    harness: Some("claude".to_string()),
                    provider: None,
                }
            ))
        );
        assert_eq!(
            classify(&os_args(&["harness", "usage"])),
            Route::Command(Command::Catalog(
                commands::catalog::CatalogCommand::HarnessUsage
            ))
        );
        assert!(matches!(
            classify(&os_args(&["automation", "ls"])),
            Route::Command(Command::Automation(_))
        ));
        assert!(matches!(
            classify(&os_args(&[
                "automation",
                "create",
                "job",
                "--every",
                "5m",
                "--prompt",
                "hi"
            ])),
            Route::Command(Command::Automation(
                commands::automation::AutomationCommand::Create(_)
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["automation", "get", "aut_1"])),
            Route::Command(Command::Automation(
                commands::automation::AutomationCommand::Get { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["automation", "run-now", "aut_1"])),
            Route::Command(Command::Automation(
                commands::automation::AutomationCommand::RunNow { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["automation", "rm", "aut_1"])),
            Route::Command(Command::Automation(_))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "ls"])),
            Route::Command(Command::Mcp(_))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "add", "fs", "--", "npx", "srv"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::Add(_)))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "search", "issue"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::Search { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "read", "fs", "skill://a"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::Read { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "call", "fs.read"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::Call { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "exec", "return 1;"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::Exec { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "auth", "start", "gh"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::AuthStart { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "auth", "complete", "gh", "code"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::AuthComplete { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "auth", "set-token", "gh", "tok"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::AuthSetToken { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "auth", "logout", "gh"])),
            Route::Command(Command::Mcp(commands::mcp::McpCommand::AuthLogout { .. }))
        ));
        assert!(matches!(
            classify(&os_args(&["mcp", "rm", "fs"])),
            Route::Command(Command::Mcp(_))
        ));
        assert!(matches!(
            classify(&os_args(&["machine", "add", "mini", "user@host"])),
            Route::Command(Command::Machine(
                commands::machine::MachineCommand::Add { .. }
            ))
        ));
        assert!(matches!(
            classify(&os_args(&["machine", "ls"])),
            Route::Command(Command::Machine(_))
        ));
        assert!(matches!(
            classify(&os_args(&["machine", "rm", "mini"])),
            Route::Command(Command::Machine(_))
        ));
        assert_eq!(
            classify(&os_args(&["skill", "ls"])),
            Route::Command(Command::Skill(commands::skill::SkillCommand::Ls))
        );
        assert_eq!(
            classify(&os_args(&["skill", "get", "core"])),
            Route::Command(Command::Skill(commands::skill::SkillCommand::Get {
                name: "core".to_string(),
            }))
        );
        assert_eq!(
            classify(&os_args(&["skill", "path"])),
            Route::Command(Command::Skill(commands::skill::SkillCommand::Path {
                name: None,
            }))
        );
        assert_eq!(
            classify(&os_args(&["skill", "path", "core"])),
            Route::Command(Command::Skill(commands::skill::SkillCommand::Path {
                name: Some("core".to_string()),
            }))
        );
        assert_eq!(
            classify(&os_args(&["status"])),
            Route::Command(Command::Status)
        );
        assert_eq!(
            classify(&os_args(&[])),
            Route::Command(Command::Default(
                commands::default::DefaultCommand::default()
            ))
        );
        assert_eq!(
            classify(&os_args(&[
                "--new",
                "-d",
                "--harness",
                "claude",
                "--provider",
                "anthropic",
                "--model",
                "opus",
                "--agent",
                "general",
                "--session",
                "main",
                "--runtime",
                "hc",
            ])),
            Route::Command(Command::Default(commands::default::DefaultCommand {
                fresh: true,
                harness: Some("claude".to_string()),
                provider: Some("anthropic".to_string()),
                model: Some("opus".to_string()),
                agent: Some("general".to_string()),
                session: Some("main".to_string()),
                detach: true,
                runtime: Some("hc".to_string()),
            }))
        );
        assert_eq!(
            classify(&os_args(&["onboard"])),
            Route::Command(Command::Onboard)
        );
        assert_eq!(
            classify(&os_args(&["harness", "setup"])),
            Route::Command(Command::HarnessSetup { harness: None })
        );
        assert_eq!(
            classify(&os_args(&["harness", "setup", "agy"])),
            Route::Command(Command::HarnessSetup {
                harness: Some("agy".to_string()),
            })
        );
        assert_eq!(
            classify(&os_args(&["harness", "update"])),
            Route::Command(Command::HarnessUpdate { harness: None })
        );
        assert_eq!(
            classify(&os_args(&["harness", "update", "claude"])),
            Route::Command(Command::HarnessUpdate {
                harness: Some("claude".to_string()),
            })
        );
        assert_eq!(
            classify(&os_args(&["daemon"])),
            Route::Command(Command::Daemon(commands::daemon::DaemonCommand::Start))
        );
        assert_eq!(
            classify(&os_args(&["daemon", "restart"])),
            Route::Command(Command::Daemon(commands::daemon::DaemonCommand::Restart))
        );
        assert_eq!(
            classify(&os_args(&["doctor"])),
            Route::Command(Command::Doctor)
        );
        assert_eq!(
            classify(&os_args(&["update"])),
            Route::Command(Command::Update(commands::update::UpdateCommand {
                beta: false,
                stable: false,
                yes: false,
                restart_agents_after: None,
            }))
        );
        assert_eq!(
            classify(&os_args(&["upgrade", "--beta", "--yes"])),
            Route::Command(Command::Update(commands::update::UpdateCommand {
                beta: true,
                stable: false,
                yes: true,
                restart_agents_after: None,
            }))
        );
        assert_eq!(
            classify(&os_args(&[
                "update",
                "--stable",
                "--restart-agents-after",
                "42"
            ])),
            Route::Command(Command::Update(commands::update::UpdateCommand {
                beta: false,
                stable: true,
                yes: false,
                restart_agents_after: Some(42),
            }))
        );

        for help_case in [
            &["-h"][..],
            &["--help"],
            &["connect", "--help"],
            &["connect", "-h"],
            &["ls", "--help"],
            &["ls", "-h"],
            &["ls", "-ah"],
            &["project", "ls", "--help"],
            &["task", "update", "-h"],
            &["upgrade", "--help"],
            &["mcp", "rm", "--help"],
            &["--completions", "zsh", "--help"],
            &["nonexistent", "--help"],
            &["skill", "list", "--help"],
            &["--new", "True", "ls", "--help"],
            &["ls", "--unknown", "--help"],
            &["ls", "-xh"],
        ] {
            assert!(
                matches!(classify(&os_args(help_case)), Route::Help(_)),
                "expected Route::Help for {help_case:?}"
            );
        }

        for (comp_case, shell) in [
            (&["--completions", "bash"][..], Shell::Bash),
            (&["--completions", "zsh"], Shell::Zsh),
            (&["--completions", "fish"], Shell::Fish),
            (&["--completions", "powershell"], Shell::Powershell),
            (&["--completions", "sh"], Shell::Sh),
            (&["--completions", "pwsh"], Shell::Pwsh),
            (&["--completions=fish"], Shell::Fish),
            (&["--completions", "zsh", "--unknown"], Shell::Zsh),
            (&["completion", "zsh"], Shell::Zsh),
            (&["completion", "bash"], Shell::Bash),
            (&["completion", "fish"], Shell::Fish),
        ] {
            assert_eq!(
                classify(&os_args(comp_case)),
                Route::Completions(shell),
                "expected Route::Completions for {comp_case:?}"
            );
        }

        for usage_case in [
            &["--completions"][..],
            &["--completions", "tcsh"],
            &["--completions=tcsh"],
            &["--completions", "zsh", "--completions", "bash"],
            &["completion"],
            &["completion", "tcsh"],
            &["completion", "powershell"],
            &["connect", "--extra"],
            &["--help", "--help"],
            &["-h", "-h"],
            &["ls", "-h", "--help"],
            &["ls", "--unknown"],
            &["result"],
            &["result", "-m", "mini", "ses_1"],
            &["peek"],
            &["peek", "ses_1", "-n", "bad"],
            &["peek", "ses_1", "-n=hello"],
            &["project", "ls", "-a"],
            &["project", "get", "extra"],
            &["--unknown-flag"],
            &["skill", "list"],
        ] {
            assert!(
                matches!(classify(&os_args(usage_case)), Route::Usage { .. }),
                "expected Route::Usage for {usage_case:?}"
            );
        }

        assert_eq!(
            classify(&os_args(&["send", "ses_1", "--", "--help"])),
            Route::Command(Command::Send {
                id: "ses_1".to_string(),
                machine: None,
                message: "--help".to_string(),
            })
        );

        for daemon_exec in [
            &["daemon", "--foreground"][..],
            &["daemon", "--foreground", "--import"],
            &["daemon", "import-check"],
            &["daemon", "--foreground", "--log-level", "debug"],
        ] {
            assert_eq!(
                classify(&os_args(daemon_exec)),
                Route::ExecDaemon,
                "expected ExecDaemon for {daemon_exec:?}"
            );
        }

        assert_eq!(
            classify(&os_args(&["--version", "--extra"])),
            Route::Version
        );
        assert!(matches!(
            classify(&os_args(&["--log-level", "debug"])),
            Route::Command(Command::Default(_))
        ));
        assert!(matches!(
            classify(&os_args(&["ls", "--log-level", "debug"])),
            Route::Command(Command::Ls { all: false })
        ));
        assert!(matches!(
            classify(&os_args(&["harness", "hook", "--help"])),
            Route::Help(_)
        ));
        assert!(matches!(
            classify(&os_args(&["--wizard"])),
            Route::Usage { .. }
        ));
    }

    #[test]
    fn resolve_daemon_exec_follows_search_order() {
        let dir = TempDir::new("resolve");
        let bin_dir = dir.0.join("bin");
        let libexec_dir = dir.0.join("libexec");
        fs::create_dir_all(&bin_dir).expect("mkdir bin");
        fs::create_dir_all(&libexec_dir).expect("mkdir libexec");

        let self_exe = bin_dir.join("vibest");
        let packaged = libexec_dir.join("vibestd");
        let sibling = bin_dir.join("vibestd");
        let explicit = dir.0.join("custom-daemon");
        fs::write(&self_exe, b"bin").expect("write bin");
        fs::write(&sibling, b"sibling").expect("write sibling");
        fs::write(&explicit, b"explicit").expect("write explicit");

        assert_eq!(
            resolve_daemon_exec_from(&self_exe, Some(explicit.as_os_str())).expect("explicit"),
            explicit
        );
        assert_eq!(
            resolve_daemon_exec_from(&self_exe, None).expect("sibling fallback"),
            sibling
        );

        fs::write(&packaged, b"packaged").expect("write packaged");
        assert_eq!(
            resolve_daemon_exec_from(&self_exe, None).expect("packaged preferred"),
            packaged
        );

        let missing = dir.0.join("missing-daemon");
        assert!(matches!(
            resolve_daemon_exec_from(&self_exe, Some(missing.as_os_str())),
            Err(DaemonExecError::NotFound { .. })
        ));
    }
}
