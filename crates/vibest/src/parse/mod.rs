mod error;
#[cfg(test)]
mod tests;

use std::collections::HashMap;

use crate::completions::Shell;
use crate::spec::{
    ArgSpec, BUILTINS, CommandSpec, Count, DefaultValue, FlagSpec, ParamSpec, ROOT_SPEC, ValueKind,
};

pub use self::error::{UsageError, UsageErrorKind};

use self::error::{
    invalid_negated_flag_value, invalid_value, missing_flag_value, plural, quote_json,
    unknown_subcommand, unrecognized_flag, unrecognized_option,
};

const MAX_SAFE_INT_F64: f64 = 9_007_199_254_740_991.0;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseOutcome {
    Help(Vec<&'static CommandSpec>),
    Version,
    Completions(Shell),
    Usage {
        path: Vec<&'static CommandSpec>,
        errors: Vec<UsageError>,
    },
    Command(ParsedCommand),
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
        raw: &'a str,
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

    fn raw(&self) -> &'a str {
        match self {
            Self::Long { raw, .. } => raw,
            Self::Short { flag, .. } => flag,
            Self::Value(value) => value,
        }
    }

    fn printable_flag(&self) -> String {
        match self {
            Self::Long { name, .. } => format!("--{name}"),
            Self::Short { flag, .. } => format!("-{flag}"),
            Self::Value(value) => (*value).to_string(),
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

pub fn parse_int(text: &str) -> Result<i64, &'static str> {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    if !is_decimal_number(unsigned, false) {
        return Err("Expected a string representing a finite number");
    }
    let number: f64 = text
        .parse()
        .map_err(|_| "Expected a string representing a finite number")?;
    if number.is_finite() && number.fract() == 0.0 && number.abs() <= MAX_SAFE_INT_F64 {
        Ok(number as i64)
    } else {
        Err("Expected an integer")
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
                    raw: arg,
                    value: Some(value),
                }),
                None => tokens.push(Token::Long {
                    name: long,
                    raw: arg,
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
    flags: impl Iterator<Item = &'static FlagSpec>,
) -> Option<(&'static FlagSpec, bool)> {
    let name = token.flag_name()?;
    let negated_target = match token {
        Token::Long { name, .. } => name.strip_prefix("no-"),
        _ => None,
    };
    let mut negated = None;
    let mut alias = None;
    for flag in flags {
        if flag.name == name {
            return Some((flag, false));
        }
        if negated.is_none()
            && let Some(target) = negated_target
            && flag.is_boolean()
            && flag.name == target
        {
            negated = Some(flag);
        }
        if alias.is_none() && flag.aliases.contains(&name) {
            alias = Some(flag);
        }
    }
    if let Some(flag) = negated {
        return Some((flag, true));
    }
    alias.map(|flag| (flag, false))
}

pub fn has_builtin_flag(args: &[&str]) -> bool {
    let (tokens, _) = lex(args);
    tokens
        .iter()
        .any(|token| resolve_flag(token, BUILTINS.iter()).is_some())
}

fn consume_flag_value(
    rest: &[Token<'_>],
    token: &Token<'_>,
    flag: &FlagSpec,
    negated: bool,
) -> (Result<String, UsageError>, usize) {
    if negated {
        if let Some(value) = token.inline() {
            return (Err(invalid_negated_flag_value(token.raw(), flag, value)), 0);
        }
        if let Some(Token::Value(value)) = rest.first()
            && parse_bool(value).is_some()
        {
            return (Err(invalid_negated_flag_value(token.raw(), flag, value)), 1);
        }
        return (Ok("false".to_string()), 0);
    }

    if let Some(value) = token.inline() {
        return (Ok(value.to_string()), 0);
    }

    if flag.is_boolean() {
        return match rest.first() {
            Some(Token::Value(value)) if parse_bool(value).is_some() => {
                (Ok((*value).to_string()), 1)
            }
            _ => (Ok("true".to_string()), 0),
        };
    }

    match rest.first() {
        Some(Token::Value(value)) => (Ok((*value).to_string()), 1),
        _ => (Err(missing_flag_value(flag)), 0),
    }
}

type RawFlagMap = HashMap<&'static str, Vec<String>>;

fn consume_builtins<'a>(tokens: &[Token<'a>]) -> (RawFlagMap, Vec<Token<'a>>, Vec<UsageError>) {
    let mut builtins: RawFlagMap = HashMap::new();
    let mut remainder = Vec::with_capacity(tokens.len());
    let mut errors = Vec::new();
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

        if let Some((flag, negated)) = resolve_flag(token, spec.flags()) {
            let (_, used) = consume_flag_value(&tokens[index..], token, flag, negated);
            remainder.extend_from_slice(&tokens[index - 1..index + used]);
            index += used;
            continue;
        }

        if let Some((flag, negated)) = resolve_flag(token, BUILTINS.iter()) {
            let (result, used) = consume_flag_value(&tokens[index..], token, flag, negated);
            index += used;
            match result {
                Ok(value) => builtins.entry(flag.name).or_default().push(value),
                Err(error) => errors.push(error),
            }
            continue;
        }

        remainder.push(*token);
    }

    (builtins, remainder, errors)
}

