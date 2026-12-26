//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/issues.rs at a93791f83; changed: Rune's elements,
//! the cards in a file of their own, and what the links point at is read by crates/client.
//!
//! The panel's Issues: the project's issues by status, on a board or in a list, with a search that walks its matches.

use rune::{Cx, El, Key, KeyEvent, ScrollSpec, TextEdit, Tx, col, icon, row, spacer, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _, Menu, MenuEntry, MenuItem, MenuState, TextInput};
use vibest_api::types::{IssueInfo, IssueStatus};
use vibest_client::issue_links::Links;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::focus::{ISSUE_ORDER, issue_label};
use vibest_state::issue_search::IssueSearch;
use vibest_state::issues::{IssueGroup, IssueResults, issue_results};
use vibest_state::panel_data::NO_PROJECT;
use vibest_state::panel_state::{IssuesView, PanelState};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::start::issue_task;
use vibest_ui::parts::{chevron, hover_fill, icon_button, pane_text, pill, status_icon};
use vibest_ui::style::{
    CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_MD, SIZE_ICON, SIZE_ICON_SM, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{dialog, icons};

use crate::issue_card::card;
use crate::{CARD_STACK_GAP, HEADING_HEIGHT, PANEL_INSET, SECTION_GAP, change_panel, scrolls};

const CARD_ROW_HEIGHT: f32 = 36.0;
const COLUMN_WIDTH: f32 = 220.0;
/// A column of the board; a folded one has the plain width.
const BOARD_COLUMN: f32 = COLUMN_WIDTH + 48.0;
const LIST_GAP: f32 = 2.0;
const SEARCH_MAX: f32 = 320.0;
const PAGE: &str = "issues";
const SEARCH: &str = "issues-search";
const FILTER: &str = "issues-filter";
const NEW: &str = "New issue";
/// The field with the title that is changed.
pub(crate) const TITLE: &str = "issue-title";

/// What the open menu is of.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum MenuOf {
    Filter,
    /// The status of the issue with this id.
    Status(String),
    /// A right-click on the card of the issue with this id.
    Card(String, f32, f32),
}

#[derive(Default)]
pub(crate) struct Issues {
    search: TextEdit,
    /// What the search looks for, and which project the rest is of.
    pub looked: IssueSearch,
    /// The issue whose title is being changed, and the title so far.
    pub rename: Option<(String, TextEdit)>,
    pub links: Links,
    menu: MenuState,
    menu_of: Option<MenuOf>,
}

pub(crate) static ISSUES: Slot<Issues> = Slot::new();
/// The versions of the store and of [`ISSUES`] that this page last followed.
pub(crate) static FOLLOWED: Slot<(u64, u64)> = Slot::new();

impl Issues {
    pub fn is_open(&self, of: &MenuOf) -> bool {
        self.menu.is_open() && self.menu_of.as_ref() == Some(of)
    }

    pub fn open_menu(&mut self, of: MenuOf) {
        self.menu = MenuState::with_open(!self.is_open(&of));
        self.menu_of = Some(of);
    }

    fn results<'a>(&'a self, store: &'a Store) -> IssueResults<'a> {
        let issues = store.project().map_or(&[][..], |data| &data.issues);
        let links = self.links.of(&store.snapshot().state.sessions);
        issue_results(issues, &links, &self.looked.filter(store.panel()))
    }
}

fn issue<'a>(store: &'a Store, issue_id: &str) -> Option<&'a IssueInfo> {
    let mut issues = store.project()?.issues.iter();
    issues.find(|issue| issue.issue_id.as_str() == issue_id)
}

/// The key of an issue's card.
pub(crate) fn key(issue_id: &str) -> String {
    format!("issue-{issue_id}")
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let has_news = app[&ISSUES].links.has_news();
    if has_news {
        app[&ISSUES].links.poll();
    }
    let versions = |app: &App| (app.version(&STORE), app.version(&ISSUES));
    let mut is_other = false;
    if app[&FOLLOWED] != versions(app) {
        is_other = follow(app, tx);
        app[&FOLLOWED] = versions(app);
    }
    has_news || is_other
}

