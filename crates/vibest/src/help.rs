use std::env;
use std::io::{self, IsTerminal};

use crate::spec::{BUILTINS, CommandSpec, FlagSpec, ROOT_HELP_FOOTER, ROOT_SPEC, ValueKind};

#[derive(Clone, Copy)]
struct Style(bool);

impl Style {
    fn wrap(self, code: &str, text: &str) -> String {
        if self.0 {
            format!("\x1b[{code}m{text}\x1b[0m")
        } else {
            text.to_string()
        }
    }

    fn bold(self, text: &str) -> String {
        self.wrap("1", text)
    }

    fn dim(self, text: &str) -> String {
        self.wrap("2", text)
    }

    fn cyan(self, text: &str) -> String {
        self.wrap("36", text)
    }

    fn green(self, text: &str) -> String {
        self.wrap("32", text)
    }
}

pub fn should_color() -> bool {
    io::stdout().is_terminal() && env::var_os("NO_COLOR").is_none_or(|value| value.is_empty())
}

fn is_boolean_literal(text: &str) -> bool {
    text.eq_ignore_ascii_case("true")
        || text.eq_ignore_ascii_case("false")
        || text.eq_ignore_ascii_case("yes")
        || text.eq_ignore_ascii_case("no")
        || text.eq_ignore_ascii_case("on")
        || text.eq_ignore_ascii_case("off")
        || text == "1"
        || text == "0"
}

fn consume_flag(current: &'static CommandSpec, args: &[&str], index: &mut usize) -> bool {
    let arg = args[*index];
    if let Some(rest) = arg.strip_prefix("--") {
        if let Some((name, _)) = rest.split_once('=') {
            if current.find_flag(name).is_some() {
                *index += 1;
                return true;
            }
            return false;
        }
        if let Some(flag) = current.find_flag(rest) {
            *index += 1;
            if flag.is_boolean() {
                if args
                    .get(*index)
                    .is_some_and(|next| is_boolean_literal(next))
                {
                    *index += 1;
                }
                return true;
            }
            let Some(next) = args.get(*index) else {
                return false;
            };
            if next.starts_with('-') && *next != "-" {
                return false;
            }
            *index += 1;
            return true;
        }
        if current.find_negated_boolean(rest).is_some() {
            *index += 1;
            if args
                .get(*index)
                .is_some_and(|next| is_boolean_literal(next))
            {
                return false;
            }
            return true;
        }
        return false;
    }

    if let Some(rest) = arg.strip_prefix('-') {
        if let Some((short, _)) = rest.split_once('=') {
            if short.len() == 1 && current.find_flag(short).is_some() {
                *index += 1;
                return true;
            }
            return false;
        }
        if rest.len() == 1
            && let Some(flag) = current.find_flag(rest)
        {
            *index += 1;
            if flag.is_boolean() {
                if args
                    .get(*index)
                    .is_some_and(|next| is_boolean_literal(next))
                {
                    *index += 1;
                }
                return true;
            }
            let Some(next) = args.get(*index) else {
                return false;
            };
            if next.starts_with('-') && *next != "-" {
                return false;
            }
            *index += 1;
            return true;
        }
    }

    false
}

pub fn resolve(args: &[&str]) -> Option<Vec<&'static CommandSpec>> {
    let before_dd = match args.iter().position(|&arg| arg == "--") {
        Some(idx) => &args[..idx],
        None => args,
    };

    let mut current: &'static CommandSpec = &ROOT_SPEC;
    let mut path = vec![current];
    let mut saw_help = false;
    let mut index = 0;

    while index < before_dd.len() {
        let arg = before_dd[index];
        if arg == "-h" || arg == "--help" {
            if before_dd
                .get(index + 1)
                .is_some_and(|next| is_boolean_literal(next))
            {
                return None;
            }
            saw_help = true;
            index += 1;
            continue;
        }
        if arg.starts_with('-') && arg != "-" {
            if !consume_flag(current, before_dd, &mut index) {
                return None;
            }
            continue;
        }
        if !current.commands.is_empty() {
            let sub = current.find_subcommand(arg)?;
            path.push(sub);
            current = sub;
            index += 1;
            continue;
        }
        index += 1;
    }

    saw_help.then_some(path)
}

