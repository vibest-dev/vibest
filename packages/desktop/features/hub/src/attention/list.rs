//! The rows of the list: what waits, and what was closed elsewhere and still has words of the person.

use rune::{El, Icon, col, icon, row, text};
use rune_kit::Kit;
use vibest_client::live::now;
use vibest_client::model::{AskSection, asker};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{Session, is_disconnected, relative_time};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::{inline_icon_button, ringed, section_label};
use vibest_ui::style::{
    INLINE_GAP, LIST_ROW_PADDING, LIST_ROW_ROUNDED, SIDEBAR_MENU_BUTTON_HEIGHT, SIZE_ICON, SIZE_TILE_SM, TEXT_SM,
    TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::choice::Place;
use super::{ATTENTION, Known, ROW_GAP, TITLE, agent, asks_form, is_closed, resolve, select_ask, sending, waiting_key};

pub(super) const AGE_WIDTH: f32 = 28.0;

/// What a row of the page Attention and a row in Overview share.
pub(super) struct RowInfo<'a> {
    pub key: AskKey,
    pub summary: String,
    pub asker: Option<&'a Session>,
    pub project_id: Option<String>,
    pub has_form: bool,
    pub is_named: bool,
    pub is_away: bool,
    pub is_closed: bool,
}

pub(super) fn row_info<'a>(app: &'a App, waiting: &'a Waiting<'a, 'a>) -> RowInfo<'a> {
    let state = &app[&STORE].snapshot().state;
    let key = waiting_key(waiting);
    let on = key.0.as_str();
    let is_away = is_disconnected(state, on);
    let is_closed = is_closed(app, &key);
    let (summary, asker, project_id, has_form, is_named) = match waiting {
        Waiting::Item(OpenAsk { ask, group }) => {
            let info = ask.info;
            (
                one_line(info.summary.as_str()),
                asker(group, info, on),
                Some(info.project_id.to_string()),
                asks_form(info),
                false,
            )
        }
        Waiting::Agent { session, .. } => {
            let asked = agent::asked_by_agent(app, session);
            let before = app[&ATTENTION].known.get(&key).and_then(Known::asked);
            let full = before.map_or(asked.line, str::to_owned);
            (
                one_line(&full),
                Some(*session),
                None,
                false,
                asked.names_agent && before.is_none(),
            )
        }
    };
    RowInfo {
        key,
        summary,
        asker,
        project_id,
        has_form,
        is_named,
        is_away,
        is_closed,
    }
}

/// Icon and label for closing an attention item without answering: items with a form dismiss with a cross,
/// items without a form resolve with a check.
pub(super) fn resolve_action(has_form: bool) -> (&'static Icon, &'static str) {
    match has_form {
        true => (&icons::X, "Dismiss"),
        false => (&icons::CHECK, "Resolve"),
    }
}

/// Dismisses or resolves an open attention item. An agent waits until it is answered in its terminal.
pub(super) fn resolve_button(app: &App, info: &RowInfo<'_>, always_visible: bool, k: &Kit) -> Option<El> {
    let project_id = info
        .project_id
        .as_ref()
        .filter(|_| !info.is_away && !info.is_closed && !sending(app, &info.key))?
        .clone();
    let key = info.key.clone();
    let name = format!("resolve-{}", key.1);
    let (glyph, label) = resolve_action(info.has_form);
    Some(motion::at_once(
        inline_icon_button(glyph, label, false)
            .on_press(move |app: &mut App| resolve(app, &key, &project_id, None))
            .build(k)
            .key(name)
            .focus_group_item(false)
            .group_opacity(if always_visible { 1.0 } else { 0.0 }, 1.0),
    ))
}

/// The list that the arrows walk through.
pub(super) fn asks(rows: Vec<El>) -> El {
    col()
        .key("asks")
        .label(TITLE)
        .role("list")
        .focus_group()
        .w_full()
        .children(rows)
}

/// The items of one project under its name.
pub(super) fn section_of(app: &App, section: &AskSection, selected: Option<&AskKey>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let rows = section.asks.iter();
    let rows = rows.map(|ask| list_row(app, ask, selected, k));
    col()
        .key(format!("asks-{}", section.group.key))
        .w_full()
        .gap(ROW_GAP)
        .child(section_label(section.group.label.as_str(), p.muted_foreground))
        .children(rows)
}

pub(super) fn list_row(app: &App, waiting: &Waiting, selected: Option<&AskKey>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let info = row_info(app, waiting);
    let is_on = selected == Some(&info.key);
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
    let sender = info.asker.filter(|_| !info.is_named).map(|session| {
        text(session.session.title.as_str())
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .truncate()
    });
    let status = if info.is_away {
        Some("disconnected")
    } else if info.is_closed {
        Some("closed elsewhere")
    } else {
        None
    };
    let age = relative_time(Some(waiting.at() as i64), now());
    let button = if is_on {
        None
    } else {
        resolve_button(app, &info, false, k)
    };
    let key = info.key;
    let label = if info.summary.is_empty() {
        "Attention".into()
    } else {
        info.summary.clone()
    };
    let row = ringed(
        row()
            .key(format!("ask-{}", key.1))
            .label(label)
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
            .children(sender)
            .children(status.map(|words| text(words).font(TEXT_XS).color(p.muted_foreground)))
            .children(button)
            .child(
                row()
                    .min_w(AGE_WIDTH)
                    .justify_end()
                    .child(text(age).font(TEXT_XS).color(p.muted_foreground)),
            ),
        &p,
    );
    let row = match is_on {
        true => row.fill(p.selected),
        false => row.hover_fill(p.accent),
    };
    row.focusable(true)
        .focus_on_press()
        .focus_selected(is_on)
        .on_press(move |app: &mut App| {
            select_ask(app, Place::Page, key.clone());
        })
}
