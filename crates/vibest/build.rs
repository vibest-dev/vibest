use std::env;
use std::fs;
use std::path::PathBuf;

fn extract_json_string_field(json: &str, field: &str) -> Option<String> {
    let needle = format!("\"{field}\"");
    let mut rest = json;
    while let Some(pos) = rest.find(&needle) {
        rest = &rest[pos + needle.len()..];
        let after_key = rest.trim_start();
        let Some(after_colon) = after_key.strip_prefix(':') else {
            continue;
        };
        let after_ws = after_colon.trim_start();
        let Some(after_quote) = after_ws.strip_prefix('"') else {
            continue;
        };
        if let Some(end) = after_quote.find('"') {
            return Some(after_quote[..end].to_string());
        }
    }
    None
}

fn main() {
    println!("cargo:rerun-if-env-changed=VIBEST_VERSION");
    println!("cargo:rerun-if-changed=../../packages/cli/package.json");

    let version = env::var("VIBEST_VERSION")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| {
            let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("manifest dir"));
            let package_json_path = manifest_dir.join("../../packages/cli/package.json");
            let content = fs::read_to_string(&package_json_path)
                .expect("read packages/cli/package.json for VIBEST_VERSION");
            extract_json_string_field(&content, "version")
                .expect("extract version from packages/cli/package.json")
        });

    println!("cargo:rustc-env=VIBEST_VERSION={version}");
}
