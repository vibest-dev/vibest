//! Developer-tools stand-in for non-macOS builds: asks for the page's files, emits the same load/404 events as WebKit
//! on macOS, exposes clickable links from the fixture HTML, and tracks scroll position.

use std::cell::RefCell;
use std::collections::BTreeMap;

use rune::{NativeView, Waker};

use crate::{Event, address};

/// Snapshot rendered by the plain stand-in box on Linux in developer-tools builds.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct StandIn {
    pub path: String,
    pub title: Option<String>,
    pub files: Vec<String>,
    pub links: Vec<(String, String)>,
    pub loaded: bool,
    pub reloads: u32,
    pub scroll: [f32; 2],
}

struct State {
    wake: Waker,
    events: Vec<Event>,
    next_id: u64,
    showing: String,
    pending: BTreeMap<u64, Pending>,
    title: Option<String>,
    files: Vec<String>,
    links: Vec<(String, String)>,
    loaded: bool,
    failed: bool,
    reloads: u32,
    scroll: [f32; 2],
}

struct Pending {
    is_entry: bool,
}

impl State {
    fn tell(&mut self, event: Event) {
        self.events.push(event);
        (self.wake)();
    }

    fn ask(&mut self, path: String, is_entry: bool) {
        let id = self.next_id;
        self.next_id += 1;
        self.pending.insert(id, Pending { is_entry });
        self.tell(Event::Asked { id, path });
    }
}

pub struct Page {
    state: RefCell<State>,
}

impl Page {
    pub fn new(_: &NativeView, _: &str, wake: Waker) -> Option<Self> {
        Some(Self {
            state: RefCell::new(State {
                wake,
                events: vec![],
                next_id: 0,
                showing: String::new(),
                pending: BTreeMap::new(),
                title: None,
                files: vec![],
                links: vec![],
                loaded: false,
                failed: false,
                reloads: 0,
                scroll: [0.0, 0.0],
            }),
        })
    }

    pub fn open(&self, path: &str) {
        let mut state = self.state.borrow_mut();
        state.showing = path.to_owned();
        state.pending.clear();
        state.title = None;
        state.files.clear();
        state.links.clear();
        state.loaded = false;
        state.failed = false;
        state.reloads = 0;
        state.scroll = [0.0, 0.0];
        state.ask(path.to_owned(), true);
    }

    pub fn reload(&self) {
        let mut state = self.state.borrow_mut();
        let path = state.showing.clone();
        if path.is_empty() {
            return;
        }
        state.pending.clear();
        state.files.clear();
        state.links.clear();
        state.loaded = false;
        state.failed = false;
        state.reloads += 1;
        state.scroll = [0.0, 0.0];
        state.ask(path, true);
    }

    pub fn answer(&self, id: u64, file: Option<(&str, &[u8])>) {
        let mut state = self.state.borrow_mut();
        let Some(req) = state.pending.remove(&id) else {
            return;
        };
        match file {
            Some((path, bytes)) => {
                if !state.files.iter().any(|existing| existing == path) {
                    state.files.push(path.to_owned());
                }
                if req.is_entry {
                    let html = String::from_utf8_lossy(bytes);
                    if let Some(reason) = test_fail(&html) {
                        state.pending.clear();
                        state.failed = true;
                        state.tell(Event::Failed(reason));
                        return;
                    }
                    state.title = title_of(&html);
                    let base = state.showing.clone();
                    state.links = links_of(&base, &html);
                    for asset in local_assets(&base, &html) {
                        state.ask(asset, false);
                    }
                }
            }
            None if req.is_entry => {
                // Mirror WebKit on macOS: an empty 404 response still finishes navigation and emits `Event::Loaded`.
                state.pending.clear();
            }
            None => {}
        }
        if state.pending.is_empty() && !state.failed {
            state.loaded = true;
            state.tell(Event::Loaded);
        }
    }

    pub fn has_events(&self) -> bool {
        !self.state.borrow().events.is_empty()
    }

    pub fn take_events(&self) -> Vec<Event> {
        std::mem::take(&mut self.state.borrow_mut().events)
    }

    pub fn run(&self, script: &str) {
        if let Some(at) = parse_restore(script) {
            self.state.borrow_mut().scroll = at;
        }
    }

    pub fn wear(&self, _: bool, _: f32) {}

