use std::process::ExitCode;

use crate::completions::{self, Shell};
use crate::parse::Values;
use crate::rpc::{DispatchOutcome, write_stdout_line};

pub fn from_values(values: &Values) -> Option<Shell> {
    match values.arg_string("shell")?.as_str() {
        "bash" => Some(Shell::Bash),
        "zsh" => Some(Shell::Zsh),
        "fish" => Some(Shell::Fish),
        _ => None,
    }
}

pub fn run(shell: Shell) -> DispatchOutcome {
    write_stdout_line(&completions::render(shell));
    DispatchOutcome::Exit(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::{Command, parse};

    #[test]
    fn parses_supported_completion_shells_and_rejects_others() {
        assert_eq!(
            parse(&["completion", "bash"]),
            Some(Command::Completion { shell: Shell::Bash })
        );
        assert_eq!(
            parse(&["completion", "zsh"]),
            Some(Command::Completion { shell: Shell::Zsh })
        );
        assert_eq!(
            parse(&["completion", "fish"]),
            Some(Command::Completion { shell: Shell::Fish })
        );
        assert_eq!(parse(&["completion"]), None);
        assert_eq!(parse(&["completion", "powershell"]), None);
        assert_eq!(parse(&["completion", "tcsh"]), None);
    }
}