struct RawTree {
    path: Vec<&'static CommandSpec>,
    flags: RawFlagMap,
    args: Vec<String>,
    errors: Vec<UsageError>,
}

fn parse_levels(mut tokens: Vec<Token<'_>>, trailing: &[&str]) -> RawTree {
    let mut path = vec![&ROOT_SPEC];
    let mut errors = Vec::new();

    loop {
        let spec = *path.last().unwrap_or(&&ROOT_SPEC);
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
                            let mut selected_path = path.clone();
                            selected_path.push(sub);
                            for flag in spec.flags() {
                                if flags.get(flag.name).is_some_and(|list| !list.is_empty()) {
                                    errors.push(unrecognized_option(
                                        &format!("--{}", flag.name),
                                        &selected_path,
                                        &[],
                                    ));
                                }
                            }
                            matched_sub = Some(sub);
                            break;
                        }
                        if !spec.has_args() && !spec.commands.is_empty() {
                            errors.push(unknown_subcommand(value, spec, &path));
                        }
                        awaiting_subcommand = false;
                    }
                    args.push((*value).to_string());
                }
                Token::Long { .. } | Token::Short { .. } => {
                    let Some((flag, negated)) = resolve_flag(token, spec.flags()) else {
                        errors.push(unrecognized_flag(
                            &token.printable_flag(),
                            token.flag_name().unwrap_or_default(),
                            spec,
                            &path,
                        ));
                        continue;
                    };
                    let (result, used) = consume_flag_value(&tokens[index..], token, flag, negated);
                    index += used;
                    match result {
                        Ok(value) => flags.entry(flag.name).or_default().push(value),
                        Err(error) => errors.push(error),
                    }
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
                return RawTree {
                    path,
                    flags,
                    args,
                    errors,
                };
            }
        }
    }
}

fn validate_key_value(name: &str, what: &str, raw: &str) -> Result<String, UsageError> {
    let Some((key, value)) = raw.split_once('=') else {
        return Err(invalid_value(
            what,
            name,
            raw,
            &format!("Invalid key=value format. Expected format: key=value, got: {raw}"),
        ));
    };
    if key.is_empty() || value.is_empty() {
        return Err(invalid_value(
            what,
            name,
            raw,
            &format!("Invalid key=value format. Both key and value must be non-empty. Got: {raw}"),
        ));
    }
    Ok(raw.to_string())
}

fn parse_single(
    name: &str,
    kind: ValueKind,
    what: &str,
    raw: &str,
) -> Result<ParsedValue, UsageError> {
    match kind {
        ValueKind::Boolean => parse_bool(raw)
            .map(|value| ParsedValue::Bool(Some(value)))
            .ok_or_else(|| {
                invalid_value(
                    what,
                    name,
                    raw,
                    "Expected \"true\" | \"yes\" | \"on\" | \"1\" | \"y\" | \"false\" | \"no\" | \"off\" | \"0\" | \"n\"",
                )
            }),
        ValueKind::String => Ok(ParsedValue::Text(Some(raw.to_string()))),
        ValueKind::Int => parse_int(raw)
            .map(|value| ParsedValue::Int(Some(value)))
            .map_err(|expected| invalid_value(what, name, raw, expected)),
        ValueKind::Choice(choices) => {
            if choices.contains(&raw) {
                Ok(ParsedValue::Text(Some(raw.to_string())))
            } else {
                let expected = choices
                    .iter()
                    .map(|choice| quote_json(choice))
                    .collect::<Vec<_>>()
                    .join(" | ");
                Err(invalid_value(what, name, raw, &expected))
            }
        }
        ValueKind::KeyValue => validate_key_value(name, what, raw)
            .map(|value| ParsedValue::Text(Some(value))),
    }
}

