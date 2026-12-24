//! The command that goes to what needs the person next, over all projects.

use gpui_kit::{App, Entity, Window};
use vibest_state::focus::{Needed, needed};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::split_layout::SplitLayout;

use crate::store::{Page, Store, ask_key};
use crate::ui::hub::attention::Attention;
use crate::ui::overlay::toast;

/// Goes on from the one with the keyboard to the one after it, so that a question can be left for later, and from the
/// last one to the first.
pub fn next(store: &Entity<Store>, attention: &Entity<Attention>, window: &mut Window, cx: &mut App) {
    let now = store.read(cx);
    let asks = now.open_asks();
    let all = needed(&now.snapshot().state, now.groups(), &asks);
    let layout = now.shown_layout();
    let pane = layout.as_ref().map(SplitLayout::focused);
    let ask = attention.read(cx).selected().filter(|_| *now.page() == Page::Attention);
    let shown = all.iter().position(|each| match each {
        Needed::Session(each) => pane == Some(session_tab_key(each.environment_id(), each.id()).as_str()),
        Needed::Ask(each) => ask == Some(&ask_key(each.environment_id, each.info)),
    });
    let next = match shown {
        Some(at) if all.len() > 1 => all.get((at + 1) % all.len()),
        Some(_) => None,
        None => all.first(),
    };
    match next.copied() {
        Some(Needed::Session(session)) => {
            let (environment_id, session_id) = (session.environment_id().to_string(), session.id().to_string());
            store.update(cx, |store, cx| store.open_session(&environment_id, &session_id, cx));
        }
        Some(Needed::Ask(ask)) => {
            let ask = ask_key(ask.environment_id, ask.info);
            attention.update(cx, |page, cx| page.select(ask, cx));
            store.update(cx, |store, cx| store.open(Page::Attention, cx));
        }
        None if shown.is_some() => toast::done("Nothing else needs you", window, cx),
        None => toast::done("Nothing needs you", window, cx),
    }
}
