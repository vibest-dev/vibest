//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/terminal.rs and ui/session_text.rs at
//! 281337fb5; changed: Rune's elements, and a job of the client reads the screen.
//!
//! What a pane shows while its terminal is not live: the session's screen as vibestd read it last, why that is, and what
//! helps.

use std::borrow::Cow;

use rune::{Color, Cx, El, ScrollSpec, col, icon, row, text};
use rune_kit::KitCx as _;
use vibest_api::Target;
use vibest_client::cores::{Fix, Refusal};
use vibest_client::store::{STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_state::model::{Session, environment_down, hidden_terminal_note, shown_status};
use vibest_state::watch::pending_environments;
use vibest_terminal::session::Status;
use vibest_terminal::vt::is_kitty_placeholder_diacritic;
use vibest_ui::icons;
use vibest_ui::style::{BORDER_LINE, EDGE, INLINE_GAP, SIZE_TILE_LG, SPACING_4, TEXT_BASE_SEMIBOLD, TEXT_SM};
use vibest_ui::theme::Palette;

use crate::herdr_core::help;
use crate::metrics::Metrics;
use crate::panes::Pane;
use crate::{TERMINALS, panes};

const WORDS: f32 = 360.0;
const KITTY_PLACEHOLDER: char = '\u{10eeee}';

/// Replaces kitty graphics placeholder cells (U+10EEEE and their trailing diacritics) with empty spaces, matching
/// the live view.
fn clear_placeholders(words: &str) -> Cow<'_, str> {
    if !words.contains(KITTY_PLACEHOLDER) {
        return Cow::Borrowed(words);
    }
    let mut out = String::with_capacity(words.len());
    let mut chars = words.chars().peekable();
    while let Some(c) = chars.next() {
        if c == KITTY_PLACEHOLDER {
            out.push(' ');
            while chars.peek().is_some_and(|&next| is_kitty_placeholder_diacritic(next)) {
                chars.next();
            }
        } else {
            out.push(c);
        }
    }
    Cow::Owned(out)
}

/// The screen of a session, read again when the session's activity or status changes.
#[derive(Default)]
pub(crate) struct Last {
    /// What the session showed when it was read.
    stamp: String,
    text: Option<String>,
    reading: Option<Job<Option<String>>>,
}

impl Last {
    pub fn text(&self) -> Option<&str> {
        self.text.as_deref()
    }

    /// The text is from before the session's last change.
    pub fn is_reading(&self) -> bool {
        self.reading.is_some()
    }

    pub fn has_news(&self) -> bool {
        self.reading.as_ref().is_some_and(Job::is_ready)
    }

    pub fn take(&mut self) {
        if let Some(text) = self.reading.as_mut().and_then(Job::take) {
            self.reading = None;
            // A read that fails leaves what was read before.
            self.text = text.or(self.text.take());
        }
    }

    /// A read that is still on its way is dropped for the newer one.
    pub fn follow(&mut self, session: &Session, store: &Store) {
        let stamp = format!("{}:{:?}", session.active_at(), shown_status(session));
        if self.stamp == stamp {
            return;
        }
        self.stamp = stamp;
        let (client, id) = (store.client().clone(), session.id().to_owned());
        let to = Target::environment(session.environment_id());
        let read = async move { Some(client.session_read(&to, &id).await.ok()?.text) };
        self.reading = Some(store.work().start(read));
    }
}

/// None while the terminal is live, and while it is there in a moment.
pub(crate) fn view(app: &App, cx: &mut Cx<App>, key: &RowId, pane: &Pane, size: (f32, f32)) -> Option<El> {
    let status = pane.status(app);
    if status.as_ref().is_some_and(panes::is_live) {
        return None;
    }
    let refusal = match status {
        Some(Status::Refused(refusal)) => Some(refusal),
        _ => None,
    };
    let store = &app[&STORE];
    let Some(session) = store.session_at(key).filter(|_| !store.has_ended(key)) else {
        let why = match key.address() {
            Some(_) => refusal?,
            None => without_session(key, store),
        };
        return Some(match pane.last.text() {
            Some(text) => screen(app, cx, text, Some(&why), size),
            None => placeholder(app, cx, &why, size),
        });
    };
    let state = &store.snapshot().state;
    let away = environment_down(state, session.environment_id()).map(Refusal::from);
    let why = away.or_else(|| match store.cores().place(&session.session)? {
        Err(why) => Some(hidden_terminal_note(state, &session.session).unwrap_or(why).into()),
        Ok(_) => refusal,
    });
    if let Some(text) = pane.last.text() {
        return Some(screen(app, cx, text, why.as_ref(), size));
    }
    let title = &session.session.title;
    let unread = || Refusal::from(format!("{title}'s screen shows here once vibest reads it."));
    let why = why.or_else(|| pane.id.is_none().then(unread))?;
    Some(placeholder(app, cx, &why, size))
}

