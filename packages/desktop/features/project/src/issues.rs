//! The panel's Issues: the project's issues by status, in a list where one column fits, and on a board of whole columns
//! where there is room. A search walks its matches. The page of one issue is in a file of its own.

use std::collections::HashSet;

use rune::{Cx, El, Key, KeyEvent, TextEdit, Tx, col, icon, row, spacer, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuEntry, MenuItem, MenuState, TextInput};
use vibest_api::types::IssueStatus;
use vibest_client::issue_links::Links;
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::focus::{ISSUE_ORDER, issue_label};
use vibest_state::issue_search::IssueSearch;
use vibest_state::issues::{IssueGroup, IssueLinks, IssueResults, issue_results, whole_columns};
use vibest_state::panel_data::NO_PROJECT;
use vibest_state::panel_state::{IssuesView, PanelItem, PanelState};
use vibest_state::panel_tabs::{IssueRef, PanelTab};
use vibest_state::start::issue_task;
use vibest_ui::beside::{ListWidth, PageEdge, Side, beside, keeps_on_double, narrow_list};
use vibest_ui::look::for_menu;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{
    chevron, counted_label, empty_state, icon_button, icon_place, inline_icon_button, list_row, pane_text, pill,
    status_icon,
};
use vibest_ui::style::{
    BUTTON_XS_HEIGHT, EDGE, GAP, INLINE_GAP_TIGHT, LIST_ROW_PADDING, RADIUS_LG, RADIUS_MD, RADIUS_SM, SIZE_ICON_SM,
    SIZE_LIST, SIZE_TOOLBAR, SPACING_0_5, SPACING_1, SPACING_2, SPACING_3, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{dialog, icons};

use crate::issue_card::Cards;
use crate::{change_panel, issue_page, pulls, scrolls, scrolls_beyond, unread_tone};

/// From so many columns on the toolbar has room for those out of sight.
const WIDE: usize = 4;
/// Between which the columns of the board stay.
const COLUMN_MIN: f32 = 240.0;
const COLUMN_MAX: f32 = 400.0;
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
    /// The status of this issue, on its page or on its card.
    Status {
        at: IssueRef,
        on_page: bool,
    },
    /// A right-click on the card of this issue.
    Card(IssueRef, f32, f32),
}

/// A title that is being changed.
pub(crate) struct Rename {
    pub at: IssueRef,
    /// On the page of the issue, not on its card.
    pub on_page: bool,
    pub title: TextEdit,
}

pub(crate) struct Issues {
    search: TextEdit,
    /// What the search looks for, and which project the rest is of.
    pub looked: IssueSearch,
    pub rename: Option<Rename>,
    links: Links,
    /// The issues whose page shows the agents that ended.
    pub ended: HashSet<String>,
    list_width: ListWidth,
    menu: MenuState,
    menu_of: Option<MenuOf>,
}

impl Default for Issues {
    fn default() -> Self {
        Self {
            search: TextEdit::default(),
            looked: IssueSearch::default(),
            rename: None,
            links: Links::default(),
            ended: HashSet::new(),
            list_width: ListWidth::of(SIZE_LIST),
            menu: MenuState::default(),
            menu_of: None,
        }
    }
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
}

/// What the links of the issues point at.
pub(crate) fn links(app: &App) -> IssueLinks<'_> {
    app[&ISSUES].links.of(&app[&STORE], pulls(app))
}

fn results(app: &App, columns: usize) -> IssueResults<'_> {
    let store = &app[&STORE];
    let issues = store.project().map_or(&[][..], |data| &data.issues);
    issue_results(issues, &links(app), &app[&ISSUES].looked.filter(columns, store.panel()))
}

/// The key of an issue's card.
pub(crate) fn key(issue_id: &str) -> String {
    format!("issue-{issue_id}")
}

/// How many whole columns a page this wide has room for.
fn fitting(width: f32) -> usize {
    whole_columns(width - 2.0 * EDGE, COLUMN_MIN, GAP)
}

