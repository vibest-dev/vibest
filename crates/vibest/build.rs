use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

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

fn frontmatter_field(markdown: &str, field: &str) -> String {
    let Some(after_open) = markdown.strip_prefix("---\n") else {
        return String::new();
    };
    let Some((frontmatter, _)) = after_open.split_once("\n---") else {
        return String::new();
    };
    let prefix = format!("{field}:");
    frontmatter
        .split('\n')
        .find_map(|line| line.strip_prefix(&prefix))
        .map(|rest| rest.trim().to_string())
        .unwrap_or_default()
}

fn sha256_hex_16(input: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut data = input.to_vec();
    data.push(0x80);
    while data.len() % 64 != 56 {
        data.push(0);
    }
    data.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in data.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        for (slot, delta) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *slot = slot.wrapping_add(delta);
        }
    }
    format!("{:08x}{:08x}", h[0], h[1])
}

fn generate_builtin_skills(skills_dir: &Path, out_dir: &Path) {
    println!("cargo:rerun-if-env-changed=VIBEST_SKILLS_DIR");
    println!("cargo:rerun-if-changed={}", skills_dir.display());

    let mut names: Vec<String> = fs::read_dir(skills_dir)
        .unwrap_or_else(|error| panic!("read skills dir {}: {error}", skills_dir.display()))
        .map(|entry| {
            entry
                .expect("read skills dir entry")
                .file_name()
                .into_string()
                .expect("non-UTF-8 skill entry name")
        })
        .collect();
    names.sort();

    let mut generated = String::from(
        "pub struct BuiltinSkill {\n    pub name: &'static str,\n    pub description: &'static str,\n    pub body: &'static str,\n}\n\npub const BUILTIN_SKILLS: &[BuiltinSkill] = &[\n",
    );
    let mut hash_input = Vec::new();
    let mut count = 0usize;

    for name in names {
        let skill_md = skills_dir.join(&name).join("SKILL.md");
        if !skill_md.is_file() {
            continue;
        }
        println!("cargo:rerun-if-changed={}", skill_md.display());
        let body = fs::read_to_string(&skill_md)
            .unwrap_or_else(|error| panic!("read {}: {error}", skill_md.display()));
        let description = frontmatter_field(&body, "description");
        hash_input.extend_from_slice(&(name.len() as u64).to_be_bytes());
        hash_input.extend_from_slice(name.as_bytes());
        hash_input.extend_from_slice(&(body.len() as u64).to_be_bytes());
        hash_input.extend_from_slice(body.as_bytes());
        let _ = writeln!(
            generated,
            "    BuiltinSkill {{\n        name: {name:?},\n        description: {description:?},\n        body: {body:?},\n    }},"
        );
        count += 1;
    }

    assert!(
        count > 0,
        "no built-in skills found in {}",
        skills_dir.display()
    );
    let hash = sha256_hex_16(&hash_input);
    let _ = writeln!(
        generated,
        "];\n\npub const BUILTIN_SKILLS_HASH: &str = {hash:?};"
    );

    let out_file = out_dir.join("builtin_skills.rs");
    fs::write(&out_file, generated)
        .unwrap_or_else(|error| panic!("write {}: {error}", out_file.display()));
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

    let skills_dir = PathBuf::from(
        env::var("VIBEST_SKILLS_DIR")
            .expect("VIBEST_SKILLS_DIR must be set (configured in .cargo/config.toml)"),
    );
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    generate_builtin_skills(&skills_dir, &out_dir);
}
