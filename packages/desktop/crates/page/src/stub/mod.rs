//! Developer-tools stand-in for non-macOS builds: asks for the page's files, emits the same load/404/snapshot events
//! as WebKit on macOS, exposes clickable links and fixture elements (`over`, `clearOver`, `step`, `keep`, `keepOver`,
//! `widen`, `narrow`, `find`, `forget`, `reveal`, `wheel`, `inset`, `restore`), and tracks scroll position.

mod commands;
mod html;
mod parse;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};

use rune::{NativeView, Waker};

use self::html::{
    FixtureElement, elements_of, encloses_rect, html_title_of, links_of, local_assets, snap_json, stand_in_png,
    test_fail, title_of, web_links_of,
};
use self::parse::json_escape;
use crate::{Event, Mode, allows_web_navigation, is_http_url, opens_outside};

/// Snapshot rendered by the plain stand-in box on Linux in developer-tools builds.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct StandIn {
    pub mode: Mode,
    pub path: String,
    pub title: Option<String>,
    pub files: Vec<String>,
    pub links: Vec<(String, String)>,
    pub web_links: Vec<(String, String, bool)>,
    pub loaded: bool,
    pub reloads: u32,
    pub pictures: u32,
    pub scroll: [f32; 2],
    pub inset: f32,
}

struct KeptEntry {
    path: String,
    was: Vec<String>,
    at: [f32; 2],
}

struct State {
    mode: Mode,
    wake: Waker,
    events: Vec<Event>,
    next_id: u64,
    showing: String,
    pending: BTreeMap<u64, Pending>,
    title: Option<String>,
    files: Vec<String>,
    links: Vec<(String, String)>,
    web_links: Vec<(String, String, bool)>,
    elements: Vec<FixtureElement>,
    /// Marked elements keyed by mark number.
    kept: BTreeMap<u64, KeptEntry>,
    hovered: Option<String>,
    viewport: [f32; 2],
    loaded: bool,
    failed: bool,
    reloads: u32,
    pictures: u32,
    scroll: [f32; 2],
    inset: f32,
}

struct Pending {
    is_entry: bool,
}

impl State {
    fn tell(&mut self, event: Event) {
        self.events.push(event);
        (self.wake)();
    }

    fn usable_height(&self) -> f32 {
        let extra = if self.inset > 0.0 {
            self.inset.max(12.0) + 48.0 - 60.0
        } else {
            0.0
        };
        (self.viewport[1] - extra).max(0.0)
    }

    fn ask(&mut self, path: String, is_entry: bool) {
        let id = self.next_id;
        self.next_id += 1;
        self.pending.insert(id, Pending { is_entry });
        self.tell(Event::Asked { id, path });
    }

    fn find_element(&self, path: &str) -> Option<FixtureElement> {
        if path == "body" {
            Some(self.body_element())
        } else {
            self.element_by_path(path).cloned()
        }
    }

    fn element_by_path(&self, path: &str) -> Option<&FixtureElement> {
        self.elements.iter().find(|elem| elem.path == path)
    }

    fn element_at(&self, vx: f32, vy: f32) -> Option<FixtureElement> {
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
        best.map(|(elem, _)| elem.clone())
    }

    fn body_element(&self) -> FixtureElement {
        FixtureElement {
            path: "body".into(),
            tag: "body".into(),
            nth: 0,
            count: 1,
            text: String::new(),
            attrs: String::new(),
            rect: [0.0, 0.0, self.viewport[0], self.viewport[1]],
        }
    }

