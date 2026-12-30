//! Developer-tools stand-in for non-macOS builds: asks for the page's files, emits the same load/404/snapshot events
//! as WebKit on macOS, exposes clickable links and fixture elements (`over`, `keep`, `find`, `forget`, `reveal`,
//! `wheel`, `restore`), and tracks scroll position.

mod html;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use rune::{NativeView, Waker, encode_png_rgba8};

use self::html::{
    FixtureElement, elements_of, links_of, local_assets, test_fail, test_picture_delay_ms, test_picture_fail, title_of,
};
use crate::Event;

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
    elements: Vec<FixtureElement>,
    /// Marked elements keyed by mark number -> CSS selector path.
    kept: BTreeMap<u64, String>,
    picture_delay_ms: u64,
    picture_fail: bool,
    viewport: [f32; 2],
    loaded: bool,
    failed: bool,
    is_gone: bool,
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

    fn element_at(&self, vx: f32, vy: f32) -> FixtureElement {
        let px = vx + self.scroll[0];
        let py = vy + self.scroll[1];
        let mut best: Option<(&FixtureElement, f32)> = None;
        for elem in &self.elements {
            let [x, y, w, h] = elem.rect;
            if px >= x && px <= x + w && py >= y && py <= y + h {
                let area = w * h;
                if best.is_none_or(|(_, best_area)| area < best_area) {
                    best = Some((elem, area));
                }
            }
        }
        if let Some((elem, _)) = best {
            return elem.clone();
        }
        if let Some(nearest) = self.elements.iter().min_by(|a, b| {
            let dist = |e: &FixtureElement| {
                let cx = e.rect[0] + e.rect[2] * 0.5;
                let cy = e.rect[1] + e.rect[3] * 0.5;
                (px - cx).hypot(py - cy)
            };
            dist(a).total_cmp(&dist(b))
        }) {
            return nearest.clone();
        }
        let [vw, vh] = self.viewport;
        FixtureElement {
            path: "body".into(),
            tag: "body".into(),
            nth: 0,
            count: 1,
            text: String::new(),
            rect: [0.0, 0.0, vw, vh],
        }
    }

    fn view_rect(&self, page_rect: [f32; 4]) -> [f32; 4] {
        [
            page_rect[0] - self.scroll[0],
            page_rect[1] - self.scroll[1],
            page_rect[2],
            page_rect[3],
        ]
    }

    fn emit_places(&mut self) {
        let [sx, sy] = self.scroll;
        let [vw, vh] = self.viewport;
        let mut marks = String::new();
        for (idx, (&number, path)) in self.kept.iter().enumerate() {
            if idx > 0 {
                marks.push(',');
            }
            let rect = self
                .elements
                .iter()
                .find(|elem| elem.path == *path)
                .map(|elem| self.view_rect(elem.rect));
            match rect {
                Some([x, y, w, h]) => marks.push_str(&format!(r#"{{"number":{number},"rect":[{x},{y},{w},{h}]}}"#)),
                None => marks.push_str(&format!(r#"{{"number":{number},"rect":null}}"#)),
            }
        }
        self.tell(Event::Said(format!(
            r#"{{"t":"places","at":[{sx},{sy}],"view":[{vw},{vh}],"marks":[{marks}]}}"#
        )));
    }
}

pub struct Page {
    state: Arc<Mutex<State>>,
}

impl Drop for Page {
    fn drop(&mut self) {
        self.lock().is_gone = true;
    }
}

impl Page {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn new(_: &NativeView, _: &str, wake: Waker) -> Option<Self> {
        Some(Self {
            state: Arc::new(Mutex::new(State {
                wake,
                events: vec![],
                next_id: 0,
                showing: String::new(),
                pending: BTreeMap::new(),
                title: None,
                files: vec![],
                links: vec![],
                elements: vec![],
                kept: BTreeMap::new(),
                picture_delay_ms: 0,
                picture_fail: false,
                viewport: [640.0, 480.0],
                loaded: false,
                failed: false,
                is_gone: false,
                reloads: 0,
                scroll: [0.0, 0.0],
            })),
        })
    }

    pub fn open(&self, path: &str) {
        let mut state = self.lock();
        state.showing = path.to_owned();
        state.pending.clear();
        state.title = None;
        state.files.clear();
        state.links.clear();
        state.elements.clear();
        state.kept.clear();
        state.picture_delay_ms = 0;
        state.picture_fail = false;
        state.loaded = false;
        state.failed = false;
        state.reloads = 0;
        state.scroll = [0.0, 0.0];
        state.ask(path.to_owned(), true);
    }

    pub fn reload(&self) {
        let mut state = self.lock();
        let path = state.showing.clone();
        if path.is_empty() {
            return;
        }
        state.pending.clear();
        state.files.clear();
        state.links.clear();
        state.elements.clear();
        state.kept.clear();
        state.picture_delay_ms = 0;
        state.picture_fail = false;
        state.loaded = false;
        state.failed = false;
        state.reloads += 1;
        state.scroll = [0.0, 0.0];
        state.ask(path, true);
    }

    pub fn answer(&self, id: u64, file: Option<(&str, &[u8])>) {
        let mut state = self.lock();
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
                    state.picture_delay_ms = test_picture_delay_ms(&html);
                    state.picture_fail = test_picture_fail(&html);
                    let base = state.showing.clone();
                    state.links = links_of(&base, &html);
                    state.elements = elements_of(&html);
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
        !self.lock().events.is_empty()
    }

    pub fn take_events(&self) -> Vec<Event> {
        std::mem::take(&mut self.lock().events)
    }

    pub fn run(&self, script: &str) {
        let trimmed = script.trim();
        let mut state = self.lock();
        if let Some([x, y]) = parse_two_f32(trimmed, "vibest.restore(") {
            state.scroll = [x.max(0.0), y.max(0.0)];
            state.emit_places();
        } else if let Some([x, y]) = parse_two_f32(trimmed, "vibest.over(") {
            let elem = state.element_at(x, y);
            let [rx, ry, rw, rh] = state.view_rect(elem.rect);
            state.tell(Event::Said(format!(r#"{{"t":"over","rect":[{rx},{ry},{rw},{rh}]}}"#)));
        } else if let Some((number, x, y)) = parse_keep(trimmed) {
            let elem = state.element_at(x, y);
            let [rx, ry, rw, rh] = state.view_rect(elem.rect);
            let [vw, vh] = state.viewport;
            state.kept.insert(number, elem.path.clone());
            let path = json_escape(&elem.path);
            let tag = json_escape(&elem.tag);
            let text = json_escape(&elem.text);
            state.tell(Event::Said(format!(
                r#"{{"t":"kept","number":{number},"about":{{"path":"{path}","tag":"{tag}","nth":{},"count":{},"text":"{text}"}},"rect":[{rx},{ry},{rw},{rh}],"view":[{vw},{vh}]}}"#,
                elem.nth, elem.count
            )));
            state.emit_places();
        } else if let Some(number) = parse_one_u64(trimmed, "vibest.forget(") {
            state.kept.remove(&number);
            state.emit_places();
        } else if let Some(marks) = parse_find(trimmed) {
            for (number, path) in marks {
                state.kept.insert(number, path);
            }
            state.emit_places();
        } else if let Some(number) = parse_one_u64(trimmed, "vibest.reveal(") {
            if let Some(path) = state.kept.get(&number).cloned()
                && let Some(elem) = state.elements.iter().find(|elem| elem.path == path).cloned()
            {
                let top = elem.rect[1];
                let bottom = elem.rect[1] + elem.rect[3];
                let vh = state.viewport[1];
                if top < state.scroll[1] {
                    state.scroll[1] = top.max(0.0);
                } else if bottom > state.scroll[1] + vh {
                    state.scroll[1] = (bottom - vh).max(0.0);
                }
            }
            state.emit_places();
        } else if let Some([_, _, dx, dy]) = parse_four_f32(trimmed, "vibest.wheel(") {
            let x = (state.scroll[0] + dx).max(0.0).round();
            let y = (state.scroll[1] + dy).max(0.0).round();
            state.scroll = [x, y];
            state.emit_places();
        }
    }

    #[allow(
        clippy::disallowed_methods,
        reason = "tooling stand-in simulates WebKit's asynchronous snapshot callback"
    )]
    pub fn picture(&self) {
        let (delay_ms, fail, viewport) = {
            let state = self.lock();
            (state.picture_delay_ms, state.picture_fail, state.viewport)
        };
        let bytes = (!fail).then(|| stand_in_png(viewport)).flatten();
        if delay_ms == 0 {
            self.lock().tell(Event::Pictured(bytes));
            return;
        }
        let shared = self.state.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(delay_ms));
            let mut state = shared.lock().unwrap_or_else(PoisonError::into_inner);
            if !state.is_gone {
                state.tell(Event::Pictured(bytes));
            }
        });
    }

    pub fn wear(&self, _: bool, _: f32) {}

    /// Updates the logical viewport size reported by the stand-in and used for PNG snapshots.
    pub fn set_size(&self, size: [f32; 2]) {
        if size[0] > 0.0 && size[1] > 0.0 {
            self.lock().viewport = size;
        }
    }

    /// Updates scroll position from a wheel event on the stand-in box and reports it like the real script.
    pub fn scroll_by(&self, dx: f32, dy: f32) {
        let mut state = self.lock();
        let x = (state.scroll[0] + dx).max(0.0).round();
        let y = (state.scroll[1] + dy).max(0.0).round();
        state.scroll = [x, y];
        state.emit_places();
    }

    /// Emits a trusted link click message matching the real isolated-world click handler.
    pub fn click_link(&self, href: &str) {
        let escaped = json_escape(href);
        self.lock()
            .tell(Event::Said(format!(r#"{{"t":"link","href":"{escaped}"}}"#)));
    }

    /// Snapshot of what the stand-in has loaded and kept, for drawing the plain box.
    pub fn stand_in(&self) -> StandIn {
        let state = self.lock();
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

fn stand_in_png(viewport: [f32; 2]) -> Option<Vec<u8>> {
    let w = (viewport[0].round() as u32).clamp(16, 1600);
    let h = (viewport[1].round() as u32).clamp(16, 1600);
    let pixels = vec![248u8; (w as usize) * (h as usize) * 4];
    encode_png_rgba8(w, h, &pixels).ok()
}

fn json_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

fn parse_two_f32(script: &str, prefix: &str) -> Option<[f32; 2]> {
    let args = script.strip_prefix(prefix)?.strip_suffix(')')?;
    let (a, b) = args.split_once(',')?;
    let x: f32 = a.trim().parse().ok()?;
    let y: f32 = b.trim().parse().ok()?;
    (x.is_finite() && y.is_finite()).then_some([x, y])
}

fn parse_four_f32(script: &str, prefix: &str) -> Option<[f32; 4]> {
    let args = script.strip_prefix(prefix)?.strip_suffix(')')?;
    let parts: Vec<f32> = args
        .split(',')
        .map(|part| part.trim().parse::<f32>().ok())
        .collect::<Option<_>>()?;
    match parts.as_slice() {
        &[a, b, c, d] if a.is_finite() && b.is_finite() && c.is_finite() && d.is_finite() => Some([a, b, c, d]),
        _ => None,
    }
}

fn parse_one_u64(script: &str, prefix: &str) -> Option<u64> {
    script.strip_prefix(prefix)?.strip_suffix(')')?.trim().parse().ok()
}

fn parse_keep(script: &str) -> Option<(u64, f32, f32)> {
    let args = script.strip_prefix("vibest.keep(")?.strip_suffix(')')?;
    let (num, rest) = args.split_once(',')?;
    let number: u64 = num.trim().parse().ok()?;
    let coords = rest.trim().trim_start_matches('[').trim_end_matches(']');
    let (x, y) = coords.split_once(',')?;
    let x: f32 = x.trim().parse().ok()?;
    let y: f32 = y.trim().parse().ok()?;
    (x.is_finite() && y.is_finite()).then_some((number, x, y))
}

fn parse_find(script: &str) -> Option<Vec<(u64, String)>> {
    let body = script
        .strip_prefix("vibest.find(")?
        .strip_suffix(')')?
        .trim()
        .strip_prefix('[')?
        .strip_suffix(']')?;
    let mut out = Vec::new();
    let mut rest = body;
    while let Some(open) = rest.find('{') {
        rest = &rest[open + 1..];
        let Some(close) = rest.find('}') else { break };
        let entry = &rest[..close];
        rest = &rest[close + 1..];
        let number = json_u64_field(entry, "number")?;
        let path = json_str_field(entry, "path")?;
        out.push((number, path));
    }
    Some(out)
}

fn json_u64_field(obj: &str, key: &str) -> Option<u64> {
    let needle = format!(r#""{key}":"#);
    let after = obj.split_once(&needle)?.1.trim_start();
    let end = after.find(|c: char| !c.is_ascii_digit()).unwrap_or(after.len());
    after[..end].parse().ok()
}

fn json_str_field(obj: &str, key: &str) -> Option<String> {
    let needle = format!(r#""{key}":""#);
    let after = obj.split_once(&needle)?.1;
    let mut out = String::new();
    let mut chars = after.chars();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                'n' => out.push('\n'),
                other => out.push(other),
            },
            ch => out.push(ch),
        }
    }
    None
}