fn flag_row(flag: &FlagSpec, style: Style) -> (String, String) {
    let names = std::iter::once(format!("--{}", flag.name))
        .chain(flag.aliases.iter().map(|alias| match alias.len() {
            1 => format!("-{alias}"),
            _ => format!("--{alias}"),
        }))
        .map(|name| style.green(&name))
        .collect::<Vec<_>>()
        .join(", ");

    let kind = flag.metavar.unwrap_or(flag.kind.type_name());
    let left = if flag.is_boolean() {
        names
    } else {
        format!("{names} {}", style.dim(kind))
    };

    let choices = match flag.kind {
        ValueKind::Choice(values) if !values.is_empty() => {
            Some(format!("(choices: {})", values.join(", ")))
        }
        _ => None,
    };

    let right = match (flag.description, choices) {
        ("", Some(choices)) => choices,
        (description, Some(choices)) => format!("{description} {choices}"),
        (description, None) => description.to_string(),
    };

    (left, right)
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            while chars
                .next_if(|next| next.is_ascii_digit() || *next == ';')
                .is_some()
            {}
            chars.next_if_eq(&'m');
            continue;
        }
        out.push(ch);
    }
    out
}

fn display_width(text: &str) -> usize {
    strip_ansi(text).chars().count()
}

fn render_table(rows: &[(String, String)], cap: Option<usize>) -> String {
    let widest = rows
        .iter()
        .map(|(left, _)| display_width(left))
        .max()
        .unwrap_or(0)
        + 4;
    let col = cap.map_or(widest, |limit| widest.min(limit));
    rows.iter()
        .map(|(left, right)| {
            let width = display_width(left);
            let padding = col.max(width + 1) - width;
            format!("  {left}{}{right}", " ".repeat(padding))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn subcommand_rows(commands: &[&'static CommandSpec], style: Style) -> Vec<(String, String)> {
    commands
        .iter()
        .map(|sub| {
            let label = match sub.alias {
                Some(alias) => format!("{}, {alias}", sub.name),
                None => sub.name.to_string(),
            };
            (
                style.cyan(&label),
                sub.summary.unwrap_or(sub.description).to_string(),
            )
        })
        .collect()
}

pub fn render(path: &[&'static CommandSpec], colors: bool) -> String {
    let style = Style(colors);
    let spec = path.last().copied().unwrap_or(&ROOT_SPEC);
    let mut sections: Vec<String> = Vec::new();

    if !spec.description.is_empty() {
        sections.push(style.bold("DESCRIPTION"));
        sections.push(format!("  {}", spec.description));
        sections.push(String::new());
    }

    let mut usage = path
        .iter()
        .map(|node| node.name)
        .collect::<Vec<_>>()
        .join(" ");
    if spec.has_visible_subcommands() {
        usage.push_str(" <subcommand>");
    }
    usage.push_str(" [flags]");
    for arg in spec.arguments() {
        let name = if arg.is_variadic() {
            format!("<{}...>", arg.name)
        } else {
            format!("<{}>", arg.name)
        };
        if arg.is_required() {
            usage.push(' ');
            usage.push_str(&name);
        } else {
            usage.push_str(" [");
            usage.push_str(&name);
            usage.push(']');
        }
    }
    sections.push(style.bold("USAGE"));
    sections.push(format!("  {}", style.cyan(&usage)));
    sections.push(String::new());

    let arg_rows: Vec<(String, String)> = spec
        .arguments()
        .map(|arg| {
            let name = if arg.is_variadic() {
                format!("{}...", arg.name)
            } else {
                arg.name.to_string()
            };
            let kind = arg.metavar.unwrap_or(arg.kind.type_name());
            let optional = if arg.is_required() {
                String::new()
            } else {
                style.dim(" (optional)")
            };
            (
                format!("{} {}", style.green(&name), style.dim(kind)),
                format!("{}{optional}", arg.description),
            )
        })
        .collect();
    if !arg_rows.is_empty() {
        sections.push(style.bold("ARGUMENTS"));
        sections.push(render_table(&arg_rows, Some(25)));
        sections.push(String::new());
    }

    let flag_rows: Vec<(String, String)> = spec
        .flags()
        .filter(|flag| !flag.hidden)
        .map(|flag| flag_row(flag, style))
        .collect();
    if !flag_rows.is_empty() {
        sections.push(style.bold("FLAGS"));
        sections.push(render_table(&flag_rows, None));
        sections.push(String::new());
    }

    let global_rows: Vec<(String, String)> = BUILTINS
        .iter()
        .filter(|flag| !flag.hidden)
        .map(|flag| flag_row(flag, style))
        .collect();
    if !global_rows.is_empty() {
        sections.push(style.bold("GLOBAL FLAGS"));
        sections.push(render_table(&global_rows, None));
        sections.push(String::new());
    }

    let groups = spec.visible_subcommand_groups();
    if !groups.is_empty() {
        let group_count = groups.len();
        for (group, commands) in groups {
            match group {
                None => {
                    sections.push(style.bold("SUBCOMMANDS"));
                    sections.push(render_table(&subcommand_rows(&commands, style), Some(20)));
                    if group_count > 1 {
                        sections.push(String::new());
                    }
                }
                Some(title) => {
                    sections.push(style.bold(&format!("{title}:")));
                    sections.push(render_table(&subcommand_rows(&commands, style), Some(20)));
                    sections.push(String::new());
                }
            }
        }
    }

    if sections.last().is_some_and(String::is_empty) {
        sections.pop();
    }

    let body = sections.join("\n");
    if path.len() == 1 {
        format!("{body}\n\n{ROOT_HELP_FOOTER}")
    } else {
        body
    }
}

pub fn render_line(path: &[&'static CommandSpec], colors: bool) -> String {
    format!("{}\n", render(path, colors))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn path_names(args: &[&str]) -> Option<Vec<&'static str>> {
        resolve(args).map(|path| path.into_iter().map(|spec| spec.name).collect())
    }

    #[test]
    fn resolves_valid_help_paths_and_aliases() {
        assert_eq!(path_names(&["--help"]), Some(vec!["vibest"]));
        assert_eq!(path_names(&["-h"]), Some(vec!["vibest"]));
        assert_eq!(path_names(&["ls", "--help"]), Some(vec!["vibest", "ls"]));
        assert_eq!(path_names(&["--help", "ls"]), Some(vec!["vibest", "ls"]));
        assert_eq!(
            path_names(&["task", "update", "-h"]),
            Some(vec!["vibest", "task", "update"])
        );
        assert_eq!(
            path_names(&["upgrade", "--help"]),
            Some(vec!["vibest", "update"])
        );
        assert_eq!(
            path_names(&["mcp", "rm", "--help"]),
            Some(vec!["vibest", "mcp", "remove"])
        );
        assert_eq!(
            path_names(&["mcp", "auth", "start", "-h"]),
            Some(vec!["vibest", "mcp", "auth", "start"])
        );
        assert_eq!(
            path_names(&["connect", "--help"]),
            Some(vec!["vibest", "connect"])
        );
        assert_eq!(
            path_names(&["herdr", "startup", "--help"]),
            Some(vec!["vibest", "herdr", "startup"])
        );
        assert_eq!(
            path_names(&["--new", "ls", "--help"]),
            Some(vec!["vibest", "ls"])
        );
        assert_eq!(
            path_names(&["--harness", "ls", "--help"]),
            Some(vec!["vibest"])
        );
        assert_eq!(
            path_names(&["run", "claude", "--help"]),
            Some(vec!["vibest", "run"])
        );
        assert_eq!(
            path_names(&["ls", "--all", "--help"]),
            Some(vec!["vibest", "ls"])
        );
    }

    #[test]
    fn rejects_unknown_paths_double_dash_and_ambiguous_flags() {
        assert_eq!(path_names(&["nonexistent", "--help"]), None);
        assert_eq!(path_names(&["skill", "list", "--help"]), None);
        assert_eq!(path_names(&["harness", "hook", "--help"]), None);
        assert_eq!(path_names(&["harness", "hook", "-h"]), None);
        assert_eq!(path_names(&["send", "ses_1", "--", "--help"]), None);
        assert_eq!(path_names(&["send", "ses_1", "--", "-h"]), None);
        assert_eq!(path_names(&["ls", "--unknown", "--help"]), None);
        assert_eq!(path_names(&["--help", "false"]), None);
        assert_eq!(path_names(&["ls", "-ah"]), None);
    }

    #[test]
    fn renders_root_and_subcommand_help_with_and_without_color() {
        let root_plain = render(&[&ROOT_SPEC], false);
        assert!(root_plain.contains("DESCRIPTION\n  In a project directory"));
        assert!(root_plain.contains("Sessions:\n  run"));
        assert!(root_plain.contains("PATHS\n  Home"));
        assert!(root_plain.contains("FOR AI AGENTS"));
        assert!(!root_plain.contains("\x1b["));

        let root_color = render(&[&ROOT_SPEC], true);
        assert!(root_color.contains("\x1b[1mDESCRIPTION\x1b[0m"));
        assert!(root_color.contains("\x1b[36mvibest <subcommand> [flags]\x1b[0m"));
        assert_eq!(strip_ansi(&root_color), root_plain);

        let ls_path = resolve(&["ls", "--help"]).expect("ls help");
        let ls_plain = render(&ls_path, false);
        assert!(ls_plain.contains("USAGE\n  vibest ls [flags]"));
        assert!(!ls_plain.contains("FOR AI AGENTS"));
    }
}
