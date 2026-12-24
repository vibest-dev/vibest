//! The panel's Issues: the project's issues by status, on a board or in a list, with a search that walks its matches.
//! A card shows what its issue links to; a click opens it. The status and the title are changed here.

use std::collections::{HashMap, HashSet};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::component::menu::{ContextMenuExt as _, DropdownMenu as _, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Side, Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, Entity, FontWeight, HighlightStyle, InteractiveElement,
    IntoElement, MouseButton, ParentElement, Render, ScrollHandle, StatefulInteractiveElement, Styled, StyledText,
    Window, div, relative,
};
use serde_json::{Value, json};
use vibest_api::types::{IssueInfo, IssueStatus, IssueUpdateInput};
use vibest_api::{Location, Target};
use vibest_state::file_meta::heading;
use vibest_state::focus::{ISSUE_ORDER, is_closed_issue, issue_label};
use vibest_state::issues::{
    IssueChip, IssueFilter, IssueGroup, IssueLinks, IssueRow, IssueTarget, IssueText, PastSession, issue_results,
};
use vibest_state::model::{Session, millis, relative_time, session_key, shown_status};
use vibest_state::panel_data::{ISSUES_NOT_LOADED, NO_PROJECT, artifact_file, artifact_rel_path};
use vibest_state::panel_state::{IssuesView, PanelItem, PanelState};
use vibest_state::panel_tabs::PanelTab;

use super::{change, open_session};
use crate::live::now;
use crate::motion::{Row, Rows};
use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, CARD_ROW_HEIGHT, CARD_STACK_GAP, CHROME_ICON, COLUMN_WIDTH, CONTROL_INSET_X,
    HEADING_HEIGHT, HIT_BOX, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, PANEL_INSET, RADIUS, SECTION,
    SECTION_GAP, TAG_INSET_X, color, palette, scaled,
};
use crate::theme::Palette;
use crate::ui::Slot;
use crate::ui::overlay::toast;
use crate::ui::parts::{Chevron, hover_fill, icon, icon_button, id, pane_text, small, status_icon, tip, tone};

/// A column of the board; a folded one has the plain width.
const BOARD_COLUMN: f32 = COLUMN_WIDTH + 48.;
const LIST_GAP: f32 = 2.;
/// The frames that scroll to a card: a list that was not on screen knows its room only after its first one.
const REVEAL: u8 = 2;

pub const VIEW: Slot = Some(|store, window, cx| cx.new(|cx| Issues::new(store, window, cx)).into());

/// What the links of the issues point at.
#[derive(Default)]
struct Links {
    past: HashMap<String, PastSession>,
    headings: HashMap<String, String>,
}

impl Links {
    fn of<'a>(&'a self, sessions: &'a [Session]) -> IssueLinks<'a> {
        IssueLinks {
            sessions,
            past: &self.past,
            headings: &self.headings,
        }
    }
}

/// Which links were read: each the first time an issue shows it, and again when that issue changed.
#[derive(Default)]
struct Reads {
    /// When each issue had changed last, by its id.
    issues: HashMap<String, i64>,
    /// The session keys and artifact paths asked for.
    links: HashSet<String>,
}

pub struct Issues {
    store: Entity<Store>,
    search: Entity<InputState>,
    rename: Entity<InputState>,
    /// Empty shows every status.
    statuses: HashSet<IssueStatus>,
    /// The groups a click opened or folded during this search; those without one are the project's.
    flipped: HashSet<String>,
    /// Which match of the search is the current one.
    hit: usize,
    /// How many frames still scroll to the current match, or to the marked card.
    reveal: u8,
    /// The issue that something led to; its card is marked until the person looks for others or leaves the page.
    marked: Option<String>,
    /// The issue whose title is being changed.
    editing: Option<String>,
    /// The project the rest is of, by environment and id.
    project: (String, String),
    /// The search and the statuses the other projects were left with.
    left: HashMap<(String, String), (String, HashSet<IssueStatus>)>,
    links: Links,
    reads: Reads,
    /// The issues on screen by status: one whose status changes goes and comes, and a fold lets go of its own.
    moves: Rows<IssueInfo, ((String, String), IssueFilter)>,
    /// How many matches the last frame showed.
    hits: usize,
    page: ScrollHandle,
    columns: HashMap<IssueStatus, ScrollHandle>,
}

