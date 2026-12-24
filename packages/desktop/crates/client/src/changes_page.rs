//! The Changes page: what is changed in a worktree or on a branch, and the diff of one file.

mod comments;
mod commit;
pub(super) mod read;

use std::collections::{HashMap, HashSet};
use std::path::Path;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::diff::{Diff, DiffFile, DiffLineRange, DiffParseOptions, DiffState};
use gpui_kit::component::popover::Popover;
use gpui_kit::component::{Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, AsyncWindowContext, ClickEvent, Context, Entity, FontWeight,
    InteractiveElement as _, IntoElement, KeyDownEvent, ParentElement as _, Render, ScrollStrategy, SharedString,
    StatefulInteractiveElement as _, Styled as _, Subscription, Task, UniformListScrollHandle, WeakEntity, Window, div,
    px, uniform_list,
};
use vibest_api::Target as At;
use vibest_state::changes::{
    BranchOption, ChangedFile, FileGroup, FileStatus, GroupKind, Selection, Target, kept_selection, repository_options,
    shown_patch, worktree_of,
};
use vibest_state::comments::{Line, shown_lines};
use vibest_state::model::ThemeColor;
use vibest_state::panel_tabs::{PanelFile, PanelTab};
use vibest_state::worktrees::OwnerSession;

use self::comments::Comments;
use self::commit::Commit;
use self::read::{NO_REPOSITORY, Read, read};
use super::cursor::{Cursor, Pressed};
use super::files::drag::draggable;
use super::files::{on_screen, status_color, status_letter};
use super::no_folder;
use crate::exec::Exec;
use crate::store::Store;
use crate::style::{
    BODY, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, color, palette, scaled,
    themed,
};
use crate::terminal::look;
use crate::ui::Slot;
use crate::ui::parts::{icon, icon_button, id, tip};
use crate::watch_files::{Watch, due};

const HEADER: f32 = 36.;
const ROW: f32 = 26.;
const NO_BASE: &str = "No main or origin/main to compare this branch's commits against";

pub const VIEW: Slot = Some(|store, window, cx| cx.new(|cx| Changes::new(store, window, cx)).into());

/// The diff of the open file.
#[derive(Default)]
struct Shown {
    patch: String,
    /// The lines of the file that are on screen.
    lines: HashSet<Line>,
    /// How many are left out.
    more: usize,
    /// Why there is no diff.
    problem: Option<SharedString>,
}

pub struct Changes {
    store: Entity<Store>,
    exec: Exec,
    target: Option<Target>,
    picker_open: bool,
    picker_cursor: Cursor<String>,
    /// The sessions that worked in the worktrees of a project, by `Place.project`; read for the picker.
    past: HashMap<String, Vec<OwnerSession>>,
    read: Option<Read>,
    problem: Option<String>,
    folded: HashSet<GroupKind>,
    cursor: Cursor<Row>,
    scroll: UniformListScrollHandle,
    open: Option<Selection>,
    /// The person closed the diff: no other file opens by itself.
    closed: bool,
    shown: Shown,
    diff: Entity<DiffState>,
    comments: Comments,
    commit: Commit,
    following: Option<Task<()>>,
    loading: Option<Task<()>>,
    asking: Option<Task<()>>,
    _changes: Subscription,
}

/// A row of the list.
#[derive(Clone, PartialEq)]
enum Row {
    Group(GroupKind),
    File(Selection),
    NoBase,
}

impl Changes {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Changes {
        let mut changes = Changes {
            exec: store.read(cx).exec().clone(),
            target: None,
            picker_open: false,
            picker_cursor: Cursor::new(cx),
            past: HashMap::new(),
            read: None,
            problem: None,
            folded: HashSet::new(),
            cursor: Cursor::new(cx),
            scroll: UniformListScrollHandle::new(),
            open: None,
            closed: false,
            shown: Shown::default(),
            diff: cx.new(|cx| DiffState::new([], cx)),
            comments: Comments::new(&store, window, cx),
            commit: Commit::new(window, cx),
            following: None,
            loading: None,
            asking: None,
            _changes: cx.observe_in(&store, window, |this, _, window, cx| this.locate(window, cx)),
            store,
        };
        changes.locate(window, cx);
        changes
    }

