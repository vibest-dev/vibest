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
fn help_pages_carry_every_command_flag_alias_and_description() {
    let mut pages = Pages::new();
    let mut root = vibest::cli::command();
    root.build();
    walk(&mut pages, &root, &[]);
    for endpoint in vibest::endpoint::ENDPOINTS {
        let path: Vec<&str> = endpoint.command.to_vec();
        pages.require(&path, endpoint.about, "description");
        pages.require(&path[..path.len() - 1], endpoint.brief, "listing");
        pages.require(
            &path[..path.len() - 1],
            path.last().copied().unwrap_or(""),
            "command",
        );
        for alias in endpoint.aliases {
            pages.require(&path, alias, "alias");
        }
        for param in endpoint.params {
            pages.require(&path, param.help, "argument help");
            if param.index.is_none() {
                pages.require(&path, &format!("--{}", param.name), "flag");
                if let Some(short) = param.short {
                    pages.require(&path, &format!("-{short}"), "short flag");
                }
            } else {
                pages.require(&path, param.name, "argument");
            }
            for choice in param.choices {
                pages.require(&path, choice, "choice");
            }
        }
    }
    for fact in [
        "PATHS",
        "FOR AI AGENTS",
        "vibest skill get core",
        "~/.vibest",
    ] {
        pages.require(&[], fact, "root footer");
    }
    let root_page = pages.page(&[]);
    if plain(root_page.as_bytes()).contains("not for direct use") {
        pages.failures.push("root help lists connect".to_string());
    }
    assert!(pages.failures.is_empty(), "{}", pages.failures.join("\n"));
}

struct Pages {
    home: TempDir,
    cache: BTreeMap<String, String>,
    failures: Vec<String>,
}

impl Pages {
    fn new() -> Self {
        Self {
            home: TempDir::new("help-facts"),
            cache: BTreeMap::new(),
            failures: Vec::new(),
        }
    }

    fn page(&mut self, path: &[&str]) -> String {
        let key = path.join(" ");
        if let Some(page) = self.cache.get(&key) {
            return page.clone();
        }
        let mut argv: Vec<&str> = path.to_vec();
        argv.push("--help");
        let out = vibest(&argv, &self.home);
        if out.status.code() != Some(0) || has_escape(&out) {
            self.failures.push(format!(
                "{argv:?}: exit {:?}, escape {}",
                out.status.code(),
                has_escape(&out)
            ));
        }
        let page = String::from_utf8_lossy(&out.stdout).into_owned();
        self.cache.insert(key, page.clone());
        page
    }

    fn require(&mut self, path: &[&str], fact: &str, what: &str) {
        if fact.is_empty() {
            return;
        }
        let page = self.page(path);
        if !plain(page.as_bytes()).contains(&plain(fact.as_bytes())) {
            let shown = if path.is_empty() {
                "vibest".to_string()
            } else {
                path.join(" ")
            };
            self.failures.push(format!("{shown} lost {what}: {fact}"));
        }
    }
}

fn walk(pages: &mut Pages, command: &clap::Command, path: &[&str]) {
    if let Some(text) = command.get_long_about().or_else(|| command.get_about()) {
        pages.require(path, &text.to_string(), "description");
    }
    for arg in command.get_arguments().filter(|arg| !arg.is_hide_set()) {
        if let Some(long) = arg.get_long() {
            pages.require(path, &format!("--{long}"), "flag");
        }
        if let Some(short) = arg.get_short() {
            pages.require(path, &format!("-{short}"), "short flag");
        }
        if let Some(help) = arg.get_long_help().or_else(|| arg.get_help()) {
            pages.require(path, &help.to_string(), "argument help");
        }
        for value in arg.get_possible_values() {
            if !value.is_hide_set() {
                pages.require(path, value.get_name(), "choice");
            }
        }
        if !vibest::grammar::is_switch(arg) {
            for default in arg.get_default_values() {
                pages.require(path, &default.to_string_lossy(), "default");
            }
        }
        if let Some(aliases) = arg.get_aliases() {
            for alias in aliases {
                pages.require(path, &format!("--{alias}"), "alias");
            }
        }
    }
    for alias in command.get_visible_aliases() {
        pages.require(path, alias, "alias");
    }
    for sub in command.get_subcommands() {
        if !sub.is_hide_set() {
            pages.require(path, sub.get_name(), "command");
            if let Some(about) = sub.get_about() {
                pages.require(path, &about.to_string(), "listing");
            }
        }
        let mut child: Vec<&str> = path.to_vec();
        child.push(sub.get_name());
        walk(pages, sub, &child);
    }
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
        if out.status.code() != Some(2) || !stderr.contains("\nUsage: ") || has_escape(&out) {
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
