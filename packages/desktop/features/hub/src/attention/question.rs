//! The body of a question (text and form, or summary and the program's own field, or a waiting coding agent's card),
//! drawn identically when closed in the page and when unfolded in the floating card over an open thing.

use rune::{Cx, El, TextEdit, Tx, col, el, row, text};
use rune_kit::{ButtonVariant, Kit, TextArea};
use vibest_client::model::asker;
use vibest_client::store::{AskKey, STORE, Store};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::attention_links::has_drawn_link;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::Session;
use vibest_ui::lines;
use vibest_ui::parts::pill;
use vibest_ui::style::{
    BORDER_LINE, COMPOSER_HEIGHT, COMPOSER_PADDING, COMPOSER_ROUNDED, INPUT_PADDING, SPACING_2, SPACING_4, TEXT_SM,
    TEXT_XS,
};
use vibest_ui::theme::Palette;

use super::comments;
use super::links::attention_markdown;
use super::state::{Place, key_of, waiting_key};
use super::{ATTENTION, agent, asks_form, is_away, is_closed, resolve, sending, why_away};
use crate::form::{self, CLOSED, tells_closed, writing};

const FIELD_MIN: f32 = 200.0;
const WIDE_THRESHOLD: f32 = 480.0;
const OWN_MAX_LINES: usize = 6;

pub(crate) fn target_session<'a>(store: &'a Store, ask: &'a OpenAsk) -> Option<&'a Session> {
    if is_away(store, ask) || ask.ask.info.session_id.is_none() {
        return None;
    }
    asker(ask.group, ask.ask.info, ask.ask.environment_id)
}

fn should_show_plain_summary(summary: &str, title: &str, is_known_session: impl Fn(&str) -> bool) -> bool {
    let trimmed = summary.trim();
    if trimmed.is_empty() {
        return false;
    }
    has_drawn_link(trimmed, is_known_session) || trimmed.contains('\n') || one_line(trimmed) != title
}

/// Renders the question body (text + form, or summary + program's own field, or agent's asking card).
pub(crate) fn body_view(app: &App, cx: &Cx<App>, place: &Place, waiting: &Waiting, k: &Kit) -> El {
    let key = waiting_key(waiting);
    match waiting {
        Waiting::Item(ask) => item_body(app, cx, place, ask, k),
        Waiting::Agent { session, .. } => {
            let known = app[&ATTENTION].known.get(&key);
            agent::body(app, cx, place, session, known, k)
        }
    }
}

fn item_body(app: &App, cx: &Cx<App>, place: &Place, ask: &OpenAsk, k: &Kit) -> El {
    let store = &app[&STORE];
    let info = ask.ask.info;
    let key = key_of(ask);
    let kept = is_closed(app, &key);
    let away = why_away(store, ask);
    let wants_form = kept && app[&ATTENTION].forms.contains_key(&key) || asks_form(info);
    if wants_form && let Some(drawn) = form::view(app, place, &key, info.project_id.as_str(), kept, away.as_deref(), k)
    {
        return drawn;
    }
    without_form(app, cx, place, ask, kept, away.as_deref(), k)
}

/// An item without a form: renders the summary as Attention Markdown (omitted when it is one line without links
/// equal to the title), followed by the program's own answer field (when an agent asked) or a quiet note when none did.
fn without_form(app: &App, cx: &Cx<App>, place: &Place, ask: &OpenAsk, kept: bool, away: Option<&str>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let info = ask.ask.info;
    let key = key_of(ask);
    let id = info.attention_id.as_str();
    let title = one_line(info.summary.as_str());
    let summary = should_show_plain_summary(info.summary.as_str(), &title, |id| {
        app[&STORE].linked_session(Some(&key.0), id).is_some()
    })
    .then(|| {
        attention_markdown(
            app,
            &format!("attention-summary-{id}"),
            info.summary.as_str(),
            false,
            place,
            &key,
            k,
        )
    });

    let answer = if let Some(why) = away {
        text(why).font(TEXT_SM).color(p.blocked).wrap().w_full()
    } else if info.session_id.is_none() {
        text("No agent asked this, so there is no one to answer. Dismiss it when it is done.")
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .wrap()
            .w_full()
    } else {
        own_field(app, cx, ask, kept, k)
    };

    col().w_full().gap(SPACING_4).children(summary).child(answer)
}