    /// Updates scroll position from a wheel event on the stand-in box and reports it like the real script.
    pub fn scroll_by(&self, dx: f32, dy: f32) {
        let mut state = self.state.borrow_mut();
        let x = (state.scroll[0] + dx).max(0.0).round();
        let y = (state.scroll[1] + dy).max(0.0).round();
        state.scroll = [x, y];
        state.tell(Event::Said(format!(r#"{{"t":"scroll","at":[{x},{y}]}}"#)));
    }

    /// Emits a trusted link click message matching the real isolated-world click handler.
    pub fn click_link(&self, href: &str) {
        let escaped = href.replace('\\', "\\\\").replace('"', "\\\"");
        self.state
            .borrow_mut()
            .tell(Event::Said(format!(r#"{{"t":"link","href":"{escaped}"}}"#)));
    }

    /// Snapshot of what the stand-in has loaded and kept, for drawing the plain box.
    pub fn stand_in(&self) -> StandIn {
        let state = self.state.borrow();
        StandIn {
            path: state.showing.clone(),
            title: state.title.clone(),
            files: state.files.clone(),
            links: state.links.clone(),
            loaded: state.loaded,
            reloads: state.reloads,
            scroll: state.scroll,
        }
    }
}

fn parse_restore(script: &str) -> Option<[f32; 2]> {
    let args = script.trim().strip_prefix("vibest.restore(")?.strip_suffix(')')?;
    let (x, y) = args.split_once(',')?;
    let x: f32 = x.trim().parse().ok()?;
    let y: f32 = y.trim().parse().ok()?;
    (x.is_finite() && y.is_finite()).then_some([x.max(0.0), y.max(0.0)])
}

fn title_of(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    for tag in ["title", "h1"] {
        let open = format!("<{tag}");
        let close = format!("</{tag}>");
        if let Some(start) = lower.find(&open)
            && let Some(gt) = lower[start..].find('>')
            && let Some(end) = lower[start + gt + 1..].find(&close)
        {
            let text = html[start + gt + 1..start + gt + 1 + end].trim();
            if !text.is_empty() {
                return Some(text.to_owned());
            }
        }
    }
    None
}

/// Optional fixture marker `<meta name="vibest-test-fail" content="reason">` so play scripts can exercise `Event::Failed`.
fn test_fail(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let at = lower.find("vibest-test-fail")?;
    let tag_start = html[..at].rfind('<')?;
    let tag_end = html[at..].find('>')? + at;
    let tag = &html[tag_start..=tag_end];
    let reason = attr_value(tag, "content").unwrap_or("The page stopped working. Open it again.");
    Some(reason.to_owned())
}

/// Extracts `<a href="...">label</a>` links resolved against `vibest-page://page/<entry>`.
fn links_of(entry: &str, html: &str) -> Vec<(String, String)> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut offset = 0;
    while let Some(found) = lower[offset..].find("<a") {
        let start = offset + found;
        let next = html.as_bytes().get(start + 2).copied().unwrap_or(b' ');
        if !next.is_ascii_whitespace() {
            offset = start + 2;
            continue;
        }
        let Some(gt) = html[start..].find('>') else { break };
        let tag = &html[start + 1..start + gt];
        let body_start = start + gt + 1;
        let Some(close) = lower[body_start..].find("</a>") else {
            break;
        };
        let label = html[body_start..body_start + close].trim();
        offset = body_start + close + 4;
        let Some(raw) = attr_value(tag, "href") else { continue };
        let raw = raw.trim();
        if raw.is_empty() || raw.starts_with('#') {
            continue;
        }
        let href = if raw.starts_with("http://") || raw.starts_with("https://") || raw.starts_with("mailto:") {
            raw.to_owned()
        } else if let Some(rel) = resolve_relative(entry, raw) {
            address(&rel)
        } else {
            continue;
        };
        let label = if label.is_empty() { raw } else { label };
        out.push((label.to_owned(), href));
    }
    out
}

/// Finds local subresource paths referenced by `<link href>`, `<script src>`, and `<img src>`.
fn local_assets(entry: &str, html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(lt) = rest.find('<') {
        rest = &rest[lt + 1..];
        let Some(gt) = rest.find('>') else { break };
        let tag = &rest[..gt];
        rest = &rest[gt + 1..];
        let name = tag
            .split(|c: char| c.is_ascii_whitespace() || c == '/')
            .next()
            .unwrap_or_default();
        let attr = if name.eq_ignore_ascii_case("link") {
            Some("href")
        } else if name.eq_ignore_ascii_case("script") || name.eq_ignore_ascii_case("img") {
            Some("src")
        } else {
            None
        };
        let Some(raw) = attr.and_then(|attr| attr_value(tag, attr)) else {
            continue;
        };
        if let Some(resolved) = resolve_relative(entry, raw)
            && !out.contains(&resolved)
        {
            out.push(resolved);
        }
    }
    out
}

fn attr_value<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{attr}=");
    let mut offset = 0;
    while let Some(found) = lower[offset..].find(&needle) {
        let start = offset + found;
        let boundary = start == 0 || tag.as_bytes()[start - 1].is_ascii_whitespace();
        let after = &tag[start + needle.len()..];
        if boundary {
            let mut chars = after.chars();
            let quote = chars.next()?;
            if quote == '"' || quote == '\'' {
                let rest = &after[1..];
                let end = rest.find(quote)?;
                return Some(&rest[..end]);
            }
        }
        offset = start + needle.len();
    }
    None
}

fn resolve_relative(entry: &str, raw: &str) -> Option<String> {
    let raw = raw.trim().split(['#', '?']).next()?.trim();
    if raw.is_empty() || raw.starts_with("//") {
        return None;
    }
    if let Some((head, _)) = raw.split_once(':')
        && !head.is_empty()
        && head
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
    {
        return None;
    }
    let mut parts: Vec<&str> = if raw.starts_with('/') {
        vec![]
    } else {
        match entry.rsplit_once('/') {
            Some((dir, _)) if !dir.is_empty() => dir.split('/').collect(),
            _ => vec![],
        }
    };
    for part in raw.trim_start_matches('/').split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;

    #[test]
    fn stand_in_asks_for_entry_and_assets_then_loads_and_restores_scroll() {
        let slot = NativeView::new();
        let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
        page.open("pricing/index.html");
        assert_eq!(
            page.take_events(),
            [Event::Asked {
                id: 0,
                path: "pricing/index.html".into(),
            }]
        );
        page.answer(
            0,
            Some((
                "pricing/index.html",
                br#"<html><head><title>Pricing</title><link rel="stylesheet" href="../shared.css"><script src="app.js"></script><img src="https://example.com/x.png"></head><body><a href="details.html">Details</a></body></html>"#,
            )),
        );
        assert_eq!(
            page.take_events(),
            [
                Event::Asked {
                    id: 1,
                    path: "shared.css".into(),
                },
                Event::Asked {
                    id: 2,
                    path: "pricing/app.js".into(),
                },
            ]
        );
        page.answer(1, Some(("shared.css", b"body{}")));
        assert!(!page.has_events());
        page.answer(2, Some(("pricing/app.js", b"")));
        assert_eq!(page.take_events(), [Event::Loaded]);
        assert_eq!(page.stand_in().title.as_deref(), Some("Pricing"));
        assert_eq!(
            page.stand_in().links,
            [("Details".into(), "vibest-page://page/pricing/details.html".into())]
        );
        assert!(page.stand_in().loaded);

        page.scroll_by(0.0, 140.0);
        assert_eq!(
            page.take_events(),
            [Event::Said(r#"{"t":"scroll","at":[0,140]}"#.into())]
        );
        page.click_link("vibest-page://page/pricing/details.html");
        assert_eq!(
            page.take_events(),
            [Event::Said(
                r#"{"t":"link","href":"vibest-page://page/pricing/details.html"}"#.into()
            )]
        );
        page.reload();
        assert_eq!(
            page.take_events(),
            [Event::Asked {
                id: 3,
                path: "pricing/index.html".into(),
            }]
        );
        assert_eq!(page.stand_in().scroll, [0.0, 0.0]);
        page.answer(3, Some(("pricing/index.html", b"<title>Updated</title>")));
        assert_eq!(page.take_events(), [Event::Loaded]);
        page.run("vibest.restore(0, 140)");
        let snap = page.stand_in();
        assert_eq!(snap.title.as_deref(), Some("Updated"));
        assert_eq!(snap.reloads, 1);
        assert_eq!(snap.scroll, [0.0, 140.0]);
    }

    #[test]
    fn stand_in_emits_loaded_on_entry_404_matching_macos_webkit() {
        let slot = NativeView::new();
        let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
        page.open("huge.html");
        assert_eq!(
            page.take_events(),
            [Event::Asked {
                id: 0,
                path: "huge.html".into(),
            }]
        );
        page.answer(0, None);
        assert_eq!(page.take_events(), [Event::Loaded]);
    }

    #[test]
    fn stand_in_reports_failure_marker() {
        let slot = NativeView::new();
        let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
        page.open("broken.html");
        assert_eq!(
            page.take_events(),
            [Event::Asked {
                id: 0,
                path: "broken.html".into(),
            }]
        );
        page.answer(
            0,
            Some((
                "broken.html",
                br#"<meta name="vibest-test-fail" content="The page stopped working. Open it again.">"#,
            )),
        );
        assert_eq!(
            page.take_events(),
            [Event::Failed("The page stopped working. Open it again.".into())]
        );
        assert!(!page.stand_in().loaded);
    }
}