    fn element_in_box(&self, view_rect: [f32; 4]) -> Option<FixtureElement> {
        let x = view_rect[0] + self.scroll[0];
        let y = view_rect[1] + self.scroll[1];
        let bw = view_rect[2].max(1.0);
        let bh = view_rect[3].max(1.0);
        let area = bw * bh;
        let mut best: Option<(&FixtureElement, f32)> = None;
        for elem in &self.elements {
            let [ex, ey, ew, eh] = elem.rect;
            if ew <= 0.0 || eh <= 0.0 {
                continue;
            }
            let iw = (x + bw).min(ex + ew) - x.max(ex);
            let ih = (y + bh).min(ey + eh) - y.max(ey);
            if iw <= 0.0 || ih <= 0.0 || iw * ih < area * 0.6 {
                continue;
            }
            let el_area = ew * eh;
            if best.is_none_or(|(_, best_area)| el_area <= best_area) {
                best = Some((elem, el_area));
            }
        }

        let scope = best.map(|(elem, _)| elem);
        let inside: Vec<&FixtureElement> = self
            .elements
            .iter()
            .filter(|elem| {
                if scope.is_some_and(|s| s.path == elem.path || !encloses_rect(s.rect, elem.rect)) {
                    return false;
                }
                let [ex, ey, ew, eh] = elem.rect;
                ew * eh > area * 0.2
                    && ex >= x - 8.0
                    && ex + ew <= x + bw + 8.0
                    && ey >= y - 8.0
                    && ey + eh <= y + bh + 8.0
            })
            .collect();
        let top: Vec<&FixtureElement> = inside
            .iter()
            .copied()
            .filter(|elem| {
                !inside
                    .iter()
                    .any(|other| other.path != elem.path && encloses_rect(other.rect, elem.rect))
            })
            .collect();
        if top.len() == 1 {
            return Some(top[0].clone());
        }
        best.map(|(elem, _)| elem.clone())
            .or_else(|| self.element_at(view_rect[0] + bw / 2.0, view_rect[1] + bh / 2.0))
    }

    fn wider_of(&self, elem: &FixtureElement) -> Option<FixtureElement> {
        let [x, y, w, h] = elem.rect;
        let mut best: Option<(&FixtureElement, f32)> = None;
        for other in &self.elements {
            if other.path == elem.path {
                continue;
            }
            let [ox, oy, ow, oh] = other.rect;
            let encloses = ox <= x + 0.5 && oy <= y + 0.5 && ox + ow >= x + w - 0.5 && oy + oh >= y + h - 0.5;
            let bigger = ow - w > 7.0 || oh - h > 7.0;
            if encloses && bigger {
                let area = ow * oh;
                if best.is_none_or(|(_, best_area)| area < best_area) {
                    best = Some((other, area));
                }
            }
        }
        best.map(|(elem, _)| elem.clone())
    }

    fn view_rect(&self, page_rect: [f32; 4]) -> [f32; 4] {
        [
            page_rect[0] - self.scroll[0],
            page_rect[1] - self.scroll[1],
            page_rect[2],
            page_rect[3],
        ]
    }

    fn field_place(&self, view_rect: [f32; 4], click: [f32; 2]) -> (&'static str, f32, f32) {
        let anchor = [
            view_rect[0] - 4.0,
            view_rect[1] - 4.0,
            view_rect[2] + 8.0,
            view_rect[3] + 8.0,
        ];
        self.field_place_for(anchor, click, false)
    }

    fn field_place_for(&self, anchor: [f32; 4], click: [f32; 2], no_beside: bool) -> (&'static str, f32, f32) {
        let vw = self.viewport[0];
        let vh = self.usable_height();
        let h_room = vh - 60.0;
        let fw = 320.0_f32.min((vw - 16.0).max(160.0));
        let fh = 74.0;
        let [rx, ry, rw, rh] = anchor;
        let last = (vw - fw - 8.0).max(8.0);
        let near = (click[0] - 28.0).clamp(8.0, last);
        if !no_beside {
            let right_x = rx + rw + 8.0;
            if right_x + fw <= vw - 8.0 && ry >= 8.0 && ry + fh <= h_room {
                return ("right", right_x - rx, 0.0);
            }
            let left_x = rx - 8.0 - fw;
            if left_x >= 8.0 && ry >= 8.0 && ry + fh <= h_room {
                return ("left", left_x - rx, 0.0);
            }
        }
        let low = ry + rh + if no_beside { 18.0 } else { 8.0 };
        if low + fh < h_room {
            return ("below", near - rx, low - ry);
        }
        let above = ry - 32.0 - fh;
        if ry - 36.0 - fh > 0.0 {
            return ("above", near - rx, above - ry);
        }
        ("at", near - rx, click[1] + 18.0 - ry)
    }

