//! A live HTML page in the window: the web view of macOS, under Rune's canvas, in the place Rune keeps for it.
//!
//! Local project HTML files use `vibest-page://page/<path>` with network closed and each file served through
//! [`Event::Asked`]. Web pages (`Mode::Web`) load `http://` and `https://` addresses in an ephemeral private-window
//! store with no local file access, no downloads, no blocking dialogs, and no access to our isolated script world.
//! Without macOS there is no page, except for a developer-tools stand-in used by play scripts.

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

/// Whether a [`Page`] shows a confined local HTML file or a live `http`/`https` web page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    Local,
    Web,
}

/// Whether this build can show live HTML pages (real web view on macOS, or the developer-tools stand-in elsewhere).
pub const fn is_available() -> bool {
    cfg!(any(target_os = "macos", feature = "tooling"))
}

/// What the page tells the app.
#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    /// It asks for this file of its folder (or web URL in the non-macOS stand-in). `Page::answer` gives it.
    Asked { id: u64, path: String },
    /// A main-frame navigation started in `Mode::Web` (with the target URL if known).
    Started(Option<String>),
    /// The main-frame web address or title changed in `Mode::Web`.
    Navigated { url: String, title: Option<String> },
    /// It is there, and its scripts ran.
    Loaded,
    /// Our script says something, as JSON.
    Said(String),
    /// We refused a main-frame navigation or its answer (a download, say); the page that was there stays.
    Cancelled,
    /// A PNG snapshot of the visible page, or None when WebKit could not take one.
    Pictured(Option<Vec<u8>>),
    /// Why there is no page.
    Failed(String),
}

/// Whether `url` uses the `http:` or `https:` scheme.
pub fn is_http_url(url: &str) -> bool {
    matches!(scheme_of(url).as_deref(), Some("http" | "https"))
}

/// Whether a navigation of a `Mode::Web` view goes on in the view: `http:`/`https:` in the same window, and `about:`,
/// `data:` and `blob:` in a subframe. Nothing here hands an address to the system.
pub fn allows_web_navigation(url: &str, is_main_frame: bool, new_window: bool, is_download: bool) -> bool {
    !is_download
        && !new_window
        && match scheme_of(url.trim()).as_deref() {
            Some("http" | "https") => true,
            Some("about" | "data" | "blob") => !is_main_frame,
            _ => false,
        }
}

/// Whether a link a web page's reader pressed may be handed to the browser or the OS.
pub fn opens_outside(url: &str) -> bool {
    matches!(
        scheme_of(url).as_deref(),
        Some("http" | "https" | "mailto" | "tel" | "sms")
    )
}

fn scheme_of(url: &str) -> Option<String> {
    let (head, _) = url.split_once(':')?;
    if head.is_empty()
        || !head.as_bytes()[0].is_ascii_alphabetic()
        || !head
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
    {
        return None;
    }
    Some(head.to_ascii_lowercase())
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

    #[test]
    fn web_navigation_stays_in_the_view_or_is_refused() {
        let main = |url| allows_web_navigation(url, true, false, false);
        assert!(main("https://example.com/pricing"));
        assert!(main("http://100.64.0.10:8765/preview"));
        for url in [
            "file:///etc/passwd",
            "vibest-page://page/index.html",
            "javascript:alert(1)",
            "mailto:team@example.com",
            "about:blank",
            "data:text/html,hi",
        ] {
            assert!(!main(url), "{url}");
        }
        assert!(allows_web_navigation("about:blank", false, false, false));
        assert!(!allows_web_navigation("https://example.com/popup", true, true, false));
        assert!(!allows_web_navigation(
            "https://example.com/file.zip",
            true,
            false,
            true
        ));
        assert!(opens_outside("mailto:team@example.com"));
        assert!(!opens_outside("vibest-page://page/index.html"));
        assert!(!opens_outside("file:///etc/passwd"));
    }
}
