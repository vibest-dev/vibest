//! The shared content of an open attention item and its answer bar, used by both the page Attention and an unfolded
//! question in Overview.

use std::borrow::Cow;

use rune::{Cx, El, col, el, row, text};
use rune_kit::{Button, Kit};
use vibest_api::types::IssueInfo;
use vibest_client::model::asker;
use vibest_client::prose_files::scope_hub;
use vibest_client::store::{Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::attention::attention_target;
use vibest_state::focus::OpenAsk;
use vibest_state::model::{HERE_WITHIN, Session, environment_place};
use vibest_ui::parts::pill;
use vibest_ui::prose::readable;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_ICON_XS_SIZE, BUTTON_SM_HEIGHT, COMPOSER_HEIGHT, COMPOSER_PADDING, COMPOSER_ROUNDED,
    INLINE_GAP, INPUT_PADDING, RADIUS_SM, SPACING_1, SPACING_3, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{hover, lines};

use super::choice::key_of;
use super::{ANSWER_FIELD, ATTENTION, TEXT_WIDTH, asks_form, is_away, why_away};
use crate::{form, part, prose_in};

/// Measures the available Markdown text width and visible height inside an unfolded question.
pub(super) fn pane_size(cx: &Cx<App>, id: &str) -> (f32, f32) {
    let width = cx
        .layout_size(&format!("question-words-box-{id}"))
        .or_else(|| cx.layout_size("asks").map(|[w, h]| [w - 2.0 * SPACING_3, h]))
        .or_else(|| cx.layout_size("overview").map(|[w, h]| [w - 2.0 * SPACING_3, h]))
        .map_or(TEXT_WIDTH, |[w, _]| w.min(TEXT_WIDTH));
    let height = cx
        .layout_size("attention-list")
        .or_else(|| cx.layout_size("overview"))
        .map_or(400.0, |[_, h]| h);
    (width, height)
}

pub(super) fn answer_key(id: &str) -> String {
    format!("attention-answer-{id}")
}

/// The shared content of an open attention item.
pub(super) struct ItemParts {
    pub has_form_view: bool,
    pub words: Option<El>,
    pub words_cut: bool,
    pub controls: Vec<El>,
    pub answer: Option<El>,
}

#[allow(clippy::too_many_arguments)]
pub(super) fn item_parts(
    app: &App,
    cx: &Cx<App>,
    ask: &OpenAsk,
    is_kept: bool,
    expanded: bool,
    words_width: f32,
    k: &Kit,
) -> ItemParts {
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
        let task = prose_in(app, &format!("attention-task-{id}"), task, scope, pane_size(cx, id), k);
        part("Working on", task, &p)
    });
    let form = is_kept || asks_form(info);
    let (key, project_id) = (key_of(ask), info.project_id.as_str());
    let form = form
        .then(|| {
            form::view(
                app,
                cx,
                &key,
                project_id,
                is_kept,
                away.as_deref(),
                expanded,
                words_width,
                k,
            )
        })
        .flatten();
    match form {
        Some(form) => {
            let words = match (task, form.words) {
                (Some(task), Some(words)) => Some(col().w_full().gap(INLINE_GAP).child(task).child(words)),
                (Some(task), None) => Some(task),
                (None, words) => words,
            };
            ItemParts {
                has_form_view: true,
                words,
                words_cut: form.words_cut,
                controls: form.controls,
                answer: form.answer,
            }
        }
        None => ItemParts {
            has_form_view: false,
            words: task,
            words_cut: false,
            controls: vec![],
            answer: Some(without_form(app, ask, k)),
        },
    }
}

/// The issue number as a quiet link in the metadata line; hovering opens a quick-look card and clicking opens the issue.
pub(super) fn issue_link(
    ask: &OpenAsk,
    issue: &IssueInfo,
    is_active: bool,
    on_press: impl Fn(&mut App) + 'static,
    p: &Palette,
) -> El {
    let number = format!("I-{}", issue.number);
    let title = format!("{number} {}", issue.title);
    let id = ask.ask.info.attention_id.as_str();
    let mut link = row()
        .key(format!("attention-issue-{id}"))
        .label(number.as_str())
        .px(SPACING_1)
        .radius(RADIUS_SM)
        .center_y()
        .hover_group()
        .child(
            text(number)
                .font(TEXT_XS)
                .color(if is_active { p.foreground } else { p.muted_foreground })
                .group_color(p.foreground),
        )
        .focusable(true)
        .on_press(on_press);
    if is_active {
        link = link.help(title).fill(p.selected);
    } else {
        link = hover::trigger(link, format!("issue-look-{id}"), 0.4, 0.3);
    }
    link
}

