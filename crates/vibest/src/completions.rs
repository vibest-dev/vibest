mod bash;
mod fish;
mod zsh;

use clap::{Arg, ArgAction};

use crate::grammar;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ValueKind {
    Boolean,
    String,
    Int,
    Choice(&'static [&'static str]),
}

pub struct FlagSpec {
    pub name: &'static str,
    pub aliases: &'static [&'static str],
    pub description: &'static str,
    pub kind: ValueKind,
    repeatable: bool,
}

impl FlagSpec {
    pub const fn is_boolean(&self) -> bool {
        matches!(self.kind, ValueKind::Boolean)
    }
}

pub struct ArgSpec {
    pub name: &'static str,
    pub description: &'static str,
    pub kind: ValueKind,
    variadic: bool,
}

impl ArgSpec {
    pub const fn is_variadic(&self) -> bool {
        self.variadic
    }
}

pub(super) struct Descriptor {
    pub name: &'static str,
    pub description: &'static str,
    pub flags: Vec<&'static FlagSpec>,
    pub arguments: Vec<&'static ArgSpec>,
    pub subcommands: Vec<Descriptor>,
}

fn kept(text: String) -> &'static str {
    Box::leak(text.into_boxed_str())
}

fn kept_all(texts: Vec<String>) -> &'static [&'static str] {
    Box::leak(
        texts
            .into_iter()
            .map(kept)
            .collect::<Vec<_>>()
            .into_boxed_slice(),
    )
}

fn help_of(arg: &Arg) -> &'static str {
    kept(arg.get_help().map(ToString::to_string).unwrap_or_default())
}

fn kind_of(arg: &Arg) -> ValueKind {
    if grammar::is_switch(arg) {
        return ValueKind::Boolean;
    }
    let choices: Vec<String> = arg
        .get_possible_values()
        .iter()
        .filter(|value| !value.is_hide_set())
        .map(|value| value.get_name().to_string())
        .collect();
    if !choices.is_empty() {
        return ValueKind::Choice(kept_all(choices));
    }
    match arg.get_value_names() {
        Some([name]) if name.as_str() == "integer" => ValueKind::Int,
        _ => ValueKind::String,
    }
}

fn repeated(arg: &Arg) -> bool {
    matches!(arg.get_action(), ArgAction::Append)
        || arg
            .get_num_args()
            .is_some_and(|range| range.max_values() > 1)
}

fn flag(arg: &Arg) -> &'static FlagSpec {
    let shorts = arg
        .get_short()
        .into_iter()
        .chain(arg.get_all_short_aliases().into_iter().flatten())
        .map(String::from);
    let longs = arg
        .get_all_aliases()
        .into_iter()
        .flatten()
        .map(str::to_string);
    Box::leak(Box::new(FlagSpec {
        name: kept(arg.get_long().unwrap_or_default().to_string()),
        aliases: kept_all(shorts.chain(longs).collect()),
        description: help_of(arg),
        kind: kind_of(arg),
        repeatable: repeated(arg),
    }))
}

fn argument(arg: &Arg) -> &'static ArgSpec {
    Box::leak(Box::new(ArgSpec {
        name: kept(arg.get_id().to_string()),
        description: help_of(arg),
        kind: kind_of(arg),
        variadic: repeated(arg),
    }))
}

fn negation_of_switch(command: &clap::Command, arg: &Arg) -> bool {
    arg.get_long()
        .and_then(|long| long.strip_prefix("no-"))
        .is_some_and(|base| {
            command
                .get_arguments()
                .any(|other| other.get_long() == Some(base) && grammar::is_switch(other))
        })
}

fn descriptor(command: &clap::Command, name: &str) -> Descriptor {
    let mut subcommands = Vec::new();
    for sub in command.get_subcommands().filter(|sub| !sub.is_hide_set()) {
        subcommands.push(descriptor(sub, sub.get_name()));
        for alias in sub.get_all_aliases() {
            subcommands.push(descriptor(sub, alias));
        }
    }
    let shown = command.get_arguments().filter(|arg| {
        !arg.is_hide_set() && !grammar::BUILTINS.iter().any(|(id, _)| arg.get_id() == *id)
    });
    let (positionals, flags): (Vec<&Arg>, Vec<&Arg>) = shown.partition(|arg| arg.is_positional());
    Descriptor {
        name: kept(name.to_string()),
        description: kept(
            command
                .get_about()
                .map(ToString::to_string)
                .unwrap_or_default(),
        ),
        flags: flags
            .into_iter()
            .filter(|arg| !negation_of_switch(command, arg))
            .map(flag)
            .collect(),
        arguments: positionals.into_iter().map(argument).collect(),
        subcommands,
    }
}

fn root(command: &clap::Command) -> Descriptor {
    let mut built = command.clone();
    built.build();
    descriptor(&built, "vibest")
}

pub fn bash(command: &clap::Command) -> String {
    bash::render("vibest", &root(command))
}

pub fn zsh(command: &clap::Command) -> String {
    zsh::render("vibest", &root(command))
}

pub fn fish(command: &clap::Command) -> String {
    fish::render("vibest", &root(command))
}

pub(super) fn is_repeatable(flag: &FlagSpec) -> bool {
    flag.repeatable
}
pub(super) fn negation(flag: &FlagSpec) -> Option<String> {
    flag.is_boolean().then(|| format!("no-{}", flag.name))
}

pub(super) fn takes_separate_value(flag: &FlagSpec) -> bool {
    !flag.is_boolean()
}

pub(super) fn sanitize(text: &str) -> String {
    text.chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

pub(super) fn func_name(segments: &[&str]) -> String {
    format!(
        "_{}",
        segments
            .iter()
            .map(|segment| sanitize(segment))
            .collect::<Vec<_>>()
            .join("_")
    )
}

pub(super) fn dash(alias: &str) -> String {
    match alias.chars().count() {
        1 => format!("-{alias}"),
        _ => format!("--{alias}"),
    }
}

pub(super) fn flag_forms_without_negation(flag: &FlagSpec) -> Vec<String> {
    std::iter::once(format!("--{}", flag.name))
        .chain(flag.aliases.iter().map(|alias| dash(alias)))
        .collect()
}

pub(super) fn all_flag_forms(flag: &FlagSpec) -> Vec<String> {
    flag_forms_without_negation(flag)
        .into_iter()
        .chain(negation(flag).map(|name| format!("--{name}")))
        .collect()
}

pub(super) fn escape_choice(text: &str) -> String {
    text.chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || "_.,/@%+-".contains(ch) {
                ch.to_string()
            } else {
                format!("\\{ch}")
            }
        })
        .collect()
}
