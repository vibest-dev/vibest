//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/issues.rs at a93791f83; changed: Rune's elements,
//! and the cards in a file of their own.
//!
//! The card of an issue: its status, its number, its title, and what it links to; a click opens the first of that. The
//! status and the title are changed here, and an issue without an agent gets one.

use rune::{El, Key, KeyEvent, PointerPress, Span, Tx, col, el, icon, rich, row, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, Menu, TextInput};
use vibest_api::types::IssueInfo;
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::focus::{is_closed_issue, issue_label};
use vibest_state::issues::{IssueChip, IssueRow, IssueTarget, IssueText};
use vibest_state::model::{Session, millis, relative_time, shown_status};
use vibest_ui::parts::{status_icon, tone};
use vibest_ui::style::{
    BUTTON_ICON_XS_SIZE, CARD_INSET_Y, CONTROL_INSET_X, INLINE_GAP_TIGHT, RADIUS_MD, SIZE_ICON, SIZE_ICON_SM, TEXT_SM,
    TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, motion};

use crate::issues::{ISSUES, Issues, MenuOf, TITLE, key, save_title, start_agent, status_menu};
use crate::{HEADING_HEIGHT, TAG_INSET_X};

/// How high a card is at least, with and without a line under its title.
const TALL: f32 = 58.0;
const LOW: f32 = 42.0;

/// What a click on a card or a chip opens.
#[derive(Clone)]
enum Open {
    /// An artifact, by its path in the folder of artifacts.
    File(String),
    Pull(String),
    Url(String),
    Session(Box<Session>),
}

fn opens(target: &IssueTarget) -> Option<Open> {
    match target {
        IssueTarget::File(path) => Some(Open::File(path.to_string())),
        IssueTarget::Pull(url) => Some(Open::Pull(url.to_string())),
        IssueTarget::Url(url) => Some(Open::Url(url.to_string())),
        IssueTarget::Session(session) => {
            let session = session.filter(|session| session.address.is_some())?;
            Some(Open::Session(Box::new(session.clone())))
        }
    }
}

fn open(app: &mut App, target: &Open, tx: &mut Tx) {
    match target {
        Open::File(path) => app[&STORE].open_artifact(path),
        Open::Session(session) => app[&STORE].open_session(session.environment_id(), session.id()),
        Open::Pull(url) if app[&STORE].open_pull(url) => {}
        Open::Pull(url) | Open::Url(url) => {
            if let Err(error) = tx.open_url(url) {
                messages::failed(app, "Couldn't open the link", error.to_string(), tx);
            }
        }
    }
}

pub fn card(issues: &Issues, row_of: &IssueRow, is_board: bool, k: &Kit, p: &Palette) -> El {
    let issue = row_of.issue;
    let issue_id = issue.issue_id.to_string();
    let current = issues.looked.hit;
    let is_closed = is_closed_issue(issue.status);
    let edited = issues.rename.as_ref().filter(|(edited, _)| *edited == issue_id);
    let chips = (edited.is_none() && !row_of.chips.is_empty()).then(|| {
        let chips = row_of.chips.iter().enumerate();
        let chips = chips.map(|(at, link)| chip(format!("issue-chip-{issue_id}-{at}"), link, current, p));
        row()
            .key("issue-chips")
            .min_w(0.0)
            .flex_wrap()
            .gap(INLINE_GAP_TIGHT)
            .children(chips)
    });
    // An agent says how it is itself.
    let is_said = |chip: &IssueChip| chip.label.value.starts_with(&format!("{} · ", row_of.subtitle));
    let subtitle = Some(row_of.subtitle).filter(|words| !words.is_empty() && !row_of.chips.iter().any(is_said));
    let (below, beside) = match is_board {
        true => (chips, None),
        false => (None, chips.map(|chips| chips.max_w_frac(0.6).justify_end())),
    };
    let number = text(format!("I-{}", issue.number))
        .font(TEXT_XS)
        .color(p.muted_foreground);
    let named = row().w_full().center_y().gap(INLINE_GAP_TIGHT).child(number);
    let title = match edited {
        Some((_, title)) => {
            let field = TextInput::new(title)
                .label("Title")
                .text_style(TEXT_SM)
                .height(HEADING_HEIGHT)
                .width(None)
                .on_edit_opt(|app: &mut App| app[&ISSUES].rename.as_mut().map(|(_, title)| title))
                .on_submit(|app: &mut App, _: &mut Tx| save_title(app))
                .on_blur(|app: &mut App, _: &mut Tx| app[&ISSUES].rename = None)
                .on_key_preview(|app: &mut App, event: &KeyEvent, _: &mut Tx| {
                    let is_escape = event.key == Key::Escape;
                    if is_escape {
                        app[&ISSUES].rename = None;
                    }
                    is_escape
                })
                .select_all_on_focus(true)
                .build(k)
                .key(TITLE);
            named.child(field.grow(1.0).shrink().min_w(0.0))
        }
        None => {
            let tone = if is_closed { p.muted_foreground } else { p.foreground };
            let title = highlighted(&row_of.title, current, p).font(TEXT_SM).color(tone);
            let title = match is_closed {
                true => title.strike(0, row_of.title.value.len(), None),
                false => title,
            };
            let subtitle = subtitle.map(|words| text(words).font(TEXT_XS).color(p.muted_foreground));
            let has_none = issue.sessions.is_empty() && !is_closed;
            col()
                .min_h(BUTTON_ICON_XS_SIZE)
                .justify_center()
                .child(named.child(title.truncate().shrink().min_w(0.0)))
                .children(subtitle)
                .children(has_none.then(|| start_button(issue, p)))
        }
    };
    let about = format!(
        "I-{} · {} · {}",
        issue.number,
        *issue.title,
        relative_time(Some(millis(&issue.updated_at) as i64), now())
    );
    let first = row()
        .w_full()
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .child(status_button(issues, row_of, k, p))
        .child(title.grow(1.0).shrink().min_w(0.0))
        .children(beside);
    let secondary = issue_id.clone();
    let card = col()
        .key(key(&issue_id))
        .w_full()
        .min_h(if subtitle.is_none() { LOW } else { TALL })
        .justify_center()
        .gap(INLINE_GAP_TIGHT)
        .px(CONTROL_INSET_X)
        .py(CARD_INSET_Y)
        .radius(RADIUS_MD)
        .transition(motion::fade())
        .hover_group()
        .help(about)
        .on_secondary_press(move |app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&ISSUES].open_menu(MenuOf::Card(secondary.clone(), at.x, at.y));
        })
        .child(first)
        .children(below);
    let card = if is_board { card.border(1.0, p.border) } else { card };
    let is_marked = issues.looked.marked.as_ref() == Some(&issue_id);
    let card = match (is_marked, is_board) {
        (true, _) => card.fill(p.selected),
        (false, true) => card.fill(p.background),
        (false, false) => card,
    };
    match row_of.opens().as_ref().and_then(opens).filter(|_| edited.is_none()) {
        Some(target) => card
            .hover_fill(if is_board { p.selected } else { p.accent })
            .focusable(true)
            .on_press(move |app: &mut App, tx: &mut Tx| open(app, &target, tx)),
        // Nothing to click, so it does not look like it; its menu still opens.
        None => card.label(issue.title.as_str()),
    }
}