impl Issues {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search issues"));
        let rename = cx.new(|cx| InputState::new(window, cx));
        cx.observe_in(&store, window, |issues, _, window, cx| issues.followed(window, cx))
            .detach();
        cx.subscribe(&search, |issues, _, event: &InputEvent, cx| match event {
            InputEvent::Change => issues.searched(cx),
            InputEvent::PressEnter { shift, .. } => issues.step(*shift, cx),
            _ => {}
        })
        .detach();
        cx.subscribe_in(
            &rename,
            window,
            |issues, _, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter { .. } => issues.save_title(window, cx),
                InputEvent::Blur => issues.stop_rename(cx),
                _ => {}
            },
        )
        .detach();
        let mut issues = Self {
            store,
            search,
            rename,
            statuses: HashSet::new(),
            flipped: HashSet::new(),
            hit: 0,
            reveal: 0,
            marked: None,
            editing: None,
            project: Default::default(),
            left: HashMap::new(),
            links: Links::default(),
            reads: Reads::default(),
            moves: Rows::default(),
            hits: 0,
            page: ScrollHandle::new(),
            columns: ISSUE_ORDER
                .into_iter()
                .map(|status| (status, ScrollHandle::new()))
                .collect(),
        };
        issues.followed(window, cx);
        issues
    }

    /// The store changed: another project comes with its own search, and something may have led to an issue.
    fn followed(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let Some(data) = store.project().filter(|_| store.shows(PanelTab::Issues)) else {
            self.marked = None;
            return self.changed(cx);
        };
        let member = &data.member;
        let project = (member.place.environment_id.clone(), member.project.id().to_string());
        if self.project != project {
            let words = self.search.read(cx).value().to_string();
            let before = std::mem::replace(&mut self.project, project);
            self.left.insert(before, (words, std::mem::take(&mut self.statuses)));
            let (words, statuses) = self.left.remove(&self.project).unwrap_or_default();
            self.search.update(cx, |search, cx| search.set_value(words, window, cx));
            self.statuses = statuses;
            self.flipped.clear();
            self.hit = 0;
            self.marked = None;
            self.editing = None;
            self.links = Links::default();
            self.reads = Reads::default();
        }
        if let Some(issue_id) = self.store.update(cx, |store, _| store.take_issue()) {
            self.show(issue_id, window, cx);
        }
        self.changed(cx);
    }

    /// Scrolls to an issue and marks it, also one that the search, the statuses or a fold leave out.
    fn show(&mut self, issue_id: String, window: &mut Window, cx: &mut Context<Self>) {
        let issues = self.store.read(cx).project().map_or(&[][..], |data| &data.issues);
        let issue = issues.iter().find(|issue| issue.issue_id.as_str() == issue_id);
        let Some(status) = issue.map(|issue| issue.status) else {
            return;
        };
        self.search.update(cx, |search, cx| search.set_value("", window, cx));
        self.statuses.clear();
        let (key, folded) = self.filter(cx).fold(status, false);
        if folded {
            self.toggle(&key, cx);
        }
        // The cards are there at once, so that this one has its place.
        self.moves = Rows::default();
        self.marked = Some(issue_id);
        self.reveal = REVEAL;
    }

    fn filter(&self, cx: &Context<Self>) -> IssueFilter {
        let panel = self.store.read(cx).panel();
        let query = self.search.read(cx).value().trim().to_string();
        IssueFilter {
            flipped: match query.is_empty() {
                true => panel.flipped.iter().cloned().collect(),
                false => self.flipped.clone(),
            },
            query,
            statuses: self.statuses.clone(),
            view: panel.issues_view,
        }
    }

    /// What is shown changed: draws it, and reads what its links point at.
    fn changed(&mut self, cx: &mut Context<Self>) {
        cx.notify();
        let filter = self.filter(cx);
        let store = self.store.read(cx);
        let Some(data) = store.project().filter(|_| store.shows(PanelTab::Issues)) else {
            self.moves = Rows::default();
            return;
        };
        let project = self.project.clone();
        let sessions = &store.snapshot().state.sessions;
        let links = self.links.of(sessions);
        let results = issue_results(&data.issues, &links, &filter);
        let shown = results
            .groups
            .iter()
            .filter(|group| !group.folded)
            .flat_map(|group| &group.rows)
            .map(|row| row.issue);
        let shown: Vec<&IssueInfo> = shown.collect();
        // Another search or other statuses are another list; a fold is not.
        let known = store.snapshot().state.note.is_empty() && !data.issues.is_empty();
        let flipped = HashSet::new();
        let list = known.then(|| (project.clone(), IssueFilter { flipped, ..filter }));
        let items = shown.iter().map(|issue| (place(issue), IssueInfo::clone(issue)));
        self.moves.follow(list, items, cx);
        let (mut past, mut files) = (vec![], vec![]);
        for issue in shown {
            let (issue_id, at) = (issue.issue_id.to_string(), millis(&issue.updated_at) as i64);
            let again = self.reads.issues.insert(issue_id, at).is_some_and(|read| read != at);
            for session in &issue.sessions {
                let (environment_id, session_id) = (session.environment_id.as_str(), session.session_id.as_str());
                let key = session_key(environment_id, session_id);
                let live = sessions.iter().any(|each| each.is(environment_id, session_id));
                if !live && (self.reads.links.insert(key.clone()) || again) {
                    past.push((key, environment_id.to_string(), session_id.to_string()));
                }
            }
            for path in issue
                .artifacts
                .iter()
                .filter_map(|reference| artifact_rel_path(reference))
            {
                if path.ends_with(".md") && (self.reads.links.insert(path.into()) || again) {
                    files.push(path.to_string());
                }
            }
        }
        let client = store.client().clone();
        for (key, environment_id, session_id) in past {
            let (client, project) = (client.clone(), project.clone());
            cx.spawn(async move |this, cx| {
                let target = Target::environment(&environment_id);
                let Ok(found) = client.session_get(&target, &session_id).await else {
                    return;
                };
                let past = PastSession {
                    title: found.session.title.to_string(),
                    state: found.session.state,
                };
                let _ = this.update(cx, |issues, cx| {
                    if issues.project == project {
                        issues.links.past.insert(key, past);
                        issues.changed(cx);
                    }
                });
            })
            .detach();
        }
        for path in files {
            let (client, project) = (client.clone(), project.clone());
            cx.spawn(async move |this, cx| {
                let folder = Location::Folder(project.1.clone());
                let file = format!("artifacts/{path}");
                let Ok(text) = client.fs_read(&Target::environment(&project.0), &folder, &file).await else {
                    return;
                };
                let text = String::from_utf8_lossy(&text);
                let heading = heading(&text).unwrap_or_default().to_string();
                let _ = this.update(cx, |issues, cx| {
                    if issues.project == project {
                        issues.links.headings.insert(path, heading);
                        issues.changed(cx);
                    }
                });
            })
            .detach();
        }
    }

    fn searched(&mut self, cx: &mut Context<Self>) {
        self.flipped.clear();
        self.hit = 0;
        self.reveal = REVEAL;
        self.marked = None;
        self.changed(cx);
    }

    fn step(&mut self, back: bool, cx: &mut Context<Self>) {
        if self.hits > 0 {
            self.hit = (self.hit + if back { self.hits - 1 } else { 1 }) % self.hits;
            self.reveal = REVEAL;
            cx.notify();
        }
    }

    fn toggle(&mut self, key: &str, cx: &mut Context<Self>) {
        if !self.search.read(cx).value().trim().is_empty() {
            if !self.flipped.remove(key) {
                self.flipped.insert(key.into());
            }
            return self.changed(cx);
        }
        let flip = |panel: &mut PanelState| match panel.flipped.iter().position(|each| each == key) {
            Some(at) => drop(panel.flipped.remove(at)),
            None => panel.flipped.push(key.into()),
        };
        change(&self.store, flip, cx);
    }

    fn toggle_view(&mut self, cx: &mut Context<Self>) {
        let other = |panel: &mut PanelState| {
            panel.issues_view = match panel.issues_view {
                IssuesView::Board => IssuesView::List,
                IssuesView::List => IssuesView::Board,
            }
        };
        change(&self.store, other, cx);
    }

    fn toggle_status(&mut self, status: IssueStatus, cx: &mut Context<Self>) {
        if !self.statuses.remove(&status) {
            self.statuses.insert(status);
        }
        self.hit = 0;
        self.reveal = REVEAL;
        self.marked = None;
        self.changed(cx);
    }

    fn start_rename(&mut self, issue: &IssueInfo, window: &mut Window, cx: &mut Context<Self>) {
        self.editing = Some(issue.issue_id.to_string());
        self.rename.update(cx, |input, cx| {
            input.set_value(issue.title.to_string(), window, cx);
            input.select_all(window, cx);
            input.focus(window, cx);
        });
        cx.notify();
    }

    fn stop_rename(&mut self, cx: &mut Context<Self>) {
        self.editing = None;
        cx.notify();
    }

    fn save_title(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let title = self.rename.read(cx).value().trim().to_string();
        if title.is_empty() {
            return;
        }
        let editing = self.editing.take();
        let issues = self.store.read(cx).project().map_or(&[][..], |data| &data.issues);
        let issue = issues
            .iter()
            .find(|issue| editing.as_deref() == Some(issue.issue_id.as_str()));
        if let Some(issue) = issue.filter(|issue| *issue.title != title).cloned() {
            self.save(&issue, json!({ "title": title }), window, cx);
        }
        cx.notify();
    }

    fn save(&mut self, issue: &IssueInfo, change: Value, window: &mut Window, cx: &mut Context<Self>) {
        let client = self.store.read(cx).client().clone();
        let (environment_id, project_id) = &self.project;
        let target = Target::project(environment_id, project_id);
        let (issue_id, number) = (issue.issue_id.to_string(), issue.number);
        let input: IssueUpdateInput = serde_json::from_value(change).expect("a change of an issue");
        cx.spawn_in(window, async move |_, cx| {
            if let Err(error) = client.issue_update(&target, &issue_id, &input).await {
                let title = format!("Couldn't update I-{number}");
                let _ = cx.update(|window, cx| toast::failed(title, error.message(), window, cx));
            }
        })
        .detach();
    }

    fn open(&mut self, target: Open, window: &mut Window, cx: &mut Context<Self>) {
        match target {
            Open::Url(url) => cx.open_url(&url),
            Open::Session(session) => open_session(&self.store, &session, window, cx),
            Open::File(path) => self.open_artifact(path, window, cx),
        }
    }

    /// Shows an artifact in the panel, as a file of the project's folder.
    fn open_artifact(&mut self, path: String, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let Some((group, data)) = store.group().zip(store.project()) else {
            return;
        };
        let place = &data.member.place;
        if let (Some(label), None) = (&place.label, &place.machine) {
            let why = format!("herdr-core on this computer does not know {label}.");
            return toast::failed(format!("Couldn't open {path}"), why, window, cx);
        }
        let (label, machine) = (group.label.clone(), place.machine.clone());
        let client = store.client().clone();
        let (environment_id, project_id) = &self.project;
        let target = Target::project(environment_id, project_id);
        let store = self.store.clone();
        cx.spawn_in(window, async move |_, cx| {
            let folder = client.project_current(&target).await;
            let _ = cx.update(|window, cx| match folder {
                Ok(folder) => {
                    let file = PanelItem::File(artifact_file(&folder, &path, machine.as_deref(), &label));
                    store.update(cx, |store, cx| store.open_item(file, true, cx));
                }
                Err(error) => toast::failed(format!("Couldn't open {path}"), error.message(), window, cx),
            });
        })
        .detach();
    }

    fn status_button(&self, issue: &IssueInfo, cx: &Context<Self>) -> Div {
        let (own, issues) = (issue.clone(), cx.entity());
        let button = Button::new(id(format!("issue-status-{}", *issue.issue_id)))
            .ghost()
            .small()
            .icon(status_icon(issue.status, CHROME_ICON, palette(cx)))
            .tooltip(format!("Change status: {}", issue_label(issue.status)))
            .dropdown_menu(move |menu, _, cx| status_menu(menu, &own, &issues, palette(cx)));
        div()
            .flex_none()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(button)
    }

    /// Chooses the statuses to show; none chosen shows them all.
    fn filter_button(&self, cx: &Context<Self>) -> impl IntoElement + use<> {
        let (statuses, issues) = (self.statuses.clone(), cx.entity());
        let p = palette(cx);
        let tint = color(if statuses.is_empty() { p.muted } else { p.accent });
        Button::new("issues-filter")
            .ghost()
            .small()
            .icon(icon("mods/vibest-agents/filter.svg", CHROME_ICON).text_color(tint))
            .tooltip("Filter by status")
            .dropdown_menu(move |menu, _, _| {
                ISSUE_ORDER.into_iter().fold(menu, |menu, status| {
                    let issues = issues.clone();
                    menu.item(
                        PopupMenuItem::new(issue_label(status))
                            .checked(statuses.contains(&status))
                            .on_click(move |_, _, cx| issues.update(cx, |issues, cx| issues.toggle_status(status, cx))),
                    )
                })
            })
    }
}

