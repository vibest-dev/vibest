//! The PRs page: the pull requests of the project on GitHub, and the page of one.

mod github;
mod list;
mod page;

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use gpui_kit::component::diff::DiffState;
use gpui_kit::component::h_flex;
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::{
    AppContext as _, Context, Entity, InteractiveElement as _, IntoElement, KeyDownEvent, ParentElement as _, Render,
    SharedString, Styled as _, Subscription, Task, Window, div,
};
use vibest_state::panel_tabs::{FilePull, PanelTab};
use vibest_state::pulls::{Folds, PullDetail, PullFilter, PullList, PullState, github_pull, pull_agents};

use self::github::GitHub;
use self::list::{Entry, Menu, Row};
use self::page::Section;
use super::cursor::{Cursor, Pressed};
use super::files::{change_panel, on_screen};
use super::no_folder;
use crate::exec::Exec;
use crate::store::Store;
use crate::style::{INLINE_GAP_TIGHT, INLINE_ICON, palette, scaled, themed};
use crate::ui::Slot;
use crate::ui::parts::icon;

pub const VIEW: Slot = Some(|store, window, cx| cx.new(|cx| Pulls::new(store, window, cx)).into());

const REFRESH: Duration = Duration::from_secs(60);
const NO_GITHUB: &str =
    "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests.";

/// What was asked from GitHub, and why the last question had no answer.
struct Asked<T> {
    value: Option<T>,
    notice: SharedString,
    /// When it was asked the last time.
    at: Option<Instant>,
}

impl<T> Default for Asked<T> {
    fn default() -> Self {
        Asked {
            value: None,
            notice: "".into(),
            at: None,
        }
    }
}

impl<T> Asked<T> {
    fn answered(&mut self, answer: Result<T, String>) {
        self.at = Some(Instant::now());
        match answer {
            Ok(value) => {
                self.value = Some(value);
                self.notice = "".into();
            }
            Err(notice) => self.notice = notice.into(),
        }
    }

    /// How long until it is asked again.
    fn rest(&self) -> Duration {
        self.at
            .map_or(Duration::ZERO, |at| REFRESH.saturating_sub(at.elapsed()))
    }
}

/// The list of one project.
#[derive(Default)]
struct ProjectPulls {
    list: Asked<PullList>,
    /// The words of its search, and what the filter menu chose.
    filter: PullFilter,
    folds: Folds,
}

/// The changes of a pull request.
enum Patch {
    Unread,
    Reading {
        _task: Task<()>,
    },
    Read(Entity<DiffState>),
    /// Why GitHub gave none; the files are listed.
    Missing(SharedString),
}

/// The page of one pull request.
struct PullPage {
    detail: Asked<PullDetail>,
    section: Section,
    patch: Patch,
}

impl Default for PullPage {
    fn default() -> Self {
        PullPage {
            detail: Asked::default(),
            section: Section::Description,
            patch: Patch::Unread,
        }
    }
}

/// An open pull request.
#[derive(Clone, PartialEq)]
struct Pull {
    url: String,
    /// `owner/name`.
    repository: String,
    tab: FilePull,
}

pub struct Pulls {
    store: Entity<Store>,
    exec: Exec,
    /// The shown project, by its `Place.project`.
    project: Option<(String, GitHub)>,
    /// None shows the list.
    pull: Option<Pull>,
    lists: HashMap<String, ProjectPulls>,
    /// By link.
    pages: HashMap<String, PullPage>,
    /// The project on screen, and the links of the pull requests that have a tab there.
    open: (String, Vec<String>),
    /// Has the words of the shown project.
    search: Entity<InputState>,
    cursor: Cursor<Row>,
    menu: Option<Menu>,
    menu_cursor: Cursor<Entry>,
    asking: Option<Task<()>>,
    _changes: [Subscription; 2],
}

impl Pulls {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Pulls {
        let search = cx.new(|cx| InputState::new(window, cx).placeholder("Search pull requests"));
        let changes = [
            cx.observe_in(&store, window, |this, _, window, cx| this.locate(window, cx)),
            cx.subscribe(&search, |this, search, event: &InputEvent, cx| {
                let words = search.read(cx).value().to_string();
                if let (InputEvent::Change, Some(list)) = (event, this.list_mut()) {
                    list.filter.query = words;
                    list.folds.search.clear();
                    cx.notify();
                }
            }),
        ];
        let mut pulls = Pulls {
            exec: store.read(cx).exec().clone(),
            store,
            project: None,
            pull: None,
            lists: HashMap::new(),
            pages: HashMap::new(),
            open: Default::default(),
            search,
            cursor: Cursor::new(cx),
            menu: None,
            menu_cursor: Cursor::new(cx),
            asking: None,
            _changes: changes,
        };
        pulls.locate(window, cx);
        pulls
    }

