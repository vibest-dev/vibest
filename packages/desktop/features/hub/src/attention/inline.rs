//! What waits for the person inside a project's Overview: one compact row per open item or waiting agent. Clicking a row
//! opens the question in its own pane below the panel; a second click puts it away without moving the list.

use rune::{Cx, El, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::focus::Waiting;
use vibest_state::model::relative_time;
use vibest_state::watch::{List, unread_lines_of};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::{ringed, section_label};
use vibest_ui::style::{
    EDGE, INLINE_GAP, LIST_ROW_PADDING, LIST_ROW_ROUNDED, SIDEBAR_MENU_BUTTON_HEIGHT, SIZE_ICON, SIZE_TILE_SM,
    SPACING_0_5, SPACING_1, SPACING_2, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::choice::{Place, waiting_key};
use super::list::{AGE_WIDTH, resolve_button, row_info};
use super::{ATTENTION, toggle_overview_ask};
use crate::unread;

/// The "N waiting for you" section of Overview; None when nothing waits and every machine answered.
pub fn view(app: &App, cx: &Cx<App>) -> Option<El> {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let group = store.group()?;
    let place = Place::Overview(group.key.clone());
    let (listed, shown) = app[&ATTENTION].listed(&place, store, false);
    let selected = shown.as_ref().map(waiting_key);
    let state = &store.snapshot().state;
    let is_of = |id: &str| group.members.iter().any(|member| member.place.environment_id == id);
    let lines = unread_lines_of(state, &List::Attention, is_of);
    if listed.is_empty() && lines.is_empty() {
        return None;
    }
    let count = store.attention_in(&group.key);
    let heading = (!listed.is_empty()).then(|| {
        let title = match count {
            0 => "Waiting for you".into(),
            n => format!("{n} waiting for you"),
        };
        section_label(&title, p.blocked)
    });
    let errors = unread(lines, &p).into_iter().map(|line| line.px(LIST_ROW_PADDING));
    let rows = listed.iter().map(|waiting| {
        let is_open = selected.as_ref() == Some(&waiting_key(waiting));
        wait_row(app, waiting, is_open, &k)
    });
    Some(
        col()
            .key("overview-needs-you")
            .w_full()
            .gap(SPACING_0_5)
            .on_mount(|app: &mut App, tx: &mut Tx| {
                if app[&ATTENTION].take_section_scroll() {
                    scroll_section(tx);
                }
            })
            .children(heading)
            .children(errors)
            .children(rows),
    )
}

fn wait_row(app: &App, waiting: &Waiting, is_open: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let info = row_info(app, waiting);
    let key = info.key.clone();
    let id = key.1.clone();
    let tone = if info.is_away || info.is_closed {
        p.muted_foreground
    } else {
        p.foreground
    };
    let lead = match info.asker {
        Some(session) => tile(row_of(&session.session.harness), SIZE_TILE_SM, None, k),
        None => row()
            .w(SIZE_TILE_SM)
            .center()
            .child(icon(&icons::ATTENTION, SIZE_ICON).color(p.warning)),
    };
    let label = if info.summary.is_empty() {
        "Attention".into()
    } else {
        info.summary.clone()
    };
    let age = relative_time(Some(waiting.at() as i64), now());
    let status = if info.is_away {
        Some("disconnected")
    } else if info.is_closed {
        Some("closed elsewhere")
    } else {
        None
    };
    let resolve = if is_open {
        None
    } else {
        resolve_button(app, &info, false, k)
    };
    let project = waiting.group().key.clone();
    let toggle_key = key.clone();
    let line = ringed(
        row()
            .key(format!("ask-{id}"))
            .label(label)
            .focusable(true)
            .focus_selected(is_open)
            .w_full()
            .h(SIDEBAR_MENU_BUTTON_HEIGHT)
            .px(LIST_ROW_PADDING)
            .gap(INLINE_GAP)
            .center_y()
            .radius(LIST_ROW_ROUNDED)
            .hover_group()
            .transition(motion::fade())
            .child(lead)
            .child(
                text(info.summary.as_str())
                    .font(TEXT_SM)
                    .color(tone)
                    .truncate()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0),
            )
            .children(status.map(|words| text(words).font(TEXT_XS).color(p.muted_foreground)))
            .children(resolve)
            .child(
                row()
                    .min_w(AGE_WIDTH)
                    .justify_end()
                    .child(text(age).font(TEXT_XS).color(p.muted_foreground)),
            )
            .on_press(move |app: &mut App| {
                toggle_overview_ask(app, project.clone(), toggle_key.clone());
            }),
        &p,
    );
    let line = match is_open {
        true => line.fill(p.selected),
        false => line.hover_fill(p.accent),
    };
    let recovery = match waiting {
        Waiting::Agent { session, .. } if !is_open => {
            vibest_ui::recovery::recovery(session, app[&STORE].at_reset(session), k).map(|rec| {
                col()
                    .w_full()
                    .px(LIST_ROW_PADDING)
                    .pt(SPACING_1)
                    .pb(SPACING_2)
                    .child(rec)
            })
        }
        _ => None,
    };
    col()
        .key(format!("overview-ask-{id}"))
        .w_full()
        .child(line)
        .children(recovery)
}

pub(super) fn scroll_section(tx: &mut Tx) {
    tx.scroll_key_to("overview-needs-you", EDGE);
}
