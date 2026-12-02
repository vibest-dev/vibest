use std::fs;
use std::io;
use std::path::Path;

use serde_json::{Map, Value};

use super::Ui;
use super::daemon::launch_failed;

fn strip_jsonc_comments(input: &str) -> Option<String> {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    let mut in_string = false;

    while let Some(ch) = chars.next() {
        if in_string {
            out.push(ch);
            if ch == '\\' {
                if let Some(escaped) = chars.next() {
                    out.push(escaped);
                }
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
            continue;
        }
        if ch == '/' {
            match chars.peek().copied() {
                Some('/') => {
                    chars.next();
                    for next in chars.by_ref() {
                        if next == '\n' {
                            out.push('\n');
                            break;
                        }
                    }
                    continue;
                }
                Some('*') => {
                    chars.next();
                    let mut closed = false;
                    while let Some(next) = chars.next() {
                        if next == '*' && chars.peek() == Some(&'/') {
                            chars.next();
                            closed = true;
                            break;
                        }
                        if next == '\n' {
                            out.push('\n');
                        }
                    }
                    if !closed {
                        return None;
                    }
                    continue;
                }
                _ => {}
            }
        }
        out.push(ch);
    }

    Some(out)
}

fn strip_trailing_commas(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    let mut in_string = false;

    while let Some(ch) = chars.next() {
        if in_string {
            out.push(ch);
            if ch == '\\' {
                if let Some(escaped) = chars.next() {
                    out.push(escaped);
                }
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
            continue;
        }
        if ch == ',' {
            let mut lookahead = chars.clone();
            while let Some(ws) = lookahead.peek().copied() {
                if ws.is_ascii_whitespace() {
                    lookahead.next();
                } else {
                    break;
                }
            }
            if matches!(lookahead.peek(), Some('}' | ']')) {
                continue;
            }
        }
        out.push(ch);
    }

    out
}

pub fn strip_jsonc(input: &str) -> Option<String> {
    strip_jsonc_comments(input).map(|without_comments| strip_trailing_commas(&without_comments))
}

pub fn saved_setting_in(home: &Path, key: &str) -> Option<String> {
    let text = fs::read_to_string(home.join("vibest.json")).ok()?;
    let stripped = strip_jsonc(&text)?;
    let Value::Object(map) = serde_json::from_str::<Value>(&stripped).ok()? else {
        return None;
    };
    for field in ["defaultRuntime", "defaultHarness"] {
        if let Some(val) = map.get(field)
            && val.as_str().is_none_or(str::is_empty)
        {
            return None;
        }
    }
    map.get(key).and_then(Value::as_str).map(str::to_owned)
}

pub fn save_setting_in(home: &Path, key: &str, value: &str, ui: &mut dyn Ui) -> Result<(), String> {
    let config = home.join("vibest.json");
    let mut settings: Map<String, Value> = match fs::read_to_string(&config) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Map::new(),
        Err(_) => {
            ui.write_stderr(&format!(
                "{} is not plain JSON, so it was left as it is; add \"{key}\": \"{value}\" to it yourself",
                config.display()
            ));
            return Ok(());
        }
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(map)) => map,
            _ => {
                ui.write_stderr(&format!(
                    "{} is not plain JSON, so it was left as it is; add \"{key}\": \"{value}\" to it yourself",
                    config.display()
                ));
                return Ok(());
            }
        },
    };

    settings.insert(key.to_string(), Value::String(value.to_string()));
    let encoded = serde_json::to_string_pretty(&Value::Object(settings))
        .map_err(|error| launch_failed(format!("failed to encode vibest.json: {error}")))?;
    let staged = home.join(format!("vibest.json.{}.tmp", std::process::id()));
    fs::create_dir_all(home)
        .map_err(|error| launch_failed(format!("failed to create {}: {error}", home.display())))?;
    fs::write(&staged, format!("{encoded}\n"))
        .map_err(|error| launch_failed(format!("failed to write {}: {error}", staged.display())))?;
    fs::rename(&staged, &config).map_err(|error| {
        launch_failed(format!("failed to replace {}: {error}", config.display()))
    })?;
    Ok(())
}