    fn emit_over(&mut self, elem: Option<FixtureElement>) {
        match elem {
            Some(elem) => {
                let [rx, ry, rw, rh] = self.view_rect(elem.rect);
                let can_widen = self.wider_of(&elem).is_some();
                let tag = json_escape(&elem.tag);
                let text = json_escape(&elem.text);
                self.hovered = Some(elem.path);
                self.tell(Event::Said(format!(
                    r#"{{"t":"over","rect":[{rx},{ry},{rw},{rh}],"tag":"{tag}","text":"{text}","canWiden":{can_widen}}}"#
                )));
            }
            None => {
                self.hovered = None;
                self.tell(Event::Said(
                    r#"{"t":"over","rect":null,"name":"","canWiden":false}"#.into(),
                ));
            }
        }
    }

    fn emit_mark_event(&mut self, kind: &str, number: u64, elem: &FixtureElement, click: [f32; 2], can_narrow: bool) {
        let view_rect = self.view_rect(elem.rect);
        let [rx, ry, rw, rh] = view_rect;
        let [vw, vh] = self.viewport;
        let (side, dx, dy) = self.field_place(view_rect, click);
        let can_widen = self.wider_of(elem).is_some();
        let path = json_escape(&elem.path);
        let tag = json_escape(&elem.tag);
        let text = json_escape(&elem.text);
        let snap = snap_json(elem, self.viewport[0]);
        self.tell(Event::Said(format!(
            r#"{{"t":"{kind}","number":{number},"about":{{"path":"{path}","tag":"{tag}","nth":{},"count":{},"text":"{text}"}},"rect":[{rx},{ry},{rw},{rh}],"place":{{"side":"{side}","dx":{dx},"dy":{dy}}},"canWiden":{can_widen},"canNarrow":{can_narrow},"view":[{vw},{vh}],"snap":{snap}}}"#,
            elem.nth, elem.count
        )));
    }

    fn keep_element(&mut self, number: u64, elem: FixtureElement, mut click: [f32; 2]) {
        let vh = self.usable_height();
        let vr = self.view_rect(elem.rect);
        let hid = vr[1] + vr[3] - (vh - 70.0);
        if hid > 0.0 && vr[3] < vh / 2.0 {
            self.scroll[1] = (self.scroll[1] + hid).max(0.0);
            click[1] -= hid;
        }
        let vr = self.view_rect(elem.rect);
        self.kept.insert(
            number,
            KeptEntry {
                path: elem.path.clone(),
                was: vec![],
                at: [click[0] - vr[0], click[1] - vr[1]],
            },
        );
        self.emit_mark_event("kept", number, &elem, click, false);
        self.emit_places();
    }

