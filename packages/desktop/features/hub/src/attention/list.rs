//! The rows of the list: what waits, and what was closed elsewhere and still has words of the person.

use rune::{El, col, row, text};
use rune_kit::Kit;
use vibest_client::live::now;
use vibest_client::model::{AskSection, asker};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::automations::ago;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{Session, environment_place, is_disconnected, relative_time};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::{icon_button, section_label};
use vibest_ui::style::{INLINE_GAP, LIST_ROW_PADDING, RADIUS_MD, SIZE_ICON, SPACING_2, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::{ATTENTION, HEAD_PAD, Known, ROW_GAP, TITLE, agent, asks_form, is_closed, resolve, sending, waiting_key};

const ROW_PAD: f32 = SPACING_2;

/// What a row of the page Attention and a card in Overview share.
pub(super) struct RowInfo<'a> {
    pub key: AskKey,
    pub summary: String,
    pub full_summary: String,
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
    let (summary, full_summary, asker, project_id, has_form, is_named) = match waiting {
        Waiting::Item(OpenAsk { ask, group }) => {
            let info = ask.info;
            let full = info.summary.to_string();
            (
                one_line(&full),
                full,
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
                full,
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
        full_summary,
        asker,
        project_id,
        has_form,
        is_named,
        is_away,
        is_closed,
    }
}

/// Who asked, when, on which machine, and whether it is away or closed elsewhere.
pub(super) fn row_facts(
    app: &App,
    info: &RowInfo<'_>,
    at: f64,
    detailed: bool,
    extra: impl IntoIterator<Item = El>,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let state = &app[&STORE].snapshot().state;
    let on = info.key.0.as_str();
    let fact = |words: &str| text(words).font(TEXT_XS).color(p.muted_foreground);
    let time = if detailed {
        ago(at as i64, now())
    } else {
        relative_time(Some(at as i64), now())
    };
    let machine = environment_place(state, on)
        .label
        .map(|machine| if detailed { format!("on {machine}") } else { machine });
    let sender = info.asker.filter(|_| !info.is_named).map(|session| {
        let label = fact(&session.session.title).truncate();
        if detailed {
            label.max_w_full()
        } else {
            label.shrink().min_w(0.0)
        }
    });
    let facts = row().w_full().gap(INLINE_GAP).center_y();
    let facts = if detailed { facts.flex_wrap() } else { facts };
    facts
        .children(
            info.asker
                .map(|session| tile(row_of(&session.session.harness), SIZE_ICON, None, k)),
        )
        .children(sender)
        .child(fact(&time))
        .children(machine.as_deref().map(fact))
        .children(extra)
        .children(info.is_away.then(|| fact("disconnected")))
        .children(info.is_closed.then(|| fact("closed elsewhere")))
}

/// Dismisses or resolves an open attention item. An agent waits until it is answered in its terminal.
pub(super) fn resolve_button(app: &App, info: &RowInfo<'_>, is_on: bool, k: &Kit) -> Option<El> {
    let project_id = info
        .project_id
        .as_ref()
        .filter(|_| !info.is_away && !info.is_closed && !sending(app, &info.key))?
        .clone();
    let key = info.key.clone();
    let name = format!("resolve-{}", key.1);
    let (glyph, label) = match info.has_form {
        true => (&icons::X, "Dismiss"),
        false => (&icons::CHECK, "Resolve"),
    };
    Some(
        icon_button(glyph, label, false)
            .on_press(move |app: &mut App| resolve(app, &key, &project_id, None))
            .build(k)
            .key(name)
            .focus_group_item(false)
            .group_opacity(if is_on { 1.0 } else { 0.0 }, 1.0),
    )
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
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(HEAD_PAD)
        .child(
            text(info.summary.as_str())
                .font(TEXT_SM)
                .color(tone)
                .max_lines(2)
                .w_full(),
        )
        .child(row_facts(app, &info, waiting.at(), false, [], k));
    let button = resolve_button(app, &info, is_on, k);
    let key = info.key;
    let row = row()
        .key(format!("ask-{}", key.1))
        .label(info.summary)
        .w_full()
        .items_start()
        .gap(INLINE_GAP)
        .px(LIST_ROW_PADDING)
        .py(ROW_PAD)
        .radius(RADIUS_MD)
        .hover_group()
        .transition(motion::fade())
        .child(words)
        .children(button);
    let row = match is_on {
        true => row.fill(p.selected),
        false => row.hover_fill(p.accent),
    };
    row.focusable(true)
        .focus_on_press()
        .focus_selected(is_on)
        .on_press(move |app: &mut App| {
            let page = &mut app[&ATTENTION];
            if let Some(at) = page.at.clone() {
                page.select(at, key.clone());
            }
        })
}
