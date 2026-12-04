use std::env;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn vibest_home() -> PathBuf {
    match env::var_os("VIBEST_HOME") {
        Some(value) if !value.is_empty() => PathBuf::from(value),
        _ => {
            let user_home = env::var_os("HOME").unwrap_or_default();
            PathBuf::from(user_home).join(".vibest")
        }
    }
}

pub fn socket_path_in(vibest_home: &Path) -> PathBuf {
    vibest_home.join("vibest.sock")
}

pub fn log_path_in(vibest_home: &Path) -> PathBuf {
    vibest_home.join("vibestd.log")
}

pub fn append_server_log(vibest_home: &Path, line: &str) {
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path_in(vibest_home))
    {
        if line.ends_with('\n') {
            let _ = file.write_all(line.as_bytes());
        } else {
            let mut buf = Vec::with_capacity(line.len() + 1);
            buf.extend_from_slice(line.as_bytes());
            buf.push(b'\n');
            let _ = file.write_all(&buf);
        }
    }
}

pub fn encode_uri_component(input: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 0x0f) as usize] as char);
        }
    }
    out
}
