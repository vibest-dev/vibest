use super::{Descriptor, all_flag_forms, dash, escape_choice, is_repeatable, negation, sanitize};
use crate::spec::{ArgSpec, FlagSpec, ValueKind};

fn escape_zsh(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('\'', "'\\''")
        .replace(':', "\\:")
}

fn escape_zsh_explanation(text: &str) -> String {
    escape_zsh(text).replace(']', "\\]")
}

fn zsh_choices(values: &[&str]) -> String {
    values
        .iter()
        .map(|value| escape_choice(value).replace('\'', "'\\''"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn flag_specs(flag: &FlagSpec) -> Vec<String> {
    let desc = if flag.description.is_empty() {
        String::new()
    } else {
        format!("[{}]", escape_zsh_explanation(flag.description))
    };
    let action = match flag.kind {
        ValueKind::Boolean => String::new(),
        ValueKind::Choice(values) => format!(":value:({})", zsh_choices(values)),
        ValueKind::Int => ":integer:".into(),
        _ => ":value:".into(),
    };
    let excl = if is_repeatable(flag) {
        "*".to_string()
    } else {
        format!("({})", all_flag_forms(flag).join(" "))
    };

    let mut specs = vec![format!("'{excl}--{}{desc}{action}'", flag.name)];
    for alias in flag.aliases {
        specs.push(format!("'{excl}{}{desc}{action}'", dash(alias)));
    }
    if let Some(neg) = negation(flag) {
        let neg_desc = if flag.description.is_empty() {
            String::new()
        } else {
            format!(
                "[{}]",
                escape_zsh_explanation(&format!("Disable {}", flag.name))
            )
        };
        specs.push(format!("'{excl}--{neg}{neg_desc}'"));
    }
    specs
}

fn arg_spec(arg: &ArgSpec) -> String {
    let desc = if arg.description.is_empty() {
        arg.name.to_string()
    } else {
        escape_zsh(arg.description)
    };
    let action = match arg.kind {
        ValueKind::Choice(values) => format!("({})", zsh_choices(values)),
        _ => String::new(),
    };
    let prefix = if arg.is_variadic() { "*" } else { "" };
    format!("'{prefix}:{desc}:{action}'")
}

pub(super) fn render(program: &str, root: &Descriptor) -> String {
    let safe = sanitize(program);
    let mut lines: Vec<String> = vec![
        format!("#compdef {program}"),
        format!("###-begin-{program}-completions-###"),
        "#".into(),
        "# Static completion script for Zsh".into(),
        "#".into(),
        "# Installation:".into(),
        format!("#   {program} --completions zsh > ~/.zsh/completions/_{program}"),
        "#   then add ~/.zsh/completions to your fpath".into(),
        "#".into(),
        String::new(),
    ];
    render_function(root, &[], &mut lines);
    lines.extend([
        "# Handle both direct invocation and autoload".into(),
        "if [[ \"${zsh_eval_context[-1]}\" == \"loadautofunc\" ]]; then".into(),
        format!("  _{safe} \"$@\""),
        "else".into(),
        format!("  compdef _{safe} {program}"),
        "fi".into(),
        format!("###-end-{program}-completions-###"),
    ]);
    lines.join("\n")
}

fn render_function(command: &Descriptor, parent: &[&str], lines: &mut Vec<String>) {
    let mut path = parent.to_vec();
    path.push(command.name);
    let func_name = |segments: &[&str]| {
        format!(
            "_{}",
            segments
                .iter()
                .map(|segment| sanitize(segment))
                .collect::<Vec<_>>()
                .join("_")
        )
    };

    lines.push(format!("{}() {{", func_name(&path)));
    if !command.subcommands.is_empty() {
        lines.extend(
            [
                "  local context state state_descr line",
                "  typeset -A opt_args",
                "",
                "  local -a commands",
                "  commands=(",
            ]
            .map(String::from),
        );
        for sub in &command.subcommands {
            let desc = if sub.description.is_empty() {
                String::new()
            } else {
                escape_zsh(sub.description)
            };
            lines.push(format!("    '{}:{desc}'", escape_zsh(sub.name)));
        }
        lines.extend(["  )", "", "  local -a specs", "  specs=("].map(String::from));
        for flag in &command.flags {
            lines.extend(
                flag_specs(flag)
                    .into_iter()
                    .map(|spec| format!("    {spec}")),
            );
        }
        if !command.arguments.is_empty() {
            lines.extend(["    -", "    parent-arguments"].map(String::from));
            lines.extend(
                command
                    .arguments
                    .iter()
                    .map(|arg| format!("    {}", arg_spec(arg))),
            );
            lines.extend(["    -", "    subcommands"].map(String::from));
        }
        lines.extend(
            [
                "    '1:command:->command'",
                "    '*::arg:->args'",
                "  )",
                "",
                "  _arguments -C \"${specs[@]}\"",
                "",
                "  case \"$state\" in",
                "    command)",
                "      _describe -t commands 'commands' commands",
                "      ;;",
                "    args)",
                "      case \"$words[1]\" in",
            ]
            .map(String::from),
        );
        for sub in &command.subcommands {
            let mut sub_path = path.clone();
            sub_path.push(sub.name);
            lines.extend([
                format!("        {})", sub.name),
                format!("          {}", func_name(&sub_path)),
                "          ;;".into(),
            ]);
        }
        lines.extend(["      esac", "      ;;", "  esac"].map(String::from));
    } else {
        let specs: Vec<String> = command
            .flags
            .iter()
            .flat_map(|flag| flag_specs(flag))
            .chain(command.arguments.iter().map(|arg| arg_spec(arg)))
            .collect();
        if !specs.is_empty() {
            lines.extend(["  local -a specs", "  specs=("].map(String::from));
            lines.extend(specs.iter().map(|spec| format!("    {spec}")));
            lines.extend(["  )", "  _arguments \"${specs[@]}\""].map(String::from));
        }
    }
    lines.push("}".into());
    lines.push(String::new());
    for sub in &command.subcommands {
        render_function(sub, &path, lines);
    }
}