    /// Shows the worktree of the shown session, or the branch that was picked for its project. Git is read only while the
    /// page is on screen.
    fn locate(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        if !on_screen(store, PanelTab::Changes) {
            self.following = None;
            self.loading = None;
            return;
        }
        let mut target = store.changes_target();
        if let Some(target) = &mut target
            && let Some(shown) = self.target.as_ref().filter(|shown| self.in_one_worktree(shown, target))
        {
            // What was read stays while the person goes on in another folder of the worktree.
            target.key = shown.key.clone();
        }
        let key = |target: &Option<Target>| target.as_ref().map(|target| target.key.clone());
        let folder = |target: &Option<Target>| target.as_ref().map(|target| target.place.wanted.clone());
        let same = key(&target) == key(&self.target);
        // The other folder may be a repository in this one.
        let stays = folder(&target) == folder(&self.target);
        self.target = target;
        if !same {
            self.read = None;
            self.problem = None;
            self.commit.moved();
            self.open = None;
            self.closed = false;
            self.show_patch(String::new(), cx);
        }
        if !same || !stays || self.following.is_none() {
            self.follow(window, cx);
        }
        cx.notify();
    }

    fn in_one_worktree(&self, shown: &Target, next: &Target) -> bool {
        let Some(read) = &self.read else { return false };
        let worktree = |target: &Target| worktree_of(&read.options(), &target.place.wanted);
        shown.place.project == next.place.project
            && shown.picked == next.picked
            && worktree(shown).is_some_and(|folder| worktree(next) == Some(folder))
    }

    /// Reads the changes now, and again whenever there may be others.
    fn follow(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.target.is_none() {
            self.following = None;
            return;
        }
        let exec = self.exec.clone();
        self.following = Some(cx.spawn_in(window, async move |this, cx| {
            let mut watch: Option<(String, Option<Watch>)> = None;
            loop {
                let Ok(Some(target)) = this.read_with(cx, |this, _| this.target.clone()) else {
                    return;
                };
                let start = cx.background_executor().now();
                let problem = Self::refresh(&this, &exec, &target, cx).await.err();
                let took = cx.background_executor().now() - start;
                let folder = this.update(cx, |this, cx| {
                    this.problem = problem;
                    cx.notify();
                    let here = this.read.as_ref().filter(|read| read.on.is_none())?;
                    Some(here.branch.path.clone())
                });
                let Ok(folder) = folder else { return };
                if let Some(folder) = folder
                    && watch.as_ref().is_none_or(|(watched, _)| *watched != folder)
                {
                    let there = Watch::new(Path::new(&folder));
                    watch = Some((folder, there));
                }
                let watch = watch.as_ref().and_then(|(_, watch)| watch.as_ref());
                due(watch, took, cx.background_executor()).await;
            }
        }));
    }

    /// Reads the changes and shows them, with the patches of the open file and of the files the review is about.
    async fn refresh(
        this: &WeakEntity<Self>,
        exec: &Exec,
        target: &Target,
        cx: &mut AsyncWindowContext,
    ) -> Result<(), String> {
        let read = read(exec, target).await?;
        let mut patches = HashMap::new();
        loop {
            // The person may have opened or commented on another file in the meantime.
            let missing = this.update_in(cx, |this, window, cx| {
                if this.target.as_ref().map(|now| &now.key) != Some(&target.key) {
                    return Err("Another branch is on screen now".to_string());
                }
                let mut missing = this.reviewed(&read);
                missing.extend(this.kept(&read));
                missing.retain(|file| !patches.contains_key(file));
                if missing.is_empty() {
                    this.show(read.clone(), &patches, window, cx);
                }
                Ok(missing)
            });
            let missing = missing.map_err(|gone| gone.to_string())??;
            if missing.is_empty() {
                return Ok(());
            }
            patches.extend(read.patches(exec, missing).await?);
        }
    }