    fn keep_shape(&mut self, number: u64, shape: &str, rect: [f32; 4], pt: [f32; 2]) {
        let elem = if shape == "arrow" {
            self.element_at(pt[0], pt[1])
        } else {
            self.element_in_box(rect)
        }
        .unwrap_or_else(|| self.body_element());
        let before = self.view_rect(elem.rect);
        let vh = self.usable_height();
        let hid = rect[1] + rect[3] - (vh - 70.0);
        if hid > 0.0 && rect[3] < vh / 2.0 {
            self.scroll[1] = (self.scroll[1] + hid).max(0.0);
        }
        let vr = self.view_rect(elem.rect);
        let [sx, sy] = [before[0] - vr[0], before[1] - vr[1]];
        let box_rect = [rect[0] - sx, rect[1] - sy, rect[2], rect[3]];
        let at = [pt[0] - sx, pt[1] - sy];
        let [rx, ry, rw, rh] = vr;
        let [vw, vh] = self.viewport;
        let (side, dx, dy) = self.field_place_for(box_rect, at, shape != "box");
        self.kept.insert(
            number,
            KeptEntry {
                path: elem.path.clone(),
                was: vec![],
                at: [at[0] - rx, at[1] - ry],
            },
        );
        let path = json_escape(&elem.path);
        let tag = json_escape(&elem.tag);
        let text = json_escape(&elem.text);
        let snap = snap_json(&elem, self.viewport[0]);
        self.tell(Event::Said(format!(
            r#"{{"t":"kept","number":{number},"about":{{"path":"{path}","tag":"{tag}","nth":{},"count":{},"text":"{text}"}},"rect":[{rx},{ry},{rw},{rh}],"place":{{"side":"{side}","dx":{dx},"dy":{dy}}},"canWiden":false,"canNarrow":false,"shift":[{sx},{sy}],"view":[{vw},{vh}],"snap":{snap}}}"#,
            elem.nth, elem.count
        )));
        self.emit_places();
    }