/// Why there is no screen of a session that has ended or is not listed.
fn without_session(key: &RowId, store: &Store) -> Refusal {
    let state = &store.snapshot().state;
    let environment_id = key.environment_id();
    let is_pending = pending_environments(state).is_none_or(|pending| pending.contains(environment_id));
    let why = match environment_down(state, environment_id) {
        Some(why) => why,
        None if is_pending => "This session's screen shows here once vibest reads it.".into(),
        None => "This session has ended.".into(),
    };
    why.into()
}

/// A line of the screen, in which a Chinese character takes two cells as it does on the live one.
fn line(mut rest: &str, metrics: &Metrics, color: Color) -> El {
    let mut line = row().h(metrics.cell.1);
    while let Some(first) = rest.chars().next() {
        let wide = is_wide(first);
        let end = rest.find(|c| is_wide(c) != wide).unwrap_or(rest.len());
        let (words, after) = rest.split_at(end);
        rest = after;
        let mut style = metrics.style;
        if wide {
            let letters = words.chars().count() as f32;
            style.tracking = 0.0;
            style.tracking = 2.0 * metrics.cell.0 - rune::text::advance(words, style) / letters;
        }
        line = line.child(text(words.to_owned()).font(style).color(color).shrink_by(0.0));
    }
    line
}

/// Chinese, Japanese and Korean, which take two cells a character.
fn is_wide(c: char) -> bool {
    matches!(c,
        '\u{2E80}'..='\u{303E}'
        | '\u{3041}'..='\u{A4CF}'
        | '\u{AC00}'..='\u{D7A3}'
        | '\u{F900}'..='\u{FAFF}'
        | '\u{FE30}'..='\u{FE6F}'
        | '\u{FF01}'..='\u{FF60}'
        | '\u{FFE0}'..='\u{FFE6}'
        | '\u{20000}'..='\u{3FFFD}')
}

/// The screen as it was last read, set as the live terminal sets it, and why it is not live.
pub(crate) fn screen(app: &App, cx: &mut Cx<App>, read: &str, why: Option<&Refusal>, size: (f32, f32)) -> El {
    let terminals = &app[&TERMINALS];
    let metrics = terminals.metrics(cx.env().scale);
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let screen = col()
        .key("last-screen")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(terminals.settings.padding.0)
        .py(terminals.settings.padding.1)
        .scroll(ScrollSpec::default())
        .children(
            read.trim_end()
                .lines()
                .map(|words| line(&clear_placeholders(words), &metrics, p.terminal_foreground)),
        );
    let why = why.map(|why| {
        col()
            .key("not-live")
            .w_full()
            .gap(INLINE_GAP)
            .padding(EDGE)
            .border_sides([BORDER_LINE, 0.0, 0.0, 0.0], p.border)
            .child(
                text(why.why.clone())
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap_anywhere()
                    .w_full(),
            )
            .children(Fix::of(why).map(|fix| help(app, fix, &k)))
    });
    over(size).fill(p.background).child(screen).children(why)
}

/// A pane with nothing to show.
pub(crate) fn placeholder(app: &App, cx: &mut Cx<App>, why: &Refusal, size: (f32, f32)) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let words = text(why.why.clone())
        .font(TEXT_SM)
        .color(p.muted_foreground)
        .wrap_anywhere()
        .align(rune::Align::Center)
        .max_w(WORDS);
    over(size)
        .center()
        .gap(INLINE_GAP)
        .px(SPACING_4)
        .fill(p.background)
        .child(icon(&icons::TERMINAL, SIZE_TILE_LG).color(p.muted_foreground))
        .child(text("Terminal").font(TEXT_BASE_SEMIBOLD).color(p.foreground))
        .child(words)
        .children(Fix::of(why).map(|fix| help(app, fix, &k)))
}

/// It lies over the terminal, which keeps its size and the keyboard.
fn over(size: (f32, f32)) -> El {
    col().key("still").absolute(0.0, 0.0).size(size.0, size.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn still_picture_clears_kitty_placeholder_cells_to_spaces() {
        let row_with_marks = format!("\u{2502}\u{10eeee}\u{305}{}\u{2502}", "\u{10eeee}".repeat(15));
        assert_eq!(clear_placeholders(&row_with_marks), "\u{2502}                \u{2502}");

        let with_three_diacritics = "before \u{10eeee}\u{305}\u{30d}\u{1d244}\u{10eeee}\u{30e} after";
        assert_eq!(clear_placeholders(with_three_diacritics), "before    after");

        let plain = "caf\u{65}\u{301} 你好 $ git status";
        assert_eq!(clear_placeholders(plain), plain);
    }
}
