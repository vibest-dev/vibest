use super::{
    Descriptor, all_flag_forms, flag_forms_without_negation, is_repeatable, sanitize,
    takes_separate_value,
};
use crate::spec::{ArgSpec, FlagSpec, ValueKind};

fn escape_bash(text: &str) -> String {
    text.replace('\'', "'\\''")
}

fn bash_choices_call(choices_fn: &str, values: &[&str]) -> String {
    let quoted: Vec<String> = values
        .iter()
        .map(|value| format!("'{}'", escape_bash(value)))
        .collect();
    format!("{choices_fn} \"$cur\" \"$_comp_word\" {}", quoted.join(" "))
}

fn bash_value_completion(kind: ValueKind, choices_fn: &str) -> Option<String> {
    match kind {
        ValueKind::Choice(values) => Some(bash_choices_call(choices_fn, values)),
        _ => None,
    }
}

pub(super) fn render(program: &str, root: &Descriptor) -> String {
    let safe = sanitize(program);
    let choices_fn = format!("_{safe}--choices");
    let escaped_program = escape_bash(program);
    let mut lines: Vec<String> = vec![
        format!("###-begin-{escaped_program}-completions-###"),
        "#".into(),
        "# Static completion script for Bash".into(),
        "#".into(),
        "# Installation:".into(),
        format!("#   {escaped_program} --completions bash >> ~/.bashrc"),
        "#".into(),
        String::new(),
    ];
    lines.extend(
        include_str!("bash.sh")
            .replace("@NAME@", &safe)
            .split('\n')
            .map(String::from),
    );
    render_function(root, &[], &mut lines, &choices_fn);
    lines.push(format!("complete -F _{safe} {escaped_program}"));
    lines.push(format!("###-end-{escaped_program}-completions-###"));
    lines.join("\n")
}