/// Where an issue stands: under its status.
fn place(issue: &IssueInfo) -> String {
    format!("{}:{}", issue.status, issue.issue_id.as_str())
}

/// A card in its list; what comes and goes there is known while the page is the panel's.
fn placed(
    moves: &HashMap<&str, &Row<IssueInfo>>,
    issue: &IssueInfo,
    gap: f32,
    card: AnyElement,
    window: &Window,
    cx: &App,
) -> Div {
    match moves.get(place(issue).as_str()) {
        Some(row) => row.draw(gap, card, window, cx),
        None => div().flex_none().w_full().child(card),
    }
}

fn status_menu(menu: PopupMenu, issue: &IssueInfo, issues: &Entity<Issues>, p: &Palette) -> PopupMenu {
    let menu = menu.check_side(Side::Right);
    ISSUE_ORDER.into_iter().fold(menu, |menu, status| {
        let (issue, issues, now) = (issue.clone(), issues.clone(), issue.status == status);
        menu.item(
            PopupMenuItem::new(issue_label(status))
                .icon(status_icon(status, INLINE_ICON, p))
                .checked(now)
                .on_click(move |_, window, cx| {
                    if !now {
                        let change = json!({ "status": status });
                        issues.update(cx, |issues, cx| issues.save(&issue, change, window, cx));
                    }
                }),
        )
    })
}

