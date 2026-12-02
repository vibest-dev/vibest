use std::collections::HashMap;

use crate::completions::Shell;
use crate::spec::{
    ArgSpec, BUILTINS, CommandSpec, Count, DefaultValue, FlagSpec, ROOT_SPEC, ValueKind,
};

const MAX_SAFE_INT_F64: f64 = 9_007_199_254_740_991.0;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseOutcome {
    Help(Vec<&'static CommandSpec>),
    Completions(Shell),
    Command(ParsedCommand),
    Fallback,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCommand {
    pub path: Vec<&'static CommandSpec>,
    pub values: Values,
}

impl ParsedCommand {
    pub fn subcommand_names(&self) -> Vec<&'static str> {
        self.path.iter().skip(1).map(|spec| spec.name).collect()
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Values {
    flags: HashMap<&'static str, ParsedValue>,
    args: HashMap<&'static str, ParsedValue>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ParsedValue {
    Bool(Option<bool>),
    Text(Option<String>),
    Int(Option<i64>),
    List(Vec<String>),
}

impl Values {
    pub fn flag_bool(&self, name: &str) -> bool {
        match self.flags.get(name) {
            Some(ParsedValue::Bool(Some(value))) => *value,
            _ => false,
        }
    }

    pub fn flag_string(&self, name: &str) -> Option<String> {
        match self.flags.get(name) {
            Some(ParsedValue::Text(value)) => value.clone(),
            _ => None,
        }
    }

    pub fn flag_int(&self, name: &str) -> Option<i64> {
        match self.flags.get(name) {
            Some(ParsedValue::Int(value)) => *value,
            _ => None,
        }
    }

    pub fn flag_list(&self, name: &str) -> Vec<String> {
        match self.flags.get(name) {
            Some(ParsedValue::List(items)) => items.clone(),
            _ => Vec::new(),
        }
    }

    pub fn arg_string(&self, name: &str) -> Option<String> {
        match self.args.get(name) {
            Some(ParsedValue::Text(value)) => value.clone(),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum Token<'a> {
    Long {
        name: &'a str,
        value: Option<&'a str>,
    },
    Short {
        flag: &'a str,
        value: Option<&'a str>,
    },
    Value(&'a str),
}

impl<'a> Token<'a> {
    fn flag_name(&self) -> Option<&'a str> {
        match self {
            Self::Long { name, .. } => Some(name),
            Self::Short { flag, .. } => Some(flag),
            Self::Value(_) => None,
        }
    }

    fn inline(&self) -> Option<&'a str> {
        match self {
            Self::Long { value, .. } | Self::Short { value, .. } => *value,
            Self::Value(_) => None,
        }
    }
}

pub fn parse_bool(text: &str) -> Option<bool> {
    match text {
        "true" | "yes" | "on" | "1" | "y" => Some(true),
        "false" | "no" | "off" | "0" | "n" => Some(false),
        _ => None,
    }
}

pub fn is_boolean_literal(text: &str) -> bool {
    parse_bool(text).is_some()
}

fn digits(text: &str, allow_empty: bool) -> bool {
    (allow_empty || !text.is_empty()) && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_decimal_number(unsigned: &str, allow_trailing_dot: bool) -> bool {
    let (mantissa, exponent) = match unsigned.split_once(['e', 'E']) {
        Some((m, e)) => (m, Some(e)),
        None => (unsigned, None),
    };
    let mantissa_ok = match mantissa.split_once('.') {
        Some((int_part, frac_part)) => {
            digits(int_part, true)
                && digits(frac_part, allow_trailing_dot)
                && (!int_part.is_empty() || !frac_part.is_empty())
        }
        None => digits(mantissa, false),
    };
    let exponent_ok = exponent.is_none_or(|exp| {
        let stripped = exp.strip_prefix(['+', '-']).unwrap_or(exp);
        digits(stripped, false)
    });
    mantissa_ok && exponent_ok
}

fn is_negative_number(text: &str) -> bool {
    text.strip_prefix('-')
        .is_some_and(|unsigned| is_decimal_number(unsigned, true))
}

pub fn parse_int(text: &str) -> Option<i64> {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    if !is_decimal_number(unsigned, false) {
        return None;
    }
    let number: f64 = text.parse().ok()?;
    if number.is_finite() && number.fract() == 0.0 && number.abs() <= MAX_SAFE_INT_F64 {
        Some(number as i64)
    } else {
        None
    }
}

fn lex<'a>(args: &'a [&'a str]) -> (Vec<Token<'a>>, &'a [&'a str]) {
    let end = args
        .iter()
        .position(|&arg| arg == "--")
        .unwrap_or(args.len());
    let trailing = args.get(end + 1..).unwrap_or_default();
    let mut tokens = Vec::with_capacity(end);

    for &arg in &args[..end] {
        if !arg.starts_with('-') || arg == "-" || is_negative_number(arg) {
            tokens.push(Token::Value(arg));
        } else if let Some(long) = arg.strip_prefix("--") {
            match long.split_once('=') {
                Some(("", _)) => tokens.push(Token::Value(arg)),
                Some((name, value)) => tokens.push(Token::Long {
                    name,
                    value: Some(value),
                }),
                None => tokens.push(Token::Long {
                    name: long,
                    value: None,
                }),
            }
        } else {
            let rest = &arg[1..];
            let (flags, value) = match rest.split_once('=') {
                Some((flags, value)) => (flags, Some(value)),
                None => (rest, None),
            };
            if flags.is_empty() {
                tokens.push(Token::Short { flag: "", value });
                continue;
            }
            for (byte_idx, ch) in flags.char_indices() {
                let end_idx = byte_idx + ch.len_utf8();
                let is_last = end_idx == flags.len();
                tokens.push(Token::Short {
                    flag: &flags[byte_idx..end_idx],
                    value: value.filter(|_| is_last),
                });
            }
        }
    }

    (tokens, trailing)
}

fn resolve_flag(
    token: &Token<'_>,
    flags: &'static [FlagSpec],
) -> Option<(&'static FlagSpec, bool)> {
    let name = token.flag_name()?;
    if let Some(flag) = flags.iter().find(|flag| flag.name == name) {
        return Some((flag, false));
    }
    if let Token::Long { name, .. } = token
        && let Some(target) = name.strip_prefix("no-")
        && let Some(flag) = flags
            .iter()
            .find(|flag| flag.is_boolean() && flag.name == target)
    {
        return Some((flag, true));
    }
    flags
        .iter()
        .find(|flag| flag.aliases.contains(&name))
        .map(|flag| (flag, false))
}

pub fn has_builtin_flag(args: &[&str]) -> bool {
    let (tokens, _) = lex(args);
    tokens
        .iter()
        .any(|token| resolve_flag(token, BUILTINS).is_some())
}

fn consume_flag_value(
    rest: &[Token<'_>],
    token: &Token<'_>,
    flag: &FlagSpec,
    negated: bool,
) -> Option<(String, usize)> {
    if negated {
        if token.inline().is_some() {
            return None;
        }
        if matches!(rest.first(), Some(Token::Value(value)) if is_boolean_literal(value)) {
            return None;
        }
        return Some(("false".to_string(), 0));
    }

    if let Some(value) = token.inline() {
        return Some((value.to_string(), 0));
    }

    if flag.is_boolean() {
        return match rest.first() {
            Some(Token::Value(value)) if is_boolean_literal(value) => {
                Some(((*value).to_string(), 1))
            }
            _ => Some(("true".to_string(), 0)),
        };
    }

    match rest.first() {
        Some(Token::Value(value)) => Some(((*value).to_string(), 1)),
        _ => None,
    }
}

type RawFlagMap = HashMap<&'static str, Vec<String>>;

fn consume_builtins<'a>(tokens: &[Token<'a>]) -> Option<(RawFlagMap, Vec<Token<'a>>)> {
    let mut builtins: RawFlagMap = HashMap::new();
    let mut remainder = Vec::with_capacity(tokens.len());
    let mut spec: &'static CommandSpec = &ROOT_SPEC;
    let mut awaiting_subcommand = true;
    let mut index = 0;

    while let Some(token) = tokens.get(index) {
        index += 1;
        if let Token::Value(value) = token {
            if awaiting_subcommand {
                if let Some(sub) = spec.find_subcommand(value) {
                    spec = sub;
                } else {
                    awaiting_subcommand = false;
                }
            }
            remainder.push(*token);
            continue;
        }

        if let Some((flag, negated)) = resolve_flag(token, spec.flags) {
            let (_, used) = consume_flag_value(&tokens[index..], token, flag, negated)?;
            remainder.extend_from_slice(&tokens[index - 1..index + used]);
            index += used;
            continue;
        }

        if let Some((flag, negated)) = resolve_flag(token, BUILTINS) {
            if flag.name == "help"
                && (negated
                    || token.inline().is_some()
                    || matches!(tokens.get(index), Some(Token::Value(value)) if is_boolean_literal(value)))
            {
                return None;
            }
            let (value, used) = consume_flag_value(&tokens[index..], token, flag, negated)?;
            index += used;
            builtins.entry(flag.name).or_default().push(value);
            continue;
        }

        remainder.push(*token);
    }

    Some((builtins, remainder))
}

struct RawTree {
    path: Vec<&'static CommandSpec>,
    flags: RawFlagMap,
    args: Vec<String>,
}

fn parse_levels(
    mut tokens: Vec<Token<'_>>,
    trailing: &[&str],
    allow_parent_flags: bool,
) -> Option<RawTree> {
    let mut path = vec![&ROOT_SPEC];

    loop {
        let spec = *path.last()?;
        let mut flags: RawFlagMap = HashMap::new();
        let mut args: Vec<String> = Vec::new();
        let mut awaiting_subcommand = true;
        let mut index = 0;
        let mut matched_sub = None;

        while let Some(token) = tokens.get(index) {
            index += 1;
            match token {
                Token::Value(value) => {
                    if awaiting_subcommand {
                        if let Some(sub) = spec.find_subcommand(value) {
                            if !allow_parent_flags && !flags.is_empty() {
                                return None;
                            }
                            matched_sub = Some(sub);
                            break;
                        }
                        if spec.args.is_empty() && !spec.commands.is_empty() {
                            return None;
                        }
                        awaiting_subcommand = false;
                    }
                    args.push((*value).to_string());
                }
                Token::Long { .. } | Token::Short { .. } => {
                    let (flag, negated) = resolve_flag(token, spec.flags)?;
                    let (value, used) = consume_flag_value(&tokens[index..], token, flag, negated)?;
                    index += used;
                    flags.entry(flag.name).or_default().push(value);
                }
            }
        }

        match matched_sub {
            Some(sub) => {
                path.push(sub);
                tokens = tokens.split_off(index);
            }
            None => {
                args.extend(trailing.iter().map(|&value| value.to_string()));
                return Some(RawTree { path, flags, args });
            }
        }
    }
}

fn validate_key_value(raw: &str) -> Option<String> {
    let (key, value) = raw.split_once('=')?;
    if key.is_empty() || value.is_empty() {
        return None;
    }
    Some(raw.to_string())
}

fn parse_single(kind: ValueKind, raw: &str) -> Option<ParsedValue> {
    match kind {
        ValueKind::Boolean => parse_bool(raw).map(|value| ParsedValue::Bool(Some(value))),
        ValueKind::String => Some(ParsedValue::Text(Some(raw.to_string()))),
        ValueKind::Int => parse_int(raw).map(|value| ParsedValue::Int(Some(value))),
        ValueKind::Choice(choices) => choices
            .contains(&raw)
            .then(|| ParsedValue::Text(Some(raw.to_string()))),
        ValueKind::KeyValue => validate_key_value(raw).map(|value| ParsedValue::Text(Some(value))),
    }
}

fn parse_list_item(kind: ValueKind, raw: &str) -> Option<String> {
    match kind {
        ValueKind::Boolean => parse_bool(raw).map(|value| value.to_string()),
        ValueKind::String => Some(raw.to_string()),
        ValueKind::Int => parse_int(raw).map(|value| value.to_string()),
        ValueKind::Choice(choices) => choices.contains(&raw).then(|| raw.to_string()),
        ValueKind::KeyValue => validate_key_value(raw),
    }
}

fn empty_single(kind: ValueKind) -> ParsedValue {
    match kind {
        ValueKind::Boolean => ParsedValue::Bool(None),
        ValueKind::Int => ParsedValue::Int(None),
        ValueKind::String | ValueKind::Choice(_) | ValueKind::KeyValue => ParsedValue::Text(None),
    }
}

fn default_single(default: DefaultValue) -> ParsedValue {
    match default {
        DefaultValue::Bool(value) => ParsedValue::Bool(Some(value)),
        DefaultValue::Text(value) => ParsedValue::Text(Some(value.to_string())),
    }
}

fn validate_flag(flag: &FlagSpec, raw_flags: &RawFlagMap) -> Option<ParsedValue> {
    let given = raw_flags.get(flag.name).map(Vec::as_slice).unwrap_or(&[]);
    match flag.count {
        Count::Repeated { min, max, optional } => {
            let count = given.len();
            if let Some(min_count) = min
                && count < min_count
                && (count > 0 || !optional)
            {
                return None;
            }
            if let Some(max_count) = max
                && count > max_count
            {
                return None;
            }
            let parsed: Vec<String> = given
                .iter()
                .map(|raw| parse_list_item(flag.kind, raw))
                .collect::<Option<Vec<_>>>()?;
            Some(ParsedValue::List(parsed))
        }
        count => match given {
            [] => match count {
                Count::Required => None,
                Count::Optional => Some(empty_single(flag.kind)),
                Count::Default(default) => Some(default_single(default)),
                Count::Repeated { .. } => unreachable!(),
            },
            [raw] => parse_single(flag.kind, raw),
            _ => None,
        },
    }
}

fn validate_arg<'a>(arg: &ArgSpec, remaining: &'a [String]) -> Option<(ParsedValue, &'a [String])> {
    match arg.count {
        Count::Repeated { min, max, optional } => {
            let count = remaining.len().min(max.unwrap_or(usize::MAX));
            if let Some(min_count) = min
                && count < min_count
                && (count > 0 || !optional)
            {
                return None;
            }
            let parsed: Vec<String> = remaining[..count]
                .iter()
                .map(|raw| parse_list_item(arg.kind, raw))
                .collect::<Option<Vec<_>>>()?;
            Some((ParsedValue::List(parsed), &remaining[count..]))
        }
        count => match remaining.split_first() {
            None => match count {
                Count::Required => None,
                Count::Optional => Some((empty_single(arg.kind), remaining)),
                Count::Default(default) => Some((default_single(default), remaining)),
                Count::Repeated { .. } => unreachable!(),
            },
            Some((first, rest)) => Some((parse_single(arg.kind, first)?, rest)),
        },
    }
}

fn validate_params(
    spec: &'static CommandSpec,
    raw_flags: &RawFlagMap,
    raw_args: &[String],
) -> Option<Values> {
    let mut values = Values::default();

    for flag in spec.flags {
        values
            .flags
            .insert(flag.name, validate_flag(flag, raw_flags)?);
    }

    let mut remaining = raw_args;
    for arg in spec.args {
        let (parsed, rest) = validate_arg(arg, remaining)?;
        values.args.insert(arg.name, parsed);
        remaining = rest;
    }

    if !remaining.is_empty() {
        return None;
    }

    Some(values)
}

pub fn parse(args: &[&str]) -> ParseOutcome {
    let (tokens, trailing) = lex(args);
    let Some((builtins, remainder)) = consume_builtins(&tokens) else {
        return ParseOutcome::Fallback;
    };

    let has_builtin = |name: &str| builtins.get(name).is_some_and(|list| !list.is_empty());
    if has_builtin("version") || has_builtin("wizard") || has_builtin("log-level") {
        return ParseOutcome::Fallback;
    }

    let wants_help = has_builtin("help");
    let wants_completions = has_builtin("completions");
    if wants_help && wants_completions {
        return ParseOutcome::Fallback;
    }

    if wants_help {
        if builtins.get("help").is_none_or(|list| list.len() != 1) {
            return ParseOutcome::Fallback;
        }
        let Some(tree) = parse_levels(remainder, trailing, true) else {
            return ParseOutcome::Fallback;
        };
        return ParseOutcome::Help(tree.path);
    }

    if wants_completions {
        let Some(comp_values) = builtins.get("completions") else {
            return ParseOutcome::Fallback;
        };
        if comp_values.len() != 1 {
            return ParseOutcome::Fallback;
        }
        let Some(shell) = Shell::parse(&comp_values[0]) else {
            return ParseOutcome::Fallback;
        };
        if parse_levels(remainder, trailing, false).is_none() {
            return ParseOutcome::Fallback;
        }
        return ParseOutcome::Completions(shell);
    }

    let Some(tree) = parse_levels(remainder, trailing, false) else {
        return ParseOutcome::Fallback;
    };
    let Some(&leaf) = tree.path.last() else {
        return ParseOutcome::Fallback;
    };
    let Some(values) = validate_params(leaf, &tree.flags, &tree.args) else {
        return ParseOutcome::Fallback;
    };

    ParseOutcome::Command(ParsedCommand {
        path: tree.path,
        values,
    })
}

pub fn parse_command(args: &[&str]) -> Option<ParsedCommand> {
    match parse(args) {
        ParseOutcome::Command(parsed) => Some(parsed),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn help_names(args: &[&str]) -> Option<Vec<&'static str>> {
        match parse(args) {
            ParseOutcome::Help(path) => Some(path.into_iter().map(|spec| spec.name).collect()),
            _ => None,
        }
    }

    #[test]
    fn parses_boolean_literals_and_safe_integers() {
        for truthy in ["true", "yes", "on", "1", "y"] {
            assert_eq!(parse_bool(truthy), Some(true));
        }
        for falsy in ["false", "no", "off", "0", "n"] {
            assert_eq!(parse_bool(falsy), Some(false));
        }
        for invalid in ["True", "FALSE", "Yes", "2", "", "true "] {
            assert_eq!(parse_bool(invalid), None);
        }

        assert_eq!(parse_int("0"), Some(0));
        assert_eq!(parse_int("-5"), Some(-5));
        assert_eq!(parse_int("+42"), Some(42));
        assert_eq!(parse_int("10.0"), Some(10));
        assert_eq!(parse_int("1e3"), Some(1000));
        assert_eq!(parse_int("9007199254740991"), Some(9_007_199_254_740_991));
        assert_eq!(parse_int("-9007199254740991"), Some(-9_007_199_254_740_991));
        assert_eq!(parse_int("9007199254740992"), None);
        assert_eq!(parse_int("-9007199254740992"), None);
        assert_eq!(parse_int("1.5"), None);
        assert_eq!(parse_int("1."), None);
        assert_eq!(parse_int("abc"), None);
        assert_eq!(parse_int(""), None);
        assert_eq!(parse_int("0x10"), None);
    }

    #[test]
    fn parses_help_paths_aliases_short_clusters_and_guardrails() {
        assert_eq!(help_names(&["--help"]), Some(vec!["vibest"]));
        assert_eq!(help_names(&["-h"]), Some(vec!["vibest"]));
        assert_eq!(help_names(&["ls", "--help"]), Some(vec!["vibest", "ls"]));
        assert_eq!(help_names(&["--help", "ls"]), Some(vec!["vibest", "ls"]));
        assert_eq!(help_names(&["ls", "-ah"]), Some(vec!["vibest", "ls"]));
        assert_eq!(
            help_names(&["task", "update", "-h"]),
            Some(vec!["vibest", "task", "update"])
        );
        assert_eq!(
            help_names(&["upgrade", "--help"]),
            Some(vec!["vibest", "update"])
        );
        assert_eq!(
            help_names(&["mcp", "rm", "--help"]),
            Some(vec!["vibest", "mcp", "remove"])
        );
        assert_eq!(
            help_names(&["mcp", "auth", "start", "-h"]),
            Some(vec!["vibest", "mcp", "auth", "start"])
        );
        assert_eq!(
            help_names(&["connect", "--help"]),
            Some(vec!["vibest", "connect"])
        );
        assert_eq!(
            help_names(&["herdr", "startup", "--help"]),
            Some(vec!["vibest", "herdr", "startup"])
        );
        assert_eq!(
            help_names(&["--new", "ls", "--help"]),
            Some(vec!["vibest", "ls"])
        );
        assert_eq!(
            help_names(&["--new", "y", "ls", "--help"]),
            Some(vec!["vibest", "ls"])
        );
        assert_eq!(
            help_names(&["--new", "n", "ls", "--help"]),
            Some(vec!["vibest", "ls"])
        );
        assert_eq!(
            help_names(&["--harness", "ls", "--help"]),
            Some(vec!["vibest"])
        );
        assert_eq!(
            help_names(&["run", "claude", "--help"]),
            Some(vec!["vibest", "run"])
        );
        assert_eq!(
            help_names(&["ls", "--all", "--help"]),
            Some(vec!["vibest", "ls"])
        );

        for non_help in [
            &["--help", "--help"][..],
            &["-h", "-h"],
            &["ls", "-h", "--help"],
            &["--new", "True", "ls", "--help"],
            &["--help", "y"],
            &["--help", "n"],
            &["--help", "false"],
            &["--help=true"],
            &["-h=true"],
            &["--no-help"],
            &["nonexistent", "--help"],
            &["skill", "list", "--help"],
            &["harness", "hook", "--help"],
            &["harness", "hook", "-h"],
            &["ls", "--unknown", "--help"],
            &["ls", "-xh"],
            &["peek", "ses_1", "-n=hello"],
            &["peek", "ses_1", "-n=h"],
        ] {
            assert_eq!(
                parse(non_help),
                ParseOutcome::Fallback,
                "expected fallback for {non_help:?}"
            );
        }

        assert!(matches!(
            parse(&["send", "ses_1", "--", "--help"]),
            ParseOutcome::Command(_)
        ));
        assert!(matches!(
            parse(&["send", "ses_1", "--", "-h"]),
            ParseOutcome::Command(_)
        ));
    }

    #[test]
    fn parses_aliases_booleans_choices_ints_repeated_and_double_dash() {
        let parsed = parse_command(&["upgrade", "--yes=true", "--no-beta"]).expect("upgrade");
        assert_eq!(parsed.subcommand_names(), vec!["update"]);
        assert!(parsed.values.flag_bool("yes"));
        assert!(!parsed.values.flag_bool("beta"));

        let parsed = parse_command(&["ls", "--all=false"]).expect("ls --all=false");
        assert!(!parsed.values.flag_bool("all"));
        let parsed = parse_command(&["ls", "-a", "y"]).expect("ls -a y");
        assert!(parsed.values.flag_bool("all"));
        let parsed = parse_command(&["ls", "--no-all"]).expect("ls --no-all");
        assert!(!parsed.values.flag_bool("all"));
        assert_eq!(parse(&["ls", "--all=True"]), ParseOutcome::Fallback);
        assert_eq!(parse(&["ls", "--no-all", "true"]), ParseOutcome::Fallback);
        assert_eq!(parse(&["ls", "--no-all=false"]), ParseOutcome::Fallback);
        assert_eq!(parse(&["ls", "-a", "--all"]), ParseOutcome::Fallback);

        let parsed = parse_command(&["peek", "ses_1", "-n=-5"]).expect("peek negative");
        assert_eq!(parsed.values.arg_string("id").as_deref(), Some("ses_1"));
        assert_eq!(parsed.values.flag_int("lines"), Some(-5));

        let parsed = parse_command(&[
            "task",
            "create",
            "--status",
            "in_progress",
            "--session",
            "s1",
            "--session=s2",
            "--",
            "-leading",
        ])
        .expect("task create");
        assert_eq!(parsed.subcommand_names(), vec!["task", "create"]);
        assert_eq!(
            parsed.values.arg_string("title").as_deref(),
            Some("-leading")
        );
        assert_eq!(
            parsed.values.flag_string("status").as_deref(),
            Some("in_progress")
        );
        assert_eq!(parsed.values.flag_list("session"), vec!["s1", "s2"]);

        let parsed = parse_command(&["harness", "models", "pi", "--harness", "claude"])
            .expect("same flag and arg name");
        assert_eq!(parsed.values.arg_string("harness").as_deref(), Some("pi"));
        assert_eq!(
            parsed.values.flag_string("harness").as_deref(),
            Some("claude")
        );

        let parsed = parse_command(&["send", "ses_1", "-"]).expect("send stdin");
        assert_eq!(parsed.values.arg_string("id").as_deref(), Some("ses_1"));
        assert_eq!(parsed.values.arg_string("message").as_deref(), Some("-"));
    }

    #[test]
    fn parses_completions_and_rejects_invalid_combinations() {
        for (input, expected) in [
            (&["--completions", "bash"][..], Shell::Bash),
            (&["--completions", "zsh"], Shell::Zsh),
            (&["--completions", "fish"], Shell::Fish),
            (&["--completions", "powershell"], Shell::Powershell),
            (&["--completions", "sh"], Shell::Sh),
            (&["--completions", "pwsh"], Shell::Pwsh),
            (&["--completions=zsh"], Shell::Zsh),
            (&["ls", "--completions", "fish"], Shell::Fish),
        ] {
            assert_eq!(parse(input), ParseOutcome::Completions(expected));
        }

        for fallback in [
            &["--completions"][..],
            &["--completions", "tcsh"],
            &["--completions=tcsh"],
            &["--completions", "zsh", "--completions", "bash"],
            &["--completions", "zsh", "--help"],
            &["--completions", "zsh", "--wizard"],
            &["--completions", "zsh", "--log-level", "debug"],
            &["--completions", "zsh", "--unknown"],
            &["nonexistent", "--completions", "zsh"],
            &["--wizard"],
            &["--log-level", "debug"],
        ] {
            assert_eq!(
                parse(fallback),
                ParseOutcome::Fallback,
                "expected fallback for {fallback:?}"
            );
        }
    }
}