pub(crate) fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let has_news = app[&ISSUES].links.has_news();
    if has_news {
        app[&ISSUES].links.poll();
    }
    let versions = |app: &App| (app.version(&STORE), app.version(&ISSUES));
    let mut is_other = false;
    if app[&FOLLOWED] != versions(app) {
        is_other = follow(app);
        app[&FOLLOWED] = versions(app);
    }
    has_news || is_other
}

/// Another project comes with its own search, and what the issues that are open link to is read. Whether the page looks
/// for something else now.
fn follow(app: &mut App) -> bool {
    let store = &app[&STORE];
    let is_issues = |item: &PanelItem| item.page() == PanelTab::Issues;
    let is_shown = store.panel_visible() && store.panel().layout.visible().any(is_issues);
    let Some(data) = store.project().filter(|_| is_shown) else {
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
        issues.ended.clear();
    }
    let mut links = std::mem::take(&mut app[&ISSUES].links);
    let mut past = vec![];
    {
        let store = &app[&STORE];
        let list_open = store
            .shows(PanelTab::Issues)
            .then(|| store.panel().lists.open(PanelTab::Issues))
            .flatten();
        let pages = store
            .panel()
            .layout
            .visible()
            .filter_map(PanelItem::file)
            .chain(list_open);
        for at in pages.filter_map(|file| file.issue.as_ref()) {
            if let Some(issue) = store.issue(at) {
                past.extend(links.read(store, &at.environment_id, issue));
            }
        }
    }
    app[&ISSUES].links = links;
    for (environment_id, session_id, again) in past {
        app[&STORE].read_past_session(&environment_id, &session_id, again);
    }
    is_another
}

/// Changes what is looked for, and the panel of the project, which remembers its folds.
fn look(app: &mut App, change: impl FnOnce(&mut IssueSearch, &mut PanelState)) {
    let mut looked = std::mem::take(&mut app[&ISSUES].looked);
    change_panel(app, |panel| change(&mut looked, panel));
    app[&ISSUES].looked = looked;
}

/// How many columns the Issues list draws right now: 1 while an issue stands beside it.
fn drawn_columns(app: &App) -> usize {
    match app[&STORE].panel().lists.open(PanelTab::Issues).is_some() {
        true => 1,
        false => app[&ISSUES].looked.columns,
    }
}

/// Brings the open column of a status in sight.
fn bring(app: &mut App, status: IssueStatus) {
    let at = results(app, drawn_columns(app)).open_at(status);
    if let Some(at) = at {
        app[&ISSUES].looked.bring(at);
    }
}

/// Stands at a match, the next or the previous one with `back`, and scrolls to it.
fn stand(app: &mut App, back: Option<bool>, tx: &mut Tx) {
    let columns = drawn_columns(app);
    let looked = &app[&ISSUES].looked;
    let is_board = looked.view(columns, app[&STORE].panel()) == IssuesView::Board;
    let results = results(app, columns);
    let hit = back.map_or(looked.hit, |back| looked.beside(back, results.hits.len()));
    let Some(issue) = results.hits.get(hit) else {
        return;
    };
    let (card, column) = (key(issue.issue_id.as_str()), results.open_at(issue.status));
    let looked = &mut app[&ISSUES].looked;
    looked.hit = hit;
    if is_board && let Some(at) = column {
        looked.bring(at);
    }
    tx.scroll_into_view_in(PAGE, card);
}

fn searched(app: &mut App, tx: &mut Tx) {
    let issues = &mut app[&ISSUES];
    issues.looked.search(&issues.search.text);
    stand(app, None, tx);
}

fn clear_search(app: &mut App, tx: &mut Tx) {
    app[&ISSUES].search = TextEdit::default();
    searched(app, tx);
    tx.focus(SEARCH, false);
}

pub(crate) fn start_rename(app: &mut App, at: &IssueRef, on_page: bool, tx: &mut Tx) {
    let title = app[&STORE].issue(at).map(|issue| issue.title.to_string());
    app[&ISSUES].rename = title.map(|title| Rename {
        at: at.clone(),
        on_page,
        title: TextEdit::new(title),
    });
    // The menu that closes takes the keyboard along, so the field asks for it.
    tx.focus_when_shown(TITLE, false);
}

