//! The commands of the agent's program: a list over the field while the name of one is typed, and what came of one.

use rune::{Cx, El, Key, KeyEvent, ScrollSpec, Tx, col, text};
use rune_kit::list_nav::{NavAction, NavPolicy, page_size};
use rune_kit::{Kit, KitCx as _, PopupItem, PopupList};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_ui::look::for_list;
use vibest_ui::parts::card;
use vibest_ui::style::{BODY, INLINE_GAP, MENU_ROW};
use vibest_ui::theme::Palette;

use crate::field::{DRAFTS, choose, frame};

const LIST: &str = "chat-commands";
/// The most of the list, and of what came of a command, that shows at once.
const HEIGHT: f32 = 240.0;

/// The names and descriptions in the list of a pane; nothing when it is not open.
fn listed(app: &App, pane: &str) -> Vec<(String, String)> {
    let draft = app[&DRAFTS].by_pane.get(pane);
    let Some(draft) = draft.filter(|draft| draft.edit.focused && !draft.is_shut) else {
        return vec![];
    };
    let commands = app[&STORE].commands(pane, &draft.edit.text).into_iter();
    commands
        .map(|each| (each.name.clone(), each.description.clone()))
        .collect()
}

pub fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    for (pane, draft) in &app[&DRAFTS].by_pane {
        let rows = listed(app, pane);
        let Some([width, _]) = cx.layout_size(&frame(pane)).filter(|_| !rows.is_empty()) else {
            continue;
        };
        let at = draft.at.min(rows.len() - 1);
        let items = rows
            .into_iter()
            .map(|(name, about)| PopupItem::new(&name, format!("/{name}")).description(about));
        let [marked, chosen] = [pane.clone(), pane.clone()];
        PopupList::new(LIST, frame(pane))
            .label("Commands")
            .offset(INLINE_GAP)
            .width(width)
            .max_height(HEIGHT)
            .items(items)
            .active(Some(at))
            .on_active(move |app: &mut App, at: usize| app[&DRAFTS].of(&marked).at = at)
            .on_choose(move |app: &mut App, name: &str, tx: &mut Tx| fill(app, &chosen, name, tx))
            .build(&for_list(&cx.kit()), over);
        // The kit makes a button of the surface, so that a click beside a row does nothing: here it is what holds the rows.
        if let Some(list) = over.pop() {
            over.push(list.role("group").label("Commands"));
        }
    }
}

/// What the keys do in the list, while the person types in the field.
pub fn hear(app: &mut App, pane: &str, event: &KeyEvent, tx: &mut Tx) -> bool {
    let rows = listed(app, pane);
    let draft = app[&DRAFTS].of(pane);
    let Some((name, _)) = rows.get(draft.at.min(rows.len().saturating_sub(1))) else {
        return false;
    };
    match NavPolicy::search_list(false).decode(event, page_size(HEIGHT, MENU_ROW)) {
        Some(NavAction::Move { step, .. }) => {
            if let Some(at) = step.target(Some(draft.at), rows.len(), true) {
                draft.at = at;
            }
        }
        Some(NavAction::Escape) => draft.is_shut = true,
        // A name that is there whole goes out as any message does.
        Some(NavAction::Activate) if draft.edit.text.strip_prefix('/') == Some(&**name) => return false,
        Some(NavAction::Activate) => fill(app, pane, name, tx),
        _ if event.key == Key::Tab => fill(app, pane, name, tx),
        _ => return false,
    }
    true
}

/// Writes a command into the field, where words can follow it.
fn fill(app: &mut App, pane: &str, name: &str, tx: &mut Tx) {
    app[&DRAFTS].of(pane).write(format!("/{name} "));
    choose(pane, tx);
}

/// What came of the commands that were given since the last message.
pub fn said(app: &App, pane: &str, k: &Kit, p: &Palette) -> Option<El> {
    let said = app[&STORE].said(pane);
    if said.is_empty() {
        return None;
    }
    let lines = said
        .into_iter()
        .map(|line| text(line).font(BODY).color(p.muted).wrap().w_full());
    let lines = col()
        .key(format!("chat-said-{pane}"))
        .label("What came of it")
        .role("group")
        .w_full()
        .max_h(HEIGHT)
        .scroll(ScrollSpec::default())
        .children(lines);
    Some(card(p).key("said").w_full().child(k.scroll_bar(lines)))
}
