//! Navigation, flyout hover timing, card folding, link opening, and keyboard shortcuts for Attention.

use rune::{Key, KeyEvent, Mods, Tx, WakeKey};
use rune_kit::headless::{TooltipEffect, TooltipEvent};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention_links::{AttentionLink, AttentionLinkKind, same_attention_link};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::still;

use super::ATTENTION;
use super::comments;
use super::links::{fallback_return_link, in_place_links};
use super::state::{
    Flyout, OpenTarget, OpenThing, Place, ReturnLink, RevealLink, ScopeState, sync_viewers, waiting_key,
};
use super::{clear_dropped_comments, sync_saved_question};

const FLYOUT_WAKE: WakeKey = WakeKey::new(0x6174_745f_666c_796f);

pub(crate) fn enter_question(app: &mut App, place: Place, ask: AskKey) {
    pick_question(app, place, ask, true);
}

pub(crate) fn pick_question(app: &mut App, place: Place, ask: AskKey, close_flyout: bool) {
    let project = match &place {
        Place::Overview(project) => Some(project.clone()),
        Place::Page => None,
    };
    app[&ATTENTION].said = None;
    app[&ATTENTION].hold_until = None;
    app[&ATTENTION].pending_reveal = None;
    let is_another = {
        let scope = app[&ATTENTION].scopes.entry(place).or_default();
        let is_another = scope.selected.as_ref() != Some(&ask);
        scope.inside = true;
        scope.selected = Some(ask);
        scope.open = None;
        scope.comments_list_open = false;
        scope.reveal_link = None;
        if close_flyout {
            scope.close_flyout();
        }
        is_another
    };
    if is_another {
        still::forget(app);
        let dropped = app[&ATTENTION].leave();
        clear_dropped_comments(app, dropped);
    }
    app[&ATTENTION].followed = None;
    if let Some(project) = project {
        sync_saved_question(app, &project);
    }
    sync_viewers(app);
}

pub(crate) fn go_back(app: &mut App, place: &Place) {
    let Place::Overview(project) = place else { return };
    let project = project.clone();
    if let Some(scope) = app[&ATTENTION].scopes.get_mut(place) {
        scope.inside = false;
        scope.open = None;
        scope.comments_list_open = false;
        scope.reveal_link = None;
        scope.close_flyout();
    }
    app[&ATTENTION].said = None;
    app[&ATTENTION].hold_until = None;
    app[&ATTENTION].pending_reveal = None;
    still::forget(app);
    let dropped = app[&ATTENTION].leave();
    clear_dropped_comments(app, dropped);
    sync_saved_question(app, &project);
    sync_viewers(app);
}

/// Opens a Markdown link, thumbnail, or agent-line issue in place; folds the floating card if it was unfolded.
pub(crate) fn open_target(
    app: &mut App,
    place: &Place,
    ask: &AskKey,
    target: OpenTarget,
    return_to: Option<ReturnLink>,
) {
    let among_link = match &target {
        OpenTarget::Link(link) => Some(link.clone()),
        OpenTarget::Issue(at) => app[&ATTENTION]
            .listed(place, &app[&STORE])
            .1
            .filter(|waiting| waiting_key(waiting) == *ask)
            .and_then(|waiting| {
                in_place_links(app, &waiting)
                    .into_iter()
                    .find(|link| link.kind == AttentionLinkKind::Issue && link.number == Some(at.number))
            }),
        OpenTarget::File(_) | OpenTarget::Web(_) => app[&ATTENTION]
            .scopes
            .get(place)
            .and_then(|scope| scope.open.as_ref())
            .and_then(|was| was.among_link.clone()),
    };
    open_with_link(app, place, ask, target, among_link, return_to);
}

/// Opens an exact saved `file` (for jumping to a kept comment) while keeping `among_link` solely for thumbnail place.
pub(crate) fn open_file(
    app: &mut App,
    place: &Place,
    ask: &AskKey,
    file: PanelFile,
    among_link: Option<AttentionLink>,
) {
    open_with_link(app, place, ask, OpenTarget::File(file), among_link, None);
}

/// Opens a saved web address (for jumping to a kept comment) while keeping `among_link` solely for thumbnail place.
pub(crate) fn open_web(app: &mut App, place: &Place, ask: &AskKey, url: String, among_link: Option<AttentionLink>) {
    open_with_link(app, place, ask, OpenTarget::Web(url), among_link, None);
}

fn open_with_link(
    app: &mut App,
    place: &Place,
    ask: &AskKey,
    target: OpenTarget,
    among_link: Option<AttentionLink>,
    return_to: Option<ReturnLink>,
) {
    app[&ATTENTION].said = None;
    let scope = app[&ATTENTION].scopes.entry(place.clone()).or_default();
    scope.selected = Some(ask.clone());
    scope.reveal_link = None;
    scope.close_flyout();
    scope.open = Some(OpenThing {
        target,
        among_link,
        unfolded: false,
        return_to,
    });
    sync_viewers(app);
}