/// The program's own answer box: auto-growing textarea with Open session and Send at the end.
fn own_field(app: &App, cx: &Cx<App>, ask: &OpenAsk, kept: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let info = ask.ask.info;
    let key = key_of(ask);
    let id = info.attention_id.as_str();
    let is_sending = sending(app, &key);
    let draft = app[&ATTENTION].drafts.get(&key);
    let empty_edit = TextEdit::default();
    let edit = draft.map_or(&empty_edit, |d| &d.text);
    let error = draft.and_then(|d| d.error).filter(|_| !kept);
    let frame_key = format!("attention-answer-{id}");
    let field_key = format!("attention-own-{id}");
    let words = edit.text_with_preedit();

    let is_tall = cx.layout_size(&frame_key).is_some_and(|[wide, _]| {
        if wide < WIDE_THRESHOLD {
            return true;
        }
        let buttons = cx.layout_size_in(&frame_key, "own-buttons").map_or(180.0, |[w, _]| w);
        let between = wide - 2.0 * BORDER_LINE - COMPOSER_PADDING - SPACING_2 - buttons - 2.0 * INPUT_PADDING;
        lines::wraps(&words, Some(between), TEXT_SM)
    });

    let edit_key = key.clone();
    let area = TextArea::new(edit)
        .label("Answer")
        .placeholder("Answer")
        .read_only(kept)
        .return_inserts_newline(true)
        .indent_with_tab(false)
        .width(None)
        .auto_grow(1, OWN_MAX_LINES)
        .invalid(error.is_some())
        .plain()
        .on_edit(move |app: &mut App| {
            let entry = app[&ATTENTION].drafts.entry(edit_key.clone()).or_default();
            entry.error = None;
            &mut entry.text
        })
        .build(&writing(k))
        .key(field_key.clone());

    let area_wrap = el()
        .grow(1.0)
        .min_w(0.0)
        .flex_basis(if is_tall { 648.0 } else { FIELD_MIN })
        .child(area);

    let open = target_session(store, ask).and_then(|session| {
        if !agent::can_open_session(store, session) {
            return None;
        }
        let (on, sid) = (session.environment_id().to_owned(), session.id().to_owned());
        Some(
            pill("Open session", false)
                .variant(ButtonVariant::Ghost)
                .on_press(move |app: &mut App| app[&STORE].open_session(&on, &sid))
                .build(k)
                .key(format!("attention-open-{id}"))
                .help("Open session"),
        )
    });

    let send_key = key.clone();
    let project_id = info.project_id.to_string();
    let focus_field = field_key;
    let send = pill("Send", true)
        .disabled(is_sending || kept)
        .on_press(move |app: &mut App, tx: &mut Tx| send_own(app, &send_key, &project_id, &focus_field, tx))
        .build(k)
        .key(format!("attention-send-{id}"));

    let buttons = row()
        .key("own-buttons")
        .flex_wrap()
        .max_w_full()
        .justify_end()
        .center_y()
        .gap(SPACING_2)
        .pl(COMPOSER_PADDING)
        .children(error.map(|why| text(why).font(TEXT_XS).color(p.destructive_foreground).wrap()))
        .children(open)
        .child(send);
    let buttons = match is_tall {
        true => buttons.pt(0.0).pb(SPACING_2),
        false => buttons.py(SPACING_2).min_h(COMPOSER_HEIGHT),
    };

    let border = if error.is_some() {
        p.destructive_foreground
    } else {
        p.input
    };
    let box_el = row()
        .key(frame_key)
        .w_full()
        .flex_wrap()
        .items_end()
        .justify_end()
        .gaps(0.0, SPACING_2)
        .pr(COMPOSER_PADDING)
        .radius(COMPOSER_ROUNDED)
        .border(BORDER_LINE, border)
        .fill(p.raised)
        .child(area_wrap)
        .child(buttons);

    let closed_note = kept.then(|| {
        tells_closed(text(CLOSED), &key)
            .font(TEXT_SM)
            .color(p.blocked)
            .wrap()
            .w_full()
    });
    col().w_full().gap(SPACING_2).child(box_el).children(closed_note)
}

fn send_own(app: &mut App, ask: &AskKey, project_id: &str, field_key: &str, tx: &mut Tx) {
    comments::flush(app);
    let trimmed = app[&ATTENTION]
        .drafts
        .get(ask)
        .map(|d| d.text.text.trim().to_owned())
        .unwrap_or_default();
    if trimmed.is_empty() && comments::count(app, ask) == 0 {
        app[&ATTENTION].drafts.entry(ask.clone()).or_default().error = Some("Write an answer first.");
        tx.focus(field_key, tx.by_keys());
        return;
    }
    let said = if trimmed.is_empty() {
        "Sent".to_owned()
    } else {
        format!("Sent: {trimmed}")
    };
    resolve(app, ask, project_id, Some(trimmed), said, tx);
}
