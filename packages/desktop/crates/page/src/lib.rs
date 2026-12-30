//! A live HTML page in the window: the web view of macOS, under Rune's canvas, in the place Rune keeps for it.
//!
//! The page has an address of its own, `vibest-page://page/<path in its folder>`, and nothing else: it reaches no network,
//! and each file it asks for comes to the app as [`Event::Asked`], which reads it as it reads every file. Our script runs in
//! a world the page cannot see. Without macOS there is no page, except for a developer-tools stand-in used by play scripts.

#[cfg(target_os = "macos")]
mod mac;
#[cfg(all(not(target_os = "macos"), not(feature = "tooling")))]
mod none;
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod stub;

#[cfg(target_os = "macos")]
pub use mac::Page;
#[cfg(all(not(target_os = "macos"), not(feature = "tooling")))]
pub use none::Page;
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
pub use stub::{Page, StandIn};

const HOME: &str = "vibest-page://page/";

/// Whether this build can show live HTML pages (real web view on macOS, or the developer-tools stand-in elsewhere).
pub const fn is_available() -> bool {
    cfg!(any(target_os = "macos", feature = "tooling"))
}

/// What the page tells the app.
#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    /// It asks for this file of its folder. `Page::answer` gives it.
    Asked { id: u64, path: String },
    /// It is there, and its scripts ran.
    Loaded,
    /// Our script says something, as JSON.
    Said(String),
    /// A PNG snapshot of the visible page, or None when WebKit could not take one.
    Pictured(Option<Vec<u8>>),
    /// Why there is no page.
    Failed(String),
}

/// The kind of a file, by its name, as the page is told it.
pub fn kind(path: &str) -> &'static str {
    let extension = path.rsplit_once('.').map(|(_, extension)| extension.to_lowercase());
    match extension.as_deref().unwrap_or_default() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "txt" | "md" | "csv" => "text/plain; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

/// The address of a file of the page's folder.
#[cfg_attr(all(not(target_os = "macos"), not(feature = "tooling")), allow(dead_code))]
fn address(path: &str) -> String {
    let mut address = String::from(HOME);
    for byte in path.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => address.push(byte.into()),
            _ => address.push_str(&format!("%{byte:02X}")),
        }
    }
    address
}

/// The path of an address of the page's own in its folder; None for any other.
pub fn path_of(url: &str) -> Option<String> {
    let path = url.strip_prefix(HOME)?.split(['#', '?']).next()?;
    let mut bytes = Vec::with_capacity(path.len());
    let mut rest = path.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(match byte {
            b'%' => {
                let (high, low) = (
                    char::from(rest.next()?).to_digit(16)?,
                    char::from(rest.next()?).to_digit(16)?,
                );
                u8::try_from(high * 16 + low).ok()?
            }
            byte => byte,
        });
    }
    String::from_utf8(bytes).ok().filter(|path| !path.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_becomes_an_address() {
        assert_eq!(address("pricing/index.html"), "vibest-page://page/pricing/index.html");
        assert_eq!(address("a b/50%#?.html"), "vibest-page://page/a%20b/50%25%23%3F.html");
        assert_eq!(address("页.html"), "vibest-page://page/%E9%A1%B5.html");
        for path in ["pricing/index.html", "a b/50%#?.html", "页.html"] {
            assert_eq!(path_of(&address(path)).as_deref(), Some(path));
        }
        assert_eq!(path_of("vibest-page://page/a.html?q=1#b").as_deref(), Some("a.html"));
        assert_eq!(path_of("https://example.com/a.html"), None);
    }

    #[test]
    fn the_kind_of_a_file_comes_from_its_name() {
        assert_eq!(kind("a/INDEX.HTML"), "text/html; charset=utf-8");
        assert_eq!(kind("LICENSE"), "application/octet-stream");
    }
}
