use super::{Descriptor, flag_forms_without_negation, is_repeatable, negation, sanitize};
use crate::spec::ValueKind;

fn quote_ps(text: &str) -> String {
    let mut parts = Vec::new();
    let mut literal = String::new();
    for unit in text.encode_utf16() {
        if (0x20..0x80).contains(&unit) {
            if unit == u16::from(b'\'') {
                literal.push_str("''");
            } else {
                literal.push(char::from(unit as u8));
            }
            continue;
        }
        if !literal.is_empty() || parts.is_empty() {
            parts.push(format!("'{literal}'"));
        }
        literal.clear();
        parts.push(format!("[char]0x{unit:04X}"));
    }
    if !literal.is_empty() || parts.is_empty() {
        parts.push(format!("'{literal}'"));
    }
    if parts.len() == 1 {
        parts.remove(0)
    } else {
        format!("({})", parts.join(" + "))
    }
}

fn ps_array(items: &[String]) -> String {
    format!(
        "@({})",
        items
            .iter()
            .map(|item| quote_ps(item))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

fn ps_optional(text: &str) -> String {
    if text.is_empty() {
        "$null".into()
    } else {
        quote_ps(text)
    }
}

fn ps_values(kind: ValueKind) -> String {
    let values: Vec<String> = match kind {
        ValueKind::Choice(values) => values.iter().map(|value| (*value).to_string()).collect(),
        _ => Vec::new(),
    };
    format!("values = {}; pathType = $null", ps_array(&values))
}

fn ps_list(lines: &mut Vec<String>, field: &str, entries: Vec<String>) {
    if entries.is_empty() {
        lines.push(format!("  {field} = @()"));
        return;
    }
    lines.push(format!("  {field} = @("));
    lines.extend(entries.into_iter().map(|entry| format!("    {entry}")));
    lines.push("  )".into());
}

pub(super) fn render(program: &str, root: &Descriptor) -> String {
    let data = format!("$global:_{}_Completions", sanitize(program));
    let mut lines: Vec<String> = vec![
        format!("###-begin-{program}-completions-###"),
        "#".into(),
        "# Static completion script for PowerShell".into(),
        "#".into(),
        "# Installation:".into(),
        format!("#   {program} --completions powershell > {program}-completion.ps1"),
        "#   then add this line to your $PROFILE (use the full path to the file):".into(),
        format!("#   . <PATH>\\{program}-completion.ps1"),
        "#".into(),
        String::new(),
        format!("{data} = [hashtable]::new([System.StringComparer]::Ordinal)"),
    ];
    render_contexts(&data, root, &[], &mut lines, &mut Vec::new());
    lines.push(String::new());
    lines.push(format!(
        "Register-ArgumentCompleter -Native -CommandName {} -ScriptBlock {{",
        quote_ps(program)
    ));
    lines.push(
        include_str!("powershell.ps1")
            .trim_end_matches('\n')
            .replace("@DATA@", &data),
    );
    lines.extend([
        "}".into(),
        String::new(),
        format!("###-end-{program}-completions-###"),
    ]);
    lines.join("\n")
}

fn render_contexts(
    data: &str,
    command: &Descriptor,
    path: &[&str],
    lines: &mut Vec<String>,
    seen: &mut Vec<String>,
) {
    let key = path.join(" ");
    if seen.contains(&key) {
        return;
    }
    seen.push(key.clone());
    lines.push(format!("{data}[{}] = @{{", quote_ps(&key)));
    let subcommands = command
        .subcommands
        .iter()
        .map(|sub| {
            format!(
                "@{{ name = {}; description = {} }}",
                quote_ps(sub.name),
                ps_optional(sub.description)
            )
        })
        .collect();
    ps_list(lines, "subcommands", subcommands);

    let flags = command
        .flags
        .iter()
        .map(|flag| {
            let forms = flag_forms_without_negation(flag);
            let neg = negation(flag)
                .map(|name| format!("negation = {}; ", quote_ps(&format!("--{name}"))))
                .unwrap_or_default();
            let repeatable = if is_repeatable(flag) {
                "repeatable = $true; "
            } else {
                ""
            };
            format!(
                "@{{ name = {}; forms = {}; takesValue = ${}; {neg}{repeatable}{}; description = {} }}",
                quote_ps(flag.name),
                ps_array(&forms),
                !flag.is_boolean(),
                ps_values(flag.kind),
                ps_optional(flag.description),
            )
        })
        .collect();
    ps_list(lines, "flags", flags);

    let arguments = command
        .arguments
        .iter()
        .map(|arg| {
            format!(
                "@{{ name = {}; variadic = ${}; {}; description = {} }}",
                quote_ps(arg.name),
                arg.is_variadic(),
                ps_values(arg.kind),
                ps_optional(arg.description),
            )
        })
        .collect();
    ps_list(lines, "arguments", arguments);
    lines.push("}".into());

    for sub in &command.subcommands {
        let mut next_path = path.to_vec();
        next_path.push(sub.name);
        render_contexts(data, sub, &next_path, lines, seen);
    }
}