pub(crate) fn toggle_card(app: &mut App, place: &Place) {
    comments::flush(app);
    if let Some(scope) = app[&ATTENTION].scopes.get_mut(place) {
        scope.comments_list_open = false;
        if let Some(open) = scope.open.as_mut() {
            open.unfolded = !open.unfolded;
        }
    }
}

pub(crate) fn toggle_comments_list(app: &mut App, place: &Place) {
    comments::flush(app);
    let scope = app[&ATTENTION].scopes.entry(place.clone()).or_default();
    scope.comments_list_open = !scope.comments_list_open;
}

pub(crate) fn close_comments_list(app: &mut App, place: &Place) -> bool {
    let Some(scope) = app[&ATTENTION].scopes.get_mut(place) else {
        return false;
    };
    if !scope.comments_list_open {
        return false;
    }
    scope.comments_list_open = false;
    true
}

pub(crate) fn fold_card_if_open(app: &mut App, place: &Place) -> bool {
    if let Some(open) = app[&ATTENTION].scopes.get_mut(place).and_then(|s| s.open.as_mut())
        && open.unfolded
    {
        open.unfolded = false;
        return true;
    }
    false
}

pub(crate) fn close_open(app: &mut App, place: &Place, tx: &mut Tx) -> bool {
    let return_link = {
        let Some(open) = app[&ATTENTION].scopes.get(place).and_then(|s| s.open.as_ref()) else {
            return false;
        };
        open.return_to.clone().unwrap_or_else(|| {
            let (_, shown) = app[&ATTENTION].listed(place, &app[&STORE]);
            shown
                .map(|waiting| fallback_return_link(app, &waiting, &open.target, open.among_link.as_ref()))
                .unwrap_or_else(|| match &open.target {
                    OpenTarget::Issue(_) => ReturnLink::key("attention-question", "attention-issue-link"),
                    OpenTarget::File(_) | OpenTarget::Web(_) => match &open.among_link {
                        Some(link) => ReturnLink::key("attention-question", link.target.clone()),
                        None => ReturnLink::key("attention-question", "attention-card-comments"),
                    },
                    OpenTarget::Link(link) => ReturnLink::key("attention-question", link.target.clone()),
                })
        })
    };
    let ring = tx.by_keys();
    if let Some(scope) = app[&ATTENTION].scopes.get_mut(place) {
        scope.open = None;
        scope.comments_list_open = false;
        scope.reveal_link = Some(RevealLink {
            link: return_link,
            ring,
            mounted: false,
        });
    }
    sync_viewers(app);
    tx.blur();
    true
}

pub(crate) fn toggle_flyout(app: &mut App, place: &Place) {
    let scope = app[&ATTENTION].scopes.entry(place.clone()).or_default();
    if scope.flyout == Flyout::Held {
        scope.close_flyout();
    } else {
        scope.flyout = Flyout::Held;
    }
}

pub(crate) fn close_flyout(app: &mut App, place: &Place) -> bool {
    let Some(scope) = app[&ATTENTION].scopes.get_mut(place) else {
        return false;
    };
    if !scope.flyout.is_open() {
        return false;
    }
    scope.close_flyout();
    true
}

pub(crate) fn flyout_hover(app: &mut App, place: &Place, is_trigger: bool, inside: bool, tx: &mut Tx) {
    let now = tx.clock();
    let scope = app[&ATTENTION].scopes.entry(place.clone()).or_default();
    if is_trigger {
        scope.trigger_hovered = inside;
    } else {
        scope.flyout_hovered = inside;
    }
    if scope.flyout == Flyout::Held {
        tx.live_only();
        return;
    }
    let was = scope.flyout;
    step_flyout_timer(scope, now, tx);
    if scope.flyout == was {
        tx.live_only();
    }
}

pub(super) fn step_flyout_timer(scope: &mut ScopeState, now: f64, tx: &mut Tx) {
    if scope.flyout == Flyout::Held {
        return;
    }
    let wanted = scope.trigger_hovered || (scope.flyout == Flyout::Hover && scope.flyout_hovered);
    let event = match wanted {
        true => TooltipEvent::TriggerEnter { now },
        false => TooltipEvent::TriggerLeave { now },
    };
    for ev in [event, TooltipEvent::Tick { now }] {
        for effect in scope.flyout_timer.step(ev) {
            match effect {
                TooltipEffect::WakeAt(due) => tx.wake_at_key(FLYOUT_WAKE, due),
                TooltipEffect::Opened => {
                    scope.flyout = Flyout::Hover;
                    tx.animated();
                }
                TooltipEffect::Closed => {
                    if scope.flyout == Flyout::Hover {
                        scope.flyout = Flyout::Closed;
                        tx.animated();
                    }
                }
            }
        }
    }
}

