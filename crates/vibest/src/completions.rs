mod bash;
mod fish;
mod zsh;

use crate::spec::{ArgSpec, CommandSpec, Count, FlagSpec, ROOT_SPEC};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shell {
    Bash,
    Zsh,
    Fish,
}

impl Shell {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "bash" => Some(Self::Bash),
            "zsh" => Some(Self::Zsh),
            "fish" => Some(Self::Fish),
            _ => None,
        }
    }
}

pub(super) struct Descriptor {
    pub name: &'static str,
    pub description: &'static str,
    pub flags: Vec<&'static FlagSpec>,
    pub arguments: Vec<&'static ArgSpec>,
    pub subcommands: Vec<Descriptor>,
}

fn descriptor(spec: &'static CommandSpec, name: &'static str) -> Descriptor {
    let mut subcommands = Vec::new();
    for sub in spec.commands {
        if sub.hidden {
            continue;
        }
        subcommands.push(descriptor(sub, sub.name));
        if let Some(alias) = sub.alias
            && alias != sub.name
        {
            subcommands.push(descriptor(sub, alias));
        }
    }
    Descriptor {
        name,
        description: spec.summary.unwrap_or(spec.description),
        flags: spec.flags().filter(|flag| !flag.hidden).collect(),
        arguments: spec.args().collect(),
        subcommands,
    }
}

pub fn render(shell: Shell) -> String {
    let program = ROOT_SPEC.name;
    let root = descriptor(&ROOT_SPEC, program);
    match shell {
        Shell::Bash => bash::render(program, &root),
        Shell::Zsh => zsh::render(program, &root),
        Shell::Fish => fish::render(program, &root),
    }
}

pub(super) fn is_repeatable(flag: &FlagSpec) -> bool {
    matches!(
        flag.count,
        Count::Repeated { max, .. } if max.is_none_or(|limit| limit > 1)
    )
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_each_shell_omitting_hidden_commands() {
        let bash = render(Shell::Bash);
        let zsh = render(Shell::Zsh);
        let fish = render(Shell::Fish);

        assert!(bash.starts_with("###-begin-vibest-completions-###\n"));
        assert!(zsh.starts_with("#compdef vibest\n"));
        assert!(fish.starts_with("###-begin-vibest-completions-###\n"));

        assert!(bash.contains("_vibest_upgrade()"));
        assert!(!bash.contains("_vibest_connect"));
        assert!(zsh.contains("'upgrade:"));
        assert!(!zsh.contains("'connect:"));
        assert!(fish.contains("-a 'upgrade'"));
        assert!(!fish.contains("-a 'connect'"));
    }
}
