//! The rows of the list: what waits, and what was closed elsewhere and still has words of the person.

use rune::{El, col, row, text};
use rune_kit::Kit;
use vibest_client::live::now;
use vibest_client::model::{AskSection, asker};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{environment_place, is_disconnected, relative_time};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::{icon_button, section_label};
use vibest_ui::style::{INLINE_GAP, LIST_ROW_PADDING, RADIUS_MD, SIZE_ICON, SPACING_2, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::{ATTENTION, HEAD_PAD, Known, ROW_GAP, TITLE, agent, is_closed, resolve, sending, waiting_key};

const ROW_PAD: f32 = SPACING_2;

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
    let state = &app[&STORE].snapshot().state;
    let key = waiting_key(waiting);
    let is_on = selected == Some(&key);
    let on = key.0.as_str();
    let is_away = is_disconnected(state, on);
    let is_closed = is_closed(app, &key);
    let tone = if is_away || is_closed {
        p.muted_foreground
    } else {
        p.foreground
    };
    let fact = |words: &str| text(words).font(TEXT_XS).color(p.muted_foreground);
    let (summary, asker, project_id, is_named) = match waiting {
        Waiting::Item(OpenAsk { ask, group }) => {
            let info = ask.info;
            (
                one_line(&info.summary),
                asker(group, info, on),
                Some(info.project_id.to_string()),
                false,
            )
        }
        Waiting::Agent { session, .. } => {
            let asked = agent::asked_by_agent(app, session);
            let before = app[&ATTENTION].known.get(&key).and_then(Known::asked);
            let line = one_line(before.unwrap_or(&asked.line));
            (line, Some(*session), None, asked.names_agent && before.is_none())
        }
    };
    let facts = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .children(asker.map(|session| tile(row_of(&session.session.harness), SIZE_ICON, None, k)))
        .children(
            asker
                .filter(|_| !is_named)
                .map(|session| fact(&session.session.title).truncate().shrink().min_w(0.0)),
        )
        .child(fact(&relative_time(Some(waiting.at() as i64), now())))
        .children(environment_place(state, on).label.map(|machine| fact(&machine)))
        .children(is_away.then(|| fact("disconnected")))
        .children(is_closed.then(|| fact("closed elsewhere")));
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(HEAD_PAD)
        .child(text(summary.as_str()).font(TEXT_SM).color(tone).max_lines(2).w_full())
        .child(facts);
    // An agent waits until it is answered in its terminal: only an item can be resolved.
    let resolves = project_id.filter(|_| !is_away && !is_closed && !sending(app, &key));
    let button = resolves.map(|project_id| {
        let key = key.clone();
        let name = format!("resolve-{}", key.1);
        icon_button(&icons::CHECK, "Resolve", false)
            .on_press(move |app: &mut App| resolve(app, &key, &project_id, None))
            .build(k)
            .key(name)
            .focus_group_item(false)
            .group_opacity(if is_on { 1.0 } else { 0.0 }, 1.0)
    });
    let row = row()
        .key(format!("ask-{}", key.1))
        .label(summary)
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