/// Another project comes with its own search, something may have led to an issue, and what the issues on screen link to
/// is read. Whether the page looks for something else now.
fn follow(app: &mut App, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let Some(data) = store.project().filter(|_| store.shows(PanelTab::Issues)) else {
        if app[&ISSUES].looked.marked.is_some() {
            app[&ISSUES].looked.marked = None;
        }
        return false;
    };
    let environment_id = data.member.place.environment_id.clone();
    let project = (environment_id, data.member.project.id().to_string());
    let is_another = app[&ISSUES].looked.project != project;
    if is_another {
        let issues = &mut app[&ISSUES];
        issues.looked.enter(project);
        issues.search = TextEdit::new(issues.looked.query.as_str());
        issues.rename = None;
        issues.links = Links::default();
    }
    let store = &app[&STORE];
    let led = store.leads_to_issue().and_then(|issue_id| issue(store, issue_id));
    let is_led = led.is_some();
    if let Some(issue) = led.cloned() {
        app[&STORE].issue_shown();
        look(app, |looked, panel| looked.lead_to(&issue, panel));
        app[&ISSUES].search = TextEdit::default();
        reveal(app, tx);
    }
    let results = app[&ISSUES].results(&app[&STORE]);
    let open = results.groups.iter().filter(|group| !group.folded);
    let shown: Vec<IssueInfo> = open
        .flat_map(|group| &group.rows)
        .map(|row| row.issue.clone())
        .collect();
    let mut links = std::mem::take(&mut app[&ISSUES].links);
    links.read(&app[&STORE], &shown);
    app[&ISSUES].links = links;
    is_another || is_led
}

/// Changes what is looked for, and the panel of the project, which remembers its folds.
fn look(app: &mut App, change: impl FnOnce(&mut IssueSearch, &mut PanelState)) {
    let mut looked = std::mem::take(&mut app[&ISSUES].looked);
    change_panel(app, |panel| change(&mut looked, panel));
    app[&ISSUES].looked = looked;
}

/// Scrolls to the marked card, or to the current match.
fn reveal(app: &App, tx: &mut Tx) {
    let issues = &app[&ISSUES];
    let results = issues.results(&app[&STORE]);
    let hit = results.hits.get(issues.looked.hit).map(|issue| issue.issue_id.as_str());
    if let Some(issue_id) = issues.looked.marked.as_deref().or(hit) {
        tx.scroll_into_view_in(PAGE, key(issue_id));
    }
}

fn searched(app: &mut App, tx: &mut Tx) {
    let issues = &mut app[&ISSUES];
    issues.looked.search(&issues.search.text);
    reveal(app, tx);
}

fn step(app: &mut App, back: bool, tx: &mut Tx) {
    let hits = app[&ISSUES].results(&app[&STORE]).hits.len();
    app[&ISSUES].looked.step(back, hits);
    reveal(app, tx);
}

fn clear_search(app: &mut App, tx: &mut Tx) {
    app[&ISSUES].search = TextEdit::default();
    searched(app, tx);
    tx.focus(SEARCH, false);
}

fn start_rename(app: &mut App, issue_id: &str, tx: &mut Tx) {
    let title = issue(&app[&STORE], issue_id).map(|issue| issue.title.to_string());
    app[&ISSUES].rename = title.map(|title| (issue_id.to_string(), TextEdit::new(title)));
    // The menu that closes takes the keyboard along, so the field asks for it.
    tx.focus_when_shown(TITLE, false);
}

