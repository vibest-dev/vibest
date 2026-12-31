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

/// Policy decision for a navigation inside a `Mode::Web` web view.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NavigationDecision {
    /// Load in place inside the web view.
    Allow,
    /// Refuse without opening anything externally.
    Cancel,
    /// Cancel inside the web view and open the address in the system browser or OS handler.
    OpenExternal,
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
    /// A link from a web page that should open in the browser or OS handler (`target="_blank"`, `mailto:`, etc.).
    External(String),
    /// A PNG snapshot of the visible page, or None when WebKit could not take one.
    Pictured(Option<Vec<u8>>),
    /// Why there is no page.
    Failed(String),
}

/// Whether `url` uses the `http:` or `https:` scheme.
pub fn is_http_url(url: &str) -> bool {
    matches!(scheme_of(url).as_deref(), Some("http" | "https"))
}

/// Policy for a navigation inside a `Mode::Web` web view:
/// - downloads are always cancelled;
/// - `file:` and `vibest-page:` are always cancelled so project files are never readable from a web page;
/// - same-window `http:`/`https:` navigations stay in place (`Allow`);
/// - new-window `http:`/`https:` navigations open in the browser when user-initiated (`OpenExternal`), else cancel;
/// - subframes may load `about:`, `data:`, `blob:` in place;
/// - external contact schemes (`mailto:`, `tel:`, `sms:`) open externally when user-initiated, else cancel;
/// - everything else cancels.
pub fn decide_web_navigation(
    url: &str,
    is_main_frame: bool,
    new_window: bool,
    is_download: bool,
    user_initiated: bool,
) -> NavigationDecision {
    if is_download {
        return NavigationDecision::Cancel;
    }
    let trimmed = url.trim();
    let Some(scheme) = scheme_of(trimmed) else {
        return NavigationDecision::Cancel;
    };
    match scheme.as_str() {
        "file" | "vibest-page" | "javascript" => NavigationDecision::Cancel,
        "http" | "https" => {
            if new_window {
                if user_initiated {
                    NavigationDecision::OpenExternal
                } else {
                    NavigationDecision::Cancel
                }
            } else {
                NavigationDecision::Allow
            }
        }
        "about" | "data" | "blob" => {
            if !is_main_frame && !new_window {
                NavigationDecision::Allow
            } else {
                NavigationDecision::Cancel
            }
        }
        "mailto" | "tel" | "sms" => {
            if user_initiated {
                NavigationDecision::OpenExternal
            } else {
                NavigationDecision::Cancel
            }
        }
        _ => NavigationDecision::Cancel,
    }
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
    fn web_navigation_policy_allows_same_window_http_and_isolates_everything_else() {
        // Same-window http and https load in place (including plain LAN HTTP).
        assert_eq!(
            decide_web_navigation("https://example.com/pricing", true, false, false, true),
            NavigationDecision::Allow
        );
        assert_eq!(
            decide_web_navigation("http://100.64.0.10:8765/preview", true, false, false, false),
            NavigationDecision::Allow
        );
        // New-window web links open externally only when user-initiated.
        assert_eq!(
            decide_web_navigation("https://example.com/docs", true, true, false, true),
            NavigationDecision::OpenExternal
        );
        assert_eq!(
            decide_web_navigation("https://example.com/popup", true, true, false, false),
            NavigationDecision::Cancel
        );
        // Downloads are always blocked.
        assert_eq!(
            decide_web_navigation("https://example.com/file.zip", true, false, true, true),
            NavigationDecision::Cancel
        );
        // Local project files and custom page scheme are unreachable from web pages.
        assert_eq!(
            decide_web_navigation("file:///etc/passwd", true, false, false, true),
            NavigationDecision::Cancel
        );
        assert_eq!(
            decide_web_navigation("vibest-page://page/index.html", true, false, false, true),
            NavigationDecision::Cancel
        );
        assert_eq!(
            decide_web_navigation("vibest-page://page/index.html", false, false, false, false),
            NavigationDecision::Cancel
        );
        assert_eq!(
            decide_web_navigation("javascript:alert(1)", true, false, false, true),
            NavigationDecision::Cancel
        );
        // Contact schemes open externally on user clicks, never automatically.
        assert_eq!(
            decide_web_navigation("mailto:team@example.com", true, false, false, true),
            NavigationDecision::OpenExternal
        );
        assert_eq!(
            decide_web_navigation("tel:+15551234567", true, false, false, true),
            NavigationDecision::OpenExternal
        );
        assert_eq!(
            decide_web_navigation("mailto:team@example.com", true, false, false, false),
            NavigationDecision::Cancel
        );
        // Subframes may use about:/data:/blob: inline frames, never top-level.
        assert_eq!(
            decide_web_navigation("about:blank", false, false, false, false),
            NavigationDecision::Allow
        );
        assert_eq!(
            decide_web_navigation("about:blank", true, false, false, false),
            NavigationDecision::Cancel
        );
        assert_eq!(
            decide_web_navigation("data:text/html,hi", true, false, false, true),
            NavigationDecision::Cancel
        );
    }
}
