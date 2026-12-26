//! The card of an issue on the board and its row in the list: its status, its number, its title, who is at it now, and how
//! much there is to look at. A click opens the page of the issue. The status and the title are changed here too, and an
//! issue without an agent gets one.

use rune::{El, Key, KeyEvent, PointerPress, Span, Tx, col, el, icon, rich, row, spacer, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, TextInput};
use vibest_api::types::{IssueInfo, IssueStatus};
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::automations::ago;
use vibest_state::focus::{is_closed_issue, issue_label, waits_for_you};
use vibest_state::issues::{FoundIn, IssueFound, IssuePull, IssueRow, IssueText};
use vibest_state::model::{Session, millis, relative_time, shown_status, status_label, status_label_of};
use vibest_state::panel_tabs::IssueRef;
use vibest_ui::changed::pull_icon;
use vibest_ui::parts::{raised, status_icon, tone, working_mark};
use vibest_ui::style::{
    BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED, CARD_INSET_X, CARD_INSET_Y, CONTROL_INSET_X, INLINE_GAP,
    INLINE_GAP_TIGHT, RADIUS_MD, RADIUS_SM, SIZE_DOT, SIZE_ICON, SIZE_ICON_SM, SPACING_0_5, TAB_HEIGHT, TEXT_SM,
    TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, motion};

use crate::agents::can_open;
use crate::issues::{ISSUES, Issues, MenuOf, Rename, TITLE, key, opens_statuses, save_title, start_agent};

/// A longer title is cut; the page of the issue shows it whole.
const TITLE_LINES: usize = 3;
/// The room of an age such as "12d" at the end of a row, so that what is before it stands in line.
pub(crate) const AGE_WIDTH: f32 = 28.0;

/// What the cards of a page have in common.
pub(crate) struct Cards<'a> {
    pub app: &'a App,
    /// The machine that has the issues.
    pub environment_id: &'a str,
    pub issues: &'a Issues,
    /// The issue the search stands at.
    pub current: Option<&'a IssueInfo>,
    pub is_board: bool,
    pub with_age: bool,
    pub k: &'a Kit,
    pub p: &'a Palette,
}