    fn emit_places(&mut self) {
        let [sx, sy] = self.scroll;
        let [vw, vh] = self.viewport;
        let mut marks = String::new();
        for (idx, (&number, entry)) in self.kept.iter().enumerate() {
            if idx > 0 {
                marks.push(',');
            }
            let found = self.find_element(&entry.path);
            match found {
                Some(elem) => {
                    let [x, y, w, h] = self.view_rect(elem.rect);
                    let can_widen = self.wider_of(&elem).is_some();
                    let snap = snap_json(&elem, self.viewport[0]);
                    marks.push_str(&format!(
                        r#"{{"number":{number},"rect":[{x},{y},{w},{h}],"canWiden":{can_widen},"snap":{snap}}}"#
                    ));
                }
                None => marks.push_str(&format!(
                    r#"{{"number":{number},"rect":null,"canWiden":false,"snap":null}}"#
                )),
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

impl Page {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn new(slot: &NativeView, script: &str, wake: Waker) -> Option<Self> {
        Self::create(slot, script, wake, Mode::Local)
    }

    pub fn new_web(slot: &NativeView, script: &str, wake: Waker) -> Option<Self> {
        Self::create(slot, script, wake, Mode::Web)
    }

    pub fn new_still(slot: &NativeView, wake: Waker, mode: Mode) -> Option<Self> {
        Self::create(slot, "", wake, mode)
    }

    fn create(_: &NativeView, _: &str, wake: Waker, mode: Mode) -> Option<Self> {
        Some(Self {
            state: Arc::new(Mutex::new(State {
                mode,
                wake,
                events: vec![],
                next_id: 0,
                showing: String::new(),
                pending: BTreeMap::new(),
                title: None,
                files: vec![],
                links: vec![],
                web_links: vec![],
                elements: vec![],
                kept: BTreeMap::new(),
                hovered: None,
                viewport: [640.0, 480.0],
                loaded: false,
                failed: false,
                reloads: 0,
                pictures: 0,
                scroll: [0.0, 0.0],
                inset: 0.0,
            })),
        })
    }

    pub fn open(&self, path: &str) {
        let mut state = self.lock();
        state.reset(path);
        state.ask(path.to_owned(), true);
    }

    pub fn open_url(&self, url: &str) {
        let mut state = self.lock();
        if !is_http_url(url) {
            state.failed = true;
            state.tell(Event::Failed("This page did not open.".into()));
            return;
        }
        state.reset(url);
        state.tell(Event::Started(Some(url.to_owned())));
        state.ask(url.to_owned(), true);
    }

    pub fn stop(&self) {
        self.lock().pending.clear();
    }

    pub fn reload(&self) {
        let mut state = self.lock();
        let path = state.showing.clone();
        if path.is_empty() {
            return;
        }
        let reloads = state.reloads + 1;
        state.reset(&path);
        state.reloads = reloads;
        if state.mode == Mode::Web {
            state.tell(Event::Started(Some(path.clone())));
        }
        state.ask(path, true);
    }

    pub fn answer(&self, id: u64, file: Option<(&str, &[u8])>) {
        let mut state = self.lock();
        let Some(req) = state.pending.remove(&id) else {
            return;
        };
        if state.mode == Mode::Web {
            match file {
                Some((path, bytes)) if req.is_entry => {
                    let html = String::from_utf8_lossy(bytes);
                    if let Some(reason) = test_fail(&html) {
                        state.pending.clear();
                        state.failed = true;
                        state.tell(Event::Failed(reason));
                        return;
                    }
                    let url = if is_http_url(path) {
                        path.to_owned()
                    } else {
                        state.showing.clone()
                    };
                    let title = html_title_of(&html);
                    state.showing = url.clone();
                    state.title = title.clone();
                    state.web_links = web_links_of(&url, &html);
                    state.links = state.web_links.iter().map(|(l, h, _)| (l.clone(), h.clone())).collect();
                    state.elements = elements_of(&html);
                    state.loaded = true;
                    state.tell(Event::Navigated { url, title });
                    state.tell(Event::Loaded);
                }
                None if req.is_entry => {
                    state.pending.clear();
                    state.failed = true;
                    state.tell(Event::Failed("This page did not open.".into()));
                }
                _ => {}
            }
            return;
        }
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
        self.lock().run(script.trim());
    }

    pub fn picture(&self) {
        let mut state = self.lock();
        let bytes = stand_in_png(state.viewport);
        state.pictures += 1;
        state.tell(Event::Pictured(bytes));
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

    /// A press on a link of a `Mode::Web` stand-in page: what `page.js` reports to the app, and what the view does itself.
    pub fn click_web_link(&self, href: &str, new_window: bool) {
        if opens_outside(href) && (new_window || !is_http_url(href)) {
            return self.click_link(href);
        }
        if !allows_web_navigation(href, true, new_window, false) {
            return;
        }
        let same_doc = {
            let state = self.lock();
            let cur = state.showing.split('#').next().unwrap_or_default();
            let next = href.split('#').next().unwrap_or_default();
            !cur.is_empty() && cur == next
        };
        if same_doc {
            let mut state = self.lock();
            state.showing = href.to_owned();
            let title = state.title.clone();
            state.tell(Event::Navigated {
                url: href.to_owned(),
                title,
            });
        } else {
            self.open_url(href);
        }
    }

    /// A load the view refused after it began, as for a link that answers with a download.
    pub fn cancel_load(&self, url: &str) {
        let mut state = self.lock();
        state.tell(Event::Started(Some(url.to_owned())));
        state.tell(Event::Cancelled);
    }

    /// Snapshot of what the stand-in has loaded and kept, for drawing the plain box.
    pub fn stand_in(&self) -> StandIn {
        let state = self.lock();
        StandIn {
            mode: state.mode,
            path: state.showing.clone(),
            title: state.title.clone(),
            files: state.files.clone(),
            links: state.links.clone(),
            web_links: state.web_links.clone(),
            loaded: state.loaded,
            reloads: state.reloads,
            pictures: state.pictures,
            scroll: state.scroll,
            inset: state.inset,
        }
    }
}

impl State {
    fn reset(&mut self, path: &str) {
        self.showing = path.to_owned();
        self.pending.clear();
        self.title = None;
        self.files.clear();
        self.links.clear();
        self.web_links.clear();
        self.elements.clear();
        self.kept.clear();
        self.hovered = None;
        self.loaded = false;
        self.failed = false;
        self.reloads = 0;
        self.pictures = 0;
        self.scroll = [0.0, 0.0];
        self.inset = 0.0;
    }
}
