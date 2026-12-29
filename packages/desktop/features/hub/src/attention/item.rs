//! The shared content of an open attention item and its answer bar, used by both the page Attention and Overview.

use std::borrow::Cow;

use rune::{Cx, El, col, el, row, text};
use rune_kit::{Button, ControlSize, Kit};
use vibest_api::types::IssueInfo;
use vibest_client::live::now;
use vibest_client::model::asker;
use vibest_client::prose_files::scope_hub;
use vibest_client::store::{Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::attention::attention_target;
use vibest_state::automations::ago;
use vibest_state::focus::OpenAsk;
use vibest_state::model::{HERE_WITHIN, Session, environment_place};
use vibest_state::panel_tabs::IssueRef;
use vibest_ui::apps::{row_of, tile};
use vibest_ui::lines;
use vibest_ui::parts::pill;
use vibest_ui::prose::readable;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_ICON_XS_ROUNDED, BUTTON_SM_HEIGHT, COMPOSER_HEIGHT, COMPOSER_PADDING, COMPOSER_ROUNDED, EDGE,
    INLINE_GAP, INPUT_PADDING, PANEL_CARD_PADDING, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use super::choice::key_of;
use super::{ANSWER_FIELD, ATTENTION, TEXT_WIDTH, TEXT_X, asks_form, is_away, why_away};
use crate::{TILE, form, part, prose_in};

/// Measures the available Markdown text width and visible pane height for an Attention item or waiting agent, whether
/// drawn in the Attention detail column or inline inside an Overview card.
pub(super) fn pane_size(cx: &Cx<App>, id: &str, inline: bool) -> (f32, f32) {
    if inline {
        let overview = cx.layout_size("overview");
        let width = cx
            .layout_size(&format!("attention-open-body-{id}"))
            .map(|[w, _]| w - 2.0 * PANEL_CARD_PADDING)
            .or_else(|| overview.map(|[w, _]| w - 2.0 * EDGE - 2.0 * PANEL_CARD_PADDING))
            .unwrap_or(TEXT_WIDTH);
        let height = overview.map_or(640.0, |[_, h]| h);
        (width, height)
    } else {
        let [w, h] = cx
            .layout_size("attention-detail-column")
            .unwrap_or([TEXT_WIDTH + 2.0 * TEXT_X, 640.0]);
        ((w - 2.0 * TEXT_X).min(TEXT_WIDTH), h)
    }
}

pub(super) fn answer_key(id: &str) -> String {
    format!("attention-answer-{id}")
}

/// The shared content of an open attention item, for both the page Attention and an unfolded card in Overview.
pub(super) struct ItemParts {
    pub open: Option<El>,
    pub words: Vec<El>,
    pub answer: Option<El>,
}

pub(super) fn item_parts(app: &App, cx: &Cx<App>, ask: &OpenAsk, is_kept: bool, inline: bool, k: &Kit) -> ItemParts {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let id = info.attention_id.as_str();
    let away = why_away(store, ask);
    let asker = asker(ask.group, info, on);
    let has_form = is_kept || app[&ATTENTION].has_form(store, ask);
    let task = asker.and_then(|session| session.session.task.as_deref());
    let task = task.filter(|task| !has_form && !task.trim().is_empty());
    let task = task.map(|task| {
        let scope = scope_hub(store, on, info.project_id.as_str(), asker);
        let task = prose_in(
            app,
            &format!("attention-task-{id}"),
            task,
            scope,
            pane_size(cx, id, inline),
            k,
        );
        part("Working on", task, &p)
    });
    let form = is_kept || asks_form(info);
    let (key, project_id) = (key_of(ask), info.project_id.as_str());
    let form = form.then(|| form::view(app, cx, &key, project_id, is_kept, away.as_deref(), inline, k));
    let (words, answer, open) = match form.flatten() {
        Some((words, answer)) => (Some(words), answer, open_session_el(store, ask, inline, k)),
        None => (None, Some(without_form(app, ask, inline, k)), None),
    };
    ItemParts {
        open,
        words: [task, words].into_iter().flatten().collect(),
        answer,
    }
}

/// The issue number as a quiet link in the metadata line; a click opens its page and hovering shows its title.
pub(super) fn issue_link(ask: &OpenAsk, issue: &IssueInfo, p: &Palette) -> El {
    let (project, at) = (ask.group.key.clone(), IssueRef::of(ask.ask.environment_id, issue));
    let number = format!("I-{}", issue.number);
    let title = format!("{number} {}", issue.title);
    row()
        .key(format!("attention-issue-{}", ask.ask.info.attention_id.as_str()))
        .label(number.as_str())
        .help(title)
        .center_y()
        .hover_group()
        .child(
            text(number)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .group_color(p.foreground),
        )
        .focusable(true)
        .on_press(move |app: &mut App| {
            if app[&STORE].group().is_none_or(|group| group.key != project) {
                app[&STORE].open(Page::Project(project.clone()));
            }
            app[&STORE].show_issue(&at);
        })
}

/// The session that asks, when, on which machine, and optionally its issue number.
pub(super) fn asked_by(
    app: &App,
    asker: Option<&Session>,
    on: &str,
    at: f64,
    is_named: bool,
    issue: Option<El>,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let fact = |words: String| text(words).font(TEXT_XS).color(p.muted_foreground);
    let place = environment_place(&app[&STORE].snapshot().state, on);
    let machine = place.label.unwrap_or_else(|| HERE_WITHIN.into());
    let title = |session: &Session| fact(session.session.title.to_string()).truncate().max_w_full();
    row()
        .w_full()
        .flex_wrap()
        .gap(INLINE_GAP)
        .center_y()
        .children(asker.map(|session| tile(row_of(&session.session.harness), TILE, None, k)))
        .children(asker.filter(|_| !is_named).map(title))
        .child(fact(ago(at as i64, now())))
        .child(fact(format!("on {machine}")))
        .children(issue)
}

fn target_session<'a>(store: &'a Store, ask: &'a OpenAsk) -> Option<&'a Session> {
    if is_away(store, ask) {
        return None;
    }
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    match info.session_id {
        Some(_) => asker(ask.group, info, on),
        None => attention_target(ask.group, on, info.project_id.as_str(), None).session,
    }
}

/// Leads to the session that asks, or to the project's own when none does, while its machine can be reached.
fn to_session(store: &Store, ask: &OpenAsk) -> Option<Button> {
    target_session(store, ask).and_then(|session| open_button(store, session))
}

fn open_session_el(store: &Store, ask: &OpenAsk, inline: bool, k: &Kit) -> Option<El> {
    let key = format!("attention-open-{}", ask.ask.info.attention_id.as_str());
    match inline {
        false => to_session(store, ask).map(|open| open.build(k).key(key)),
        true => target_session(store, ask).and_then(|session| open_link(store, session, key, &k.ext::<Palette>())),
    }
}

/// None where the conversation of the session already stands beside what is shown, in its project's Overview.
pub(super) fn open_button(store: &Store, session: &Session) -> Option<Button> {
    if *store.page() != Page::Attention && store.shown_key() == Some(session.key()) {
        return None;
    }
    let (on, session) = (session.environment_id().to_owned(), session.id().to_owned());
    let open = move |app: &mut App| app[&STORE].open_session(&on, &session);
    Some(pill("Open session", false).on_press(open))
}

/// Quiet inline link to open the session, placed in the card's metadata line when unfolded in Overview.
pub(super) fn open_link(store: &Store, session: &Session, key: String, p: &Palette) -> Option<El> {
    if *store.page() != Page::Attention && store.shown_key() == Some(session.key()) {
        return None;
    }
    let (on, session) = (session.environment_id().to_owned(), session.id().to_owned());
    Some(
        row()
            .key(key)
            .label("Open session")
            .center_y()
            .hover_group()
            .child(
                text("Open session")
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .group_color(p.foreground),
            )
            .focusable(true)
            .on_press(move |app: &mut App| app[&STORE].open_session(&on, &session)),
    )
}

/// What to do with an item that has no form to answer.
fn without_form(app: &App, ask: &OpenAsk, inline: bool, k: &Kit) -> El {
    let info = ask.ask.info;
    let words = why_away(&app[&STORE], ask).unwrap_or_else(|| match info.session_id {
        Some(_) if info.ui.is_some() => "This form cannot be shown here. Open the session to answer.".into(),
        Some(_) => "No form for this one. Answer in the session, in your own words.".into(),
        None => "No session asked this, so there is no one to answer. Resolve it when it is done.".into(),
    });
    let words = text(words)
        .font(TEXT_SM)
        .color(k.ext::<Palette>().muted_foreground)
        .wrap()
        .w_full();
    let words = match inline {
        true => words,
        false => words.px(INPUT_PADDING).py(INPUT_PADDING),
    };
    let open = to_session(&app[&STORE], ask).map(|open| {
        let key = format!("attention-answer-open-{}", info.attention_id.as_str());
        let open = match inline {
            true => open,
            false => open.control_size(ControlSize::Large),
        };
        open.build(k).key(key)
    });
    answer_bar(Some(words), open.into_iter().collect(), false, None, inline, k)
}

/// The field of an answer, with what is written in it.
pub(crate) struct Typed<'a> {
    pub cx: &'a Cx<App>,
    pub id: &'a str,
    pub words: Cow<'a, str>,
}