fn status_button(issues: &Issues, row: &IssueRow, k: &Kit, p: &Palette) -> El {
    let (issue_id, status) = (row.issue.issue_id.as_str(), row.issue.status);
    let of = MenuOf::Status(issue_id.into());
    let is_open = issues.is_open(&of);
    let button = IconButton::from_el(status_icon(status, SIZE_ICON, p))
        .variant(IconButtonVariant::GhostMuted)
        .help(format!("Change status: {}", issue_label(status)))
        .build(k)
        .key(format!("issue-status-button-{issue_id}"));
    Menu::new(status_menu(issue_id))
        .trigger(button)
        .open(is_open)
        .on_toggle(move |app: &mut App| app[&ISSUES].open_menu(of.clone()))
        .build_trigger(k)
}

/// A text with the matches of the search marked, the current one in the accent.
fn highlighted(words: &IssueText, current: usize, p: &Palette) -> El {
    let marks = words.matches.iter().map(|found| {
        let mark = Span::new(found.start, found.end);
        match found.index == current {
            true => mark.bg(p.link, 0.0).color(p.link_foreground),
            false => mark.bg(p.terminal_selection, 0.0),
        }
    });
    rich(words.value.as_str(), marks.collect())
}

/// Opens the start page for an agent on the issue. It lies over the end of the title while the pointer is over the card or
/// the keyboard is in it.
fn start_button(issue: &IssueInfo, p: &Palette) -> El {
    let started = issue.clone();
    let button = tag(
        format!("issue-start-{}", issue.issue_id.as_str()),
        icon(&icons::PLUS, SIZE_ICON_SM).color(p.muted_foreground),
        text("Start an agent").font(TEXT_XS).color(p.muted_foreground),
        p,
    )
    .label(format!("Start an agent on I-{}", issue.number))
    .hover_fill(p.selected)
    .focusable(true)
    .on_press(move |app: &mut App| start_agent(app, &started));
    row()
        .pin(None, Some(0.0), Some(0.0), Some(0.0))
        .center_y()
        .group_opacity(0.0, 1.0)
        .child(el().radius(BUTTON_ICON_XS_SIZE / 2.0).fill(p.background).child(button))
}

/// Something an issue links to; a click opens it.
fn chip(name: String, chip: &IssueChip, current: usize, p: &Palette) -> El {
    let mark = match chip.target {
        IssueTarget::Session(session) => {
            let tone = session.map_or(p.dim, |session| tone(shown_status(session), p));
            el().size(6.0, 6.0).radius(3.0).fill(tone)
        }
        IssueTarget::Pull(_) => icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
        _ => icon(&icons::FILE_TEXT, SIZE_ICON_SM).color(p.muted_foreground),
    };
    let about = match chip.note {
        Some(note) => format!("{} · {note}", chip.label.value),
        None => chip.label.value.clone(),
    };
    let label = highlighted(&chip.label, current, p)
        .font(TEXT_XS)
        .color(p.muted_foreground);
    let link = tag(name, mark, label, p).help(about);
    match opens(&chip.target) {
        Some(target) => link
            .label(chip.name.as_str())
            .hover_fill(p.selected)
            .focusable(true)
            .on_press(move |app: &mut App, tx: &mut Tx| open(app, &target, tx)),
        // A click on it is not one on the card.
        None => link.on_background_press(|_: &mut App| {}),
    }
}

/// A small button in the row below a title.
fn tag(name: String, mark: El, label: El, p: &Palette) -> El {
    row()
        .key(name)
        .h(BUTTON_ICON_XS_SIZE)
        .px(TAG_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .min_w(0.0)
        .max_w_full()
        .center_y()
        .radius(BUTTON_ICON_XS_SIZE / 2.0)
        .border(1.0, p.border)
        .child(mark)
        .child(label.truncate())
}
