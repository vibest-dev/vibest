//! Shared question row for the Attention list (side-by-side and flyout) and Overview's landing waiting list.

use rune::{El, col, icon, row, spacer, text};
use rune_kit::Kit;
use vibest_client::live::now;
use vibest_client::model::asker;
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{Session, is_disconnected, relative_time};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::icons;
use vibest_ui::parts::icon_place;
use vibest_ui::style::{
    INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_ROUNDED, RADIUS_SM, SIZE_ICON, SIZE_TILE_SM, SPACING_1, SPACING_1_5,
    SPACING_2, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use super::state::{Known, waiting_key};
use super::{ATTENTION, agent, is_closed};

pub(crate) struct RowInfo<'a> {
    pub key: AskKey,
    pub summary: String,
    pub asker: Option<&'a Session>,
    pub project_id: Option<String>,
    pub is_away: bool,
    pub is_closed: bool,
}

impl RowInfo<'_> {
    pub fn title(&self) -> &str {
        if self.summary.is_empty() {
            "Attention"
        } else {
            &self.summary
        }
    }

    pub fn asker_name(&self) -> Option<&str> {
        self.asker
            .map(|session| session.session.title.as_str())
            .filter(|name| !name.trim().is_empty())
    }

    pub fn status(&self) -> Option<&'static str> {
        if self.is_away {
            Some("disconnected")
        } else if self.is_closed {
            Some("closed elsewhere")
        } else {
            None
        }
    }

    pub fn lead(&self, size: f32, k: &Kit) -> El {
        match self.asker {
            Some(session) => tile(row_of(&session.session.harness), size, None, k),
            None => row()
                .size(size, size)
                .center()
                .child(icon(&icons::ATTENTION, SIZE_ICON.min(size)).color(k.ext::<Palette>().warning)),
        }
    }
}

pub(crate) fn row_info<'a>(app: &'a App, waiting: &'a Waiting<'a, 'a>) -> RowInfo<'a> {
    let state = &app[&STORE].snapshot().state;
    let key = waiting_key(waiting);
    let on = key.0.as_str();
    let is_away = is_disconnected(state, on);
    let is_closed = is_closed(app, &key);
    let (summary, asker, project_id) = match waiting {
        Waiting::Item(OpenAsk { ask, group }) => {
            let info = ask.info;
            (
                one_line(info.summary.as_str()),
                asker(group, info, on),
                Some(info.project_id.to_string()),
            )
        }
        Waiting::Agent { session, .. } => {
            let store = &app[&STORE];
            let asked = agent::asked_by_agent(app, session);
            let is_question = store
                .asked(&session.key())
                .is_some_and(|ask| !ask.questions().is_empty() && ask.plan().is_none());
            let before = app[&ATTENTION].known.get(&key).and_then(Known::asked);
            let full = match (before, asked.head) {
                (Some(line), _) => line.to_owned(),
                _ if is_question => format!("{} asks", session.session.title),
                (_, Some(head)) => head.to_owned(),
                (_, None) => asked.line,
            };
            (one_line(&full), Some(*session), None)
        }
    };
    RowInfo {
        key,
        summary,
        asker,
        project_id,
        is_away,
        is_closed,
    }
}

/// One line of what waits, on Overview: what it is about, its state, "Draft", and its age at the end.
pub(crate) fn waiting_line(app: &App, waiting: &Waiting, on_press: impl Fn(&mut App) + 'static, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let info = row_info(app, waiting);
    let drafted = app[&ATTENTION].is_drafted(&app[&STORE], &info.key);
    let age = relative_time(Some(waiting.at() as i64), now());
    let fact = |words: &str, tone| text(words).font(TEXT_XS).color(tone);
    let status = info.status().map(|status| {
        let tone = if info.is_closed { p.blocked } else { p.muted_foreground };
        fact(status, tone)
    });
    row()
        .key(format!("ask-{}", info.key.1))
        .role("button")
        .label(info.title())
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(SPACING_1)
        .gap(INLINE_GAP)
        .radius(RADIUS_SM)
        .center_y()
        .focusable(true)
        .hover(p.accent)
        .child(icon_place(info.lead(SIZE_TILE_SM, k)))
        .child(
            text(info.title())
                .font(TEXT_SM)
                .color(p.foreground)
                .grow(1.0)
                .truncate(),
        )
        .children(status)
        .children(drafted.then(|| fact("Draft", p.foreground)))
        .child(fact(&age, p.muted_foreground))
        .on_press(on_press)
}

/// One row of the waiting list: agent tile, two-line summary, agent name + age + optional status, and "Draft".
pub(crate) fn question_row(
    app: &App,
    waiting: &Waiting,
    is_selected: bool,
    on_press: impl Fn(&mut App) + 'static,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let info = row_info(app, waiting);
    let drafted = app[&ATTENTION].is_drafted(&app[&STORE], &info.key);
    let age = relative_time(Some(waiting.at() as i64), now());
    let sub = row()
        .w_full()
        .gap(SPACING_1_5)
        .center_y()
        .children(info.asker_name().map(|name| {
            text(name)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
                .shrink()
                .min_w(0.0)
        }))
        .child(text(age).font(TEXT_XS).color(p.muted_foreground))
        .children(info.status().map(|status| {
            text(status)
                .font(TEXT_XS)
                .color(if info.is_closed { p.blocked } else { p.muted_foreground })
        }))
        .children(drafted.then(spacer))
        .children(drafted.then(|| text("Draft").font(TEXT_XS).color(p.foreground)));
    let body = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(
            text(info.title())
                .font(TEXT_SM)
                .color(p.foreground)
                .wrap_anywhere()
                .max_lines(2)
                .w_full(),
        )
        .child(sub);
    let card = row()
        .key(format!("ask-{}", info.key.1))
        .role("button")
        .label(info.title())
        .w_full()
        .px(SPACING_2)
        .py(SPACING_1_5)
        .gap(SPACING_2)
        .radius(LIST_ROW_ROUNDED)
        .items_start()
        .focusable(true)
        .focus_selected(is_selected)
        .a11y_selected(is_selected)
        .child(info.lead(SIZE_TILE_SM, k))
        .child(body)
        .on_press(on_press);
    match is_selected {
        true => card.fill(p.selected),
        false => card.hover_fill(p.accent),
    }
}
