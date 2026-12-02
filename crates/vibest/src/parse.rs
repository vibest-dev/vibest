use std::collections::HashMap;

use crate::completions::Shell;
use crate::spec::{
    ArgSpec, BUILTINS, CommandSpec, Count, DefaultValue, FlagSpec, ROOT_SPEC, ValueKind,
};

const MAX_SAFE_INT_F64: f64 = 9_007_199_254_740_991.0;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseOutcome {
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
    Pairs(Vec<(String, String)>),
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

    pub fn flag_pairs(&self, name: &str) -> Vec<(String, String)> {
        match self.flags.get(name) {
            Some(ParsedValue::Pairs(items)) => items.clone(),
            _ => Vec::new(),
        }
    }

    pub fn arg_string(&self, name: &str) -> Option<String> {
        match self.args.get(name) {
            Some(ParsedValue::Text(value)) => value.clone(),
            _ => None,
        }
    }

    pub fn arg_list(&self, name: &str) -> Vec<String> {
        match self.args.get(name) {
            Some(ParsedValue::List(items)) => items.clone(),
            _ => Vec::new(),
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

fn is_negative_number(text: &str) -> bool {
    let Some(number) = text.strip_prefix('-') else {
        return false;
    };
    let (mantissa, exponent) = match number.split_once(['e', 'E']) {
        Some((m, e)) => (m, Some(e)),
        None => (number, None),
    };
    let mantissa_ok = match mantissa.split_once('.') {
        Some((int_part, frac_part)) => {
            digits(frac_part, true)
                && (digits(int_part, false) || (int_part.is_empty() && !frac_part.is_empty()))
        }
        None => digits(mantissa, false),
    };
    let exponent_ok = exponent.is_none_or(|exp| {
        let stripped = exp.strip_prefix(['+', '-']).unwrap_or(exp);
        digits(stripped, false)
    });
    mantissa_ok && exponent_ok
}

pub fn parse_int(text: &str) -> Option<i64> {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    let (mantissa, exponent) = match unsigned.split_once(['e', 'E']) {
        Some((m, e)) => (m, Some(e)),
        None => (unsigned, None),
    };
    let mantissa_ok = match mantissa.split_once('.') {
        Some((int_part, frac_part)) => digits(frac_part, false) && digits(int_part, true),
        None => digits(mantissa, false),
    };
    let exponent_ok = exponent.is_none_or(|exp| {
        let stripped = exp.strip_prefix(['+', '-']).unwrap_or(exp);
        digits(stripped, false)
    });
    if !mantissa_ok || !exponent_ok {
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

fn parse_levels(mut tokens: Vec<Token<'_>>, trailing: &[&str]) -> Option<RawTree> {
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
                            if !flags.is_empty() {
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

enum Scalar {
    Bool(bool),
    Text(String),
    Int(i64),
    Pair(String, String),
}

impl Scalar {
    fn into_text(self) -> String {
        match self {
            Self::Text(text) => text,
            Self::Bool(value) => value.to_string(),
            Self::Int(value) => value.to_string(),
            Self::Pair(key, value) => format!("{key}={value}"),
        }
    }
}

fn parse_scalar(kind: ValueKind, raw: &str) -> Option<Scalar> {
    match kind {
        ValueKind::Boolean => parse_bool(raw).map(Scalar::Bool),
        ValueKind::String => Some(Scalar::Text(raw.to_string())),
        ValueKind::Int => parse_int(raw).map(Scalar::Int),
        ValueKind::Choice(choices) => choices
            .contains(&raw)
            .then(|| Scalar::Text(raw.to_string())),
        ValueKind::KeyValue => {
            let (key, value) = raw.split_once('=')?;
            if key.is_empty() || value.is_empty() {
                return None;
            }
            Some(Scalar::Pair(key.to_string(), value.to_string()))
        }
    }
}

fn single_value(kind: ValueKind, parsed: Option<Scalar>) -> ParsedValue {
    match kind {
        ValueKind::Boolean => {
            ParsedValue::Bool(parsed.map(|val| matches!(val, Scalar::Bool(true))))
        }
        ValueKind::Int => ParsedValue::Int(parsed.and_then(|val| match val {
            Scalar::Int(number) => Some(number),
            _ => None,
        })),
        _ => ParsedValue::Text(parsed.map(Scalar::into_text)),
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
            let parsed: Vec<Scalar> = given
                .iter()
                .map(|raw| parse_scalar(flag.kind, raw))
                .collect::<Option<Vec<_>>>()?;
            match flag.kind {
                ValueKind::KeyValue => Some(ParsedValue::Pairs(
                    parsed
                        .into_iter()
                        .filter_map(|item| match item {
                            Scalar::Pair(key, value) => Some((key, value)),
                            _ => None,
                        })
                        .collect(),
                )),
                _ => Some(ParsedValue::List(
                    parsed.into_iter().map(Scalar::into_text).collect(),
                )),
            }
        }
        count => {
            let parsed = match given {
                [] => match count {
                    Count::Required => return None,
                    Count::Optional => None,
                    Count::Default(DefaultValue::Bool(value)) => Some(Scalar::Bool(value)),
                    Count::Default(DefaultValue::Text(value)) => {
                        Some(Scalar::Text(value.to_string()))
                    }
                    Count::Repeated { .. } => unreachable!(),
                },
                [raw] => Some(parse_scalar(flag.kind, raw)?),
                _ => return None,
            };
            Some(single_value(flag.kind, parsed))
        }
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
                .map(|raw| parse_scalar(arg.kind, raw).map(Scalar::into_text))
                .collect::<Option<Vec<_>>>()?;
            Some((ParsedValue::List(parsed), &remaining[count..]))
        }
        count => match remaining.split_first() {
            None => match count {
                Count::Required => None,
                Count::Optional => Some((single_value(arg.kind, None), remaining)),
                Count::Default(DefaultValue::Bool(value)) => {
                    Some((single_value(arg.kind, Some(Scalar::Bool(value))), remaining))
                }
                Count::Default(DefaultValue::Text(value)) => Some((
                    single_value(arg.kind, Some(Scalar::Text(value.to_string()))),
                    remaining,
                )),
                Count::Repeated { .. } => unreachable!(),
            },
            Some((first, rest)) => {
                let parsed = parse_scalar(arg.kind, first)?;
                Some((single_value(arg.kind, Some(parsed)), rest))
            }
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
    if has_builtin("help")
        || has_builtin("version")
        || has_builtin("wizard")
        || has_builtin("log-level")
    {
        return ParseOutcome::Fallback;
    }

    if let Some(comp_values) = builtins.get("completions")
        && !comp_values.is_empty()
    {
        if comp_values.len() != 1 {
            return ParseOutcome::Fallback;
        }
        let Some(shell) = Shell::parse(&comp_values[0]) else {
            return ParseOutcome::Fallback;
        };
        if parse_levels(remainder, trailing).is_none() {
            return ParseOutcome::Fallback;
        }
        return ParseOutcome::Completions(shell);
    }

    let Some(tree) = parse_levels(remainder, trailing) else {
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
        assert_eq!(parse_int("abc"), None);
        assert_eq!(parse_int(""), None);
        assert_eq!(parse_int("0x10"), None);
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