pub(crate) fn save_title(app: &mut App) {
    let Some(Rename { at, title, .. }) = &app[&ISSUES].rename else {
        return;
    };
    let title = title.text.trim().to_string();
    if title.is_empty() {
        return;
    }
    let store = &app[&STORE];
    if store.issue(at).is_some_and(|issue| *issue.title != title) {
        store.set_issue_title(at.clone(), title);
    }
    app[&ISSUES].rename = None;
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let (store, issues) = (&app[&STORE], &app[&ISSUES]);
    let Some(data) = store.project() else {
        return pane_text(NO_PROJECT, p.muted_foreground);
    };
    let outer = keeps_on_double(
        col()
            .key(PAGE)
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .on_layout(|app: &mut App, [_, _, width, _]| {
                let columns = fitting(width);
                if app[&ISSUES].looked.columns != columns {
                    app[&ISSUES].looked.columns = columns;
                }
            }),
        PanelTab::Issues,
        |app, file, _| app[&STORE].keep_list_item(PanelTab::Issues, file),
    );
    let open = store
        .panel()
        .lists
        .open(PanelTab::Issues)
        .and_then(|file| file.issue.as_deref());
    let shown = match open {
        None => list_body(app, cx, data, None, false, &k, &p).key("issues-full"),
        Some(at) if narrow_list(cx, PAGE) => col()
            .key("issues-narrow")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(issue_page::view(app, cx, at, Some(PageEdge::Back))),
        Some(at) => {
            let list_shown = store.panel().lists.list_shown(PanelTab::Issues);
            let shown = issue_page::view(app, cx, at, Some(PageEdge::ListToggle(list_shown)));
            let side = list_shown.then(|| list_body(app, cx, data, Some(at), true, &k, &p));
            beside(
                cx,
                Side::Right,
                shown,
                side,
                "issues-list-edge",
                issues.list_width,
                |app| &mut app[&ISSUES].list_width,
            )
        }
    };
    at_once(outer.child(at_once(shown)))
}

fn list_body(
    app: &App,
    cx: &Cx<App>,
    data: &vibest_client::store::ProjectData,
    open: Option<&IssueRef>,
    is_side: bool,
    k: &Kit,
    p: &Palette,
) -> El {
    let (store, issues) = (&app[&STORE], &app[&ISSUES]);
    let problem = data.problem.as_deref();
    let tone = unread_tone(app, &data.member.place.environment_id, p);
    let problem = problem.map(|problem| text(problem).font(TEXT_SM).color(tone).wrap().w_full());
    let body = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(EDGE)
        .pb(EDGE)
        .gap(SPACING_1);
    if data.issues.is_empty() {
        return match (problem, data.loading) {
            (Some(problem), _) => body.child(problem),
            (None, true) => body.child(text("Loading issues…").font(TEXT_SM).color(p.muted_foreground)),
            (None, false) => body
                .center()
                .gap(SPACING_3)
                .child(
                    empty_state(
                        "Nothing to track yet",
                        "Ask your agent to create an issue and track its progress here.",
                        p,
                    )
                    .h_fit(),
                )
                .child(pill(NEW, true).on_press(new_issue).build(k).key("issues-new")),
        };
    }
    let columns = if is_side {
        1
    } else {
        cx.layout_size(PAGE).map_or(0, |[width, _]| fitting(width))
    };
    let results = results(app, columns);
    let is_board = issues.looked.view(columns, store.panel()) == IssuesView::Board;
    let cards = Cards {
        app,
        environment_id: &data.member.place.environment_id,
        issues,
        current: results.hits.get(issues.looked.hit).copied(),
        open,
        is_board,
        with_age: is_board || columns > 1,
        k,
        p,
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
            .children(away.into_iter().map(|group| counter(group, p)))
    });
    let (beside, below) = match columns >= WIDE {
        true => (away, None),
        false => (None, away),
    };
    let content = match is_board {
        _ if results.groups.is_empty() => col()
            .key("issues-none")
            .px(LIST_ROW_PADDING)
            .child(text("No matching issues").font(TEXT_SM).color(p.muted_foreground)),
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
        false => scrolls(app, "issues-list", list(&cards, &results.groups), k),
    };
    body.children(problem)
        .child(toolbar(
            issues,
            results.hits.len(),
            (columns > 1).then_some(is_board),
            beside,
            k,
            p,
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
        let clear = inline_icon_button(&icons::X, "Clear issue search", false).on_press(clear_search);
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
        .width(None)
        .on_edit(|app: &mut App| &mut app[&ISSUES].search)
        .on_change(searched)
        .on_submit(|app: &mut App, tx: &mut Tx| stand(app, Some(false), tx))
        .on_key_preview(|app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            let is_back = event.key == Key::Enter && event.mods.shift;
            if is_back {
                stand(app, Some(true), tx);
            }
            is_back
        });
    let search = match found {
        Some(found) => search.trailing(found),
        None => search,
    };
    let is_filtered = !issues.looked.statuses.is_empty();
    let filter = icon_button(&icons::FILTER, "Filter by status", is_filtered);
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
        .h(SIZE_TOOLBAR)
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .child(
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .child(search.max_w(SIZE_LIST))
                .children(away),
        )
        .child(filter)
        .children(view)
        .child(add.build(k).key("issues-new"))
}