    /// Shows the pull request the panel has open, else the list of the project. GitHub is asked only while the page is on
    /// screen.
    fn locate(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.forget_closed(cx);
        let store = self.store.read(cx);
        if !on_screen(store, PanelTab::Prs) {
            self.asking = None;
            return;
        }
        let project = store
            .project_place()
            .filter(|place| !place.github.is_empty())
            .map(|place| {
                let github = GitHub {
                    on: place.place.on,
                    root: place.root,
                    repositories: place.github,
                    owners: place.place.owners,
                };
                (place.place.project, github)
            });
        let pull = store.panel().visible_doc().and_then(|file| {
            Some(Pull {
                repository: github_pull(&file.path)?.repository,
                url: file.path.clone(),
                tab: file.pull.clone()?,
            })
        });
        let key = |project: &Option<(String, GitHub)>| project.as_ref().map(|(key, _)| key.clone());
        let url = |pull: &Option<Pull>| pull.as_ref().map(|pull| pull.url.clone());
        let same_project = key(&project) == key(&self.project);
        let same = same_project && url(&pull) == url(&self.pull);
        self.project = project;
        self.pull = pull;
        if !same_project {
            let words = self.shown_list().map(|list| list.filter.query.clone());
            self.search
                .update(cx, |search, cx| search.set_value(words.unwrap_or_default(), window, cx));
        }
        if !same {
            self.menu = None;
        }
        if !same || self.asking.is_none() {
            self.ask(false, cx);
        }
        cx.notify();
    }

    /// Forgets the page of a pull request once its tab is closed.
    fn forget_closed(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let Some(group) = store.group() else { return };
        let files = store.panel().files.iter().filter(|file| file.pull.is_some());
        let open = (group.key.clone(), files.map(|file| file.path.clone()).collect());
        let (project, before) = std::mem::replace(&mut self.open, open);
        // Those of another project are still open there.
        if project == self.open.0 {
            self.pages
                .retain(|url, _| !before.contains(url) || self.open.1.contains(url));
        }
    }

    fn shown_list(&self) -> Option<&ProjectPulls> {
        let (key, _) = self.project.as_ref()?;
        self.lists.get(key)
    }

    fn list_mut(&mut self) -> Option<&mut ProjectPulls> {
        let (key, _) = self.project.as_ref()?;
        Some(self.lists.entry(key.clone()).or_default())
    }

    /// Asks for what is shown once a minute; `now` does not wait for the minute since the last time.
    fn ask(&mut self, now: bool, cx: &mut Context<Self>) {
        let Some((key, _)) = &self.project else {
            self.asking = None;
            return;
        };
        let pull = self.pull.clone();
        let rest = match &pull {
            _ if now => Duration::ZERO,
            Some(pull) => self.pages.entry(pull.url.clone()).or_default().detail.rest(),
            None => self.lists.entry(key.clone()).or_default().list.rest(),
        };
        let exec = self.exec.clone();
        self.asking = Some(cx.spawn(async move |this, cx| {
            let mut rest = rest;
            loop {
                cx.background_executor().timer(rest).await;
                // As it is now: its repositories and sessions change while the page is open.
                let Ok(Some((key, github))) = this.update(cx, |this, _| this.project.clone()) else {
                    return;
                };
                let shown = match &pull {
                    Some(pull) => {
                        let detail = github.detail(&exec, &pull.repository, pull.tab.number).await;
                        this.update(cx, |this, cx| this.answer_page(&pull.url, detail, cx))
                    }
                    None => {
                        let list = github.list(&exec).await;
                        this.update(cx, |this, cx| this.answer_list(&key, list, cx))
                    }
                };
                if shown.is_err() {
                    return;
                }
                rest = REFRESH;
            }
        }));
        cx.notify();
    }

    /// Asks at once, also for a diff that GitHub did not give.
    fn refresh(&mut self, cx: &mut Context<Self>) {
        let page = self.pull.as_ref().and_then(|pull| self.pages.get_mut(&pull.url));
        if let Some(page) = page.filter(|page| matches!(page.patch, Patch::Missing(_))) {
            page.patch = Patch::Unread;
            self.read_patch(cx);
        }
        self.ask(true, cx);
    }