pub(crate) fn save_title(app: &mut App) {
    let Some((issue_id, title)) = &app[&ISSUES].rename else {
        return;
    };
    let title = title.text.trim().to_string();
    if title.is_empty() {
        return;
    }
    let store = &app[&STORE];
    if let Some(issue) = issue(store, issue_id).filter(|issue| *issue.title != title) {
        store.set_issue_title(issue, title);
    }
    app[&ISSUES].rename = None;
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let (store, issues) = (&app[&STORE], &app[&ISSUES]);
    let Some(data) = store.project() else {
        return pane_text(NO_PROJECT, &p);
    };
    let problem = data.problem.as_deref();
    let problem = problem.map(|problem| text(problem).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let body = col()
        .key(PAGE)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(PANEL_INSET)
        .gap(CARD_STACK_GAP);
    if data.issues.is_empty() {
        return match (problem, data.loading) {
            (Some(problem), _) => body.child(problem),
            (None, true) => body.child(text("Loading issues…").font(TEXT_SM).color(p.muted_foreground)),
            (None, false) => body
                .center()
                .child(text("Nothing to track yet").font(TEXT_SM_MEDIUM).color(p.foreground))
                .child(
                    text("Ask your agent to create an issue and track its progress here.")
                        .font(TEXT_SM)
                        .color(p.muted_foreground)
                        .wrap(),
                )
                .child(pill(NEW, true).on_press(new_issue).build(&k).key("issues-new")),
        };
    }
    let results = issues.results(store);
    let is_board = store.panel().issues_view == IssuesView::Board;
    let content = match results.groups.iter().any(|group| group.count > 0) {
        false => text("No matching issues")
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .key("issues-none"),
        true if is_board => board(app, &results.groups, &k, &p),
        true => list(app, &results.groups, &k, &p),
    };
    body.children(problem)
        .child(toolbar(issues, results.hits.len(), is_board, &k, &p))
        .child(content)
}

fn toolbar(issues: &Issues, hits: usize, is_board: bool, k: &Kit, p: &Palette) -> El {
    let found = (!issues.search.text.is_empty()).then(|| {
        let found = match hits {
            0 => "0 of 0".to_string(),
            hits => format!("{} of {hits}", issues.looked.hit + 1),
        };
        let clear = icon_button(&icons::X, "Clear issue search", false).on_press(clear_search);
        row()
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .child(text(found).font(TEXT_XS).color(p.muted_foreground).key("issues-found"))
            .child(clear.build(k).key("issues-clear"))
    });
    let search = TextInput::new(&issues.search)
        .placeholder("Search issues")
        .label("Search issues")
        .leading_icon(&icons::SEARCH)
        .leading_icon_size(SIZE_ICON_SM)
        .text_style(TEXT_SM)
        .height(HEADING_HEIGHT)
        .width(None)
        .on_edit(|app: &mut App| &mut app[&ISSUES].search)
        .on_change(searched)
        .on_submit(|app: &mut App, tx: &mut Tx| step(app, false, tx))
        .on_key_preview(|app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            let is_back = event.key == Key::Enter && event.mods.shift;
            if is_back {
                step(app, true, tx);
            }
            is_back
        });
    let search = match found {
        Some(found) => search.trailing(found),
        None => search,
    };
    let filter = IconButton::from_el(
        icon(&icons::FILTER, SIZE_ICON).color(match issues.looked.statuses.is_empty() {
            true => p.muted_foreground,
            false => p.link,
        }),
    );
    let filter = filter.variant(IconButtonVariant::GhostMuted).help("Filter by status");
    let filter = Menu::new(FILTER)
        .trigger(filter.build(k).key("issues-filter-button"))
        .open(issues.is_open(&MenuOf::Filter))
        .on_toggle(|app: &mut App| app[&ISSUES].open_menu(MenuOf::Filter))
        .build_trigger(k);
    let (glyph, hint) = match is_board {
        true => (&icons::VIEW_LIST, "Show issue list"),
        false => (&icons::VIEW_BOARD, "Show issue board"),
    };
    let view = icon_button(glyph, hint, false).on_press(|app: &mut App| {
        change_panel(app, |panel| {
            panel.issues_view = match panel.issues_view {
                IssuesView::Board => IssuesView::List,
                IssuesView::List => IssuesView::Board,
            }
        });
    });
    let add = icon_button(&icons::PLUS, NEW, false).on_press(new_issue);
    row()
        .key("issues-toolbar")
        .w_full()
        .h(CARD_ROW_HEIGHT)
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .child(
            search
                .build(k)
                .key(SEARCH)
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .max_w(SEARCH_MAX),
        )
        .justify_between()
        .child(
            row()
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .child(filter)
                .child(view.build(k).key("issues-view"))
                .child(add.build(k).key("issues-new")),
        )
}

/// Asks for the title of a new issue. Its card shows once it is there.
fn new_issue(app: &mut App) {
    dialog::create(app, NEW, |app, title, _| app[&STORE].create_issue(title));
}