/// Asks for the title of a new issue. Its page opens once it is there.
fn new_issue(app: &mut App) {
    dialog::create(app, NEW, "Title", |app, title, _| app[&STORE].create_issue(title));
}

/// The status and the number of a group.
fn named(group: &IssueGroup, p: &Palette) -> [El; 2] {
    [
        icon_place(status_icon(group.status, SIZE_ICON_SM, p)),
        counted_label(issue_label(group.status), &group.count.to_string(), p),
    ]
}

/// Opens and folds a group of the list, and puts a column of the board away.
fn heading(group: &IssueGroup, is_board: bool, p: &Palette) -> El {
    let status = group.status;
    let heading = list_row(false, p)
        .key(format!("issues-{}", group.key))
        .expanded(!group.folded)
        .focusable(true)
        .on_press(move |app: &mut App| {
            let columns = drawn_columns(app);
            look(app, |looked, panel| looked.toggle(columns, status, panel));
        });
    match is_board {
        true => heading
            .radius(RADIUS_SM)
            .help("Put this column away")
            .children(named(group, p))
            .child(spacer())
            .child(icon(&icons::EYE, SIZE_ICON_SM).color(p.muted_foreground)),
        false => heading
            .child(icon_place(chevron(!group.folded, p)))
            .children(named(group, p)),
    }
}

