use crate::spec::{CommandSpec, FlagSpec, ValueKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UsageErrorKind {
    UnrecognizedOption,
    MissingOption,
    MissingArgument,
    UnexpectedArgument,
    InvalidValue,
    UnknownSubcommand,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsageError {
    pub kind: UsageErrorKind,
    pub message: String,
}

pub(super) fn quote_json(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_default()
}

pub(super) fn plural(count: usize) -> &'static str {
    if count == 1 { "" } else { "s" }
}

pub(super) fn invalid_value(what: &str, option: &str, value: &str, expected: &str) -> UsageError {
    let expectation = if expected.starts_with("Expected ") || expected.starts_with("Expected:") {
        expected.to_string()
    } else {
        format!("Expected: {expected}")
    };
    let message = match (what, value.is_empty()) {
        ("argument", _) => {
            format!("Invalid value for argument <{option}>: \"{value}\". {expectation}")
        }
        (_, true) => format!("Missing value for flag --{option}. {expectation}"),
        _ => format!("Invalid value for flag --{option}: \"{value}\". {expectation}"),
    };
    UsageError {
        kind: UsageErrorKind::InvalidValue,
        message,
    }
}

pub(super) fn invalid_negated_flag_value(
    raw_token: &str,
    flag: &FlagSpec,
    value: &str,
) -> UsageError {
    let expected = format!(
        "omit the value and use {raw_token} by itself to set --{} to false",
        flag.name
    );
    invalid_value("flag", flag.name, value, &expected)
}

pub(super) fn missing_flag_value(flag: &FlagSpec) -> UsageError {
    let expected = match flag.kind {
        ValueKind::Choice(choices) => choices.join(" | "),
        kind => flag.metavar.unwrap_or(kind.type_name()).to_string(),
    };
    invalid_value("flag", flag.name, "", &expected)
}

fn command_path_text(path: &[&'static CommandSpec]) -> String {
    path.iter()
        .map(|spec| spec.name)
        .collect::<Vec<_>>()
        .join(" ")
}

fn did_you_mean(suggestions: &[String]) -> String {
    if suggestions.is_empty() {
        String::new()
    } else {
        format!(
            "\n\n  Did you mean this?\n    {}",
            suggestions.join("\n    ")
        )
    }
}

fn levenshtein(a: &str, b: &str) -> usize {
    let a: Vec<u16> = a.encode_utf16().collect();
    let b: Vec<u16> = b.encode_utf16().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut previous = row[0];
        row[0] = i;
        for j in 1..=b.len() {
            let current = row[j];
            row[j] = (row[j] + 1)
                .min(row[j - 1] + 1)
                .min(previous + usize::from(a[i - 1] != b[j - 1]));
            previous = current;
        }
    }
    row[b.len()]
}

fn suggest<'a>(input: &str, candidates: &[&'a str]) -> Vec<&'a str> {
    let mut scored: Vec<(usize, &str)> = candidates
        .iter()
        .map(|candidate| (levenshtein(input, candidate), *candidate))
        .filter(|(distance, _)| *distance <= 2)
        .collect();
    scored.sort_by_key(|(distance, _)| *distance);
    let best = scored.first().map(|(distance, _)| *distance);
    scored
        .into_iter()
        .filter(|(distance, _)| Some(*distance) == best)
        .map(|(_, candidate)| candidate)
        .collect()
}

pub(super) fn unrecognized_option(
    option: &str,
    path: &[&'static CommandSpec],
    suggestions: &[String],
) -> UsageError {
    UsageError {
        kind: UsageErrorKind::UnrecognizedOption,
        message: format!(
            "Unrecognized flag: {option} in command {}{}",
            command_path_text(path),
            did_you_mean(suggestions)
        ),
    }
}

pub(super) fn unrecognized_flag(
    printable: &str,
    flag_name: &str,
    spec: &'static CommandSpec,
    path: &[&'static CommandSpec],
) -> UsageError {
    let mut names = Vec::new();
    for flag in spec.flags() {
        if flag.hidden {
            continue;
        }
        names.push(flag.name.to_string());
        if flag.is_boolean() {
            names.push(format!("no-{}", flag.name));
        }
        for alias in flag.aliases {
            names.push((*alias).to_string());
        }
    }
    let candidates: Vec<&str> = names.iter().map(String::as_str).collect();
    let suggestions: Vec<String> = suggest(flag_name, &candidates)
        .into_iter()
        .map(|name| {
            if name.encode_utf16().count() == 1 {
                format!("-{name}")
            } else {
                format!("--{name}")
            }
        })
        .collect();
    unrecognized_option(printable, path, &suggestions)
}

pub(super) fn unknown_subcommand(
    value: &str,
    spec: &'static CommandSpec,
    path: &[&'static CommandSpec],
) -> UsageError {
    let mut visible_keys = Vec::new();
    for (_, commands) in spec.visible_subcommand_groups() {
        for sub in commands {
            visible_keys.push(sub.name);
            if let Some(alias) = sub.alias
                && alias != sub.name
            {
                visible_keys.push(alias);
            }
        }
    }
    let suggestions: Vec<String> = suggest(value, &visible_keys)
        .into_iter()
        .map(str::to_owned)
        .collect();
    UsageError {
        kind: UsageErrorKind::UnknownSubcommand,
        message: format!(
            "Unknown subcommand \"{value}\" for \"{}\"{}",
            command_path_text(path),
            did_you_mean(&suggestions)
        ),
    }
}