fn issue_menu(
    menu: PopupMenu,
    issue: &IssueInfo,
    issues: &Entity<Issues>,
    window: &mut Window,
    cx: &mut Context<PopupMenu>,
) -> PopupMenu {
    let glyph = status_icon(issue.status, INLINE_ICON, palette(cx));
    let (own, to) = (issue.clone(), issues.clone());
    let menu = menu.submenu_with_icon(Some(glyph), "Status", window, cx, move |menu, _, cx| {
        status_menu(menu, &own, &to, palette(cx))
    });
    let (issue, issues) = (issue.clone(), issues.clone());
    menu.item(
        PopupMenuItem::new("Rename")
            .icon(icon("square-pen", INLINE_ICON))
            .on_click(move |_, window, cx| issues.update(cx, |issues, cx| issues.start_rename(&issue, window, cx))),
    )
}

/// What a click on a card or a chip opens.
#[derive(Clone)]
enum Open {
    /// An artifact, by its path in the folder of artifacts.
    File(String),
    Url(String),
    Session(Box<Session>),
}

fn opens(target: &IssueTarget) -> Option<Open> {
    match target {
        IssueTarget::File(path) => Some(Open::File(path.to_string())),
        IssueTarget::Pull(url) | IssueTarget::Url(url) => Some(Open::Url(url.to_string())),
        IssueTarget::Session(session) => {
            let session = session.filter(|session| session.address.is_some())?;
            Some(Open::Session(Box::new(session.clone())))
        }
    }
}