/// A column of the board that is out of sight. A click brings it back.
fn counter(group: &IssueGroup, p: &Palette) -> El {
    let (status, folded) = (group.status, group.folded);
    row()
        .key(format!("issues-{}", group.key))
        .h(BUTTON_XS_HEIGHT)
        .px(SPACING_2)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(RADIUS_MD)
        .hover_group()
        .hover_fill(p.accent)
        .help("Show this column")
        .label(format!("{} {}", issue_label(status), group.count))
        .focusable(true)
        .child(status_icon(status, SIZE_ICON_SM, p))
        .child(
            text(issue_label(status))
                .font(TEXT_XS_MEDIUM)
                .color(p.muted_foreground)
                .group_color(p.foreground),
        )
        .child(text(group.count.to_string()).font(TEXT_XS).color(p.muted_foreground))
        .on_press(move |app: &mut App| {
            if folded {
                let columns = drawn_columns(app);
                look(app, |looked, panel| looked.toggle(columns, status, panel));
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
        rows.push(row().px(LIST_ROW_PADDING).py(SPACING_1).child(more));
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
            .gap(SPACING_0_5)
            .child(heading)
            .children(rows(cards, group))
    });
    col().label("Issues").gap(SPACING_2).pb(SPACING_2).children(groups)
}

/// The columns in sight share the room.
fn column(cards: &Cards, group: &IssueGroup) -> El {
    let stack = col()
        .label(issue_label(group.status))
        .gap(SPACING_1)
        .children(rows(cards, group));
    let name = format!("issues-cards-{}", group.status);
    col()
        .key(format!("issues-open-{}", group.status))
        .grow(1.0)
        .flex_basis(0.0)
        .min_w(0.0)
        .max_w(COLUMN_MAX)
        .max_h_full()
        .padding(SPACING_1)
        .gap(SPACING_1)
        .radius(RADIUS_LG)
        .fill(cards.p.accent)
        .child(heading(group, true, cards.p))
        .child(scrolls_beyond(cards.app, &name, stack, cards.k))
}

/// Lets a button open the menu with the statuses of an issue.
pub(crate) fn opens_statuses(issues: &Issues, at: &IssueRef, on_page: bool, button: El, k: &Kit) -> El {
    let of = MenuOf::Status {
        at: at.clone(),
        on_page,
    };
    Menu::new(status_menu(&at.issue_id, on_page))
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
                stand(app, None, tx);
            };
            menu.item(
                MenuItem::new(issue_label(status))
                    .checked(is_chosen)
                    .on_select_tx(toggle),
            )
        }),
        Some(MenuOf::Status { at, on_page }) => {
            let Some(issue) = app[&STORE].issue(at) else {
                return;
            };
            statuses(at, issue.status, &p)
                .into_iter()
                .fold(Menu::new(status_menu(&at.issue_id, *on_page)), Menu::item)
        }
        Some(MenuOf::Card(at, x, y)) => {
            let Some(issue) = app[&STORE].issue(at) else {
                return;
            };
            let entries = statuses(at, issue.status, &p)
                .into_iter()
                .map(MenuEntry::item)
                .collect();
            let status = MenuItem::new("Status").lead(status_icon(issue.status, SIZE_ICON_SM, &p));
            let renamed = at.clone();
            let rename = MenuItem::new("Rename").key("rename").icon(&icons::SQUARE_PEN);
            let rename = rename.on_select_tx(move |app: &mut App, tx: &mut Tx| start_rename(app, &renamed, false, tx));
            let started = at.clone();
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
        .build_overlay(&for_menu(&k), over);
}

fn statuses(at: &IssueRef, now: IssueStatus, p: &Palette) -> Vec<MenuItem> {
    let item = |status: IssueStatus| {
        let (is_now, at) = (now == status, at.clone());
        MenuItem::new(issue_label(status))
            .lead(status_icon(status, SIZE_ICON_SM, p))
            .checked(is_now)
            .on_select(move |app: &mut App| {
                if !is_now {
                    app[&STORE].set_issue_status(at.clone(), status);
                }
            })
    };
    ISSUE_ORDER.into_iter().map(item).collect()
}

/// Reads past-session and artifact-heading links for an issue shown standalone on the page Attention.
pub(crate) fn sync_issue(app: &mut App, at: &IssueRef) {
    let mut links = std::mem::take(&mut app[&ISSUES].links);
    if let Some(issue) = app[&STORE].issue(at) {
        links.read(&app[&STORE], &at.environment_id, issue);
    }
    app[&ISSUES].links = links;
}

/// Opens the start page for an agent on this issue.
pub(crate) fn start_agent(app: &mut App, at: &IssueRef) {
    let task = app[&STORE].issue(at).map(|issue| {
        let name = format!("I-{} {}", issue.number, *issue.title);
        (name, issue_task(issue))
    });
    if let Some((name, words)) = task {
        if app[&STORE].group().is_some() {
            app[&STORE].open_start_with(name, words, Some(at.clone()));
        } else {
            let project = app[&STORE].groups().iter().find_map(|group| {
                group
                    .members
                    .iter()
                    .any(|m| m.place.environment_id == at.environment_id && m.project.id() == at.project_id)
                    .then(|| group.key.clone())
            });
            if let Some(project) = project {
                app[&STORE].open_start_in(project, &at.environment_id, name, words, Some(at.clone()));
            }
        }
    }
}