    fn show(&mut self, read: Read, patches: &HashMap<Selection, String>, window: &mut Window, cx: &mut Context<Self>) {
        self.open = self.kept(&read);
        if self
            .read
            .as_ref()
            .is_some_and(|before| before.branch.path != read.branch.path)
        {
            self.commit.moved();
        }
        self.read = Some(read);
        self.find_comments(patches, window, cx);
        self.forget_seen(patches, cx);
        self.loading = None;
        let patch = self.open.as_ref().and_then(|open| patches.get(open));
        self.show_patch(patch.cloned().unwrap_or_default(), cx);
        cx.notify();
    }

    /// The file whose diff shows.
    fn kept(&self, read: &Read) -> Option<Selection> {
        kept_selection(&read.groups, self.open.as_ref()).filter(|_| !self.closed)
    }

    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if self.cursor.at.is_none() {
            self.cursor.at = self.open.clone().map(Row::File);
        }
        let rows = self.rows();
        match self.cursor.press(event, &rows, window) {
            None => return,
            Some(Pressed::Moved(at)) => self.scroll.scroll_to_item(at, ScrollStrategy::Nearest),
            Some(Pressed::Chosen(row)) => self.choose(row, cx),
        }
        cx.stop_propagation();
        cx.notify();
    }

    /// What a click on a row does.
    fn choose(&mut self, row: Row, cx: &mut Context<Self>) {
        self.cursor.at = Some(row.clone());
        match row {
            Row::Group(kind) => {
                if !self.folded.remove(&kind) {
                    self.folded.insert(kind);
                }
                cx.notify();
            }
            Row::File(selection) => self.toggle(selection, cx),
            Row::NoBase => {}
        }
    }

    /// Opens a file, or closes the open one.
    fn toggle(&mut self, selection: Selection, cx: &mut Context<Self>) {
        self.closed = self.open.as_ref() == Some(&selection);
        if self.closed {
            self.open = None;
            self.loading = None;
            self.show_patch(String::new(), cx);
        } else {
            self.select(selection, cx);
        }
    }

    fn select(&mut self, selection: Selection, cx: &mut Context<Self>) {
        self.closed = false;
        if self.open.as_ref() != Some(&selection) {
            self.open = Some(selection);
            self.show_patch(String::new(), cx);
            self.load(cx);
        }
    }

    /// Reads the diff of the file that was opened.
    fn load(&mut self, cx: &mut Context<Self>) {
        let (Some(read), Some(open)) = (self.read.clone(), self.open.clone()) else {
            return;
        };
        let exec = self.exec.clone();
        self.loading = Some(cx.spawn(async move |this, cx| {
            let patches = read.patches(&exec, HashSet::from([open.clone()])).await;
            let _ = this.update(cx, |this, cx| {
                this.loading = None;
                match patches {
                    Ok(mut patches) => {
                        this.forget_seen(&patches, cx);
                        this.show_patch(patches.remove(&open).unwrap_or_default(), cx);
                    }
                    Err(problem) => this.shown.problem = Some(unreadable("this diff", &problem)),
                }
                cx.notify();
            });
        }));
    }

    fn show_patch(&mut self, patch: String, cx: &mut Context<Self>) {
        // The same diff keeps its place and what is selected in it.
        if patch == self.shown.patch && self.shown.problem.is_none() && !patch.is_empty() {
            return;
        }
        let (shown, more) = shown_patch(&patch);
        let files = DiffFile::parse_with(&shown, DiffParseOptions::new().truncated_hunks(true));
        self.shown = Shown {
            problem: files.is_err().then(|| "Cannot preview this diff".into()),
            lines: shown_lines(&shown),
            patch,
            more,
        };
        self.diff
            .update(cx, |diff, cx| diff.set_files(files.unwrap_or_default(), cx));
        self.reveal_comment(cx);
        cx.notify();
    }

    fn pick(&mut self, key: String, cx: &mut Context<Self>) {
        self.picker_open = false;
        if let Some(target) = &self.target {
            let project = target.place.project.clone();
            self.store.update(cx, |store, cx| store.pick_branch(project, key, cx));
        }
        cx.notify();
    }

    fn set_picker(&mut self, open: bool, cx: &mut Context<Self>) {
        self.picker_open = open;
        if open {
            self.picker_cursor.at = self.read.as_ref().map(|read| read.branch.key.clone());
            self.ask_past(cx);
        }
        cx.notify();
    }

    fn picker_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let keys: Vec<String> = self.options().into_iter().map(|option| option.key).collect();
        match self.picker_cursor.press(event, &keys, window) {
            None => return,
            Some(Pressed::Moved(_)) => {}
            Some(Pressed::Chosen(key)) => self.pick(key, cx),
        }
        cx.stop_propagation();
        cx.notify();
    }

    /// A worktree without a branch is named after the session that worked in it, which may be archived.
    fn ask_past(&mut self, cx: &mut Context<Self>) {
        let (Some(target), Some(read)) = (&self.target, &self.read) else {
            return;
        };
        if read
            .lists
            .iter()
            .flat_map(|list| &list.worktrees)
            .all(|worktree| worktree.branch.is_some())
        {
            return;
        }
        let place = target.place.clone();
        let client = self.store.read(cx).client().clone();
        self.asking = Some(cx.spawn(async move |this, cx| {
            let at = At::project(&place.environment_id, &place.project_id);
            let Ok(projects) = client.worktree_list(&at).await else {
                return;
            };
            let owners = projects
                .into_iter()
                .flat_map(|project| project.worktrees)
                .flat_map(|tree| {
                    let directory = tree.path;
                    tree.sessions.into_iter().map(move |session| OwnerSession {
                        directory: directory.clone(),
                        title: session.title,
                    })
                });
            let owners = owners.collect();
            let _ = this.update(cx, |this, cx| {
                this.past.insert(place.project, owners);
                cx.notify();
            });
        }));
    }

    fn options(&self) -> Vec<BranchOption> {
        let (Some(target), Some(read)) = (&self.target, &self.read) else {
            return vec![];
        };
        let mut owners = target.place.owners.clone();
        owners.extend(self.past.get(&target.place.project).into_iter().flatten().cloned());
        read.lists
            .iter()
            .flat_map(|list| repository_options(list, &owners))
            .collect()
    }

    fn header(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        h_flex()
            .h(scaled(HEADER))
            .flex_none()
            .justify_between()
            .gap(scaled(INLINE_GAP))
            .px(scaled(EDGE))
            .border_b_1()
            .border_color(color(palette(cx).border))
            .when(self.target.is_some(), |header| {
                header.child(self.picker(cx)).child(
                    icon_button(
                        "changes-refresh",
                        "mods/vibest-agents/refresh-cw.svg",
                        "Refresh changes",
                        false,
                        cx,
                    )
                    .on_click(cx.listener(|this, _, window, cx| this.follow(window, cx)))
                    .test_support(),
                )
            })
    }

    fn picker(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let options = self.options();
        let key = self.read.as_ref().map(|read| read.branch.key.clone());
        let shown = options.iter().find(|option| Some(&option.key) == key.as_ref());
        let title = shown.map_or("Branch", |option| option.title.as_deref().unwrap_or(&option.name));
        let trigger = Button::new("changes-branch").ghost().small().child(
            h_flex()
                .min_w_0()
                .gap(scaled(INLINE_GAP_TIGHT))
                .text_size(scaled(BODY))
                .child(icon("git-branch", INLINE_ICON).text_color(color(p.muted)))
                .child(
                    div()
                        .min_w_0()
                        .truncate()
                        .font_weight(FontWeight::MEDIUM)
                        .child(title.to_string()),
                )
                .children(shown.filter(|option| option.title.is_some()).map(|option| {
                    div()
                        .min_w_0()
                        .truncate()
                        .text_size(scaled(META))
                        .text_color(color(p.dim))
                        .child(option.name.clone())
                }))
                .child(icon("chevron-down", INLINE_ICON).text_color(color(p.dim))),
        );
        let this = cx.entity();
        Popover::new("changes-branch-picker")
            .open(self.picker_open)
            .on_open_change(cx.listener(|this, open: &bool, _, cx| this.set_picker(*open, cx)))
            .trigger(trigger)
            .track_focus(&self.picker_cursor.focus)
            .content(move |_, window, cx| this.update(cx, |this, cx| this.branches(window, cx)))
    }

    /// The worktrees and branches that can be shown.
    fn branches(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let p = palette(cx);
        let hover = color(p.hover);
        let key = self.read.as_ref().map(|read| read.branch.key.clone());
        let rows = self.options().into_iter().map(|option| {
            let picked = option.key.clone();
            let row = self.picker_cursor.mark(v_flex(), &option.key, window, cx);
            row.id(id(format!("changes-branch-{}", option.key)))
                .flex_none()
                .px(scaled(CONTROL_INSET_X))
                .py(scaled(INLINE_GAP_TIGHT))
                .rounded(scaled(RADIUS))
                .cursor_pointer()
                .when(Some(&option.key) == key.as_ref(), |row| row.bg(hover))
                .hover(move |row| row.bg(hover))
                .on_click(cx.listener(move |this, _, _, cx| this.pick(picked.clone(), cx)))
                .child(
                    div()
                        .truncate()
                        .text_size(scaled(BODY))
                        .child(option.title.clone().unwrap_or(option.name.clone())),
                )
                .children(option.title.map(|_| {
                    div()
                        .truncate()
                        .text_size(scaled(META))
                        .text_color(color(p.dim))
                        .child(option.name)
                }))
                .test_support()
        });
        v_flex()
            .id("changes-branches")
            .track_focus(&self.picker_cursor.focus)
            .track_scroll(&self.picker_cursor.scroll)
            .on_key_down(cx.listener(Self::picker_key))
            .w(scaled(320.))
            .max_h(scaled(360.))
            .overflow_y_scroll()
            .gap(scaled(2.))
            .children(rows)
            .into_any_element()
    }

    /// Why there are no files.
    fn note(&self, cx: &App) -> SharedString {
        match (&self.target, &self.problem, &self.read) {
            (None, ..) => no_folder(self.store.read(cx))
                .unwrap_or_else(|| "Open a project to see its changes".into())
                .into(),
            (_, Some(problem), None) if problem == NO_REPOSITORY => NO_REPOSITORY.into(),
            (_, Some(problem), None) => unreadable("this branch's changes", problem),
            (_, _, None) => "Loading changes…".into(),
            (_, _, Some(read)) if read.base.is_none() => NO_BASE.into(),
            _ => "No changes on this branch".into(),
        }
    }

    /// Says that the files below are those of the last time git answered.
    fn stale(&self, cx: &App) -> Option<impl IntoElement + use<>> {
        let problem = self.problem.as_ref().filter(|_| self.read.is_some())?;
        let line = div()
            .id("changes-stale")
            .flex_none()
            .px(scaled(EDGE + CONTROL_INSET_X))
            .py(scaled(INLINE_GAP_TIGHT))
            .text_size(scaled(META))
            .text_color(themed(ThemeColor::Ansi3, palette(cx)))
            .child(format!("These changes may be out of date. {}", problem.trim()));
        Some(line.test_support())
    }

    fn rows(&self) -> Vec<Row> {
        let Some(read) = &self.read else { return vec![] };
        let mut rows = vec![];
        for group in &read.groups {
            rows.push(Row::Group(group.kind));
            if !self.folded.contains(&group.kind) {
                rows.extend(group.files.iter().map(|file| {
                    Row::File(Selection {
                        group: group.kind,
                        path: file.path.clone(),
                    })
                }));
            }
        }
        if !rows.is_empty() && read.base.is_none() {
            rows.push(Row::NoBase);
        }
        rows
    }

    fn row(&self, row: &Row, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let Some(read) = &self.read else {
            return div().into_any_element();
        };
        match row {
            Row::Group(kind) => match read.groups.iter().find(|group| group.kind == *kind) {
                Some(group) => self.group(group, window, cx).into_any_element(),
                None => div().h(scaled(ROW)).into_any_element(),
            },
            Row::File(selection) => match read.file(selection) {
                Some(file) => self.file(selection, file, window, cx).into_any_element(),
                None => div().h(scaled(ROW)).into_any_element(),
            },
            Row::NoBase => h_flex()
                .h(scaled(ROW))
                .px(scaled(CONTROL_INSET_X))
                .text_size(scaled(META))
                .text_color(color(palette(cx).dim))
                .child(NO_BASE)
                .into_any_element(),
        }
    }

    fn group(&self, group: &FileGroup, window: &Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let kind = group.kind;
        let folded = self.folded.contains(&kind);
        let sum = |lines: fn(&ChangedFile) -> u64| group.files.iter().map(lines).sum();
        self.cursor
            .mark(h_flex(), &Row::Group(kind), window, cx)
            .id(id(format!("changes-{kind:?}")))
            .h(scaled(ROW))
            .w_full()
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .text_size(scaled(META))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| this.choose(Row::Group(kind), cx)))
            .child(icon(if folded { "chevron-right" } else { "chevron-down" }, INLINE_ICON).text_color(color(p.dim)))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(color(p.muted))
                    .child(group.title.clone()),
            )
            .child(
                div()
                    .flex_1()
                    .text_color(color(p.dim))
                    .child(group.files.len().to_string()),
            )
            .children(line_counts(sum(|file| file.stat.add), sum(|file| file.stat.del), cx))
            .test_support()
    }

    fn file(
        &self,
        selection: &Selection,
        file: &ChangedFile,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let p = palette(cx);
        let hover = color(p.hover);
        let open = self.open.as_ref() == Some(selection);
        let (comments, seen) = (self.comments_on(selection), self.is_seen(selection));
        let chosen = Row::File(selection.clone());
        let (folder, name) = match file.path.rfind('/') {
            Some(end) => file.path.split_at(end + 1),
            None => ("", file.path.as_str()),
        };
        let seen_id = format!("seen-{:?}-{}", selection.group, file.path);
        let row = self
            .cursor
            .mark(h_flex(), &chosen, window, cx)
            .id(id(format!("change-{:?}-{}", selection.group, file.path)))
            .h(scaled(ROW))
            .w_full()
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .cursor_pointer()
            .when(open, |row| row.bg(hover))
            .hover(move |row| row.bg(hover))
            .on_click(cx.listener(move |this, event: &ClickEvent, _, cx| {
                // The second click of two at once is about the same file.
                if event.click_count() < 2 {
                    this.choose(chosen.clone(), cx);
                }
            }))
            .child(
                div()
                    .w(scaled(INLINE_ICON))
                    .flex_none()
                    .child(status_letter(file.status, cx)),
            )
            .child(
                h_flex()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .min_w_0()
                            .truncate()
                            .text_color(color(p.dim))
                            .child(folder.to_string()),
                    )
                    .child(div().flex_none().max_w_full().truncate().child(name.to_string())),
            )
            .children((comments > 0).then(|| {
                h_flex()
                    .flex_none()
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .text_size(scaled(META))
                    .text_color(color(p.muted))
                    .child(icon("square-pen", INLINE_ICON))
                    .child(comments.to_string())
            }))
            .children(seen.then(|| {
                div()
                    .id(id(seen_id))
                    .child(icon("check", INLINE_ICON).text_color(color(p.dim)))
                    .test_support()
            }))
            .children(line_counts(file.stat.add, file.stat.del, cx));
        let row = match self.on_disk(file) {
            Some(there) => draggable(row, &there),
            None => row,
        };
        tip(row, file.path.clone()).test_support()
    }

    /// Where a changed file is; None on a branch without a folder, and for a deleted file.
    fn on_disk(&self, file: &ChangedFile) -> Option<PanelFile> {
        let read = self.read.as_ref().filter(|read| read.branch.reference.is_none())?;
        (file.status != FileStatus::Deleted).then(|| PanelFile {
            path: format!("{}/{}", read.branch.path, file.path),
            on: read.on.clone(),
            ..PanelFile::default()
        })
    }

    /// The open file: its state, its path and its diff.
    fn open_file(&self, file: &ChangedFile, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let page = cx.entity();
        let seen = self.open.as_ref().is_some_and(|open| self.is_seen(open));
        let state = match file.status {
            FileStatus::Added => "Added",
            FileStatus::Modified => "Modified",
            FileStatus::Deleted => "Deleted",
            FileStatus::Conflicted => "Unmerged",
        };
        let note = match (&self.shown.problem, self.shown.more) {
            _ if self.loading.is_some() => Some("Loading this diff…".into()),
            (Some(problem), _) => Some(problem.clone()),
            (None, 0) => None,
            (None, more) => Some(format!("… {more} more lines").into()),
        };
        v_flex()
            .flex_1()
            .min_h_0()
            .child(
                h_flex()
                    .h(scaled(ROW))
                    .flex_none()
                    .px(scaled(EDGE + CONTROL_INSET_X))
                    .gap(scaled(INLINE_GAP))
                    .border_b_1()
                    .border_color(color(p.border))
                    .text_size(scaled(META))
                    .child(div().flex_none().text_color(status_color(file.status, cx)).child(state))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .font_weight(FontWeight::MEDIUM)
                            .child(file.path.clone()),
                    )
                    .child(
                        icon_button("changes-seen", "circle-check", "Seen", seen, cx)
                            .on_click(cx.listener(|this, _, _, cx| this.toggle_seen(cx)))
                            .test_support(),
                    ),
            )
            .child(
                div().flex_1().min_h_0().child(
                    Diff::new(&self.diff)
                        .header_visible(false)
                        .font_family(look::terminal_font())
                        .text_size(px(look::font_size()))
                        .size_full()
                        .on_add_annotation(
                            cx.listener(|this, range: &DiffLineRange, window, cx| this.comment_on(range, window, cx)),
                        )
                        .annotations(self.annotations(cx))
                        .render_annotation(move |annotation, _, cx| {
                            page.update(cx, |page, cx| page.annotation(annotation.id(), cx))
                        }),
                ),
            )
            .children(note.map(|note| {
                div()
                    .id("diff-note")
                    .aria_label(note.clone())
                    .flex_none()
                    .px(scaled(EDGE + CONTROL_INSET_X))
                    .py(scaled(INLINE_GAP_TIGHT))
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(note)
                    .test_support()
            }))
    }
}