/// A text with the matches of the search marked, the current one in the accent.
fn highlighted(text: &IssueText, current: usize, p: &Palette) -> Div {
    let marks = text.matches.iter().map(|found| {
        let on = found.index == current;
        let style = HighlightStyle {
            background_color: Some(color(if on { p.accent } else { p.selection })),
            color: on.then(|| color(p.accent_foreground)),
            ..HighlightStyle::default()
        };
        (found.start..found.end, style)
    });
    let text = StyledText::new(text.value.clone()).with_highlights(marks.collect::<Vec<_>>());
    div().min_w_0().truncate().child(text)
}

impl Issues {
    fn chip(&self, name: String, chip: &IssueChip, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let mark = match chip.target {
            IssueTarget::Session(session) => div()
                .size(scaled(6.))
                .flex_none()
                .rounded_full()
                .bg(session.map_or(color(p.dim), |session| tone(shown_status(session), cx)))
                .into_any_element(),
            IssueTarget::Pull(_) => icon("mods/vibest-agents/pull-request.svg", INLINE_ICON).into_any_element(),
            _ => icon("file-text", INLINE_ICON).into_any_element(),
        };
        let about = match chip.note {
            Some(note) => format!("{} · {note}", chip.label.value),
            None => chip.label.value.clone(),
        };
        let (selected, foreground) = (color(p.selected), color(p.foreground));
        let link = h_flex()
            .id(id(name))
            .h(scaled(HIT_BOX))
            .px(scaled(TAG_INSET_X))
            .gap(scaled(INLINE_GAP_TIGHT))
            .min_w_0()
            .max_w_full()
            .rounded_full()
            .border_1()
            .border_color(color(p.border))
            .text_size(scaled(META))
            .text_color(color(p.muted))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(mark)
            .child(highlighted(&chip.label, self.hit, p))
            .when_some(opens(&chip.target), |link, target| {
                link.cursor_pointer()
                    .hover(move |s| s.bg(selected).text_color(foreground))
                    .on_click(cx.listener(move |this, _, window, cx| this.open(target.clone(), window, cx)))
            });
        tip(link, about).test_support().into_any_element()
    }