/// The session that asks, on which machine, its optional issue link, and the dismiss/resolve action for open items.
/// The unfolded row header above already shows the agent's tile and relative age.
#[allow(clippy::too_many_arguments)]
pub(super) fn asked_by(
    app: &App,
    asker: Option<&Session>,
    open_key: Option<String>,
    on: &str,
    is_named: bool,
    issue: Option<El>,
    resolve_btn: Option<El>,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let fact = |words: String| text(words).font(TEXT_XS).color(p.muted_foreground);
    let place = environment_place(&store.snapshot().state, on);
    let machine = place.label.unwrap_or_else(|| HERE_WITHIN.into());
    let who = asker.filter(|_| !is_named).map(|session| {
        let can_open = open_key.is_some() && can_open_session(store, session);
        if can_open && let Some(key) = open_key.clone() {
            let (env, sid) = (session.environment_id().to_owned(), session.id().to_owned());
            let title = session.session.title.to_string();
            let accessible = if title.trim().is_empty() {
                "Open session"
            } else {
                title.as_str()
            };
            row()
                .key(key)
                .label(accessible)
                .help("Open session")
                .center_y()
                .hover_group()
                .child(
                    text(title)
                        .font(TEXT_XS_MEDIUM)
                        .color(p.foreground)
                        .truncate()
                        .max_w_full(),
                )
                .focusable(true)
                .on_press(move |app: &mut App| app[&STORE].open_session(&env, &sid))
        } else {
            fact(session.session.title.to_string()).truncate().max_w_full()
        }
    });
    // When the headline already names the agent (e.g. a permission), still offer a quiet Open session link if needed.
    let fallback_open = open_key
        .filter(|_| who.is_none())
        .and_then(|key| asker.and_then(|session| open_link(store, session, key, &p)));
    let left = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .min_h(if resolve_btn.is_some() {
            BUTTON_ICON_XS_SIZE
        } else {
            0.0
        })
        .flex_wrap()
        .gap(INLINE_GAP)
        .center_y()
        .children(who)
        .children(fallback_open)
        .child(fact(format!("on {machine}")))
        .children(issue);
    row()
        .w_full()
        .items_start()
        .gap(INLINE_GAP)
        .child(left)
        .children(resolve_btn)
}

pub(super) fn target_session<'a>(store: &'a Store, ask: &'a OpenAsk) -> Option<&'a Session> {
    if is_away(store, ask) {
        return None;
    }
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    match info.session_id {
        Some(_) => asker(ask.group, info, on),
        None => attention_target(ask.group, on, info.project_id.as_str(), None).session,
    }
}

fn can_open_session(store: &Store, session: &Session) -> bool {
    *store.page() == Page::Attention || store.shown_key() != Some(session.key())
}

/// Leads to the session that asks, or to the project's own when none does, while its machine can be reached.
fn to_session(store: &Store, ask: &OpenAsk) -> Option<Button> {
    target_session(store, ask).and_then(|session| open_button(store, session))
}

/// None where the conversation of the session already stands beside what is shown, in its project's Overview.
pub(super) fn open_button(store: &Store, session: &Session) -> Option<Button> {
    if !can_open_session(store, session) {
        return None;
    }
    let (on, session) = (session.environment_id().to_owned(), session.id().to_owned());
    let open = move |app: &mut App| app[&STORE].open_session(&on, &session);
    Some(pill("Open session", false).on_press(open))
}

/// Quiet link to open the session in the metadata line.
pub(super) fn open_link(store: &Store, session: &Session, key: String, p: &Palette) -> Option<El> {
    if !can_open_session(store, session) {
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

/// What to do with an item that has no form to answer: one line saying why, with "Open session" as the only button.
fn without_form(app: &App, ask: &OpenAsk, k: &Kit) -> El {
    let info = ask.ask.info;
    let words = why_away(&app[&STORE], ask).unwrap_or_else(|| match info.session_id {
        Some(_) if info.ui.is_some() => "This form cannot be shown here. Open the session to answer.".into(),
        Some(_) => "No form for this one. Answer in the session, in your own words.".into(),
        None => "No agent asked this, so there is no one to answer. Resolve it when it is done.".into(),
    });
    let words = text(words)
        .font(TEXT_SM)
        .color(k.ext::<Palette>().muted_foreground)
        .wrap()
        .w_full();
    let open = to_session(&app[&STORE], ask).map(|open| {
        let key = format!("attention-answer-open-{}", info.attention_id.as_str());
        open.build(k).key(key)
    });
    answer_bar(Some(words), open.into_iter().collect(), false, None, k)
}

/// The field of an answer, with what is written in it.
pub(crate) struct Typed<'a> {
    pub cx: &'a Cx<App>,
    pub id: &'a str,
    pub words: Cow<'a, str>,
}

/// The answer bar of an open question: its field (when there is one) and its buttons.
pub(crate) fn answer_bar(first: Option<El>, buttons: Vec<El>, is_wrong: bool, typed: Option<Typed>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    if typed.is_none() {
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
        .pl(COMPOSER_PADDING)
        .py((COMPOSER_HEIGHT - BUTTON_SM_HEIGHT) / 2.0)
        // Words that stand alone where the buttons were are level with the field too.
        .min_h(COMPOSER_HEIGHT)
        .children(buttons)
        .key("buttons");
    // Why nothing can be sent stands among them.
    let buttons = readable(buttons);
    let border = if is_wrong { p.destructive_foreground } else { p.input };
    let answer = row()
        .w_full()
        .flex_wrap()
        .items_end()
        .justify_end()
        .gaps(0.0, INLINE_GAP)
        .pr(COMPOSER_PADDING)
        .radius(COMPOSER_ROUNDED)
        .border(BORDER_LINE, border)
        .fill(p.background)
        .children(first)
        .child(buttons);
    match frame {
        Some(frame) => answer.key(frame),
        None => answer,
    }
}
