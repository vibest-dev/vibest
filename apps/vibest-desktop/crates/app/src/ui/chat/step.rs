//! A step of the agent: one line with what it did and what came of it, which opens to the whole of it.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::collapsible::Collapsible;
use gpui_kit::component::diff::{Diff, DiffFile, DiffParseOptions, DiffState};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div,
};
use vibest_state::chat::{ChatTask, Step, StepKind, StepState, TaskState, count, duration};
use vibest_state::model::{ThemeColor, shown_status, status_label_of};

use super::ChatView;
use super::line::{Strip, line_counts, says, sign};
use crate::live::now;
use crate::style::{CARD_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, MONO, RADIUS, palette, scaled, themed};
use crate::theme::Palette;
use crate::ui::panel::open_session;
use crate::ui::parts::{color, harness_tile, icon, id, status_word, tone};

/// The size of code and output, and the height of one line of it.
const CODE: f32 = 12.;
const CODE_LINE: f32 = 19.2;
/// The most room an output and a diff take before they scroll.
const OUTPUT_MAX: f32 = 320.;
const DIFF_MAX: f32 = 360.;
/// The lines of an output that are shown: its last ones.
const OUTPUT_LINES: usize = 200;
const AGENT_TILE: f32 = 22.;
/// A command that took less does not say so.
const WORTH_SAYING: i64 = 1000;

/// What a step's line says: a verb, what it did it to, and where.
struct Words {
    glyph: &'static str,
    verb: &'static str,
    object: String,
    code: bool,
    place: Option<String>,
}

fn words(kind: &StepKind) -> Words {
    let words = |glyph, verb, object: &str, code, place: Option<String>| Words {
        glyph,
        verb,
        object: object.lines().next().unwrap_or_default().into(),
        code,
        place,
    };
    let file = |glyph, verb, path: &str| {
        let (folder, name) = path.rsplit_once('/').unwrap_or(("", path));
        words(glyph, verb, name, true, Some(folder.into()))
    };
    match kind {
        StepKind::Command { command, .. } => words("terminal", "", command, true, None),
        StepKind::Edit { path, .. } => file("square-pen", "", path),
        StepKind::Read { path } => file("file-text", "Read", path),
        StepKind::Search { pattern } => words("search", "Searched", pattern, true, None),
        StepKind::Web { target } => words("mods/chat/globe.svg", "Looked up", target, false, None),
        StepKind::Tasks { .. } => words("mods/chat/list-checks.svg", "", "Tasks", false, None),
        StepKind::Agent { title, .. } | StepKind::Other { title } => {
            words("mods/chat/wrench.svg", "", title, false, None)
        }
    }
}

impl ChatView {
    pub(super) fn step(&mut self, at: usize, key: &str, step: &Step, cx: &mut Context<Self>) -> AnyElement {
        if let StepKind::Agent {
            environment_id,
            session_id,
            title,
        } = &step.kind
        {
            return self.agent(key, environment_id, session_id, title, cx);
        }
        let p = palette(cx);
        let words = words(&step.kind);
        let object = div()
            .min_w_0()
            .truncate()
            .when(words.code, |el| el.font_family(MONO).text_size(scaled(CODE + 1.)))
            .child(says(key, &words.object, step.state == StepState::Running));
        let place = words
            .place
            .filter(|place| !place.is_empty())
            .map(|place| div().min_w_0().truncate().text_color(color(p.dim)).child(place));
        let said = h_flex()
            .min_w_0()
            .gap(scaled(INLINE_GAP))
            .when(!words.verb.is_empty(), |el| {
                el.child(div().flex_none().child(words.verb))
            })
            .child(object)
            .children(place);
        let glyph = sign(words.glyph, p);
        let more = match &step.kind {
            StepKind::Command { .. } | StepKind::Tasks { .. } => true,
            _ => step.detail.is_some(),
        };
        let strip = Strip {
            glyph,
            words: said.into_any_element(),
            end: end(step, p),
            opens: more,
        };
        let detail = self.open.contains_key(key).then(|| self.detail(key, step, cx));
        self.opening(at, key, strip, detail, cx)
    }

