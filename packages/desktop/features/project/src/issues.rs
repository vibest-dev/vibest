//! The panel's Issues: the project's issues by status, in a list where one column fits, and on a board of whole columns
//! where there is room. A search walks its matches. The page of one issue is in a file of its own.

use std::collections::HashSet;

use rune::{Cx, El, Key, KeyEvent, ScrollSpec, TextEdit, Tx, col, icon, row, spacer, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _, Menu, MenuEntry, MenuItem, MenuState, TextInput};
use vibest_api::types::{IssueInfo, IssueStatus};
use vibest_client::issue_links::Links;
use vibest_client::pulls_page::PullsPage;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::focus::{ISSUE_ORDER, issue_label};
use vibest_state::issue_search::IssueSearch;
use vibest_state::issues::{IssueGroup, IssueLinks, IssueResults, issue_results, whole_columns};
use vibest_state::panel_data::NO_PROJECT;
use vibest_state::panel_state::{IssuesView, PanelItem, PanelState};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::github_pull;
use vibest_state::start::issue_task;
use vibest_ui::parts::{chevron, hover_fill, icon_button, pane_text, pill, status_icon};
use vibest_ui::style::{
    BODY, BODY_MEDIUM, CARD_INSET_X, CHROME_ICON, COLUMN_MAX, COLUMN_MIN, CONTROL_INSET_X, EDGE, GAP, HIT_BOX,
    INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, LINE_GAP, META, RADIUS, SEARCH_MAX, TAB_HEIGHT,
};
use vibest_ui::theme::Palette;
use vibest_ui::{dialog, icons};

use crate::issue_card::Cards;
use crate::{CARD_STACK_GAP, PANEL_INSET, change_panel, scrolls};

/// From so many columns on the toolbar has room for those out of sight.
const WIDE: usize = 4;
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
    /// The status of the issue with this id, on its page or on its card.
    Status {
        issue_id: String,
        on_page: bool,
    },
    /// A right-click on the card of the issue with this id.
    Card(String, f32, f32),
}

/// A title that is being changed.
pub(crate) struct Rename {
    pub issue_id: String,
    /// On the page of the issue, not on its card.
    pub on_page: bool,
    pub title: TextEdit,
}

#[derive(Default)]
pub(crate) struct Issues {
    search: TextEdit,
    /// What the search looks for, and which project the rest is of.
    pub looked: IssueSearch,
    pub rename: Option<Rename>,
    links: Links,
    pulls: PullsPage,
    /// Whether an issue on screen has a pull request, whose title and state GitHub knows.
    asks_pulls: bool,
    /// The issues whose page shows the agents that ended.
    pub ended: HashSet<String>,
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

    pub fn links<'a>(&'a self, store: &'a Store) -> IssueLinks<'a> {
        let pulls = self.pulls.list().and_then(|pulls| pulls.list.value.as_ref());
        let pulls = pulls.map_or(&[][..], |list| &list.rows);
        self.links.of(&store.snapshot().state.sessions, pulls)
    }

    fn results<'a>(&'a self, store: &'a Store, columns: usize) -> IssueResults<'a> {
        let issues = store.project().map_or(&[][..], |data| &data.issues);
        issue_results(issues, &self.links(store), &self.looked.filter(columns, store.panel()))
    }

    /// Reads of the pull requests only while one is on screen.
    fn pulls_shown(&self) -> Option<&'static PanelItem> {
        const LIST: &PanelItem = &PanelItem::Tab(PanelTab::Prs);
        self.asks_pulls.then_some(LIST)
    }
}

pub(crate) fn issue<'a>(store: &'a Store, issue_id: &str) -> Option<&'a IssueInfo> {
    let mut issues = store.project()?.issues.iter();
    issues.find(|issue| issue.issue_id.as_str() == issue_id)
}

/// The key of an issue's card.
pub(crate) fn key(issue_id: &str) -> String {
    format!("issue-{issue_id}")
}

/// How many whole columns a page this wide has room for.
fn fitting(width: f32) -> usize {
    whole_columns(width - 2.0 * PANEL_INSET, COLUMN_MIN, GAP)
}

