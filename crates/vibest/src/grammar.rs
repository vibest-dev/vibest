use std::collections::HashMap;
use std::ffi::OsString;

use clap::{Arg, ArgAction, Command};

use crate::endpoint;

pub const BUILTINS: [(&str, char); 2] = [("help", 'h'), ("version", 'v')];

#[derive(Clone, Copy)]
pub enum Token<'a> {
    Flag {
        name: &'a str,
        long: bool,
        value: Option<&'a str>,
    },
    Value(&'a str),
}

pub fn bool_word(text: &str) -> Option<bool> {
    match text {
        "true" | "yes" | "on" | "1" | "y" => Some(true),
        "false" | "no" | "off" | "0" | "n" => Some(false),
        _ => None,
    }
}

fn negative_number(word: &str) -> bool {
    word.strip_prefix('-').is_some_and(|unsigned| {
        !unsigned.starts_with(['+', '-']) && endpoint::decimal(unsigned, true)
    })
}

pub fn lex<'a>(words: &[&'a str]) -> (Vec<Token<'a>>, Vec<String>) {
    let end = words
        .iter()
        .position(|word| *word == "--")
        .unwrap_or(words.len());
    let trailing = words
        .get(end + 1..)
        .unwrap_or_default()
        .iter()
        .map(ToString::to_string)
        .collect();
    let mut out = Vec::new();
    for word in &words[..end] {
        if !word.starts_with('-') || *word == "-" || negative_number(word) {
            out.push(Token::Value(word));
        } else if let Some(long) = word.strip_prefix("--") {
            match long.split_once('=') {
                Some(("", _)) => out.push(Token::Value(word)),
                Some((name, value)) => out.push(Token::Flag {
                    name,
                    long: true,
                    value: Some(value),
                }),
                None => out.push(Token::Flag {
                    name: long,
                    long: true,
                    value: None,
                }),
            }
        } else {
            let rest = &word[1..];
            let (flags, value) = rest
                .split_once('=')
                .map_or((rest, None), |(flags, value)| (flags, Some(value)));
            if flags.is_empty() {
                out.push(Token::Flag {
                    name: "",
                    long: false,
                    value,
                });
                continue;
            }
            let last = flags.char_indices().last().map(|(at, _)| at);
            for (at, ch) in flags.char_indices() {
                out.push(Token::Flag {
                    name: &flags[at..at + ch.len_utf8()],
                    long: false,
                    value: value.filter(|_| Some(at) == last),
                });
            }
        }
    }
    (out, trailing)
}

fn is_builtin(arg: &Arg) -> bool {
    BUILTINS.iter().any(|(id, _)| arg.get_id() == *id)
}

pub fn is_switch(arg: &Arg) -> bool {
    matches!(arg.get_action(), ArgAction::SetTrue)
}

fn named(arg: &Arg, name: &str) -> bool {
    let mut short = [0u8; 4];
    arg.get_long() == Some(name)
        || arg
            .get_all_aliases()
            .into_iter()
            .flatten()
            .any(|alias| alias == name)
        || arg
            .get_short()
            .is_some_and(|short_name| short_name.encode_utf8(&mut short) == name)
        || arg
            .get_all_short_aliases()
            .into_iter()
            .flatten()
            .any(|alias| alias.encode_utf8(&mut short) == name)
}

fn resolve<'c>(flags: &[&'c Arg], name: &str, long: bool) -> Option<(&'c Arg, bool)> {
    if let Some(exact) = flags
        .iter()
        .find(|arg| long && arg.get_long() == Some(name))
    {
        return Some((exact, false));
    }
    let negated = name
        .strip_prefix("no-")
        .filter(|_| long)
        .and_then(|target| {
            flags
                .iter()
                .find(|arg| is_switch(arg) && arg.get_long() == Some(target))
        });
    if let Some(arg) = negated {
        return Some((arg, true));
    }
    flags
        .iter()
        .find(|arg| named(arg, name))
        .map(|arg| (*arg, false))
}

fn builtin_slot(name: &str, long: bool) -> Option<(usize, bool)> {
    BUILTINS
        .iter()
        .position(|(full, short)| name.chars().eq([*short]) || (long && name == *full))
        .map(|slot| (slot, false))
        .or_else(|| {
            let target = name.strip_prefix("no-").filter(|_| long)?;
            BUILTINS
                .iter()
                .position(|(full, _)| target == *full)
                .map(|slot| (slot, true))
        })
}