/// The answer bar: floats over the end of the text on the page Attention, or sits flat at the end of an unfolded card in
/// Overview without nesting a second card when there is no text field.
pub(crate) fn answer_bar(
    first: Option<El>,
    buttons: Vec<El>,
    is_wrong: bool,
    typed: Option<Typed>,
    inline: bool,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    if inline && typed.is_none() {
        let buttons_row = (!buttons.is_empty()).then(|| {
            readable(
                row()
                    .flex_wrap()
                    .max_w_full()
                    .justify_end()
                    .center_y()
                    .gap(INLINE_GAP)
                    .children(buttons),
            )
            .key("buttons")
        });
        return match (first, buttons_row) {
            (None, Some(buttons)) => buttons.w_full(),
            (Some(first), None) => readable(col().w_full().child(first)),
            (Some(first), Some(buttons)) => row()
                .w_full()
                .flex_wrap()
                .center_y()
                .justify_between()
                .gap(INLINE_GAP)
                .child(readable(
                    el().grow(1.0).flex_basis(ANSWER_FIELD).min_w(0.0).child(first),
                ))
                .child(buttons),
            (None, None) => el(),
        };
    }
    let frame = typed.as_ref().map(|typed| format!("attention-frame-{}", typed.id));
    let is_tall = typed.zip(frame.as_deref()).is_some_and(|(typed, frame)| {
        let between = typed.cx.layout_size(frame).and_then(|[wide, _]| {
            let [buttons, _] = typed.cx.layout_size_in(frame, "buttons")?;
            Some(wide - 2.0 * BORDER_LINE - COMPOSER_PADDING - INLINE_GAP - buttons - 2.0 * INPUT_PADDING)
        });
        lines::wraps(&typed.words, between, TEXT_SM)
    });
    let first = first.map(|first| {
        let first = readable(el().grow(1.0).min_w(0.0).child(first));
        match is_tall {
            // As wide as this ever is, so that it has a line to itself.
            true => first.flex_basis(TEXT_WIDTH + 2.0 * INPUT_PADDING),
            false => first.flex_basis(ANSWER_FIELD),
        }
    });
    let buttons = row()
        .flex_wrap()
        .max_w_full()
        .justify_end()
        .center_y()
        .gap(INLINE_GAP)
        .py((COMPOSER_HEIGHT - BUTTON_SM_HEIGHT) / 2.0)
        // Words that stand alone where the buttons were are level with the field too.
        .min_h(COMPOSER_HEIGHT)
        .children(buttons.into_iter().map(|button| button.radius(BUTTON_ICON_XS_ROUNDED)))
        .key("buttons");
    let buttons = if inline { buttons.pl(COMPOSER_PADDING) } else { buttons };
    // Why nothing can be sent stands among them.
    let buttons = readable(buttons);
    let (border, fill) = match (is_wrong, inline) {
        (true, _) => (p.destructive_foreground, if inline { p.background } else { p.raised }),
        (false, true) => (p.input, p.background),
        (false, false) => (p.border, p.raised),
    };
    // The field of the answer is a composer: its text brings the inset on the left.
    let answer = row()
        .w_full()
        .flex_wrap()
        .items_end()
        .justify_end()
        .gaps(0.0, INLINE_GAP)
        .pr(COMPOSER_PADDING)
        .radius(COMPOSER_ROUNDED)
        .border(BORDER_LINE, border)
        .fill(fill)
        .children(first)
        .child(buttons);
    let answer = match frame {
        Some(frame) => answer.key(frame),
        None => answer,
    };
    if inline {
        answer
    } else {
        k.elevate(answer, &k.elevation.floating)
    }
}
