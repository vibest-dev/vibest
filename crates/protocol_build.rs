use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn protocol_from_schema(manifest_dir: &Path) -> u32 {
    let version_ts = manifest_dir.join("../../packages/schema/src/version.ts");
    println!("cargo:rerun-if-changed={}", version_ts.display());
    let content = fs::read_to_string(&version_ts)
        .unwrap_or_else(|error| panic!("read {}: {error}", version_ts.display()));
    content
        .lines()
        .find_map(|line| line.trim().strip_prefix("export const PROTOCOL ="))
        .expect("expected `export const PROTOCOL = <n>` in packages/schema/src/version.ts")
        .trim()
        .trim_end_matches(';')
        .parse::<u32>()
        .expect("parse PROTOCOL integer")
}

fn main() {
    println!("cargo:rerun-if-env-changed=VIBEST_PROTOCOL");
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let protocol = env::var("VIBEST_PROTOCOL")
        .ok()
        .filter(|value| !value.is_empty())
        .map(|value| {
            value
                .parse::<u32>()
                .expect("VIBEST_PROTOCOL must be a valid u32 integer")
        })
        .unwrap_or_else(|| protocol_from_schema(&manifest_dir));
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    fs::write(
        out_dir.join("protocol.rs"),
        format!("pub const PROTOCOL: u32 = {protocol};\n"),
    )
    .expect("write protocol.rs");
}
