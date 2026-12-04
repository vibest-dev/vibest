use std::env;
use std::fs;
use std::path::PathBuf;

const DEFAULT_PROTOCOL: u32 = 22;

fn main() {
    println!("cargo:rerun-if-env-changed=VIBEST_PROTOCOL");
    let protocol = env::var("VIBEST_PROTOCOL")
        .ok()
        .filter(|value| !value.is_empty())
        .map(|value| {
            value
                .parse::<u32>()
                .expect("VIBEST_PROTOCOL must be a valid u32 integer")
        })
        .unwrap_or(DEFAULT_PROTOCOL);
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    fs::write(
        out_dir.join("protocol.rs"),
        format!("pub const PROTOCOL: u32 = {protocol};\n"),
    )
    .expect("write protocol.rs");
}
