use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=VIBEST_PROTOCOL");
    let expr = env::var("VIBEST_PROTOCOL")
        .ok()
        .filter(|value| !value.is_empty())
        .map(|value| {
            value
                .parse::<u32>()
                .expect("VIBEST_PROTOCOL must be a valid u32 integer")
                .to_string()
        })
        .unwrap_or_else(|| "generated::PROTOCOL".to_string());
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    fs::write(
        out_dir.join("protocol.rs"),
        format!("pub const PROTOCOL: u32 = {expr};\n"),
    )
    .expect("write protocol.rs");
}