    fn answer_list(&mut self, project: &str, answer: Result<PullList, String>, cx: &mut Context<Self>) {
        let states = match &answer {
            Ok(list) => list.rows.iter().map(|row| (row.url.clone(), row.state)).collect(),
            Err(_) => HashMap::new(),
        };
        let pulls = self.lists.entry(project.into()).or_default();
        pulls.list.answered(answer);
        if let Some(list) = &pulls.list.value {
            let agents = pull_agents(&list.rows);
            pulls.filter.agents.retain(|agent| agents.contains(agent.as_str()));
        }
        self.tell(states, cx);
    }

    fn answer_page(&mut self, url: &str, answer: Result<PullDetail, String>, cx: &mut Context<Self>) {
        let states = match &answer {
            Ok(detail) => HashMap::from([(detail.url.clone(), detail.state)]),
            Err(_) => HashMap::new(),
        };
        let page = self.pages.entry(url.into()).or_default();
        let before = page.detail.value.as_ref().map(size);
        page.detail.answered(answer);
        // The diff is read again after another push.
        if before.is_some() && before != page.detail.value.as_ref().map(size) {
            page.patch = Patch::Unread;
        }
        self.read_patch(cx);
        self.tell(states, cx);
    }

    /// The keys of the list; left and right go through the parts of an open pull request.
    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let step = match event.keystroke.key.as_str() {
            "left" => -1,
            "right" => 1,
            _ => 0,
        };
        if self.pull.is_some() {
            if step == 0 || event.keystroke.modifiers.modified() || !self.cursor.focus.is_focused(window) {
                return;
            }
            self.step_section(step, cx);
        } else {
            let rows = self.rows();
            match self.cursor.press(event, &rows, window) {
                None => return,
                Some(Pressed::Moved(_)) => {}
                Some(Pressed::Chosen(row)) => self.choose(row, false, cx),
            }
        }
        cx.stop_propagation();
        cx.notify();
    }

    /// The tabs of the open pull requests show their state.
    fn tell(&self, states: HashMap<String, PullState>, cx: &mut Context<Self>) {
        change_panel(&self.store, |panel| panel.set_pull_states(&states), cx);
        cx.notify();
    }
}

/// What another push changes.
fn size(detail: &PullDetail) -> (usize, Option<String>, u64, u64) {
    let last = detail.commits.last().map(|commit| commit.oid.clone());
    (detail.commit_count, last, detail.additions, detail.deletions)
}

impl Render for Pulls {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(repositories) = self.project.as_ref().map(|(_, github)| github.repositories.len()) else {
            let why = no_folder(self.store.read(cx)).unwrap_or_else(|| NO_GITHUB.into());
            return list::note(why, cx).into_any_element();
        };
        let page = match self.pull.clone() {
            Some(pull) => self.page(&pull, window, cx),
            None => self.list(repositories > 1, window, cx),
        };
        div()
            .size_full()
            .track_focus(&self.cursor.focus)
            .on_key_down(cx.listener(Self::key))
            .child(page)
            .into_any_element()
    }
}

fn pull_icon(state: PullState, cx: &gpui_kit::App) -> impl IntoElement + use<> {
    let glyph = match state {
        PullState::Open => "mods/vibest-agents/pull-request.svg",
        PullState::Draft => "mods/vibest-prs/pull-request-draft.svg",
        PullState::Merged => "mods/vibest-prs/git-merge.svg",
        PullState::Closed => "mods/vibest-prs/pull-request-closed.svg",
    };
    icon(glyph, INLINE_ICON).text_color(themed(state.color(), palette(cx)))
}

/// "+3 -1".
fn line_counts(additions: u64, deletions: u64, size: f32, cx: &gpui_kit::App) -> impl IntoElement + use<> {
    let p = palette(cx);
    let count = |text: String, tone| div().text_color(crate::style::color(tone)).child(text);
    h_flex()
        .flex_none()
        .gap(scaled(INLINE_GAP_TIGHT))
        .text_size(scaled(size))
        .child(count(format!("+{additions}"), p.ansi[2]))
        .child(count(format!("-{deletions}"), p.ansi[1]))
}

/// Takes the value out, or puts it in.
fn toggle<T: std::hash::Hash + Eq>(set: &mut HashSet<T>, value: T) {
    if !set.remove(&value) {
        set.insert(value);
    }
}
