//! The files of the Files page: the folder as a tree, and what a search finds in it.

use std::collections::HashMap;
use std::rc::Rc;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::input::{Input, InputEvent, InputState, MoveDown, MoveUp};
use gpui_kit::component::list::ListItem;
use gpui_kit::component::menu::ContextMenuExt as _;
use gpui_kit::component::tree::{TreeEntry, TreeEvent, TreeItem, TreeState, tree};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Entity, InteractiveElement as _, IntoElement, ParentElement as _,
    Render, ScrollHandle, ScrollStrategy, SharedString, StatefulInteractiveElement as _, Styled as _, Subscription,
    Window, div,
};
use vibest_state::changes::FileStatus;
use vibest_state::file_meta::{FolderEntry, dirty_folder_marks, filter_repo_files, is_muted_tree_entry};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, file_name};

use super::super::cursor::ring;
use super::super::no_folder;
use super::drag::draggable;
use super::folder::{Folder, PER_FOLDER};
use super::menu::tree_actions;
use super::status::{status_color, status_letter};
use crate::store::Store;
use crate::style::{BODY, INLINE_ICON, META, RADIUS, color, palette, scaled};
use crate::ui::parts::{file_glyph, icon, icon_button, id};

const ROW: f32 = 29.;
const INDENT: f32 = 16.;
/// How many files a search shows.
const MATCHES: usize = 80;

pub struct FileTree {
    store: Entity<Store>,
    folder: Entity<Folder>,
    tree: Entity<TreeState>,
    query: Entity<InputState>,
    searching: bool,
    /// The file that enter opens, among those the search found.
    chosen: usize,
    scroll: ScrollHandle,
    /// The open file.
    file: Option<PanelFile>,
    /// The most urgent state in each folder.
    dirty: Rc<HashMap<String, FileStatus>>,
    _changes: [Subscription; 3],
}

impl FileTree {
    pub fn new(store: Entity<Store>, folder: Entity<Folder>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let tree = cx.new(|cx| TreeState::new(cx));
        let query = cx.new(|cx| InputState::new(window, cx).placeholder("Filter files…"));
        let changes = [
            cx.observe(&folder, |this, _, cx| this.fill(cx)),
            cx.subscribe(&tree, |this, _, event: &TreeEvent, cx| {
                this.folder.update(cx, |folder, cx| match event {
                    TreeEvent::Expanded(path) => folder.open(path, cx),
                    TreeEvent::Collapsed(path) => folder.close(path, cx),
                });
            }),
            cx.subscribe(&query, |this, _, event: &InputEvent, cx| match event {
                InputEvent::Change => {
                    this.chosen = 0;
                    this.scroll.scroll_to_item(0);
                    let on = this.filter(cx).is_some();
                    this.folder.update(cx, |folder, cx| folder.search(on, cx));
                    cx.notify();
                }
                InputEvent::PressEnter { .. } => {
                    if let Some(chosen) = this.matches(MATCHES, cx).get(this.chosen) {
                        open(&this.store, &this.folder, chosen, false, cx);
                    }
                }
                InputEvent::Focus | InputEvent::Blur => {}
            }),
        ];
        FileTree {
            store,
            folder,
            tree,
            query,
            searching: false,
            chosen: 0,
            scroll: ScrollHandle::new(),
            file: None,
            dirty: Rc::default(),
            _changes: changes,
        }
    }

    /// Selects the open file, and opens the folders it is in.
    pub fn show(&mut self, file: Option<&PanelFile>, cx: &mut Context<Self>) {
        if self.file.as_ref() == file {
            return;
        }
        self.file = file.cloned();
        self.tree.update(cx, |tree, cx| tree.set_selected_index(None, cx));
        if let Some(path) = self.open_path(cx) {
            self.folder.update(cx, |folder, cx| folder.reveal(&path, cx));
        }
        self.fill(cx);
    }