fn parse_list_item(
    name: &str,
    kind: ValueKind,
    what: &str,
    raw: &str,
) -> Result<String, UsageError> {
    match parse_single(name, kind, what, raw)? {
        ParsedValue::Bool(Some(value)) => Ok(value.to_string()),
        ParsedValue::Int(Some(value)) => Ok(value.to_string()),
        ParsedValue::Text(Some(value)) => Ok(value),
        _ => Ok(String::new()),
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

fn validate_flag(flag: &FlagSpec, raw_flags: &RawFlagMap) -> Result<ParsedValue, UsageError> {
    let given = raw_flags.get(flag.name).map(Vec::as_slice).unwrap_or(&[]);
    match flag.count {
        Count::Repeated { min, max, optional } => {
            let count = given.len();
            if let Some(min_count) = min
                && count < min_count
            {
                if count > 0 {
                    return Err(invalid_value(
                        "flag",
                        flag.name,
                        &format!("{count} occurrences"),
                        &format!("at least {min_count} value{}", plural(min_count)),
                    ));
                }
                if !optional {
                    return Err(UsageError {
                        kind: UsageErrorKind::MissingOption,
                        message: format!("Missing required flag: --{}", flag.name),
                    });
                }
            }
            if let Some(max_count) = max
                && count > max_count
            {
                return Err(invalid_value(
                    "flag",
                    flag.name,
                    &format!("{count} occurrences"),
                    &format!("at most {max_count} value{}", plural(max_count)),
                ));
            }
            let parsed: Vec<String> = given
                .iter()
                .map(|raw| parse_list_item(flag.name, flag.kind, "flag", raw))
                .collect::<Result<Vec<_>, _>>()?;
            Ok(ParsedValue::List(parsed))
        }
        count => match given {
            [] => match count {
                Count::Required => Err(UsageError {
                    kind: UsageErrorKind::MissingOption,
                    message: format!("Missing required flag: --{}", flag.name),
                }),
                Count::Optional => Ok(empty_single(flag.kind)),
                Count::Default(default) => Ok(default_single(default)),
                Count::Repeated { .. } => unreachable!(),
            },
            [raw] => parse_single(flag.name, flag.kind, "flag", raw),
            many => Err(invalid_value(
                "flag",
                flag.name,
                &format!("{} occurrences", many.len()),
                "at most 1 value",
            )),
        },
    }
}

fn validate_arg<'a>(
    arg: &ArgSpec,
    remaining: &'a [String],
) -> Result<(ParsedValue, &'a [String]), UsageError> {
    match arg.count {
        Count::Repeated { min, max, optional } => {
            let count = remaining.len().min(max.unwrap_or(usize::MAX));
            let parsed: Vec<String> = remaining[..count]
                .iter()
                .map(|raw| parse_list_item(arg.name, arg.kind, "argument", raw))
                .collect::<Result<Vec<_>, _>>()?;
            if let Some(min_count) = min
                && count < min_count
            {
                if count > 0 {
                    return Err(invalid_value(
                        "argument",
                        arg.name,
                        &format!("{count} values"),
                        &format!("at least {min_count} value{}", plural(min_count)),
                    ));
                }
                if !optional {
                    return Err(UsageError {
                        kind: UsageErrorKind::MissingArgument,
                        message: format!("Missing required argument: {}", arg.name),
                    });
                }
            }
            Ok((ParsedValue::List(parsed), &remaining[count..]))
        }
        count => match remaining.split_first() {
            None => match count {
                Count::Required => Err(UsageError {
                    kind: UsageErrorKind::MissingArgument,
                    message: format!("Missing required argument: {}", arg.name),
                }),
                Count::Optional => Ok((empty_single(arg.kind), remaining)),
                Count::Default(default) => Ok((default_single(default), remaining)),
                Count::Repeated { .. } => unreachable!(),
            },
            Some((first, rest)) => Ok((parse_single(arg.name, arg.kind, "argument", first)?, rest)),
        },
    }
}

fn validate_params(
    spec: &'static CommandSpec,
    raw_flags: &RawFlagMap,
    raw_args: &[String],
) -> Result<Values, UsageError> {
    let mut values = Values::default();
    let mut remaining = raw_args;

    for param in spec.params {
        match param {
            ParamSpec::Flag(flag) => {
                values
                    .flags
                    .insert(flag.name, validate_flag(flag, raw_flags)?);
            }
            ParamSpec::Arg(arg) => {
                let (parsed, rest) = validate_arg(arg, remaining)?;
                values.args.insert(arg.name, parsed);
                remaining = rest;
            }
        }
    }

    match remaining {
        [] => Ok(values),
        [one] => Err(UsageError {
            kind: UsageErrorKind::UnexpectedArgument,
            message: format!("Unexpected positional argument: {}", quote_json(one)),
        }),
        many => Err(UsageError {
            kind: UsageErrorKind::UnexpectedArgument,
            message: format!(
                "Unexpected positional arguments: {}",
                many.iter()
                    .map(|arg| quote_json(arg))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }),
    }
}

pub fn parse(args: &[&str]) -> ParseOutcome {
    let (tokens, trailing) = lex(args);
    let (builtins, remainder, global_errors) = consume_builtins(&tokens);
    let tree = parse_levels(remainder, trailing);

    if !global_errors.is_empty() {
        let errors = global_errors.into_iter().chain(tree.errors).collect();
        return ParseOutcome::Usage {
            path: tree.path,
            errors,
        };
    }

    for flag in BUILTINS.iter().filter(|flag| flag.name != "log-level") {
        if builtins.get(flag.name).is_none_or(Vec::is_empty) {
            continue;
        }
        let parsed = match validate_flag(flag, &builtins) {
            Ok(value) => value,
            Err(error) => {
                return ParseOutcome::Usage {
                    path: tree.path,
                    errors: vec![error],
                };
            }
        };
        return match flag.name {
            "help" => ParseOutcome::Help(tree.path),
            "version" => ParseOutcome::Version,
            "completions" => match parsed {
                ParsedValue::Text(Some(name)) => match Shell::parse(&name) {
                    Some(shell) => ParseOutcome::Completions(shell),
                    None => ParseOutcome::Usage {
                        path: tree.path,
                        errors: vec![invalid_value(
                            "flag",
                            flag.name,
                            &name,
                            &flag.kind.choices().join(" | "),
                        )],
                    },
                },
                _ => ParseOutcome::Usage {
                    path: tree.path,
                    errors: vec![missing_flag_value(flag)],
                },
            },
            _ => {
                let error = unrecognized_option(flag.name, &tree.path, &[]);
                ParseOutcome::Usage {
                    path: tree.path,
                    errors: vec![error],
                }
            }
        };
    }

    if !tree.errors.is_empty() {
        return ParseOutcome::Usage {
            path: tree.path,
            errors: tree.errors,
        };
    }

    let leaf = tree.path.last().copied().unwrap_or(&ROOT_SPEC);
    let values = match validate_params(leaf, &tree.flags, &tree.args) {
        Ok(values) => values,
        Err(error) => {
            return ParseOutcome::Usage {
                path: tree.path,
                errors: vec![error],
            };
        }
    };

    if let Some(log_level) = BUILTINS.iter().find(|flag| flag.name == "log-level")
        && builtins
            .get(log_level.name)
            .is_some_and(|list| !list.is_empty())
        && let Err(error) = validate_flag(log_level, &builtins)
    {
        return ParseOutcome::Usage {
            path: tree.path,
            errors: vec![error],
        };
    }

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