fn heading(group: &IssueGroup, is_board: bool, p: &Palette) -> El {
    let toggled = group.key.clone();
    let filled = !is_board || group.folded;
    let heading = row()
        .key(format!("issues-{}", group.key))
        .w_full()
        .h(CARD_ROW_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .center_y()
        .radius(RADIUS_MD)
        .hover_fill(hover_fill(p))
        .expanded(!group.folded)
        .focusable(true)
        .children((!is_board).then(|| chevron(!group.folded, p)))
        .child(status_icon(group.status, SIZE_ICON, p))
        .child(text(issue_label(group.status)).font(TEXT_SM_MEDIUM).color(p.foreground))
        .child(text(group.count.to_string()).font(TEXT_XS).color(p.dim));
    let heading = match filled {
        true => heading.fill(p.accent),
        false => heading
            .child(spacer())
            .child(icon(&icons::EYE, SIZE_ICON).color(p.muted_foreground)),
    };
    heading.on_press(move |app: &mut App| look(app, |looked, panel| looked.toggle(&toggled, panel)))
}

fn list(app: &App, groups: &[IssueGroup], k: &Kit, p: &Palette) -> El {
    let mut rows = vec![];
    for group in groups {
        rows.push(heading(group, false, p));
        if !group.folded {
            rows.extend(group.rows.iter().map(|row| card(&app[&ISSUES], row, false, k, p)));
        }
    }
    scrolls(
        app,
        "issues-list",
        col().label("Issues").gap(LIST_GAP).children(rows),
        k,
    )
}

fn board(app: &App, groups: &[IssueGroup], k: &Kit, p: &Palette) -> El {
    let (folded, open): (Vec<&IssueGroup>, Vec<&IssueGroup>) = groups.iter().partition(|group| group.folded);
    let columns = open.into_iter().map(|group| {
        let cards = group.rows.iter().map(|row| card(&app[&ISSUES], row, true, k, p));
        let cards = col()
            .key(format!("issues-cards-{}", group.status))
            .label(issue_label(group.status))
            .w_full()
            .shrink()
            .min_h(0.0)
            .gap(CARD_STACK_GAP)
            .scroll(ScrollSpec { stick_bottom: false })
            .children(cards);
        col()
            .key(format!("issues-open-{}", group.status))
            .w(BOARD_COLUMN)
            .max_w_full()
            .max_h_full()
            .padding(CARD_STACK_GAP)
            .radius(RADIUS_MD)
            .fill(p.accent)
            .child(heading(group, true, p))
            .child(cards)
    });
    let folded = (!folded.is_empty()).then(|| {
        let folded = folded.into_iter().map(|group| heading(group, true, p));
        col()
            .key("issues-folded")
            .w(COLUMN_WIDTH)
            .max_w_full()
            .gap(CARD_STACK_GAP)
            .children(folded)
    });
    row()
        .key("issues-board")
        .label("Issues")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll_x()
        .gap(SECTION_GAP)
        .items_start()
        .children(columns)
        .children(folded)
}

/// The key of the menu with an issue's statuses.
pub(crate) fn status_menu(issue_id: &str) -> String {
    format!("issue-status-{issue_id}")
}

/// The open menu, over the page.
pub(crate) fn menus(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let issues = &app[&ISSUES];
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let menu = match issues.menu_of.as_ref().filter(|_| issues.menu.is_open()) {
        None => return,
        Some(MenuOf::Filter) => ISSUE_ORDER.into_iter().fold(Menu::new(FILTER), |menu, status| {
            let is_chosen = issues.looked.statuses.contains(&status);
            let toggle = move |app: &mut App, tx: &mut Tx| {
                app[&ISSUES].looked.toggle_status(status);
                reveal(app, tx);
            };
            menu.item(
                MenuItem::new(issue_label(status))
                    .checked(is_chosen)
                    .on_select_tx(toggle),
            )
        }),
        Some(MenuOf::Status(issue_id)) => {
            let Some(issue) = issue(&app[&STORE], issue_id) else {
                return;
            };
            statuses(issue, &p)
                .into_iter()
                .fold(Menu::new(status_menu(issue_id)), Menu::item)
        }
        Some(MenuOf::Card(issue_id, x, y)) => {
            let Some(issue) = issue(&app[&STORE], issue_id) else {
                return;
            };
            let entries = statuses(issue, &p).into_iter().map(MenuEntry::item).collect();
            let status = MenuItem::new("Status").lead(status_icon(issue.status, SIZE_ICON_SM, &p));
            let renamed = issue_id.clone();
            let rename = MenuItem::new("Rename").key("rename").icon(&icons::SQUARE_PEN);
            let started = issue.clone();
            let start = MenuItem::new("Start an agent…").key("start-agent").icon(&icons::PLUS);
            let start = start.on_select(move |app: &mut App| start_agent(app, &started));
            Menu::new("issue-menu")
                .at(*x, *y)
                .item(start)
                .separator()
                .item(status.key("status").submenu_entries(entries))
                .item(rename.on_select_tx(move |app: &mut App, tx: &mut Tx| start_rename(app, &renamed, tx)))
        }
    };
    menu.open_state(&issues.menu, |app: &mut App| &mut app[&ISSUES].menu)
        .build_overlay(&k, over);
}

/// Opens the start page for an agent on this issue.
pub(crate) fn start_agent(app: &mut App, issue: &IssueInfo) {
    let name = format!("I-{} {}", issue.number, *issue.title);
    app[&STORE].open_start_with(name, issue_task(issue), Some(issue));
}

fn statuses(issue: &IssueInfo, p: &Palette) -> Vec<MenuItem> {
    let item = |status: IssueStatus| {
        let (is_now, issue) = (issue.status == status, issue.clone());
        MenuItem::new(issue_label(status))
            .lead(status_icon(status, SIZE_ICON_SM, p))
            .checked(is_now)
            .on_select(move |app: &mut App| {
                if !is_now {
                    app[&STORE].set_issue_status(&issue, status);
                }
            })
    };
    ISSUE_ORDER.into_iter().map(item).collect()
}