    fn card(&self, row: &IssueRow, board: bool, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let issue = row.issue;
        let issue_id = issue.issue_id.to_string();
        let closed = is_closed_issue(issue.status);
        let editing = self.editing.as_ref() == Some(&issue_id);
        let chips = (!editing && !row.chips.is_empty()).then(|| {
            let chips = row.chips.iter().enumerate();
            let chips: Vec<AnyElement> = chips
                .map(|(at, chip)| self.chip(format!("issue-chip-{issue_id}-{at}"), chip, cx))
                .collect();
            h_flex()
                .min_w_0()
                .flex_wrap()
                .gap(scaled(INLINE_GAP_TIGHT))
                .when(!board, |links| links.max_w(relative(0.6)).justify_end())
                .children(chips)
        });
        let (below, beside) = if board { (chips, None) } else { (None, chips) };
        let title = match editing {
            true => div()
                .flex_1()
                .min_w_0()
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .child(
                    Input::new(&self.rename)
                        .h(scaled(HEADING_HEIGHT))
                        .text_size(scaled(BODY)),
                ),
            false => v_flex()
                .flex_1()
                .min_w_0()
                .justify_center()
                .text_size(scaled(BODY))
                .when(closed, |label| label.text_color(color(p.muted)))
                .child(highlighted(&row.title, self.hit, p).when(closed, |title| title.line_through()))
                .when(!row.subtitle.is_empty(), |label| {
                    label.child(small(row.subtitle, p).truncate())
                }),
        };
        let about = format!(
            "I-{} · {} · {}",
            issue.number,
            *issue.title,
            relative_time(Some(millis(&issue.updated_at) as i64), now())
        );
        let hover = color(if board { p.selected } else { p.hover });
        let marked = self.marked.as_ref() == Some(&issue_id);
        // A card without a file, a pull request or a session opens its first link.
        let target = row.target.as_ref().and_then(opens);
        let target = target.or_else(|| row.chips.iter().find_map(|chip| opens(&chip.target)));
        let (own, issues) = (issue.clone(), cx.entity());
        let card = v_flex()
            .id(id(format!("issue-{issue_id}")))
            .w_full()
            .min_w_0()
            .flex_none()
            .justify_center()
            .min_h(scaled(if row.subtitle.is_empty() { 42. } else { 58. }))
            .gap(scaled(INLINE_GAP_TIGHT))
            .px(scaled(CONTROL_INSET_X))
            .py(scaled(CARD_INSET_Y))
            .rounded(scaled(RADIUS))
            .text_color(color(p.foreground))
            .when(board, |card| {
                card.bg(color(p.background)).border_1().border_color(color(p.border))
            })
            .when(marked, |card| card.bg(color(p.selected)))
            .hover(move |s| s.bg(hover))
            .when_some(target.filter(|_| !editing), |card, target| {
                card.cursor_pointer()
                    .on_click(cx.listener(move |this, _, window, cx| this.open(target.clone(), window, cx)))
            })
            .child(
                h_flex()
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .child(self.status_button(issue, cx))
                    .child(title)
                    .children(beside),
            )
            .children(below);
        tip(card, about)
            .test_support()
            .context_menu(move |menu, window, cx| issue_menu(menu, &own, &issues, window, cx))
            .into_any_element()
    }