fn render_function(
    command: &Descriptor,
    parent: &[&str],
    lines: &mut Vec<String>,
    choices_fn: &str,
) {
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

    lines.push(format!("{}()", func_name(&path)));
    lines.push("{".into());
    lines.push("  local cur prev words cword i".into());
    lines.push(if parent.is_empty() {
        "  local _command_index=0".into()
    } else {
        "  local _command_index=\"$1\"".into()
    });
    lines.push("  _init_completion -n \"$COMP_WORDBREAKS\" || return".into());
    if parent.is_empty() {
        lines.push("  local _comp_word=\"$2\"".into());
    }
    lines.push(String::new());

    let valued: Vec<&FlagSpec> = command
        .flags
        .iter()
        .copied()
        .filter(|flag| takes_separate_value(flag))
        .collect();
    if !valued.is_empty() {
        lines.push("  # Flag value completions".into());
        lines.push("  case \"$prev\" in".into());
        for flag in &valued {
            if let Some(completion) = bash_value_completion(flag.kind, choices_fn) {
                lines.push(format!(
                    "    {})",
                    flag_forms_without_negation(flag).join("|")
                ));
                lines.push(format!("      {completion}"));
                lines.push("      return".into());
                lines.push("      ;;".into());
            }
        }
        lines.push("  esac".into());
        lines.push(String::new());
    }

    let push_value_skip_cases = |lines: &mut Vec<String>, flag: &FlagSpec| {
        let forms = all_flag_forms(flag);
        lines.push(format!("      {}) _skip_next=1 ;;", forms.join("|")));
        lines.push(format!(
            "      {}) ;;",
            forms
                .iter()
                .map(|form| format!("{form}=*"))
                .collect::<Vec<_>>()
                .join("|")
        ));
    };

    if !command.subcommands.is_empty() {
        lines.extend(
            [
                "  # Subcommand dispatch",
                "  local cmd _skip_next=0",
                "  for ((i = _command_index + 1; i < cword; i++)); do",
                "    if (( _skip_next )); then",
                "      _skip_next=0",
                "      continue",
                "    fi",
                "    case \"${words[i]}\" in",
            ]
            .map(String::from),
        );
        for flag in &valued {
            push_value_skip_cases(lines, flag);
        }
        for sub in &command.subcommands {
            let mut sub_path = path.clone();
            sub_path.push(sub.name);
            lines.push(format!("      {})", sub.name));
            lines.push(format!("        {} \"$i\"", func_name(&sub_path)));
            lines.push("        return".into());
            lines.push("        ;;".into());
        }
        lines.extend(["    esac", "  done", ""].map(String::from));
    }

    if !command.flags.is_empty() {
        let groups: Vec<Vec<String>> = command
            .flags
            .iter()
            .map(|flag| all_flag_forms(flag))
            .collect();
        let used: Vec<String> = (0..groups.len())
            .map(|idx| format!("_used_{idx}=\"\""))
            .collect();
        lines.push(format!("  local {}", used.join(" ")));
        lines.push("  for ((i = 1; i < cword; i++)); do".into());
        lines.push("    case \"${words[i]%%=*}\" in".into());
        for (idx, forms) in groups.iter().enumerate() {
            lines.push(format!("      {}) _used_{idx}=1 ;;", forms.join("|")));
        }
        lines.extend(["    esac", "  done", "  local _filtered_flags=\"\""].map(String::from));
        for (idx, forms) in groups.iter().enumerate() {
            let guard = if is_repeatable(command.flags[idx]) {
                String::new()
            } else {
                format!("[[ -n \"$_used_{idx}\" ]] || ")
            };
            lines.push(format!(
                "  {guard}_filtered_flags+=\" {}\"",
                forms.join(" ")
            ));
        }
        lines.push(String::new());
    }

    if !command.flags.is_empty() || !command.subcommands.is_empty() {
        lines.push("  # Complete flags (filtered) and subcommands".into());
        lines.push("  if [[ \"$cur\" == -* ]]; then".into());
        if !command.flags.is_empty() {
            lines.push("    COMPREPLY=( $(compgen -W \"$_filtered_flags\" -- \"$cur\") )".into());
        }
        lines.extend(["    return", "  fi", ""].map(String::from));
    }

    let completed_args: Vec<(usize, &ArgSpec, String)> = command
        .arguments
        .iter()
        .enumerate()
        .filter_map(|(idx, arg)| {
            bash_value_completion(arg.kind, choices_fn).map(|completion| (idx, *arg, completion))
        })
        .collect();

    if !completed_args.is_empty() {
        lines.extend(
            [
                "  # Positional argument completions",
                "  local _position=0 _skip_next=0 _end_of_options=0",
                "  for ((i = _command_index + 1; i < cword; i++)); do",
                "    if (( _skip_next )); then",
                "      _skip_next=0",
                "      continue",
                "    fi",
                "    if (( _end_of_options )); then",
                "      ((_position += 1))",
                "      continue",
                "    fi",
                "    case \"${words[i]}\" in",
                "      --) _end_of_options=1 ;;",
            ]
            .map(String::from),
        );
        for flag in &command.flags {
            if takes_separate_value(flag) {
                push_value_skip_cases(lines, flag);
            } else {
                lines.push(format!("      {}) ;;", all_flag_forms(flag).join("|")));
            }
        }
        lines.extend(
            [
                "      -*) ;;",
                "      *) ((_position += 1)) ;;",
                "    esac",
                "  done",
                "  case \"$_position\" in",
            ]
            .map(String::from),
        );
        for (idx, arg, completion) in &completed_args {
            if arg.is_variadic() {
                continue;
            }
            lines.extend([
                format!("    {idx})"),
                format!("      {completion}"),
                "      return".into(),
                "      ;;".into(),
            ]);
        }
        lines.push("  esac".into());
        if let Some((idx, _, completion)) =
            completed_args.iter().find(|(_, arg, _)| arg.is_variadic())
        {
            lines.extend([
                format!("  if (( _position >= {idx} )); then"),
                format!("    {completion}"),
                "    return".into(),
                "  fi".into(),
            ]);
        }
    } else if !command.subcommands.is_empty() {
        let names: Vec<&str> = command.subcommands.iter().map(|sub| sub.name).collect();
        lines.push(format!("  {}", bash_choices_call(choices_fn, &names)));
    }

    lines.push("}".into());
    lines.push(String::new());
    for sub in &command.subcommands {
        render_function(sub, &path, lines, choices_fn);
    }
}
