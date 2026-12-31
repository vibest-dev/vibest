//! Which link the pointer rests on, for the still beside it. What a still shows is drawn by the files feature; every
//! Markdown that resolves its links in a [`Scope`] reports here.

use std::collections::HashSet;
use std::hash::Hash;

use rune::{Tx, WakeKey};
use rune_kit::Markdown;
use vibest_kernel::{App, Slot};
use vibest_state::attention_links::{AttentionLinkKind, agent_link_targets, attention_link};
use vibest_state::markdown_files::Scope;

const OPEN: f64 = 0.3;
const CLOSE: f64 = 0.15;
const WAKE: WakeKey = WakeKey::new(0x7669_6265_7374_696c);

pub static STILL: Slot<Still> = Slot::new();
pub static KNOWN_SESSION: Slot<Option<fn(&App, &str) -> bool>> = Slot::new();

#[derive(Clone, Debug, PartialEq)]
pub struct Shown {
    pub url: String,
    /// The link, in window points.
    pub rect: [f32; 4],
    pub scope: Scope,
}

#[derive(Default)]
pub struct Still {
    shown: Option<Shown>,
    opens: Option<(Shown, f64)>,
    closes: Option<f64>,
    /// Where the pointer is. In one move Rune says that the still has it before it says that the link lost it.
    on_link: bool,
    on_still: bool,
    left: u64,
}

pub fn shown(app: &App) -> Option<&Shown> {
    app[&STILL].shown.as_ref()
}

/// How often a question has been left: what stills have loaded is of the one that was open.
pub fn left(app: &App) -> u64 {
    app[&STILL].left
}

/// The question whose words were open was left.
pub fn forget(app: &mut App) {
    app[&STILL] = Still {
        left: app[&STILL].left + 1,
        ..Still::default()
    };
}

/// Reports the links of this text to the still, which takes the place of the tooltip with the address. `scope` is
/// asked only when the pointer comes to a link; `key` is all it depends on. An agent link (`ses_...`) whose session is
/// not known here stays plain text.
pub fn watch(
    app: &App,
    words: &str,
    mut drawn: Markdown,
    key: impl Hash,
    scope: impl Fn(&App) -> Scope + 'static,
) -> Markdown {
    if words.contains("ses_")
        && let Some(is_known) = app[&KNOWN_SESSION]
    {
        let unknown: HashSet<String> = agent_link_targets(words)
            .into_iter()
            .filter(|id| !is_known(app, id))
            .collect();
        if !unknown.is_empty() {
            drawn = drawn.link_targets(move |url| match attention_link(url) {
                Some(link) if link.kind == AttentionLinkKind::Agent => !unknown.contains(&link.target),
                _ => true,
            });
        }
    }
    drawn
        .on_link_hover_key(key)
        .on_link_hover(
            move |app: &mut App, link: Option<&str>, rect: Option<[f32; 4]>, tx: &mut Tx| {
                let link = link.zip(rect).map(|(url, rect)| Shown {
                    url: url.to_owned(),
                    rect,
                    scope: scope(app),
                });
                hover(app, link, tx);
            },
        )
        .link_help(|url| (!url.is_empty() && attention_link(url).is_none()).then(|| url.to_owned()))
}

/// The pointer moved onto a link, or with None off it.
fn hover(app: &mut App, link: Option<Shown>, tx: &mut Tx) {
    let now = tx.clock();
    let still = &mut app[&STILL];
    still.on_link = link.is_some();
    let Some(next) = link else {
        still.opens = None;
        return leave(still, tx);
    };
    still.closes = None;
    if still.shown.is_some() {
        still.shown = Some(next);
        still.opens = None;
    } else {
        still.opens = Some((next, now + OPEN));
        tx.wake_at_key(WAKE, now + OPEN);
    }
}

/// The pointer is on the still itself, or left it.
pub fn over(app: &mut App, inside: bool, tx: &mut Tx) {
    let still = &mut app[&STILL];
    still.on_still = inside;
    leave(still, tx);
}

/// The still goes shortly after the pointer is off both its link and itself.
fn leave(still: &mut Still, tx: &mut Tx) {
    let at = tx.clock() + CLOSE;
    let is_off = !still.on_link && !still.on_still && still.shown.is_some();
    still.closes = is_off.then_some(at);
    if is_off {
        tx.wake_at_key(WAKE, at);
    }
}

/// A press on a link takes the still away.
pub fn close(app: &mut App) {
    if app[&STILL].shown.is_some() || app[&STILL].opens.is_some() {
        app[&STILL] = Still {
            left: left(app),
            ..Still::default()
        };
    }
}

pub(crate) fn poll(app: &mut App, now: f64, _: &mut Tx) -> bool {
    let still = &app[&STILL];
    let due = |at: f64| now + 1e-3 >= at;
    if still.closes.is_some_and(due) {
        let still = &mut app[&STILL];
        still.shown = None;
        still.closes = None;
        return true;
    }
    if still.opens.as_ref().is_some_and(|(_, at)| due(*at)) {
        let still = &mut app[&STILL];
        still.shown = still.opens.take().map(|(next, _)| next);
        return true;
    }
    false
}