    /// Gives the search the keyboard.
    pub fn search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.searching = true;
        self.query.update(cx, |query, cx| query.focus(window, cx));
        cx.notify();
    }

    fn end_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.searching = false;
        self.query.update(cx, |query, cx| query.set_value("", window, cx));
        self.folder.update(cx, |folder, cx| folder.search(false, cx));
        cx.notify();
    }

    /// The path of the open file in the folder.
    fn open_path(&self, cx: &App) -> Option<String> {
        let root = self.folder.read(cx).root();
        let file = self.file.as_ref().filter(|file| file.on == root.on)?;
        let inside = file.path.strip_prefix(root.cwd.as_deref()?.trim_end_matches('/'))?;
        inside.strip_prefix('/').map(String::from)
    }

    fn fill(&mut self, cx: &mut Context<Self>) {
        let open = self.open_path(cx).map(SharedString::from);
        let folder = self.folder.read(cx);
        let root = folder.root().cwd.clone().unwrap_or_default();
        self.dirty = Rc::new(dirty_folder_marks(&folder.marks().marks, &root));
        let items = items(folder, "");
        self.tree.update(cx, |tree, cx| {
            let kept = tree.selected_item().map(|item| item.id.clone());
            let shows_open = kept.is_none();
            tree.set_items(items, cx);
            let at = kept.or(open).and_then(|path| tree.index_of(&path));
            tree.set_selected_index(at, cx);
            if let Some(at) = at.filter(|_| shows_open) {
                tree.scroll_to_item(at, ScrollStrategy::Nearest);
            }
        });
        cx.notify();
    }

    /// The words of the search; None without any.
    fn filter(&self, cx: &App) -> Option<SharedString> {
        let words = self.query.read(cx).value();
        (self.searching && !words.trim().is_empty()).then_some(words)
    }

    /// The arrows go through the found files while the search has the keyboard.
    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let last = self.matches(MATCHES, cx).len().saturating_sub(1);
        self.chosen = self.chosen.saturating_add_signed(by).min(last);
        self.scroll.scroll_to_item(self.chosen);
        cx.stop_propagation();
        cx.notify();
    }

    fn matches(&self, limit: usize, cx: &App) -> Vec<String> {
        let (Some(words), Some(files)) = (self.filter(cx), self.folder.read(cx).files()) else {
            return vec![];
        };
        let found = filter_repo_files(&files.files, &words, limit);
        found.into_iter().map(String::from).collect()
    }

    fn header(&self, filtering: bool, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let close = icon_button("files-filter-clear", "x", "Close search", false, cx)
            .on_click(cx.listener(|this, _, window, cx| this.end_search(window, cx)))
            .test_support();
        let close_all = icon_button("files-collapse-all", "minus", "Collapse all folders", false, cx)
            .on_click(cx.listener(|this, _, _, cx| this.folder.update(cx, |folder, cx| folder.close_all(cx))))
            .test_support();
        let refresh = icon_button(
            "files-refresh",
            "mods/vibest-agents/refresh-cw.svg",
            "Refresh files",
            false,
            cx,
        )
        .on_click(cx.listener(|this, _, _, cx| this.folder.update(cx, |folder, cx| folder.refresh(cx))))
        .test_support();
        h_flex()
            .h(scaled(36.))
            .px(scaled(8.))
            .gap(scaled(4.))
            .flex_none()
            .map(|row| match self.searching {
                true => row.child(
                    h_flex()
                        .flex_1()
                        .min_w_0()
                        .h(scaled(28.))
                        .rounded(scaled(RADIUS))
                        .bg(color(p.hover))
                        .capture_action(cx.listener(|this, _: &MoveUp, _, cx| this.step(-1, cx)))
                        .capture_action(cx.listener(|this, _: &MoveDown, _, cx| this.step(1, cx)))
                        .child(
                            Input::new(&self.query)
                                .aria_label("Search files")
                                .appearance(false)
                                .text_size(scaled(META)),
                        )
                        .child(close),
                ),
                false => row.child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(scaled(META))
                        .text_color(color(p.muted))
                        .child("workspace"),
                ),
            })
            .when(!filtering && self.folder.read(cx).any_open(), |row| {
                row.child(close_all)
            })
            .child(refresh)
    }

    fn found(&self, cx: &App) -> AnyElement {
        let folder = self.folder.read(cx);
        let Some(files) = folder.files() else {
            return note("Indexing files…", cx).into_any_element();
        };
        let mut found = self.matches(MATCHES + 1, cx);
        let more = found.len() > MATCHES;
        found.truncate(MATCHES);
        let open_path = self.open_path(cx);
        let none = found.is_empty();
        let rows = found.into_iter().enumerate().map(|(at, path)| {
            let on = open_path.as_deref() == Some(path.as_str());
            let file = folder.root().file(&path);
            let menu = (self.store.clone(), file.clone(), path.clone());
            let (store, folder, target) = (self.store.clone(), self.folder.clone(), path.clone());
            let (parent, _) = path.rsplit_once('/').unwrap_or_default();
            draggable(ListItem::new(id(format!("filter-{path}"))), &file)
                .when(at == self.chosen, |row| ring(row, cx))
                .when(on, |row| row.bg(color(palette(cx).hover)))
                .h(scaled(ROW))
                .px(scaled(8.))
                .rounded(scaled(RADIUS))
                .text_size(scaled(BODY))
                .accessibility_label(path.clone())
                .on_click(move |event, _, cx| open(&store, &folder, &target, event.click_count() == 2, cx))
                .child(
                    h_flex()
                        .gap(scaled(6.))
                        .child(file_glyph(&path, palette(cx)))
                        .child(div().flex_none().child(file_name(&path).to_string()))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .truncate()
                                .text_size(scaled(META))
                                .text_color(color(palette(cx).dim))
                                .child(parent.to_string()),
                        )
                        .children(self.folder.read(cx).mark(&path).map(|status| status_letter(status, cx))),
                )
                .context_menu(move |list, _, _| {
                    let (store, file, path) = &menu;
                    tree_actions(list, file.clone(), path, false, store)
                })
        });
        v_flex()
            .id("files-found")
            .size_full()
            .p(scaled(4.))
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .children(rows)
            .when(none, |list| list.child(note("No matching files", cx)))
            .when(more, |list| {
                list.child(note("Showing the first 80 matches; type more to narrow them", cx))
            })
            .when(files.more > 0, |list| {
                list.child(note("Search covers the first 4,000 files of this folder", cx))
            })
            .into_any_element()
    }

    fn all(&self, cx: &App) -> AnyElement {
        let folder = self.folder.read(cx);
        let message = match folder.entries("") {
            _ if folder.root().cwd.is_none() => no_folder(self.store.read(cx)).unwrap_or_else(|| "No folder".into()),
            _ if folder.problem().is_some() => folder.problem().unwrap_or_default().to_string(),
            None => "Loading files…".into(),
            Some([]) => "No files".into(),
            Some(_) => String::new(),
        };
        if !message.is_empty() {
            return note(message, cx).into_any_element();
        }
        let (store, files, dirty) = (self.store.clone(), self.folder.clone(), self.dirty.clone());
        v_flex()
            .size_full()
            .p(scaled(4.))
            .child(
                div().flex_1().min_h_0().child(
                    tree(&self.tree, move |_, entry, selected, _, cx| {
                        row(entry, selected, &store, &files, &dirty, cx)
                    })
                    .context_menu({
                        let (store, folder) = (self.store.clone(), self.folder.clone());
                        move |_, entry, menu, _, cx| {
                            let path = &entry.item().id;
                            let file = folder.read(cx).root().file(path);
                            tree_actions(menu, file, path, entry.is_folder(), &store)
                        }
                    }),
                ),
            )
            .when(folder.is_cut(), |list| {
                list.child(note("File list limited to 500 entries per folder", cx))
            })
            .into_any_element()
    }
}

