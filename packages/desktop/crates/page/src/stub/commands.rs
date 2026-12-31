//! Script command dispatch (`vibest.*`) for the non-macOS live-page stand-in.

use super::parse::{
    parse_find, parse_four_f32, parse_keep, parse_keep_drawn, parse_one_f32, parse_one_u64, parse_reveal,
    parse_str_arg, parse_two_f32,
};
use super::{KeptEntry, State};
use crate::Event;

impl State {
    pub(super) fn run(&mut self, trimmed: &str) {
        if let Some([x, y]) = parse_two_f32(trimmed, "vibest.restore(") {
            self.scroll = [x.max(0.0), y.max(0.0)];
            self.emit_places();
        } else if let Some(px) = parse_one_f32(trimmed, "vibest.inset(") {
            self.inset = px.max(0.0);
        } else if trimmed == "vibest.clearOver()" {
            self.hovered = None;
        } else if let Some([x, y]) = parse_two_f32(trimmed, "vibest.over(") {
            let elem = self.element_at(x, y);
            self.emit_over(elem);
        } else if let Some(dir) = parse_str_arg(trimmed, "vibest.step(") {
            if dir == "up" {
                let up = self
                    .hovered
                    .as_deref()
                    .and_then(|path| self.element_by_path(path))
                    .and_then(|elem| self.wider_of(elem));
                if let Some(up) = up {
                    self.emit_over(Some(up));
                }
            } else if !self.elements.is_empty() {
                let delta: isize = if dir == "prev" { -1 } else { 1 };
                let current = self
                    .hovered
                    .as_deref()
                    .and_then(|path| self.elements.iter().position(|elem| elem.path == path));
                let next_idx = match current {
                    Some(i) => (i as isize + delta).clamp(0, self.elements.len() as isize - 1) as usize,
                    None if delta > 0 => 0,
                    None => self.elements.len() - 1,
                };
                let next = self.elements[next_idx].clone();
                let vr = self.view_rect(next.rect);
                let vh = self.usable_height();
                if vr[1] < 40.0 || vr[1] + vr[3] > vh - 70.0 {
                    self.scroll[1] = (self.scroll[1] + vr[1] - vh / 3.0).max(0.0);
                }
                self.emit_over(Some(next));
            }
        } else if let Some((number, x, y)) = parse_keep(trimmed) {
            match self.element_at(x, y) {
                Some(elem) => self.keep_element(number, elem, [x, y]),
                None => self.tell(Event::Said(format!(r#"{{"t":"missed","number":{number}}}"#))),
            }
        } else if let Some((number, kind, rect, pt)) = parse_keep_drawn(trimmed) {
            self.keep_shape(number, kind, rect, pt);
        } else if let Some(number) = parse_one_u64(trimmed, "vibest.keepOver(") {
            let elem = self
                .hovered
                .as_deref()
                .and_then(|path| self.element_by_path(path))
                .cloned();
            match elem {
                Some(elem) => {
                    let vr = self.view_rect(elem.rect);
                    let click = [vr[0] + 24.0_f32.min(vr[2] / 2.0), vr[1] + vr[3].min(40.0)];
                    self.keep_element(number, elem, click);
                }
                None => self.tell(Event::Said(format!(r#"{{"t":"missed","number":{number}}}"#))),
            }
        } else if let Some(number) = parse_one_u64(trimmed, "vibest.widen(") {
            let current = self
                .kept
                .get(&number)
                .and_then(|entry| self.element_by_path(&entry.path).cloned());
            if let Some(curr) = current
                && let Some(up) = self.wider_of(&curr)
            {
                let curr_vr = self.view_rect(curr.rect);
                let up_vr = self.view_rect(up.rect);
                if let Some(entry) = self.kept.get_mut(&number) {
                    entry.was.push(curr.path);
                    entry.at = [entry.at[0] + curr_vr[0] - up_vr[0], entry.at[1] + curr_vr[1] - up_vr[1]];
                    entry.path = up.path.clone();
                    let click = [up_vr[0] + entry.at[0], up_vr[1] + entry.at[1]];
                    self.emit_mark_event("changed", number, &up, click, true);
                    self.emit_places();
                }
            }
        } else if let Some(number) = parse_one_u64(trimmed, "vibest.narrow(") {
            let prev_path = self.kept.get_mut(&number).and_then(|entry| entry.was.pop());
            if let Some(prev_path) = prev_path
                && let Some(prev) = self.element_by_path(&prev_path).cloned()
            {
                let curr_vr = self
                    .kept
                    .get(&number)
                    .and_then(|entry| self.element_by_path(&entry.path))
                    .map(|curr| self.view_rect(curr.rect))
                    .unwrap_or_default();
                let prev_vr = self.view_rect(prev.rect);
                if let Some(entry) = self.kept.get_mut(&number) {
                    entry.at = [
                        entry.at[0] + curr_vr[0] - prev_vr[0],
                        entry.at[1] + curr_vr[1] - prev_vr[1],
                    ];
                    entry.path = prev.path.clone();
                    let can_narrow = !entry.was.is_empty();
                    let click = [prev_vr[0] + entry.at[0], prev_vr[1] + entry.at[1]];
                    self.emit_mark_event("changed", number, &prev, click, can_narrow);
                    self.emit_places();
                }
            }
        } else if let Some(number) = parse_one_u64(trimmed, "vibest.forget(") {
            self.kept.remove(&number);
            self.emit_places();
        } else if let Some(marks) = parse_find(trimmed) {
            for (number, path) in marks {
                self.kept.insert(
                    number,
                    KeptEntry {
                        path,
                        was: vec![],
                        at: [0.0, 0.0],
                    },
                );
            }
            self.emit_places();
        } else if let Some((number, bounds)) = parse_reveal(trimmed) {
            if let Some(path) = self.kept.get(&number).map(|entry| entry.path.clone())
                && let Some(elem) = self.find_element(&path)
            {
                let vr = self.view_rect(elem.rect);
                let top = bounds.map_or(vr[1], |b| vr[1] + b[1]);
                let height = bounds.map_or(vr[3], |b| b[3].max(1.0));
                let vh = self.usable_height();
                if top < 40.0 || top + height > vh - 80.0 {
                    self.scroll[1] = (self.scroll[1] + top - ((vh - height) / 2.5).max(48.0)).max(0.0);
                }
            }
            self.emit_places();
        } else if let Some(selector) = parse_str_arg(trimmed, "vibest.peek(") {
            match self.find_element(selector) {
                Some(elem) => {
                    let vr = self.view_rect(elem.rect);
                    let vh = self.usable_height();
                    if vr[1] < 40.0 || vr[1] + vr[3] > vh - 80.0 {
                        self.scroll[1] = (self.scroll[1] + vr[1] - ((vh - vr[3]) / 2.5).max(48.0)).max(0.0);
                    }
                    let [x, y, w, h] = self.view_rect(elem.rect);
                    let [sx, sy] = self.scroll;
                    let [x, y] = [x + sx, y + sy];
                    self.tell(Event::Said(format!(r#"{{"t":"peek","rect":[{x},{y},{w},{h}]}}"#)));
                    self.emit_places();
                }
                None => self.tell(Event::Said(r#"{"t":"peek","rect":null}"#.into())),
            }
        } else if let Some([_, _, dx, dy]) = parse_four_f32(trimmed, "vibest.wheel(") {
            if self.hovered.is_some() {
                self.emit_over(None);
            }
            let x = (self.scroll[0] + dx).max(0.0).round();
            let y = (self.scroll[1] + dy).max(0.0).round();
            self.scroll = [x, y];
            self.emit_places();
        }
    }
}