pub enum Taken {
    Value(String),
    Missing,
    NegatedWithValue(String),
}

pub fn take(
    tokens: &[Token<'_>],
    inline: Option<&str>,
    switch: bool,
    negated: bool,
) -> (Taken, usize) {
    let next_bool = match tokens.first() {
        Some(Token::Value(next)) if bool_word(next).is_some() => Some(*next),
        _ => None,
    };
    if negated {
        return match (inline, next_bool) {
            (Some(value), _) => (Taken::NegatedWithValue(value.to_string()), 0),
            (None, Some(value)) => (Taken::NegatedWithValue(value.to_string()), 1),
            (None, None) => (Taken::Value("false".to_string()), 0),
        };
    }
    if let Some(value) = inline {
        return (Taken::Value(value.to_string()), 0);
    }
    if switch {
        return match next_bool {
            Some(value) => (Taken::Value(value.to_string()), 1),
            None => (Taken::Value("true".to_string()), 0),
        };
    }
    match tokens.first() {
        Some(Token::Value(value)) => (Taken::Value((*value).to_string()), 1),
        _ => (Taken::Missing, 0),
    }
}

pub struct Shaped {
    pub path: Vec<String>,
    pub builtins: [Vec<Result<String, String>>; 2],
    pub errors: Vec<String>,
    pub argv: Vec<OsString>,
}

fn flags_of(command: &Command) -> Vec<&Arg> {
    command
        .get_arguments()
        .filter(|arg| !arg.is_positional() && !is_builtin(arg))
        .collect()
}

fn subcommand<'c>(command: &'c Command, name: &str) -> Option<&'c Command> {
    command
        .get_subcommands()
        .find(|sub| sub.get_name() == name || sub.get_all_aliases().any(|alias| alias == name))
}

pub fn shape(root: &Command, args: &[OsString]) -> Shaped {
    let mut shaped = Shaped {
        path: Vec::new(),
        builtins: Default::default(),
        errors: Vec::new(),
        argv: Vec::new(),
    };
    let Some(words) = args
        .iter()
        .map(|arg| arg.to_str())
        .collect::<Option<Vec<&str>>>()
    else {
        shaped
            .errors
            .push("arguments must be valid UTF-8".to_string());
        return shaped;
    };
    let (tokens, trailing) = lex(&words);
    let mut command = root;
    let mut given: HashMap<String, Vec<String>> = HashMap::new();
    let mut positional: Vec<String> = Vec::new();
    let mut awaiting = true;
    let mut index = 0;
    while let Some(token) = tokens.get(index) {
        index += 1;
        match *token {
            Token::Value(value) => {
                if awaiting {
                    if let Some(sub) = subcommand(command, value) {
                        if let Some(name) = given.keys().next() {
                            shaped.errors.push(format!(
                                "--{name} belongs to '{}', not to '{value}'",
                                command.get_name()
                            ));
                        }
                        shaped.path.push(sub.get_name().to_string());
                        command = sub;
                        given.clear();
                        positional.clear();
                        continue;
                    }
                    if command.get_positionals().next().is_none() && command.has_subcommands() {
                        shaped
                            .errors
                            .push(format!("unrecognized subcommand '{value}'"));
                    }
                    awaiting = false;
                }
                positional.push(value.to_string());
            }
            Token::Flag { name, long, value } => {
                let flags = flags_of(command);
                if let Some((arg, negated)) = resolve(&flags, name, long) {
                    let (taken, used) = take(&tokens[index..], value, is_switch(arg), negated);
                    index += used;
                    let id = arg.get_id().to_string();
                    match taken {
                        Taken::Value(value) => given.entry(id).or_default().push(value),
                        Taken::Missing => shaped.errors.push(format!(
                            "a value is required for '--{id}' but none was supplied"
                        )),
                        Taken::NegatedWithValue(value) => shaped
                            .errors
                            .push(format!("--no-{id} takes no value, got '{value}'")),
                    }
                    continue;
                }
                if let Some((slot, negated)) = builtin_slot(name, long) {
                    let (taken, used) = take(&tokens[index..], value, true, negated);
                    index += used;
                    shaped.builtins[slot].push(match taken {
                        Taken::Value(value) => Ok(value),
                        Taken::Missing => Ok("true".to_string()),
                        Taken::NegatedWithValue(value) => Err(value),
                    });
                    continue;
                }
                let shown = if long {
                    format!("--{name}")
                } else {
                    format!("-{name}")
                };
                shaped
                    .errors
                    .push(format!("unexpected argument '{shown}' found"));
            }
        }
    }
    positional.extend(trailing);
    shaped.argv = clap_argv(
        command,
        &shaped.path,
        &given,
        &positional,
        &mut shaped.errors,
    );
    shaped
}