impl Render for Changes {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let rows = self.rows();
        let page = v_flex()
            .id("changes")
            .track_focus(&self.cursor.focus)
            .on_key_down(cx.listener(Self::key))
            .size_full()
            .min_h_0()
            .text_size(scaled(BODY))
            .child(self.header(cx))
            .children(self.stale(cx));
        if rows.is_empty() {
            let note = self.note(cx);
            let note = div()
                .id("changes-note")
                .flex_1()
                .px(scaled(EDGE + INLINE_GAP))
                .py(scaled(10.))
                .text_color(color(p.dim))
                .aria_label(note.clone())
                .child(note)
                .test_support();
            return page.child(note).children(self.comments_bar(cx));
        }
        let file = self
            .read
            .as_ref()
            .zip(self.open.as_ref())
            .and_then(|(read, open)| read.file(open).cloned());
        let height = rows.len() as f32 * ROW + 12.;
        let list = uniform_list(
            "changes-list",
            rows.len(),
            cx.processor(move |this, range: std::ops::Range<usize>, window, cx| {
                rows[range].iter().map(|row| this.row(row, window, cx)).collect()
            }),
        )
        .track_scroll(&self.scroll);
        page.child(
            div()
                .flex_1()
                .min_h(scaled(44.))
                .max_h(scaled(height))
                .border_b_1()
                .border_color(color(p.border))
                .child(list.size_full().p(scaled(EDGE))),
        )
        .child(match file {
            Some(file) => self.open_file(&file, cx).into_any_element(),
            None => div()
                .flex_1()
                .px(scaled(EDGE + CONTROL_INSET_X))
                .py(scaled(INLINE_GAP_TIGHT))
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .child("Select a file to see its changes")
                .into_any_element(),
        })
        .children(self.comments_bar(cx))
        .children(self.commit_bar(cx))
    }
}

fn unreadable(what: &str, problem: &str) -> SharedString {
    format!("Can't read {what}. {}", problem.trim()).into()
}

/// "+3" and "−1"; a file without either shows neither.
fn line_counts(add: u64, del: u64, cx: &gpui_kit::App) -> Vec<AnyElement> {
    let count = |text: String, status| {
        div()
            .flex_none()
            .text_size(scaled(META))
            .text_color(status_color(status, cx))
            .child(text)
            .into_any_element()
    };
    let added = (add > 0).then(|| count(format!("+{add}"), FileStatus::Added));
    let removed = (del > 0).then(|| count(format!("−{del}"), FileStatus::Deleted));
    added.into_iter().chain(removed).collect()
}
