mod common;

use std::collections::BTreeMap;
use std::process::{Command, Output};

use common::{BIN, TempDir};
use serde_json::Value;

fn vibest(argv: &[&str], home: &TempDir) -> Output {
    Command::new(BIN)
        .args(argv)
        .env("HOME", &home.0)
        .env("VIBEST_HOME", home.0.join("vibest"))
        .env("VIBEST_SERVER_EXEC", home.0.join("no-vibestd"))
        .env("TERM", "xterm-256color")
        .env_remove("NO_COLOR")
        .env_remove("CLICOLOR_FORCE")
        .env_remove("FORCE_COLOR")
        .env_remove("VIBEST_SESSION_ID")
        .output()
        .expect("run vibest")
}

fn plain(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn has_escape(output: &Output) -> bool {
    output.stdout.contains(&0x1b) || output.stderr.contains(&0x1b)
}

#[test]
fn help_keeps_every_description_flag_type_choice_and_default_half_showed() {
    let home = TempDir::new("help-facts");
    let pages: BTreeMap<String, Vec<String>> =
        serde_json::from_str(include_str!("help_facts.json")).expect("help_facts.json");
    let mut failures = Vec::new();
    for (path, facts) in &pages {
        let mut argv: Vec<&str> = path.split_whitespace().collect();
        argv.push("--help");
        let out = vibest(&argv, &home);
        let page = plain(&out.stdout);
        if out.status.code() != Some(0) || has_escape(&out) {
            failures.push(format!(
                "{argv:?}: exit {:?}, escape {}",
                out.status.code(),
                has_escape(&out)
            ));
        }
        for fact in facts {
            if !page.contains(&plain(fact.as_bytes())) {
                failures.push(format!("{argv:?} lost: {fact}"));
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn usage_errors_name_the_problem_and_the_usage_on_stderr_with_exit_2_and_no_colour() {
    let home = TempDir::new("usage-errors");
    let mut failures = Vec::new();
    for line in include_str!("argv_parity.jsonl")
        .lines()
        .filter(|line| !line.trim().is_empty())
    {
        let case: Value = serde_json::from_str(line).expect("argv_parity row");
        if case["code"] != 2 {
            continue;
        }
        let argv: Vec<&str> = case["argv"]
            .as_array()
            .expect("argv")
            .iter()
            .map(|word| word.as_str().expect("argv word"))
            .collect();
        let out = vibest(&argv, &home);
        let stderr = String::from_utf8_lossy(&out.stderr);
        if out.status.code() != Some(2)
            || !stderr.starts_with("error: ")
            || !stderr.contains("\nUsage: ")
            || has_escape(&out)
        {
            failures.push(format!(
                "{argv:?}: exit {:?} stderr {stderr:?}",
                out.status.code()
            ));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn misspelled_commands_and_flags_get_a_suggestion() {
    let home = TempDir::new("suggestions");
    for (argv, suggestion) in [
        (&["sned", "ses_1", "hi"][..], "'send'"),
        (&["skill", "list"], "'ls'"),
        (&["ls", "--al"], "'--all'"),
        (&["run", "--titel", "x", "hi"], "'--title'"),
    ] {
        let out = vibest(argv, &home);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(2), "{argv:?}");
        assert!(stderr.contains(suggestion), "{argv:?}: {stderr}");
    }
}

#[test]
fn completion_scripts_carry_no_escape_sequences() {
    let home = TempDir::new("completion-plain");
    for shell in ["bash", "zsh", "fish"] {
        let out = vibest(&["completion", shell], &home);
        assert_eq!(out.status.code(), Some(0), "{shell}");
        assert!(!has_escape(&out), "{shell}");
    }
}

const BASH_CANDIDATES: &str = r#"
source "$1"
while IFS= read -r line; do
  COMP_LINE="$line"; COMP_POINT=${#line}
  read -ra COMP_WORDS <<< "$line"
  [[ "$line" == *" " ]] && COMP_WORDS+=("")
  COMP_CWORD=$(( ${#COMP_WORDS[@]} - 1 ))
  COMPREPLY=()
  _vibest vibest "${COMP_WORDS[COMP_CWORD]}" "${COMP_WORDS[COMP_CWORD-1]}" 2>/dev/null
  printf '%s|%s\n' "$line" "$(printf '%s\n' "${COMPREPLY[@]}" | sort -u | tr '\n' ' ')"
done
"#;

#[test]
fn bash_completion_offers_the_candidates_half_offered() {
    let home = TempDir::new("completion-bash");
    let script = home.0.join("vibest.bash");
    let driver = home.0.join("candidates.sh");
    std::fs::write(&script, vibest(&["completion", "bash"], &home).stdout).expect("script");
    std::fs::write(&driver, BASH_CANDIDATES).expect("driver");
    let expected = [
        ("vibest ls --all --a", " "),
        ("vibest ls --", "--all --issue --no-all "),
        ("vibest ls --all --", "--issue "),
        ("vibest ls -a --no-", " "),
        (
            "vibest issue ls --status ",
            "backlog blocked canceled done in_progress in_review todo ",
        ),
        (
            "vibest issue update I-1 --add-session x --add-",
            "--add-artifact --add-session ",
        ),
        ("vibest automation r", "remove resume rm run-now "),
        ("vibest ls ", " "),
        ("vibest run --title ", " "),
    ];
    let lines: String = expected
        .iter()
        .map(|(line, _)| format!("{line}\n"))
        .collect();
    let mut child = Command::new("bash")
        .arg(&driver)
        .arg(&script)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("run bash");
    std::io::Write::write_all(&mut child.stdin.take().expect("stdin"), lines.as_bytes())
        .expect("write lines");
    let out = child.wait_with_output().expect("bash output");
    let shown = String::from_utf8_lossy(&out.stdout);
    let got: Vec<(&str, &str)> = shown
        .lines()
        .filter_map(|line| line.split_once('|'))
        .collect();
    assert_eq!(got, expected);
}