    fn heading(&self, group: &IssueGroup, board: bool, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let key = group.key.clone();
        let hover = hover_fill(p);
        h_flex()
            .id(id(format!("issues-{key}")))
            .flex_none()
            .h(scaled(CARD_ROW_HEIGHT))
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .when(!board || group.folded, |heading| heading.bg(color(p.hover)))
            .text_size(scaled(SECTION))
            .hover(move |s| s.bg(hover))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| this.toggle(&key, cx)))
            .when(!board, |heading| heading.child(Chevron { open: !group.folded }))
            .child(status_icon(group.status, CHROME_ICON, p))
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(color(p.foreground))
                    .child(issue_label(group.status)),
            )
            .child(
                div()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(group.count.to_string()),
            )
            .when(board && !group.folded, |heading| {
                heading
                    .child(div().flex_1())
                    .child(icon("mods/vibest-agents/eye.svg", CHROME_ICON).text_color(color(p.muted)))
            })
            .test_support()
            .into_any_element()
    }

    fn list(
        &self,
        groups: &[IssueGroup],
        current: Option<&str>,
        moves: &HashMap<&str, &Row<IssueInfo>>,
        window: &Window,
        cx: &Context<Self>,
    ) -> AnyElement {
        let mut rows: Vec<AnyElement> = vec![];
        for group in groups {
            rows.push(self.heading(group, false, cx));
            for row in &group.rows {
                if current == Some(row.issue.issue_id.as_str()) {
                    self.page.scroll_to_item(rows.len());
                }
                let card = self.card(row, false, cx);
                rows.push(placed(moves, row.issue, LIST_GAP, card, window, cx).into_any_element());
            }
        }
        v_flex()
            .id("issues-list")
            .flex_1()
            .min_h_0()
            .gap(scaled(LIST_GAP))
            .overflow_y_scroll()
            .track_scroll(&self.page)
            .children(rows)
            .into_any_element()
    }

    fn board(
        &self,
        groups: &[IssueGroup],
        current: Option<&str>,
        moves: &HashMap<&str, &Row<IssueInfo>>,
        window: &Window,
        cx: &Context<Self>,
    ) -> AnyElement {
        let p = palette(cx);
        let mut columns: Vec<AnyElement> = vec![];
        let mut folded: Vec<AnyElement> = vec![];
        for group in groups {
            let heading = self.heading(group, true, cx);
            if group.folded && group.rows.is_empty() {
                folded.push(heading);
                continue;
            }
            let scroll = &self.columns[&group.status];
            if let Some(at) = group
                .rows
                .iter()
                .position(|row| current == Some(row.issue.issue_id.as_str()))
            {
                self.page.scroll_to_item(columns.len());
                scroll.scroll_to_item(at);
            }
            let cards = group.rows.iter().map(|row| {
                let card = self.card(row, true, cx);
                placed(moves, row.issue, CARD_STACK_GAP, card, window, cx)
            });
            let cards: Vec<Div> = cards.collect();
            let column = v_flex()
                .w(scaled(BOARD_COLUMN))
                .flex_none()
                .max_h_full()
                .p(scaled(CARD_STACK_GAP))
                .rounded(scaled(RADIUS))
                .bg(color(p.hover))
                .child(heading)
                .child(
                    v_flex()
                        .id(id(format!("issues-cards-{}", group.status)))
                        .min_h_0()
                        .gap(scaled(CARD_STACK_GAP))
                        .overflow_y_scroll()
                        .track_scroll(scroll)
                        .children(cards),
                );
            columns.push(column.into_any_element());
        }
        let folded = (!folded.is_empty()).then(|| {
            v_flex()
                .w(scaled(COLUMN_WIDTH))
                .flex_none()
                .gap(scaled(CARD_STACK_GAP))
                .children(folded)
        });
        h_flex()
            .id("issues-board")
            .flex_1()
            .min_h_0()
            .min_w_0()
            .overflow_x_scroll()
            .track_scroll(&self.page)
            .gap(scaled(SECTION_GAP))
            .items_start()
            .children(columns)
            .children(folded)
            .into_any_element()
    }

    fn toolbar(&self, board: bool, cx: &Context<Self>) -> Div {
        let p = palette(cx);
        let found = (!self.search.read(cx).value().is_empty()).then(|| match self.hits {
            0 => "0 of 0".to_string(),
            hits => format!("{} of {hits}", self.hit + 1),
        });
        let search = h_flex()
            .flex_1()
            .max_w(scaled(320.))
            .min_w_0()
            .h(scaled(HEADING_HEIGHT))
            .px(scaled(PANEL_INSET))
            .gap(scaled(INLINE_GAP_TIGHT))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .text_size(scaled(META))
            .text_color(color(p.muted))
            .child(icon("search", INLINE_ICON))
            .child(
                div()
                    .id("issues-search")
                    .flex_1()
                    .min_w_0()
                    .child(Input::new(&self.search).appearance(false).text_size(scaled(BODY)))
                    .test_support(),
            )
            .when_some(found, |search, found| {
                search
                    .child(div().id("issues-found").flex_none().child(found).test_support())
                    .child(
                        icon_button("issues-clear", "x", "Clear issue search", false, cx)
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.search.update(cx, |search, cx| {
                                    search.set_value("", window, cx);
                                    search.focus(window, cx);
                                });
                                this.searched(cx);
                            }))
                            .test_support(),
                    )
            });
        let (glyph, hint) = match board {
            true => ("mods/vibest-agents/view-list.svg", "Show issue list"),
            false => ("mods/vibest-agents/view-board.svg", "Show issue board"),
        };
        h_flex()
            .flex_none()
            .h(scaled(CARD_ROW_HEIGHT))
            .gap(scaled(INLINE_GAP_TIGHT))
            .child(search)
            .child(div().flex_1())
            .child(self.filter_button(cx))
            .child(
                icon_button("issues-view", glyph, hint, false, cx)
                    .on_click(cx.listener(|this, _, _, cx| this.toggle_view(cx)))
                    .test_support(),
            )
    }
}