impl Cards<'_> {
    pub fn card(&self, row_of: &IssueRow) -> El {
        let (issue, p) = (row_of.issue, self.p);
        let issue_id = issue.issue_id.as_str();
        let at = IssueRef::of(self.environment_id, issue);
        let is_current = self.current.is_some_and(|current| current.issue_id == issue.issue_id);
        let edited = self.issues.rename.as_ref();
        let edited = edited.filter(|edited| !edited.on_page && edited.at == at);
        let tone = match is_closed_issue(issue.status) {
            true => p.muted_foreground,
            false => p.foreground,
        };
        let title = match edited {
            Some(edited) => title_field(edited, self.k),
            None => highlighted(&row_of.title, is_current, p)
                .font(TEXT_SM)
                .color(tone)
                .wrap_anywhere()
                .max_lines(TITLE_LINES)
                .w_full(),
        };
        let age = relative_time(Some(millis(&issue.updated_at) as i64), now());
        let about = format!(
            "I-{} · {} · changed {}",
            issue.number,
            issue.title.as_str(),
            changed(issue)
        );
        let number = highlighted(&row_of.number, is_current, p)
            .font(TEXT_XS)
            .color(p.muted_foreground);
        let age = text(age).font(TEXT_XS).color(p.muted_foreground);
        let agents = self.agents(row_of);
        let facts = self.facts(row_of);
        let found = row_of.found.as_ref().map(|found| found_line(found, is_current, p));
        let start = (row_of.wants_agent && edited.is_none()).then(|| start_button(&at, p));
        let card = match self.is_board {
            true => raised(col(), p)
                .radius(RADIUS_SM)
                .gap(SPACING_0_5)
                .child(
                    // The icon stands above the first letter of the title, not the button around it.
                    row()
                        .ml((SIZE_ICON_SM - TEXT_SM.line_height) / 2.0)
                        .h(TEXT_SM.line_height)
                        .center_y()
                        .gap(INLINE_GAP_TIGHT)
                        .child(self.status_button(&at, issue.status))
                        .child(number)
                        .child(spacer())
                        .child(age),
                )
                .child(title)
                .children(agents)
                .children(facts)
                .children(found),
            false => {
                let below = (!agents.is_empty() || facts.is_some()).then(|| {
                    row()
                        .w_full()
                        .flex_wrap()
                        .gaps(SPACING_0_5, CARD_INSET_X)
                        .center_y()
                        .children(agents)
                        .children(facts)
                });
                let words = col().grow(1.0).shrink().min_w(0.0).gap(SPACING_0_5);
                let end = row().h(TEXT_SM.line_height).center_y().gap(INLINE_GAP_TIGHT);
                let age = row().w(AGE_WIDTH).justify_end().child(age);
                row()
                    .items_start()
                    .radius(RADIUS_MD)
                    .gap(INLINE_GAP)
                    .child(self.status_button(&at, issue.status))
                    .child(words.child(title).children(below).children(found))
                    .child(end.child(number).children(self.with_age.then_some(age)))
            }
        };
        let card = if is_current { card.fill(p.selected) } else { card };
        let secondary = at.clone();
        let card = card
            .key(key(issue_id))
            .label(format!("I-{} {}", issue.number, issue.title.as_str()))
            .w_full()
            .px(CONTROL_INSET_X)
            .py(CARD_INSET_Y)
            .hover(p.accent)
            .transition(motion::fade())
            .hover_group()
            .help(about)
            .on_secondary_press(move |app: &mut App, press: PointerPress, _: &mut Tx| {
                app[&ISSUES].open_menu(MenuOf::Card(secondary.clone(), press.x, press.y));
            })
            .children(start);
        if edited.is_some() {
            return card;
        }
        card.focusable(true)
            .on_press(move |app: &mut App| app[&STORE].show_issue(&at))
    }

    fn status_button(&self, at: &IssueRef, status: IssueStatus) -> El {
        let size = if self.is_board { SIZE_ICON_SM } else { SIZE_ICON };
        let button = IconButton::from_el(status_icon(status, size, self.p))
            .variant(IconButtonVariant::GhostMuted)
            .help(format!("Change status: {}", issue_label(status)))
            .side(TEXT_SM.line_height)
            .build(self.k)
            .key(format!("issue-status-button-{}", at.issue_id));
        opens_statuses(self.issues, at, false, button, self.k)
    }

    /// A line for each agent that needs the person or works.
    fn agents(&self, row_of: &IssueRow) -> Vec<El> {
        let issue_id = row_of.issue.issue_id.as_str();
        let agents = row_of.agents.iter().map(|s| self.agent(issue_id, s));
        let more = (row_of.more_agents > 0).then(|| {
            text(format!("{} more", row_of.more_agents))
                .font(TEXT_XS)
                .color(self.p.muted_foreground)
        });
        agents.chain(more).collect()
    }

    fn agent(&self, issue_id: &str, s: &Session) -> El {
        let (status, p) = (shown_status(s), self.p);
        let waits = waits_for_you(status);
        let dot = el().size(SIZE_DOT, SIZE_DOT).radius(SIZE_DOT / 2.0);
        let (mark, ink) = match waits {
            true => (dot.fill(tone(status, p)), p.foreground),
            false => (working_mark(p), p.muted_foreground),
        };
        let word = status_label_of(status).filter(|_| waits);
        let word = word.map(|word| text(word).font(TEXT_XS).color(tone(status, p)));
        let title = s.session.title.as_str();
        let name = text(title).font(TEXT_XS).color(ink).group_color(p.foreground);
        let line = row()
            .key(format!("issue-agent-{issue_id}-{}", s.key()))
            .h(TEXT_SM.line_height)
            .max_w_full()
            .min_w(0.0)
            .self_start()
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .label(title)
            .help(format!("{title} · {}", status_label(status)))
            .child(mark)
            .child(name.truncate().shrink().min_w(0.0))
            .children(word);
        if !can_open(&self.app[&STORE], s) {
            return line;
        }
        let (environment_id, session_id) = (s.environment_id().to_string(), s.id().to_string());
        line.hover_group()
            .focusable(true)
            .on_press(move |app: &mut App| app[&STORE].open_session(&environment_id, &session_id))
    }

    /// How many files and links there are, and a pull request with its state.
    fn facts(&self, row_of: &IssueRow) -> Option<El> {
        let fact = |words: String| text(words).font(TEXT_XS).color(self.p.muted_foreground);
        let some = |count: usize, one: &str| match count {
            0 => None,
            1 => Some(fact(format!("1 {one}"))),
            _ => Some(fact(format!("{count} {one}s"))),
        };
        let pull = row_of.pull.as_ref().map(|pull| {
            let more = (row_of.more_pulls > 0).then(|| fact(format!("+{}", row_of.more_pulls)));
            row()
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .child(self.pull(row_of.issue.issue_id.as_str(), pull))
                .children(more)
        });
        let facts = [some(row_of.files, "file"), some(row_of.links, "link"), pull];
        let facts: Vec<El> = facts.into_iter().flatten().collect();
        (!facts.is_empty()).then(|| {
            row()
                .min_h(TEXT_SM.line_height)
                .flex_wrap()
                .gaps(SPACING_0_5, CARD_INSET_X)
                .center_y()
                .children(facts)
        })
    }

    fn pull(&self, issue_id: &str, pull: &IssuePull) -> El {
        let p = self.p;
        let name = match pull.state() {
            Some(state) => format!("#{} {}", pull.number, state.label()),
            None => format!("#{}", pull.number),
        };
        let title = pull.known.map_or(pull.url, |known| &known.title);
        let url = pull.url.to_string();
        row()
            .key(format!("issue-pull-{issue_id}"))
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .hover_group()
            .label(name.as_str())
            .help(title)
            .child(pull_mark(pull, p))
            .child(
                text(name)
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .group_color(p.foreground),
            )
            .focusable(true)
            .on_press(move |app: &mut App, tx: &mut Tx| open_link(app, &url, tx))
    }
}

