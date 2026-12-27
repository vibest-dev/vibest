//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/terminal.rs and ui/session_text.rs at
//! 281337fb5; changed: Rune's elements, and a job of the client reads the screen.
//!
//! What a pane shows while its terminal is not live: the session's screen as vibestd read it last, why that is, and what
//! helps.

use rune::{Cx, El, ScrollSpec, col, icon, row, text};
use rune_kit::KitCx as _;
use vibest_api::Target;
use vibest_client::cores::{Fix, Refusal};
use vibest_client::store::{STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_state::model::{Session, environment_down, hidden_terminal_note, shown_status};
use vibest_state::split_layout::{environment_of, terminal_of};
use vibest_state::watch::pending_environments;
use vibest_terminal::session::Status;
use vibest_ui::icons;
use vibest_ui::style::{CARD_INSET_X, CARD_INSET_Y, INLINE_GAP, RADIUS_MD, TEXT_SM_MEDIUM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::herdr_core::help;
use crate::panes::Pane;
use crate::{TERMINALS, panes};

const ICON: f32 = 32.0;
const WORDS: f32 = 360.0;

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
pub(crate) fn view(app: &App, cx: &mut Cx<App>, key: &str, pane: &Pane, size: (f32, f32)) -> Option<El> {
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
        let why = match terminal_of(key) {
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
fn without_session(key: &str, store: &Store) -> Refusal {
    let state = &store.snapshot().state;
    let environment_id = environment_of(key).unwrap_or_default();
    let is_pending = pending_environments(state).is_none_or(|pending| pending.contains(environment_id));
    let why = match environment_down(state, environment_id) {
        Some(why) => why,
        None if is_pending => "This session's screen shows here once vibest reads it.".into(),
        None => "This session has ended.".into(),
    };
    why.into()
}

/// The screen as it was last read, set as the live terminal sets it, and why it is not live.
pub(crate) fn screen(app: &App, cx: &mut Cx<App>, read: &str, why: Option<&Refusal>, size: (f32, f32)) -> El {
    let terminals = &app[&TERMINALS];
    let metrics = terminals.metrics(cx.env().scale);
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let line = |line: &str| {
        let words = text(line.to_owned()).font(metrics.style).color(p.terminal_foreground);
        row().h(metrics.cell.1).child(words)
    };
    let screen = col()
        .key("last-screen")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(terminals.settings.padding.0)
        .py(terminals.settings.padding.1)
        .scroll(ScrollSpec::default())
        .children(read.trim_end().lines().map(line));
    let why = why.map(|why| {
        col()
            .key("not-live")
            .w_full()
            .gap(INLINE_GAP)
            .px(CARD_INSET_X)
            .py(CARD_INSET_Y)
            .border_sides([1.0, 0.0, 0.0, 0.0], p.border)
            .child(
                text(why.why.clone())
                    .font(TEXT_XS)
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
        .font(TEXT_XS)
        .color(p.muted_foreground)
        .wrap_anywhere()
        .align(rune::Align::Center)
        .max_w(WORDS);
    let card = col()
        .w_full()
        .h_full()
        .center()
        .gap(INLINE_GAP)
        .px(CARD_INSET_X)
        .radius(RADIUS_MD)
        .border(1.0, p.border)
        .fill(p.canvas)
        .child(icon(&icons::TERMINAL, ICON).color(p.dim))
        .child(text("Terminal").font(TEXT_SM_MEDIUM).color(p.foreground))
        .child(words)
        .children(Fix::of(why).map(|fix| help(app, fix, &k)));
    over(size).padding(CARD_INSET_X).fill(p.background).child(card)
}

/// It lies over the terminal, which keeps its size and the keyboard.
fn over(size: (f32, f32)) -> El {
    col().key("still").absolute(0.0, 0.0).size(size.0, size.1)
}