impl Render for Issues {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let mut filter = self.filter(cx);
        self.moves.settle(cx);
        let cx: &Context<Self> = cx;
        let store = self.store.read(cx);
        let Some(data) = store.project() else {
            return pane_text(NO_PROJECT, p).into_any_element();
        };
        let body = v_flex()
            .size_full()
            .min_h_0()
            .p(scaled(PANEL_INSET))
            .gap(scaled(CARD_STACK_GAP))
            .text_size(scaled(BODY))
            .text_color(color(p.muted))
            .on_action(cx.listener(|this, _: &Escape, _, cx| this.stop_rename(cx)))
            .when(data.load_failed, |body| body.child(small(ISSUES_NOT_LOADED, p)));
        if data.issues.is_empty() {
            return match (data.load_failed, data.loading) {
                (true, _) => body,
                (false, true) => body.child("Loading issues…"),
                (false, false) => body
                    .items_center()
                    .justify_center()
                    .child(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(color(p.foreground))
                            .child("Nothing to track yet"),
                    )
                    .child(
                        div()
                            .px(scaled(CARD_INSET_X))
                            .text_center()
                            .child("Ask your agent to create an issue and track its progress here."),
                    ),
            }
            .into_any_element();
        }
        // Until the rows on their way out have gone, their group stays open, or has an issue twice that changed status.
        let (mut folding, mut gone) = (HashSet::new(), vec![]);
        for issue in self.moves.going() {
            let (key, folded) = filter.fold(issue.status, false);
            if folded {
                folding.insert(key);
            } else {
                gone.push(issue);
            }
        }
        filter.flipped = &filter.flipped ^ &folding;
        let rows = self.moves.by_key();
        let links = self.links.of(&store.snapshot().state.sessions);
        let mut results = issue_results(data.issues.iter().chain(gone), &links, &filter);
        for group in &mut results.groups {
            if group.folded {
                group.rows.clear();
            }
            group.folded |= folding.contains(&group.key);
        }
        self.hits = results.hits.len();
        if self.hit >= self.hits {
            self.hit = 0;
        }
        let reveal = self.reveal > 0;
        self.reveal = self.reveal.saturating_sub(1);
        if self.reveal > 0 {
            window.request_animation_frame();
        }
        let hit = results.hits.get(self.hit).map(|issue| issue.issue_id.as_str());
        let current = self.marked.as_deref().or(hit).filter(|_| reveal);
        let board = filter.view == IssuesView::Board;
        let groups = &results.groups;
        let content = match groups.iter().any(|group| group.count > 0) {
            false => div()
                .id("issues-none")
                .child("No matching issues")
                .test_support()
                .into_any_element(),
            true if board => self.board(groups, current, &rows, window, cx),
            true => self.list(groups, current, &rows, window, cx),
        };
        body.child(self.toolbar(board, cx)).child(content).into_any_element()
    }
}