fn clap_argv(
    command: &Command,
    path: &[String],
    given: &HashMap<String, Vec<String>>,
    positional: &[String],
    errors: &mut Vec<String>,
) -> Vec<OsString> {
    let mut argv: Vec<OsString> = std::iter::once("vibest".to_string())
        .chain(path.iter().cloned())
        .map(OsString::from)
        .collect();
    for arg in flags_of(command) {
        let id = arg.get_id().as_str();
        let Some(values) = given.get(id) else {
            continue;
        };
        let long = arg.get_long().unwrap_or(id);
        let single = !matches!(arg.get_action(), ArgAction::Append);
        if single && values.len() > 1 {
            errors.push(format!(
                "the argument '--{long}' cannot be used multiple times"
            ));
            continue;
        }
        if is_switch(arg) {
            match values.first().map(|value| (value, bool_word(value))) {
                Some((_, Some(true))) => argv.push(format!("--{long}").into()),
                Some((_, Some(false))) | None => {}
                Some((value, None)) => errors.push(format!(
                    "invalid value '{value}' for '--{long}': expected true or false"
                )),
            }
            continue;
        }
        argv.extend(
            values
                .iter()
                .map(|value| OsString::from(format!("--{long}={value}"))),
        );
    }
    let leading = if command.get_positionals().any(Arg::is_last_set) {
        command
            .get_positionals()
            .filter(|arg| !arg.is_last_set())
            .count()
            .min(positional.len())
    } else {
        0
    };
    argv.extend(positional[..leading].iter().map(OsString::from));
    if positional.len() > leading {
        argv.push("--".into());
        argv.extend(positional[leading..].iter().map(OsString::from));
    }
    argv
}

#[cfg(test)]
mod tests {
    use super::*;

    fn switches(
        command: &Command,
        path: &[String],
        out: &mut Vec<(Vec<String>, String, Option<char>)>,
    ) {
        for arg in command
            .get_arguments()
            .filter(|arg| is_switch(arg) && !is_builtin(arg))
        {
            if let Some(long) = arg.get_long() {
                out.push((path.to_vec(), long.to_string(), arg.get_short()));
            }
        }
        for sub in command.get_subcommands() {
            let mut next = path.to_vec();
            next.push(sub.get_name().to_string());
            switches(sub, &next, out);
        }
    }

    fn shaped(root: &Command, path: &[String], words: &[String]) -> Shaped {
        let args: Vec<OsString> = path.iter().chain(words).map(OsString::from).collect();
        shape(root, &args)
    }

    #[test]
    fn every_switch_refuses_a_repeat_or_a_word_that_is_not_a_bool() {
        let mut root = crate::cli::command();
        root.build();
        let mut found = Vec::new();
        switches(&root, &[], &mut found);
        assert!(found.len() > 10, "{found:?}");
        for (path, long, short) in &found {
            let flag = format!("--{long}");
            let mut refused = vec![
                vec![flag.clone(), flag.clone()],
                vec![format!("{flag}=false"), flag.clone()],
                vec![format!("--no-{long}"), flag.clone()],
                vec![format!("{flag}=maybe")],
                vec![format!("--no-{long}=true")],
            ];
            let mut accepted = vec![
                (vec![format!("{flag}=false")], false),
                (vec![flag.clone(), "no".to_string()], false),
                (vec![format!("--no-{long}")], false),
                (vec![format!("{flag}=yes")], true),
            ];
            if let Some(short) = short {
                refused.push(vec![format!("-{short}"), format!("-{short}")]);
                refused.push(vec![format!("-{short}{short}")]);
                accepted.push((vec![format!("-{short}=false")], false));
                accepted.push((vec![format!("--{short}")], true));
            }
            for words in &refused {
                assert!(
                    !shaped(&root, path, words).errors.is_empty(),
                    "{path:?} {words:?} was accepted"
                );
            }
            for (words, set) in &accepted {
                let shape = shaped(&root, path, words);
                assert!(
                    shape.errors.is_empty(),
                    "{path:?} {words:?}: {:?}",
                    shape.errors
                );
                assert_eq!(
                    shape.argv.contains(&OsString::from(&flag)),
                    *set,
                    "{path:?} {words:?}"
                );
            }
        }
    }
}
