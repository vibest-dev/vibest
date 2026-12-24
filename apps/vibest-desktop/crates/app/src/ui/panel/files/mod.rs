//! The Files page: the open file, its path and actions, and the folder it is in.

mod breadcrumbs;
pub mod drag;
mod empty;
pub mod folder;
pub mod link;
mod menu;
mod preview;
mod status;
mod tree;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::menu::DropdownMenu as _;
use gpui_kit::component::resizable::{h_resizable, resizable_panel};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    App, AppContext as _, Context, Entity, IntoElement, ParentElement as _, Render, StatefulInteractiveElement as _,
    Styled as _, Subscription, Window, div, px,
};
use vibest_state::file_meta::{TreeRoot, tree_root};
use vibest_state::panel_state::{PanelItem, PanelState, panel_child};
use vibest_state::panel_tabs::{PanelFile, PanelTab, file_name};
use vibest_state::worktrees::ProjectPlace;

use self::breadcrumbs::Breadcrumbs;
use self::folder::{Folder, Reread};
use self::menu::file_actions;
use self::preview::Preview;
use self::tree::FileTree;
use crate::store::{PanelMode, Store};
use crate::style::{BODY, CHROME_ICON, META, color, palette, scaled, zoom};
use crate::ui::Slot;
use crate::ui::parts::{icon, icon_button, menu_button, pill};

const TOOLBAR: f32 = 44.;
const TREE: f32 = 211.;
const TREE_LEAST: f32 = 176.;
const TREE_MOST: f32 = 420.;

pub use self::status::{status_color, status_letter};

pub const VIEW: Slot = Some(|store, window, cx| cx.new(|cx| Files::new(store, window, cx)).into());

pub struct Files {
    store: Entity<Store>,
    folder: Entity<Folder>,
    tree: Entity<FileTree>,
    path: Entity<Breadcrumbs>,
    preview: Entity<Preview>,
    /// The open file.
    file: Option<PanelFile>,
    _changes: [Subscription; 4],
}

impl Files {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Files {
        let exec = store.read(cx).exec().clone();
        let folder = cx.new(|_| Folder::new(exec.clone()));
        let tree = cx.new(|cx| FileTree::new(store.clone(), folder.clone(), window, cx));
        let path = cx.new(|_| Breadcrumbs::new(store.clone(), exec.clone()));
        let preview = cx.new(|_| Preview::new(exec));
        let changes = [
            cx.observe_in(&store, window, |this, _, window, cx| this.locate(window, cx)),
            cx.observe(&folder, |_, _, cx| cx.notify()),
            cx.subscribe_in(&folder, window, |this, _, _: &Reread, window, cx| {
                this.preview.update(cx, |preview, cx| preview.refresh(window, cx));
            }),
            cx.observe(&preview, |_, _, cx| cx.notify()),
        ];
        let mut files = Files {
            store,
            folder,
            tree,
            path,
            preview,
            file: None,
            _changes: changes,
        };
        files.locate(window, cx);
        files
    }

    /// Shows the file the store has open, in the folder it belongs to.
    fn locate(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        if !on_screen(store, PanelTab::Files) {
            self.folder.update(cx, |folder, _| folder.rest());
            return;
        }
        let file = store.panel().visible_file().cloned();
        let source = store.panel().md_source;
        let root = tree_root(file.as_ref(), || match store.project_place() {
            Some(ProjectPlace { place, .. }) => TreeRoot {
                key: place.key,
                cwd: Some(place.wanted),
                on: place.on,
                project: None,
            },
            None => TreeRoot::default(),
        });
        let cwd = root.cwd.clone();
        self.folder.update(cx, |folder, cx| folder.follow(root, cx));
        self.tree.update(cx, |tree, cx| tree.show(file.as_ref(), cx));
        self.path
            .update(cx, |path, cx| path.show(file.as_ref(), cwd.as_deref(), cx));
        let lines = file
            .as_ref()
            .and_then(|file| self.store.update(cx, |store, _| store.take_lines(file)));
        self.preview.update(cx, |preview, cx| {
            preview.show_source(source, cx);
            preview.show(file.as_ref(), window, cx);
            if let Some(lines) = lines {
                preview.go_to(lines, cx);
            }
        });
        self.file = file;
        cx.notify();
    }

