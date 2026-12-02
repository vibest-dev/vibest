use super::{
    Descriptor, escape_choice, flag_forms_without_negation, is_repeatable, negation,
    takes_separate_value,
};
use crate::spec::{FlagSpec, ValueKind};

fn escape_fish(text: &str) -> String {
    text.replace('\\', "\\\\").replace('\'', "\\'")
}

fn fish_choices(values: &[&str]) -> String {
    values
        .iter()
        .map(|value| escape_fish(&escape_choice(value)))
        .collect::<Vec<_>>()
        .join(" ")
}

fn fish_unused(flag: &FlagSpec) -> String {
    let short = flag
        .aliases
        .iter()
        .filter(|alias| alias.chars().count() == 1)
        .map(|alias| format!("-s {alias}"));
    let long = std::iter::once(flag.name.to_string())
        .chain(
            flag.aliases
                .iter()
                .filter(|alias| alias.chars().count() > 1)
                .map(|alias| (*alias).to_string()),
        )
        .chain(negation(flag));
    format!(
        "not __fish_contains_opt {}",
        short.chain(long).collect::<Vec<_>>().join(" ")
    )
}

pub(super) fn render(program: &str, root: &Descriptor) -> String {
    let mut lines: Vec<String> = vec![
        format!("###-begin-{program}-completions-###"),
        "#".into(),
        "# Static completion script for Fish".into(),
        "#".into(),
        "# Installation:".into(),
        format!("#   {program} --completions fish > ~/.config/fish/completions/{program}.fish"),
        "#".into(),
        String::new(),
    ];
    render_command(program, root, &[], &mut lines);
    lines.push(String::new());
    lines.push(format!("###-end-{program}-completions-###"));
    lines.join("\n")
}

fn render_command(program: &str, command: &Descriptor, parent: &[&str], lines: &mut Vec<String>) {
    let children: Vec<&str> = command.subcommands.iter().map(|sub| sub.name).collect();
    let condition = match (parent.is_empty(), children.is_empty()) {
        (true, true) => String::new(),
        (true, false) => "__fish_use_subcommand".into(),
        (false, empty) => {
            let seen = parent
                .iter()
                .map(|name| format!("__fish_seen_subcommand_from {name}"))
                .collect::<Vec<_>>()
                .join("; and ");
            if empty {
                seen
            } else {
                format!(
                    "{seen}; and not __fish_seen_subcommand_from {}",
                    children.join(" ")
                )
            }
        }
    };
    let start = || {
        let mut parts = vec![format!("complete -c {program}")];
        if !condition.is_empty() {
            parts.push(format!("-n '{condition}'"));
        }
        parts
    };

    let mut suppress_files = start();
    suppress_files.push("-f".into());
    lines.push(suppress_files.join(" "));

    for sub in &command.subcommands {
        let mut parts = start();
        parts.push(format!("-f -a '{}'", escape_fish(sub.name)));
        if !sub.description.is_empty() {
            parts.push(format!("-d '{}'", escape_fish(sub.description)));
        }
        lines.push(parts.join(" "));
    }

    let disable_desc =
        |flag: &FlagSpec| format!("-d '{}'", escape_fish(&format!("Disable {}", flag.name)));

    for flag in &command.flags {
        let dedup = if is_repeatable(flag) {
            String::new()
        } else if takes_separate_value(flag) {
            format!(
                "begin; {}; or contains -- (commandline -poc)[-1] {}; end",
                fish_unused(flag),
                flag_forms_without_negation(flag).join(" ")
            )
        } else {
            fish_unused(flag)
        };
        let flag_condition = match (condition.is_empty(), dedup.is_empty()) {
            (true, true) => String::new(),
            (false, true) => condition.clone(),
            (true, false) => dedup,
            (false, false) => format!("{condition}; and {dedup}"),
        };

        let mut parts = vec![format!("complete -c {program}")];
        if !flag_condition.is_empty() {
            parts.push(format!("-n '{flag_condition}'"));
        }
        parts.push(format!("-l {}", flag.name));
        for alias in flag.aliases {
            parts.push(match alias.chars().count() {
                1 => format!("-s {alias}"),
                _ => format!("-l {alias}"),
            });
        }
        if !flag.description.is_empty() {
            parts.push(format!("-d '{}'", escape_fish(flag.description)));
        }
        if takes_separate_value(flag) {
            parts.push(match flag.kind {
                ValueKind::Choice(values) => format!("-r -f -a '{}'", fish_choices(values)),
                _ => "-r -f".into(),
            });
        }
        lines.push(parts.join(" "));

        if let Some(neg) = negation(flag) {
            let mut neg_parts = vec![format!("complete -c {program}")];
            if !flag_condition.is_empty() {
                neg_parts.push(format!("-n '{flag_condition}'"));
            }
            neg_parts.push(format!("-l {neg}"));
            if !flag.description.is_empty() {
                neg_parts.push(disable_desc(flag));
            }
            lines.push(neg_parts.join(" "));
        }
    }

    if !command.flags.is_empty() {
        let not_dash = "not string match -q -- \"-*\" (commandline -ct)";
        let bare_base = if condition.is_empty() {
            not_dash.to_string()
        } else {
            format!("{condition}; and {not_dash}")
        };
        for flag in &command.flags {
            let bare_condition = if is_repeatable(flag) {
                bare_base.clone()
            } else {
                format!("{bare_base}; and {}", fish_unused(flag))
            };
            let mut parts = vec![
                format!("complete -c {program}"),
                format!("-n '{bare_condition}'"),
                format!("-f -a '--{}'", flag.name),
            ];
            if !flag.description.is_empty() {
                parts.push(format!("-d '{}'", escape_fish(flag.description)));
            }
            lines.push(parts.join(" "));
            if let Some(neg) = negation(flag) {
                let mut neg_parts = vec![
                    format!("complete -c {program}"),
                    format!("-n '{bare_condition}'"),
                    format!("-f -a '--{neg}'"),
                ];
                if !flag.description.is_empty() {
                    neg_parts.push(disable_desc(flag));
                }
                lines.push(neg_parts.join(" "));
            }
        }
    }

    for arg in &command.arguments {
        if let ValueKind::Choice(values) = arg.kind {
            let mut parts = start();
            parts.push(format!("-r -f -a '{}'", fish_choices(values)));
            if !arg.description.is_empty() {
                parts.push(format!("-d '{}'", escape_fish(arg.description)));
            }
            lines.push(parts.join(" "));
        }
    }

    for sub in &command.subcommands {
        let mut next_parent = parent.to_vec();
        next_parent.push(sub.name);
        render_command(program, sub, &next_parent, lines);
    }
}