pub(crate) fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let mut has_news = app[&ISSUES].links.has_news();
    if has_news {
        app[&ISSUES].links.poll();
    }
    let shown = app[&ISSUES].pulls_shown();
    if app[&ISSUES].pulls.has_news(&app[&STORE], shown) {
        let mut pulls = std::mem::take(&mut app[&ISSUES].pulls);
        pulls.poll(&app[&STORE], shown);
        app[&ISSUES].pulls = pulls;
        has_news = true;
    }
    let versions = |app: &App| (app.version(&STORE), app.version(&ISSUES));
    let mut is_other = false;
    if app[&FOLLOWED] != versions(app) {
        is_other = follow(app);
        app[&FOLLOWED] = versions(app);
    }
    has_news || is_other
}

/// Another project comes with its own search, and what the issues on screen link to is read. Whether the page looks for
/// something else now.
fn follow(app: &mut App) -> bool {
    let store = &app[&STORE];
    let is_issues = |item: &PanelItem| item.page() == PanelTab::Issues;
    let is_shown = store.panel_visible() && store.panel().layout.visible().any(is_issues);
    let Some(data) = store.project().filter(|_| is_shown) else {
        if app[&ISSUES].asks_pulls {
            app[&ISSUES].asks_pulls = false;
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
        issues.pulls = PullsPage::default();
        issues.ended.clear();
    }
    let (store, issues) = (&app[&STORE], &app[&ISSUES]);
    let items = store.panel().layout.visible().filter_map(PanelItem::file);
    let pages = items.filter(|file| file.issue.is_some());
    let mut shown: Vec<IssueInfo> = pages.filter_map(|file| issue(store, &file.path)).cloned().collect();
    if store.shows(PanelTab::Issues) {
        let groups = issues.results(store, issues.looked.columns).groups;
        let rows = groups.iter().flat_map(|group| &group.rows);
        shown.extend(rows.map(|row| row.issue.clone()));
    }
    let mut artifacts = shown.iter().flat_map(|issue| &issue.artifacts);
    let asks_pulls = artifacts.any(|reference| github_pull(reference).is_some());
    let mut links = std::mem::take(&mut app[&ISSUES].links);
    links.read(&app[&STORE], &shown);
    let issues = &mut app[&ISSUES];
    (issues.links, issues.asks_pulls) = (links, asks_pulls);
    is_another
}

/// Changes what is looked for, and the panel of the project, which remembers its folds.
fn look(app: &mut App, change: impl FnOnce(&mut IssueSearch, &mut PanelState)) {
    let mut looked = std::mem::take(&mut app[&ISSUES].looked);
    change_panel(app, |panel| change(&mut looked, panel));
    app[&ISSUES].looked = looked;
}

/// Brings the open column of a status in sight.
fn bring(app: &mut App, status: IssueStatus) {
    let issues = &app[&ISSUES];
    let at = issues.results(&app[&STORE], issues.looked.columns).open_at(status);
    if let Some(at) = at {
        app[&ISSUES].looked.bring(at);
    }
}

/// Scrolls to the current match.
fn reveal(app: &mut App, tx: &mut Tx) {
    let issues = &app[&ISSUES];
    let results = issues.results(&app[&STORE], issues.looked.columns);
    let Some((card, status)) = results
        .hits
        .get(issues.looked.hit)
        .map(|issue| (key(issue.issue_id.as_str()), issue.status))
    else {
        return;
    };
    bring(app, status);
    tx.scroll_into_view_in(PAGE, card);
}

fn searched(app: &mut App, tx: &mut Tx) {
    let issues = &mut app[&ISSUES];
    issues.looked.search(&issues.search.text);
    reveal(app, tx);
}

fn step(app: &mut App, back: bool, tx: &mut Tx) {
    let issues = &app[&ISSUES];
    let hits = issues.results(&app[&STORE], issues.looked.columns).hits.len();
    app[&ISSUES].looked.step(back, hits);
    reveal(app, tx);
}

fn clear_search(app: &mut App, tx: &mut Tx) {
    app[&ISSUES].search = TextEdit::default();
    searched(app, tx);
    tx.focus(SEARCH, false);
}

pub(crate) fn start_rename(app: &mut App, issue_id: &str, on_page: bool, tx: &mut Tx) {
    let title = issue(&app[&STORE], issue_id).map(|issue| issue.title.to_string());
    app[&ISSUES].rename = title.map(|title| Rename {
        issue_id: issue_id.into(),
        on_page,
        title: TextEdit::new(title),
    });
    // The menu that closes takes the keyboard along, so the field asks for it.
    tx.focus_when_shown(TITLE, false);
}

pub(crate) fn save_title(app: &mut App) {
    let Some(Rename { issue_id, title, .. }) = &app[&ISSUES].rename else {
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
    let problem = problem.map(|problem| text(problem).font(META).color(p.muted).wrap().w_full());
    let body = col()
        .key(PAGE)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(PANEL_INSET)
        .gap(CARD_STACK_GAP)
        .on_layout(|app: &mut App, [_, _, width, _]| {
            let columns = fitting(width);
            if app[&ISSUES].looked.columns != columns {
                app[&ISSUES].looked.columns = columns;
            }
        });
    if data.issues.is_empty() {
        return match (problem, data.loading) {
            (Some(problem), _) => body.child(problem),
            (None, true) => body.child(text("Loading issues…").font(BODY).color(p.muted)),
            (None, false) => body
                .center()
                .child(text("Nothing to track yet").font(BODY_MEDIUM).color(p.foreground))
                .child(
                    text("Ask your agent to create an issue and track its progress here.")
                        .font(BODY)
                        .color(p.muted)
                        .wrap(),
                )
                .child(pill(NEW, true).on_press(new_issue).build(&k).key("issues-new")),
        };
    }
    let columns = cx.layout_size(PAGE).map_or(0, |[width, _]| fitting(width));
    let results = issues.results(store, columns);
    let is_board = issues.looked.view(columns, store.panel()) == IssuesView::Board;
    let cards = Cards {
        store,
        issues,
        current: results.hits.get(issues.looked.hit).copied(),
        is_board,
        with_age: is_board || columns > 1,
        k: &k,
        p: &p,
    };
    let (board, away) = match is_board {
        true => results.columns(issues.looked.first, columns),
        false => (vec![], vec![]),
    };
    let away = (!away.is_empty()).then(|| {
        row()
            .key("issues-away")
            .label("Columns out of sight")
            .flex_wrap()
            .gap(INLINE_GAP_TIGHT)
            .children(away.into_iter().map(|group| counter(group, &p)))
    });
    let (beside, below) = match columns >= WIDE {
        true => (away, None),
        false => (None, away),
    };
    let content = match is_board {
        _ if results.groups.is_empty() => col()
            .key("issues-none")
            .px(CONTROL_INSET_X)
            .child(text("No matching issues").font(BODY).color(p.muted)),
        true => row()
            .key("issues-board")
            .label("Issues")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .gap(GAP)
            .items_start()
            .children(board.into_iter().map(|group| column(&cards, group))),
        false => scrolls(app, "issues-list", list(&cards, &results.groups), &k),
    };
    body.children(problem)
        .child(toolbar(
            issues,
            results.hits.len(),
            (columns > 1).then_some(is_board),
            beside,
            &k,
            &p,
        ))
        .children(below)
        .child(content)
}

/// `is_board` is None where only the list fits.
fn toolbar(issues: &Issues, hits: usize, is_board: Option<bool>, away: Option<El>, k: &Kit, p: &Palette) -> El {
    let found = (!issues.search.text.is_empty()).then(|| {
        let found = match hits {
            0 => "0 of 0".to_string(),
            hits => format!("{} of {hits}", issues.looked.hit + 1),
        };
        let clear = icon_button(&icons::X, "Clear issue search", false).on_press(clear_search);
        row()
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .child(text(found).font(META).color(p.muted).key("issues-found"))
            .child(clear.build(k).key("issues-clear"))
    });
    let search = TextInput::new(&issues.search)
        .placeholder("Search issues")
        .label("Search issues")
        .leading_icon(&icons::SEARCH)
        .leading_icon_size(INLINE_ICON)
        .text_style(BODY)
        .height(TAB_HEIGHT)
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
    let filter = IconButton::from_el(icon(&icons::FILTER, CHROME_ICON).color(
        match issues.looked.statuses.is_empty() {
            true => p.muted,
            false => p.accent,
        },
    ));
    let filter = filter.variant(IconButtonVariant::GhostMuted).help("Filter by status");
    let filter = Menu::new(FILTER)
        .trigger(filter.build(k).key("issues-filter-button"))
        .open(issues.is_open(&MenuOf::Filter))
        .on_toggle(|app: &mut App| app[&ISSUES].open_menu(MenuOf::Filter))
        .build_trigger(k);
    let view = is_board.map(|is_board| {
        let (glyph, hint) = match is_board {
            true => (&icons::VIEW_LIST, "Show issue list"),
            false => (&icons::VIEW_BOARD, "Show issue board"),
        };
        icon_button(glyph, hint, false)
            .on_press(|app: &mut App| look(app, IssueSearch::turn))
            .build(k)
            .key("issues-view")
    });
    let add = icon_button(&icons::PLUS, NEW, false).on_press(new_issue);
    let search = search.build(k).key(SEARCH).grow(1.0).shrink().min_w(0.0);
    row()
        .key("issues-toolbar")
        .w_full()
        .h(TAB_HEIGHT + EDGE)
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .child(
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .child(search.max_w(SEARCH_MAX))
                .children(away),
        )
        .child(filter)
        .children(view)
        .child(add.build(k).key("issues-new"))
}

/// Asks for the title of a new issue. Its page opens once it is there.
fn new_issue(app: &mut App) {
    dialog::create(app, NEW, |app, title, _| app[&STORE].create_issue(title));
}

/// The status and the number of a group.
fn named(group: &IssueGroup, p: &Palette) -> [El; 3] {
    [
        status_icon(group.status, CHROME_ICON, p),
        text(issue_label(group.status)).font(BODY_MEDIUM).color(p.foreground),
        text(group.count.to_string()).font(META).color(p.dim),
    ]
}

/// Opens and folds a group of the list, and puts a column of the board away.
fn heading(group: &IssueGroup, is_board: bool, p: &Palette) -> El {
    let status = group.status;
    let heading = row()
        .key(format!("issues-{}", group.key))
        .w_full()
        .h(TAB_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .center_y()
        .radius(RADIUS)
        .hover_fill(hover_fill(p))
        .expanded(!group.folded)
        .focusable(true)
        .on_press(move |app: &mut App| look(app, |looked, panel| looked.toggle(status, panel)));
    match is_board {
        true => heading
            .help("Put this column away")
            .children(named(group, p))
            .child(spacer())
            .child(icon(&icons::EYE, CHROME_ICON).color(p.muted)),
        false => heading
            .fill(p.hover)
            .child(chevron(!group.folded, p))
            .children(named(group, p)),
    }
}

/// A column of the board that is out of sight. A click brings it back.
fn counter(group: &IssueGroup, p: &Palette) -> El {
    let (status, folded) = (group.status, group.folded);
    row()
        .key(format!("issues-{}", group.key))
        .h(HIT_BOX)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(RADIUS)
        .hover_group()
        .hover_fill(p.hover)
        .help("Show this column")
        .label(format!("{} {}", issue_label(status), group.count))
        .focusable(true)
        .child(status_icon(status, INLINE_ICON, p))
        .child(
            text(issue_label(status))
                .font(META)
                .color(p.muted)
                .group_color(p.foreground),
        )
        .child(text(group.count.to_string()).font(META).color(p.dim))
        .on_press(move |app: &mut App| {
            if folded {
                look(app, |looked, panel| looked.toggle(status, panel));
            }
            bring(app, status);
        })
}

/// The issues of an open group, and twenty more of what is over with each press.
fn rows(cards: &Cards, group: &IssueGroup) -> Vec<El> {
    let status = group.status;
    let mut rows: Vec<El> = group.rows.iter().map(|row| cards.card(row)).collect();
    if !group.folded && group.rows.len() < group.count {
        let more = pill("Show more", false)
            .on_press(move |app: &mut App| app[&ISSUES].looked.show_more(status))
            .build(cards.k)
            .key(format!("issues-more-{status}"));
        rows.push(row().px(CONTROL_INSET_X).py(INLINE_GAP_TIGHT).child(more));
    }
    rows
}

/// The heading of a group stays in sight while the group is.
fn list(cards: &Cards, groups: &[IssueGroup]) -> El {
    let groups = groups.iter().map(|group| {
        let heading = heading(group, false, cards.p);
        let heading = row().w_full().sticky_top(0.0).fill(cards.p.background).child(heading);
        col()
            .key(format!("issues-group-{}", group.status))
            .w_full()
            .gap(LINE_GAP)
            .child(heading)
            .children(rows(cards, group))
    });
    col().label("Issues").gap(EDGE).pb(CARD_INSET_X).children(groups)
}

/// The columns in sight share the room.
fn column(cards: &Cards, group: &IssueGroup) -> El {
    let scrolled = col()
        .key(format!("issues-cards-{}", group.status))
        .label(issue_label(group.status))
        .w_full()
        .shrink()
        .min_h(0.0)
        .gap(CARD_STACK_GAP)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(rows(cards, group));
    col()
        .key(format!("issues-open-{}", group.status))
        .grow(1.0)
        .flex_basis(0.0)
        .min_w(0.0)
        .max_w(COLUMN_MAX)
        .max_h_full()
        .padding(CARD_STACK_GAP)
        .gap(CARD_STACK_GAP)
        .radius(RADIUS)
        .fill(cards.p.hover)
        .child(heading(group, true, cards.p))
        .child(scrolled)
}

/// Lets a button open the menu with the statuses of an issue.
pub(crate) fn opens_statuses(issues: &Issues, issue_id: &str, on_page: bool, button: El, k: &Kit) -> El {
    let of = MenuOf::Status {
        issue_id: issue_id.into(),
        on_page,
    };
    Menu::new(status_menu(issue_id, on_page))
        .trigger(button)
        .open(issues.is_open(&of))
        .on_toggle(move |app: &mut App| app[&ISSUES].open_menu(of.clone()))
        .build_trigger(k)
}

fn status_menu(issue_id: &str, on_page: bool) -> String {
    match on_page {
        true => format!("issue-page-status-{issue_id}"),
        false => format!("issue-status-{issue_id}"),
    }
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
        Some(MenuOf::Status { issue_id, on_page }) => {
            let Some(issue) = issue(&app[&STORE], issue_id) else {
                return;
            };
            statuses(issue, &p)
                .into_iter()
                .fold(Menu::new(status_menu(issue_id, *on_page)), Menu::item)
        }
        Some(MenuOf::Card(issue_id, x, y)) => {
            let Some(issue) = issue(&app[&STORE], issue_id) else {
                return;
            };
            let entries = statuses(issue, &p).into_iter().map(MenuEntry::item).collect();
            let status = MenuItem::new("Status").lead(status_icon(issue.status, INLINE_ICON, &p));
            let renamed = issue_id.clone();
            let rename = MenuItem::new("Rename").key("rename").icon(&icons::SQUARE_PEN);
            let rename = rename.on_select_tx(move |app: &mut App, tx: &mut Tx| start_rename(app, &renamed, false, tx));
            let started = issue.clone();
            let start = MenuItem::new("Start an agent…").key("start-agent").icon(&icons::PLUS);
            let start = start.on_select(move |app: &mut App| start_agent(app, &started));
            Menu::new("issue-menu")
                .at(*x, *y)
                .item(start)
                .separator()
                .item(status.key("status").submenu_entries(entries))
                .item(rename)
        }
    };
    menu.open_state(&issues.menu, |app: &mut App| &mut app[&ISSUES].menu)
        .build_overlay(&k, over);
}

fn statuses(issue: &IssueInfo, p: &Palette) -> Vec<MenuItem> {
    let item = |status: IssueStatus| {
        let (is_now, issue) = (issue.status == status, issue.clone());
        MenuItem::new(issue_label(status))
            .lead(status_icon(status, INLINE_ICON, p))
            .checked(is_now)
            .on_select(move |app: &mut App| {
                if !is_now {
                    app[&STORE].set_issue_status(&issue, status);
                }
            })
    };
    ISSUE_ORDER.into_iter().map(item).collect()
}

/// Opens the start page for an agent on this issue.
pub(crate) fn start_agent(app: &mut App, issue: &IssueInfo) {
    let name = format!("I-{} {}", issue.number, *issue.title);
    app[&STORE].open_start_with(name, issue_task(issue), Some(issue));
}
