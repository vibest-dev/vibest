//! A project's panel: its tabs, and the pages Overview, Agents, Issues and Notes. The window draws [`tabs`] in a bar and
//! [`page`] under it, and [`join`] brings what the pages need of other features.

#![forbid(unsafe_code)]

mod agents;
mod issue_card;
mod issue_page;
mod issues;
mod notes;
mod overview;
mod panel;
mod places;
mod ready;
mod workflow_page;
mod workflow_stories;
mod workflows;

use rune::{Color, Cx, El, ScrollSpec, Tx};
use rune_kit::Kit;
use vibest_client::store::{Page, STORE};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::{Session, is_disconnected};
use vibest_state::panel_state::{PanelItem, PanelState};
use vibest_state::panel_tabs::{IssueRef, PanelFile, PanelTab};
use vibest_state::pulls::PullRow;
use vibest_ui::parts;
use vibest_ui::prose::readable;
use vibest_ui::stories::Story;
use vibest_ui::theme::Palette;

pub use issue_page::view_standalone as view_issue_standalone;
pub use panel::{page, tabs};
pub use places::view as places;

/// Reads linked sessions and headings for an issue shown standalone on the page Attention.
pub fn sync_issue_standalone(app: &mut App, at: Option<&IssueRef>) {
    if let Some(at) = at {
        issues::sync_issue(app, at);
    }
}

pub use workflow_stories::STORIES as WORKFLOW_STORIES;

pub const STORIES: &[Story] = &[
    places::SPLIT_CONTENT,
    ("agents", |app| {
        app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
        app[&STORE].open_item(PanelItem::Tab(PanelTab::Agents), false);
    }),
    ("issues", |app| {
        app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
        app[&STORE].update_panel(&ProjectKey::repository("h/cards"), |panel| {
            panel.open_item(PanelItem::Tab(PanelTab::Issues), true)
        });
    }),
    ("issue", |app| {
        app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
        let at = IssueRef {
            environment_id: "00000000-0000-4000-8000-000000000001".into(),
            project_id: "prj_00000000000bFixtureFixture".into(),
            issue_id: "iss_000000000001FixtureFixture".into(),
            number: 1,
        };
        let page = PanelFile {
            path: at.issue_id.clone(),
            issue: Some(at.into()),
            ..PanelFile::default()
        };
        app[&STORE].update_panel(&ProjectKey::repository("h/cards"), |panel| {
            panel.open_item(PanelItem::File(page), false)
        });
    }),
];

/// What the pages need of other features.
#[derive(Clone, Copy)]
pub struct Others {
    /// Opens the menu of an agent where the pointer is in the window.
    pub agent_menu: fn(&mut App, &Session, f32, f32),
    /// The "N waiting for you" section of Overview, shared with the page Attention.
    pub waiting: fn(&App, &Cx<App>) -> Option<El>,
    /// The open question pane displayed below the panel's panes.
    pub question_pane: fn(&App, &Cx<App>, f32, f32) -> Option<El>,
    /// Walks left or right through the open question's evidence items while one is open above it.
    pub step_evidence: fn(&mut App, bool, isize, &mut Tx) -> bool,
    /// Opens Overview and scrolls Attention to the top of the visible part.
    pub show_waiting: fn(&mut App),
    /// The pull requests of the project on screen that GitHub told of.
    pub pulls: fn(&App) -> &[PullRow],
    /// Scrolls an open chat conversation to its last reply.
    pub show_last_reply: fn(&mut App, &RowId, &mut Tx),
}

static OTHERS: Slot<Option<Others>> = Slot::new();

pub fn join(app: &mut App, others: Others) {
    app[&OTHERS] = Some(others);
}

pub fn register(app: &mut Builder) {
    app.slot(&OTHERS)
        .slot(&agents::EARLIER)
        .slot(&overview::CHECKOUT)
        .slot(&ready::REVIEW_WORK)
        .slot(&ready::UNFOLDED)
        .slot(&notes::NOTES)
        .slot(&workflows::WORKFLOWS)
        .slot(&workflows::UNFOLDED)
        .slot(&issues::ISSUES)
        .slot(&issues::FOLLOWED)
        .slot(&panel::TABS)
        .slot(&panel::SHOWN)
        .on_poll(overview::poll)
        .on_poll(notes::poll)
        .on_poll(workflows::poll)
        .on_poll(issues::poll)
        .on_poll(panel::poll)
        .layer(Layer::Menu, issues::menus)
        .layer(Layer::Menu, panel::menus);
}

/// Changes the panel of the project on screen.
fn change_panel(app: &mut App, change: impl FnOnce(&mut PanelState)) {
    let project = app[&STORE].group().map(|group| group.key.clone());
    if let Some(project) = project {
        app[&STORE].update_panel(&project, change);
    }
}

fn open_menu(app: &mut App, session: &Session, x: f32, y: f32) {
    if let Some(others) = app[&OTHERS] {
        (others.agent_menu)(app, session, x, y);
    }
}

fn waiting(app: &App, cx: &Cx<App>) -> Option<El> {
    (app[&OTHERS]?.waiting)(app, cx)
}

pub(crate) fn question_pane(app: &App, cx: &Cx<App>, upper_w: f32, panel_h: f32) -> Option<El> {
    (app[&OTHERS]?.question_pane)(app, cx, upper_w, panel_h)
}

pub(crate) fn step_evidence(app: &mut App, delta: isize, tx: &mut Tx) -> bool {
    app[&OTHERS].is_some_and(|others| (others.step_evidence)(app, false, delta, tx))
}

fn show_waiting(app: &mut App) {
    if let Some(others) = app[&OTHERS] {
        (others.show_waiting)(app);
    }
}

fn pulls(app: &App) -> &[PullRow] {
    app[&OTHERS].map_or(&[], |others| (others.pulls)(app))
}

fn show_last_reply(app: &mut App, pane: &RowId, tx: &mut Tx) {
    if let Some(others) = app[&OTHERS] {
        (others.show_last_reply)(app, pane, tx);
    }
}

/// The colour of why something of this machine could not be loaded.
fn unread_tone(app: &App, environment_id: &str, p: &Palette) -> Color {
    parts::unread_tone(is_disconnected(&app[&STORE].snapshot().state, environment_id), p)
}

/// Lets a page scroll in the room that is left, with a bar beside it.
fn scrolls(app: &App, key: &str, page: El, k: &Kit) -> El {
    scrolls_beyond(app, key, page.grow(1.0), k)
}

/// As [`scrolls`], but no higher than what is in it.
fn scrolls_beyond(app: &App, key: &str, page: El, k: &Kit) -> El {
    let page = readable(page)
        .w_full()
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false });
    let owner = app[&STORE].group().map(|group| group.key.clone());
    k.scroll_bar(vibest_ui::reading::remember(page, owner, key))
}