    /// A line and what opens below it.
    pub(super) fn opening(
        &self,
        at: usize,
        key: &str,
        strip: Strip,
        detail: Option<AnyElement>,
        cx: &Context<Self>,
    ) -> AnyElement {
        let detail = detail.filter(|_| self.open.contains_key(key));
        Collapsible::new()
            .motion_id(id(format!("chat-open-{key}")))
            .open(self.is_open(key))
            .w_full()
            .child(self.strip(at, key, strip, cx).test_support())
            .when_some(detail, |el, detail| el.content(detail))
            .into_any_element()
    }

    fn detail(&mut self, key: &str, step: &Step, cx: &mut Context<Self>) -> AnyElement {
        let p = palette(cx);
        let detail = step.detail.as_ref();
        match &step.kind {
            StepKind::Edit { .. } => {
                let patch = detail.map(|patch| &**patch).unwrap_or_default();
                let diff = self.diffs.entry(key.into()).or_insert_with(|| diff(patch, cx));
                patched(diff, patch, p)
            }
            StepKind::Tasks { tasks } => v_flex()
                .px(scaled(CARD_INSET_X))
                .pb(scaled(INLINE_GAP))
                .children(tasks.iter().map(|task| self::task(task, p)))
                .into_any_element(),
            StepKind::Command { command, folder, .. } => {
                let told = v_flex().child(command.clone()).children(
                    folder
                        .clone()
                        .map(|folder| div().text_color(color(p.dim)).child(folder)),
                );
                output(key, Some(told), detail.map(|text| &**text), p)
            }
            _ => output(key, None, detail.map(|text| &**text), p),
        }
    }