impl Render for FileTree {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let filtering = self.filter(cx).is_some() && self.folder.read(cx).root().cwd.is_some();
        v_flex()
            .size_full()
            .min_h_0()
            .child(self.header(filtering, cx))
            .child(div().flex_1().min_h_0().child(match filtering {
                true => self.found(cx),
                false => self.all(cx),
            }))
    }
}

fn note<T: Into<SharedString>>(text: T, cx: &App) -> impl IntoElement + use<T> {
    div()
        .px(scaled(12.))
        .py(scaled(8.))
        .text_size(scaled(META))
        .text_color(color(palette(cx).dim))
        .child(text.into())
}

/// One click shows the file, a second one keeps its tab.
fn open(store: &Entity<Store>, folder: &Entity<Folder>, path: &str, keep: bool, cx: &mut App) {
    let file = folder.read(cx).root().file(path);
    store.update(cx, |store, cx| store.open_item(PanelItem::File(file), keep, cx));
}

fn items(folder: &Folder, parent: &str) -> Vec<TreeItem> {
    let entries = folder.entries(parent).unwrap_or_default();
    let item = |entry: &FolderEntry| {
        let path = match parent {
            "" => entry.name.clone(),
            _ => format!("{parent}/{}", entry.name),
        };
        let open = entry.dir && folder.is_open(&path);
        let inside = if open { items(folder, &path) } else { vec![] };
        TreeItem::new(path, entry.name.clone())
            .folder(entry.dir)
            .expanded(open)
            .children(inside)
    };
    entries.iter().take(PER_FOLDER).map(item).collect()
}

fn row(
    entry: &TreeEntry,
    selected: bool,
    store: &Entity<Store>,
    folder: &Entity<Folder>,
    dirty: &HashMap<String, FileStatus>,
    cx: &App,
) -> ListItem {
    let p = palette(cx);
    let (path, name) = (entry.item().id.clone(), entry.item().label.clone());
    let muted = !selected && is_muted_tree_entry(&name);
    let glyph = match (entry.is_folder(), entry.is_expanded()) {
        (false, _) => file_glyph(&name, p).into_any_element(),
        (true, open) => icon(if open { "chevron-down" } else { "folder" }, INLINE_ICON)
            .text_color(color(if muted { p.dim } else { p.muted }))
            .into_any_element(),
    };
    let mark = match (folder.read(cx).mark(&path), dirty.get(path.as_str())) {
        (Some(status), _) => Some(status_letter(status, cx).into_any_element()),
        (None, Some(status)) => Some(
            div()
                .size(scaled(6.))
                .flex_none()
                .rounded_full()
                .bg(status_color(*status, cx))
                .into_any_element(),
        ),
        (None, None) => None,
    };
    let file = folder.read(cx).root().file(&path);
    draggable(ListItem::new(id(format!("file-{path}"))), &file)
        .h(scaled(ROW))
        .pl(scaled(10. + entry.depth() as f32 * INDENT))
        .pr(scaled(8.))
        .rounded(scaled(RADIUS))
        .text_size(scaled(BODY))
        .text_color(color(if muted { p.dim } else { p.foreground }))
        .child(
            h_flex()
                .gap(scaled(8.))
                .child(glyph)
                .child(div().flex_1().min_w_0().truncate().child(name))
                .children(mark),
        )
        .when(!entry.is_folder(), |row| {
            let (store, folder) = (store.clone(), folder.clone());
            row.on_click(move |event, _, cx| open(&store, &folder, &path, event.click_count() == 2, cx))
        })
}