pub(crate) fn step_question(app: &mut App, place: &Place, delta: isize, tx: Option<&mut Tx>) -> bool {
    let next = (|| {
        let store = &app[&STORE];
        let (listed, shown) = app[&ATTENTION].listed(place, store);
        let shown = shown?;
        let current = waiting_key(&shown);
        let at = listed.iter().position(|w| waiting_key(w) == current)?;
        let target = at.checked_add_signed(delta)?;
        listed.get(target).map(waiting_key)
    })();
    let Some(next) = next else { return false };
    let row_key = format!("ask-{}", next.1);
    pick_question(app, place.clone(), next, false);
    if let Some(tx) = tx {
        tx.focus(row_key, tx.by_keys());
    }
    true
}

fn step_link(app: &mut App, place: &Place, delta: isize) -> bool {
    let next = (|| {
        let store = &app[&STORE];
        let (_, shown) = app[&ATTENTION].listed(place, store);
        let shown = shown?;
        let open = app[&ATTENTION].scopes.get(place).and_then(|s| s.open.as_ref())?;
        let active = open.among_link.as_ref()?;
        let links = in_place_links(app, &shown);
        if links.len() < 2 {
            return None;
        }
        let at = links.iter().position(|l| same_attention_link(active, l))?;
        let target = at.checked_add_signed(delta)?;
        Some((waiting_key(&shown), links.get(target)?.clone()))
    })();
    let Some((ask, link)) = next else { return false };
    open_target(app, place, &ask, OpenTarget::Link(link), None);
    true
}

fn handle_file_key(app: &mut App, place: &Place, event: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(viewers) = app[&ATTENTION].viewers else {
        return false;
    };
    if !(viewers.file_on_key)(app, event, tx) {
        return false;
    }
    if (viewers.file_captures_keys)(app) {
        fold_card_if_open(app, place);
        close_comments_list(app, place);
        close_flyout(app, place);
    }
    true
}

/// Preview-phase keys inside an Attention view: `Alt+Up`/`Alt+Down` step questions, `Escape` closes the flyout,
/// comment list, floating card, page comment mode, open thing, or returns to Overview, and page shortcuts (`C`) work
/// from anywhere in the view outside text fields.
pub(crate) fn on_key_preview(app: &mut App, place: &Place, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.mods == Mods::ALT {
        return match event.key {
            Key::Up => step_question(app, place, -1, Some(tx)),
            Key::Down => step_question(app, place, 1, Some(tx)),
            _ => false,
        };
    }
    if event.mods == Mods::default() && event.key == Key::Escape {
        return handle_escape(app, place, tx);
    }
    if event.mods == Mods::default() && handle_file_key(app, place, event, tx) {
        return true;
    }
    false
}

fn handle_escape(app: &mut App, place: &Place, tx: &mut Tx) -> bool {
    if close_flyout(app, place) {
        tx.focus("attention-list-toggle", tx.by_keys());
        return true;
    }
    if close_comments_list(app, place) {
        tx.focus("attention-card-comments", tx.by_keys());
        return true;
    }
    if fold_card_if_open(app, place) {
        tx.focus("attention-card-handle", tx.by_keys());
        return true;
    }
    if let Some(viewers) = app[&ATTENTION].viewers
        && (viewers.escape_file)(app, tx)
    {
        return true;
    }
    if close_open(app, place, tx) {
        return true;
    }
    if matches!(place, Place::Overview(_)) {
        let row = app[&ATTENTION]
            .scopes
            .get(place)
            .and_then(|s| s.selected.as_ref())
            .map(|k| format!("ask-{}", k.1));
        go_back(app, place);
        if let Some(row) = row {
            tx.focus(row, tx.by_keys());
        }
        return true;
    }
    false
}

/// Unhandled window keys when Attention is active (on `Page::Attention`, or inside a project's Overview tab).
/// Runs after focused inputs/radiogroups have had first chance to consume arrows and Enter.
pub fn on_key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let Some(place) = app[&ATTENTION].active_place(store) else {
        return false;
    };
    // Inside a project, only handle bare arrows/Enter/Escape when focus is in the panel (not a terminal beside it).
    if matches!(place, Place::Overview(_)) && !store.in_panel() {
        return false;
    }
    if event.mods == Mods::ALT {
        return match event.key {
            Key::Up => step_question(app, &place, -1, Some(tx)),
            Key::Down => step_question(app, &place, 1, Some(tx)),
            _ => false,
        };
    }
    if event.mods != Mods::default() {
        return false;
    }
    if handle_file_key(app, &place, event, tx) {
        return true;
    }
    if event.key != Key::Escape
        && app[&ATTENTION]
            .viewers
            .is_some_and(|viewers| (viewers.file_captures_keys)(app))
    {
        return false;
    }
    match event.key {
        Key::Escape => handle_escape(app, &place, tx),
        Key::Enter => {
            if let Some(open) = app[&ATTENTION].scopes.get_mut(&place).and_then(|s| s.open.as_mut())
                && !open.unfolded
            {
                open.unfolded = true;
                return true;
            }
            false
        }
        Key::Left => step_link(app, &place, -1),
        Key::Right => step_link(app, &place, 1),
        Key::Up => step_question(app, &place, -1, Some(tx)),
        Key::Down => step_question(app, &place, 1, Some(tx)),
        _ => false,
    }
}