    /// An agent it started: a card that is as alive as the agent.
    fn agent(&self, key: &str, environment_id: &str, session_id: &str, title: &str, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let mut sessions = self.store.read(cx).snapshot().state.sessions.iter();
        let session = sessions.find(|session| session.is(environment_id, session_id)).cloned();
        let status = session.as_ref().map(shown_status);
        let harness = session.as_ref().map_or("", |session| session.session.harness.as_str());
        let badge = status
            .filter(|status| status_label_of(*status).is_some())
            .map(|status| tone(status, cx));
        let hover = color(p.hover);
        let store = self.store.clone();
        h_flex()
            .id(id(format!("chat-{key}")))
            .w_full()
            .my(scaled(INLINE_GAP_TIGHT))
            .px(scaled(CARD_INSET_X))
            .py(scaled(INLINE_GAP))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .child(harness_tile(harness, AGENT_TILE, badge, color(p.background)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .child(title.to_string()),
            )
            .children(status.and_then(|status| status_word(status, cx)))
            .when_some(session, |el, session| {
                el.cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .on_click(move |_, window, cx| open_session(&store, &session, window, cx))
            })
            .test_support()
            .into_any_element()
    }
}

/// What came of a step, at the right end of its line.
fn end(step: &Step, p: &Palette) -> Option<AnyElement> {
    let took = step
        .started_at
        .map(|started_at| step.ended_at.unwrap_or_else(now) - started_at)
        .filter(|took| *took >= WORTH_SAYING)
        .map(duration);
    let plain = |text: String| Some(text.into_any_element());
    match (step.state, &step.kind) {
        (StepState::Failed, kind) => {
            let failed = match kind {
                StepKind::Command {
                    exit_code: Some(code), ..
                } => format!("exit {code}"),
                _ => "failed".into(),
            };
            let failed = div().text_color(themed(ThemeColor::Ansi1, p)).child(failed);
            let row = h_flex().gap(scaled(INLINE_GAP_TIGHT)).child(failed);
            Some(row.children(took.map(|took| format!("· {took}"))).into_any_element())
        }
        (StepState::Stopped, _) => plain("stopped".into()),
        (_, StepKind::Edit { added, removed, .. }) => {
            let counts = h_flex().gap(scaled(INLINE_GAP_TIGHT));
            Some(counts.children(line_counts(*added, *removed, p)).into_any_element())
        }
        (_, StepKind::Tasks { tasks }) => plain(tasks_done(tasks)),
        (_, StepKind::Command { .. }) => took.and_then(plain),
        _ => None,
    }
}

/// "3 of 7".
pub(super) fn tasks_done(tasks: &[ChatTask]) -> String {
    let many = |state| tasks.iter().filter(|task| task.state == state).count();
    let (done, dropped) = (many(TaskState::Done), many(TaskState::Dropped));
    format!("{done} of {}", tasks.len() - dropped)
}

pub(super) fn task(task: &ChatTask, p: &Palette) -> AnyElement {
    let (mark, tone) = match task.state {
        TaskState::Open => (icon("square", INLINE_ICON).text_color(color(p.dim)), p.muted),
        TaskState::Doing => (
            icon("chevron-right", INLINE_ICON).text_color(color(p.working)),
            p.foreground,
        ),
        TaskState::Done => (icon("check", INLINE_ICON).text_color(color(p.done)), p.dim),
        TaskState::Dropped => (icon("square", INLINE_ICON).text_color(color(p.dim)), p.dim),
    };
    h_flex()
        .min_w_0()
        .py(scaled(2.))
        .gap(scaled(INLINE_GAP))
        .text_color(color(tone))
        .child(mark)
        .child(
            div()
                .min_w_0()
                .when(task.state == TaskState::Dropped, |el| el.line_through())
                .child(task.text.clone()),
        )
        .into_any_element()
}

pub(super) fn diff(text: &str, cx: &mut App) -> Entity<DiffState> {
    patch(text, cx).unwrap_or_else(|| cx.new(|cx| DiffState::new(Vec::new(), cx)))
}

/// A patch as a diff; None when the text is no patch, such as the whole of a new file.
pub(super) fn patch(text: &str, cx: &mut App) -> Option<Entity<DiffState>> {
    let files = DiffFile::parse_with(text, DiffParseOptions::new().truncated_hunks(true)).ok()?;
    Some(cx.new(|cx| DiffState::new(files, cx)))
}

/// A patch, as high as its lines up to a limit.
pub(super) fn patched(diff: &Entity<DiffState>, patch: &str, p: &Palette) -> AnyElement {
    let lines = patch.lines().count() as f32;
    framed(p)
        .h(scaled((lines * CODE_LINE).min(DIFF_MAX)))
        .child(
            Diff::new(diff)
                .header_visible(false)
                .font_family(MONO)
                .text_size(scaled(CODE))
                .size_full(),
        )
        .into_any_element()
}

/// The frame of code and output.
fn framed(p: &Palette) -> Div {
    div()
        .w_full()
        .mt(scaled(2.))
        .mb(scaled(INLINE_GAP))
        .rounded(scaled(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.canvas))
        .overflow_hidden()
}

/// The end of a text, and how many lines come before it.
fn last_lines(text: &str, lines: usize) -> (&str, usize) {
    let text = text.trim_end();
    let before = text.lines().count().saturating_sub(lines);
    let end = before
        .checked_sub(1)
        .and_then(|line| text.match_indices('\n').nth(line));
    let start = end.map_or(0, |(at, _)| at + 1);
    (&text[start..], before)
}

pub(super) fn output(key: &str, told: Option<Div>, text: Option<&str>, p: &Palette) -> AnyElement {
    let (text, before) = last_lines(text.unwrap_or_default(), OUTPUT_LINES);
    let earlier = (before > 0).then(|| {
        let earlier = count(before, "earlier line", "earlier lines");
        div().text_color(color(p.dim)).child(format!("… {earlier}"))
    });
    code(key, told.into_iter().chain(earlier), text, p)
}

/// Text in the frame of an output, all of it, after what stands before it; a long one scrolls.
pub(super) fn code(key: &str, before: impl IntoIterator<Item = Div>, text: &str, p: &Palette) -> AnyElement {
    let shown = v_flex()
        .id(id(format!("chat-output-{key}")))
        .max_h(scaled(OUTPUT_MAX))
        .overflow_y_scroll()
        .px(scaled(CARD_INSET_X))
        .py(scaled(INLINE_GAP))
        .gap(scaled(INLINE_GAP_TIGHT))
        .font_family(MONO)
        .text_size(scaled(CODE))
        .line_height(scaled(CODE_LINE))
        .children(before)
        .when(!text.is_empty(), |el| el.child(text.to_string()))
        .test_support();
    framed(p).child(shown).into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_output_shows_its_end() {
        assert_eq!(last_lines("a\nb\nc\nd\n", 2), ("c\nd", 2));
        assert_eq!(last_lines("a\nb", 2), ("a\nb", 0));
    }
}