/// The state of a pull request as an icon, a plain one where GitHub did not tell of it.
pub(crate) fn pull_mark(pull: &IssuePull, p: &Palette) -> El {
    match pull.state() {
        Some(state) => pull_icon(state, p),
        None => icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
    }
}

/// Opens a pull request in the panel, and any other link in the browser.
pub(crate) fn open_link(app: &mut App, url: &str, tx: &mut Tx) {
    if app[&STORE].open_pull(url) {
        return;
    }
    if let Err(error) = tx.open_url(url) {
        messages::failed(app, "Couldn't open the link", error.to_string(), tx);
    }
}

/// How long ago an issue changed, within a sentence.
pub(crate) fn changed(issue: &IssueInfo) -> String {
    match ago(millis(&issue.updated_at) as i64, now()) {
        words if words == "now" => "just now".into(),
        words => words,
    }
}

/// The field for another title. Enter keeps it; Escape or a click elsewhere leaves the old one.
pub(crate) fn title_field(edited: &Rename, k: &Kit) -> El {
    TextInput::new(&edited.title)
        .label("Title")
        .text_style(TEXT_SM)
        .height(TAB_HEIGHT)
        .width(None)
        .on_edit_opt(|app: &mut App| app[&ISSUES].rename.as_mut().map(|edited| &mut edited.title))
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
        .key(TITLE)
}

/// Where the search found the issue, when neither its number nor its title has the words.
fn found_line(found: &IssueFound, is_current: bool, p: &Palette) -> El {
    let glyph = match found.place {
        FoundIn::File => &icons::FILE_TEXT,
        FoundIn::Pull => &icons::PULL_REQUEST,
        FoundIn::Agent => &icons::LAYERS,
    };
    let words = highlighted(&found.text, is_current, p)
        .font(TEXT_XS)
        .color(p.muted_foreground);
    let more = (found.more > 0).then(|| text(format!("+{}", found.more)).font(TEXT_XS).color(p.muted_foreground));
    row()
        .key("issue-found")
        .w_full()
        .py(SPACING_0_5)
        .gap(INLINE_GAP_TIGHT)
        .items_start()
        .child(icon(glyph, SIZE_ICON_SM).color(p.muted_foreground))
        .child(words.wrap_anywhere().shrink().min_w(0.0))
        .children(more)
}

/// A text with what the search found marked, on blue at the issue it stands at.
fn highlighted(words: &IssueText, is_current: bool, p: &Palette) -> El {
    let marks = words.matches.iter().map(|found| {
        let mark = Span::new(found.start, found.end);
        match is_current {
            true => mark.bg(p.link, 0.0).color(p.link_foreground),
            false => mark.bg(p.terminal_selection, 0.0),
        }
    });
    rich(words.value.as_str(), marks.collect())
}

/// Opens the start page for an agent on the issue. It lies over the corner of the card while the pointer is over that or the
/// keyboard is in it.
fn start_button(at: &IssueRef, p: &Palette) -> El {
    let started = at.clone();
    let button = row()
        .key(format!("issue-start-{}", at.issue_id))
        .label(format!("Start an agent on I-{}", at.number))
        .h(BUTTON_XS_HEIGHT)
        .px(BUTTON_XS_PADDING)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(BUTTON_XS_ROUNDED)
        .border(1.0, p.border)
        .hover_fill(p.selected)
        .child(icon(&icons::PLUS, SIZE_ICON_SM).color(p.muted_foreground))
        .child(text("Start an agent").font(TEXT_XS).color(p.muted_foreground))
        .focusable(true)
        .on_press(move |app: &mut App| start_agent(app, &started));
    row()
        .pin(None, Some(INLINE_GAP_TIGHT), Some(CONTROL_INSET_X), None)
        .group_opacity(0.0, 1.0)
        .child(el().radius(BUTTON_XS_ROUNDED).fill(p.card).child(button))
}
