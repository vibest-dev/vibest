//! Turns packages/ui/tokens.json into Rust: one `Theme` constant per mode, so the desktop client draws with the colours,
//! radii, fonts, text sizes and control heights the web client's styles.css resolves to.

use std::fmt::Write;
use std::path::PathBuf;

use serde_json::{Map, Value};

const TOKENS: &str = "../../../../packages/ui/tokens.json";

fn field(key: &str) -> String {
    let mut out = String::new();
    for c in key.chars() {
        match c {
            '-' => out.push('_'),
            c if c.is_ascii_uppercase() => {
                out.push('_');
                out.push(c.to_ascii_lowercase());
            }
            c => out.push(c),
        }
    }
    let digits = out.chars().take_while(char::is_ascii_digit).count();
    if digits > 0 {
        format!("{}{}", &out[digits..], &out[..digits])
    } else {
        out
    }
}

fn pascal(key: &str) -> String {
    field(key)
        .split('_')
        .map(|part| part[..1].to_uppercase() + &part[1..])
        .collect()
}

struct Emitter {
    structs: Vec<String>,
    written: Vec<String>,
}

impl Emitter {
    fn value(&mut self, name: &str, value: &Value) -> (String, String) {
        match value {
            Value::String(hex) if hex.starts_with('#') && hex.len() == 9 => {
                ("Rgba".into(), format!("Rgba(0x{})", &hex[1..]))
            }
            Value::Number(n) => ("f32".into(), format!("{:?}", n.as_f64().expect("number") as f32)),
            Value::Array(items) => {
                let items: Vec<String> = items
                    .iter()
                    .map(|item| format!("{:?}", item.as_str().expect("string")))
                    .collect();
                ("&'static [&'static str]".into(), format!("&[{}]", items.join(", ")))
            }
            Value::Object(map) => self.object(name, map),
            other => panic!("{name}: unexpected token {other}"),
        }
    }

    fn object(&mut self, name: &str, map: &Map<String, Value>) -> (String, String) {
        let keys: Vec<&str> = map.keys().map(String::as_str).collect();
        let ty = if keys == ["size", "lineHeight"] {
            "TextStyle".to_string()
        } else {
            pascal(name)
        };
        let (mut fields, mut values) = (String::new(), String::new());
        for (key, value) in map {
            let (field_ty, expr) = self.value(key, value);
            writeln!(fields, "    pub {}: {field_ty},", field(key)).unwrap();
            write!(values, "{}: {expr}, ", field(key)).unwrap();
        }
        if !self.written.contains(&ty) {
            self.written.push(ty.clone());
            self.structs.push(format!(
                "#[derive(Clone, Copy, Debug, PartialEq)]\npub struct {ty} {{\n{fields}}}\n"
            ));
        }
        (ty.clone(), format!("{ty} {{ {values}}}"))
    }
}

fn main() {
    println!("cargo:rerun-if-changed={TOKENS}");
    let tokens: Map<String, Value> =
        serde_json::from_str(&std::fs::read_to_string(TOKENS).expect("packages/ui/tokens.json")).expect("tokens.json");
    let mut emitter = Emitter {
        structs: vec![],
        written: vec![],
    };
    let mut shared = String::new();
    let mut fields = String::from("    pub colors: Colors,\n");
    for (key, value) in tokens
        .iter()
        .filter(|(key, _)| !matches!(key.as_str(), "light" | "dark"))
    {
        let (ty, expr) = emitter.value(key, value);
        writeln!(fields, "    pub {}: {ty},", field(key)).unwrap();
        write!(shared, "{}: {expr}, ", field(key)).unwrap();
    }
    let modes: Vec<(String, String)> = ["light", "dark"]
        .iter()
        .map(|mode| {
            let colors = tokens[*mode]
                .as_object()
                .unwrap_or_else(|| panic!("tokens.json has no {mode} colours"));
            (mode.to_uppercase(), emitter.object("colors", colors).1)
        })
        .collect();
    let mut out = emitter.structs.join("\n");
    write!(
        out,
        "\n#[derive(Clone, Copy, Debug, PartialEq)]\npub struct Theme {{\n{fields}}}\n"
    )
    .unwrap();
    for (name, colors) in modes {
        write!(
            out,
            "\npub const {name}: Theme = Theme {{ colors: {colors}, {shared}}};\n"
        )
        .unwrap();
    }
    let path = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR")).join("theme.rs");
    std::fs::write(path, out).expect("theme.rs");
}