    fn toolbar(&self, tree_shown: bool, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let root = self.folder.read(cx).root().clone();
        let machine = match &self.file {
            Some(file) => file.on.clone(),
            None => root.on.clone(),
        };
        let title = match &self.file {
            Some(_) => self.path.clone().into_any_element(),
            None => h_flex()
                .flex_1()
                .min_w_0()
                .gap(scaled(6.))
                .child(icon("folder", CHROME_ICON).text_color(color(p.muted)))
                .child(div().truncate().child(folder_name(root.cwd.as_deref())))
                .into_any_element(),
        };
        let actions = match &self.file {
            Some(file) => {
                let (file, cwd) = (file.clone(), root.cwd.clone());
                let (store, preview) = (self.store.clone(), self.preview.clone());
                let dots = "mods/vibest-files/ellipsis.svg";
                menu_button("files-more-actions", dots, "File actions")
                    .dropdown_menu(move |menu, _, cx| file_actions(menu, &file, cwd.as_deref(), &store, &preview, cx))
                    .into_any_element()
            }
            None => icon_button("files-show-changes", "git-compare", "Show changes", false, cx)
                .on_click(Store::on(&self.store, |store, cx| {
                    store.show_tab(PanelTab::Changes, cx)
                }))
                .test_support()
                .into_any_element(),
        };
        h_flex()
            .h(scaled(TOOLBAR))
            .w_full()
            .flex_none()
            .px(scaled(10.))
            .gap(scaled(4.))
            .text_size(scaled(BODY))
            .border_b_1()
            .border_color(color(p.border))
            .child(title)
            .children(machine.map(|machine| {
                div()
                    .max_w(scaled(80.))
                    .truncate()
                    .text_size(scaled(META))
                    .text_color(color(p.muted))
                    .child(machine)
            }))
            .when(self.preview.read(cx).is_markdown(), |bar| bar.children(self.modes(cx)))
            .child(actions)
            .child(
                icon_button("files-search", "search", "Search files", false, cx)
                    .on_click(cx.listener(|this, _, window, cx| {
                        change_panel(&this.store, |panel| panel.files_tree_open = true, cx);
                        this.tree.update(cx, |tree, cx| tree.search(window, cx));
                        cx.notify();
                    }))
                    .test_support(),
            )
            .when(self.file.is_some(), |bar| {
                let label = if tree_shown { "Hide files" } else { "Show files" };
                bar.child(
                    icon_button("files-toggle-tree", "sidebar", label, tree_shown, cx)
                        .on_click(cx.listener(|this, _, _, cx| {
                            let toggle = |panel: &mut PanelState| panel.files_tree_open = !panel.files_tree_open;
                            change_panel(&this.store, toggle, cx);
                        }))
                        .test_support(),
                )
            })
    }

    /// Markdown as formatted text or as it is written.
    fn modes(&self, cx: &mut Context<Self>) -> [impl IntoElement + use<>; 2] {
        let shown = self.preview.read(cx).is_source();
        [("Preview", false), ("Source", true)].map(|(label, source)| {
            pill(format!("files-md-{label}"), label, source == shown, false, cx)
                .on_click(cx.listener(move |this, _, _, cx| {
                    change_panel(&this.store, |panel| panel.md_source = source, cx);
                }))
                .test_support()
        })
    }

    fn viewer(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        match &self.file {
            Some(_) => self.preview.clone().into_any_element(),
            None => empty::view(&self.store, &self.folder, cx),
        }
    }
}

impl Render for Files {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let zoom = zoom(window);
        let tree_shown = self.store.read(cx).panel().files_tree_open || self.file.is_none();
        v_flex()
            .size_full()
            .min_h_0()
            .child(self.toolbar(tree_shown, cx))
            .child(
                div().flex_1().min_h_0().child(
                    h_resizable("files-panes")
                        .child(resizable_panel().child(self.viewer(cx)))
                        .child(
                            resizable_panel()
                                .visible(tree_shown)
                                .size(px(TREE * zoom))
                                .size_range(px(TREE_LEAST * zoom)..px(TREE_MOST * zoom))
                                .child(self.tree.clone()),
                        ),
                ),
            )
    }
}

/// Whether this page of the panel is on screen, maybe with something it has open, in a window that can be seen: only
/// then it reads anything.
pub fn on_screen(store: &Store, page: PanelTab) -> bool {
    let shown = match &store.panel().active {
        PanelItem::Tab(tab) => *tab,
        file => panel_child(file),
    };
    store.visible()
        && shown == page
        && store.group().is_some()
        && matches!(store.panel_mode(), PanelMode::Split | PanelMode::Panel)
}

/// Changes what the panel keeps for the project on screen.
pub fn change_panel(store: &Entity<Store>, change: impl FnOnce(&mut PanelState), cx: &mut App) {
    store.update(cx, |store, cx| {
        if let Some(project) = store.group().map(|group| group.key.clone()) {
            store.update_panel(&project, change, cx);
        }
    });
}

fn folder_name(folder: Option<&str>) -> String {
    match folder.map(|folder| file_name(folder.trim_end_matches('/'))) {
        Some("") => "/".into(),
        Some(name) => name.into(),
        None => "Files".into(),
    }
}
