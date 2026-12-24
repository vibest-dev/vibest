//! The path of the open file. Each part lists its folder, from which another file can be opened.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::popover::Popover;
use gpui_kit::component::{Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, Div, Entity, InteractiveElement as _, IntoElement, KeyDownEvent, ParentElement as _,
    Render, SharedString, Stateful, StatefulInteractiveElement as _, Styled as _, Task, Window, div,
};
use vibest_state::file_meta::{Breadcrumb, FolderEntry, PROJECT_FILES, breadcrumb_menus};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, file_name};

use super::super::cursor::{Cursor, Pressed};
use super::folder::{PER_FOLDER, list_folder};
use crate::exec::Exec;
use crate::store::Store;
use crate::style::{BODY, INLINE_ICON, META, RADIUS, color, palette, scaled};
use crate::ui::parts::{file_glyph, icon, id};

/// The folder that is listed.
struct Listed {
    /// The path of the part that was clicked.
    part: String,
    folder: String,
    /// None while it is read.
    entries: Option<Result<Vec<FolderEntry>, String>>,
    _reading: Task<()>,
}

impl Listed {
    fn path(&self, entry: &FolderEntry) -> String {
        format!("{}/{}", self.folder.trim_end_matches('/'), entry.name)
    }
}

pub struct Breadcrumbs {
    store: Entity<Store>,
    exec: Exec,
    file: Option<PanelFile>,
    /// The folder the file is shown in.
    cwd: Option<String>,
    listed: Option<Listed>,
    /// Of the listed folder: a path, and whether it is a folder.
    cursor: Cursor<(String, bool)>,
}

impl Breadcrumbs {
    pub fn new(store: Entity<Store>, exec: Exec, cx: &App) -> Breadcrumbs {
        Breadcrumbs {
            store,
            exec,
            file: None,
            cwd: None,
            listed: None,
            cursor: Cursor::new(cx),
        }
    }

    pub fn show(&mut self, file: Option<&PanelFile>, cwd: Option<&str>, cx: &mut Context<Self>) {
        if self.file.as_ref() != file {
            self.file = file.cloned();
            self.listed = None;
        }
        self.cwd = cwd.map(String::from);
        cx.notify();
    }

    fn list(&mut self, part: String, folder: String, cx: &mut Context<Self>) {
        let Some(file) = self.file.clone() else { return };
        let (exec, path) = (self.exec.clone(), folder.clone());
        let reading = cx.spawn(async move |this, cx| {
            let mut entries = list_folder(&exec, file.on.as_deref(), &path).await;
            if let (Ok(entries), Some(project)) = (&mut entries, &file.project)
                && path == project.directory
            {
                entries.retain(|entry| PROJECT_FILES.contains(&entry.name.as_str()));
            }
            let _ = this.update(cx, |this, cx| {
                if let Some(listed) = &mut this.listed {
                    listed.entries = Some(entries);
                }
                cx.notify();
            });
        });
        self.listed = Some(Listed {
            part,
            folder,
            entries: None,
            _reading: reading,
        });
        self.cursor.at = None;
        cx.notify();
    }

    fn close(&mut self, cx: &mut Context<Self>) {
        self.listed = None;
        cx.notify();
    }

    fn open(&mut self, path: String, cx: &mut Context<Self>) {
        self.close(cx);
        if let Some(file) = &self.file {
            let file = PanelFile { path, ..file.clone() };
            self.store
                .update(cx, |store, cx| store.open_item(PanelItem::File(file), false, cx));
        }
    }

    fn crumbs(&self) -> Vec<Breadcrumb> {
        let file = self.file.as_ref();
        file.map(|file| breadcrumb_menus(file, self.cwd.as_deref()))
            .unwrap_or_default()
    }

    /// The folder over the listed one; None over the folder of the first part.
    fn up(&self) -> Option<String> {
        let listed = self.listed.as_ref()?;
        let top = self.crumbs().into_iter().next()?.directory;
        (listed.folder != top).then(|| parent(&listed.folder).to_string())
    }

    fn entries(&self) -> &[FolderEntry] {
        let entries = self.listed.as_ref().and_then(|listed| listed.entries.as_ref());
        let entries = entries.and_then(|entries| entries.as_deref().ok()).unwrap_or_default();
        &entries[..entries.len().min(PER_FOLDER)]
    }

    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let Some(listed) = &self.listed else { return };
        let inside = self.entries().iter().map(|entry| (listed.path(entry), entry.dir));
        let rows: Vec<(String, bool)> = self.up().map(|up| (up, true)).into_iter().chain(inside).collect();
        match self.cursor.press(event, &rows, window) {
            None => return,
            Some(Pressed::Moved(_)) => {}
            Some(Pressed::Chosen((path, dir))) => self.choose(path, dir, cx),
        }
        cx.stop_propagation();
        cx.notify();
    }

    /// Lists a folder, or opens a file.
    fn choose(&mut self, path: String, dir: bool, cx: &mut Context<Self>) {
        let part = self.listed.as_ref().map(|listed| listed.part.clone());
        match (dir, part) {
            (true, Some(part)) => self.list(part, path, cx),
            (true, None) => {}
            (false, _) => self.open(path, cx),
        }
    }

    /// What is in the listed folder.
    fn menu(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let Some(listed) = &self.listed else {
            return div().into_any_element();
        };
        let p = palette(cx);
        let hover = color(p.hover);
        let row = |name: String, path: String, dir: bool| -> Stateful<Div> {
            let at = (path, dir);
            self.cursor
                .mark(h_flex(), &at, window, cx)
                .id(id(name))
                .h(scaled(28.))
                .flex_none()
                .gap(scaled(8.))
                .px(scaled(8.))
                .rounded(scaled(RADIUS))
                .cursor_pointer()
                .hover(move |row| row.bg(hover))
                .on_click(cx.listener(move |this, _, _, cx| this.choose(at.0.clone(), at.1, cx)))
        };
        let up = self.up().map(|folder| {
            row("file-path-up".into(), folder, true)
                .child(icon("chevron-left", INLINE_ICON))
                .child(file_name(&listed.folder).to_string())
                .test_support()
        });
        let message: SharedString = match &listed.entries {
            None => "Loading…".into(),
            Some(Err(problem)) => problem.clone().into(),
            Some(Ok(entries)) if entries.is_empty() => "Empty folder".into(),
            Some(Ok(_)) => "".into(),
        };
        let rows: Vec<_> = self
            .entries()
            .iter()
            .map(|entry| {
                let path = listed.path(entry);
                let glyph = match entry.dir {
                    true => icon("folder", INLINE_ICON)
                        .text_color(color(p.muted))
                        .into_any_element(),
                    false => file_glyph(&entry.name, p).into_any_element(),
                };
                row(format!("file-path-{path}"), path.clone(), entry.dir)
                    .when(path == listed.part, |row| row.bg(color(p.selected)))
                    .child(glyph)
                    .child(div().flex_1().min_w_0().truncate().child(entry.name.clone()))
                    .test_support()
            })
            .collect();
        v_flex()
            .id("file-path-folder")
            .track_focus(&self.cursor.focus)
            .track_scroll(&self.cursor.scroll)
            .on_key_down(cx.listener(Self::key))
            .w(scaled(300.))
            .max_h(scaled(320.))
            .overflow_y_scroll()
            .text_size(scaled(BODY))
            .children(up)
            .when(!message.is_empty(), |list| {
                list.child(div().p(scaled(8.)).text_color(color(p.muted)).child(message))
            })
            .children(rows)
            .into_any_element()
    }

    fn part(&self, at: usize, crumb: Breadcrumb, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let this = cx.entity();
        let open = self.listed.as_ref().is_some_and(|listed| listed.part == crumb.path);
        let (tone, size, width) = match crumb.is_file {
            true => (p.foreground, BODY, 176.),
            false => (p.muted, META, 106.),
        };
        let trigger = Button::new(("file-path-part", at))
            .ghost()
            .xsmall()
            .tooltip(crumb.path.clone())
            .child(
                div()
                    .max_w(scaled(width))
                    .truncate()
                    .text_size(scaled(size))
                    .text_color(color(tone))
                    .child(crumb.label),
            );
        h_flex()
            .flex_none()
            .when(at > 0, |row| {
                row.child(icon("chevron-right", INLINE_ICON).text_color(color(p.dim)))
            })
            .child(
                Popover::new(("file-path-popover", at))
                    .open(open)
                    .on_open_change(cx.listener(move |this, open: &bool, _, cx| match open {
                        true => this.list(crumb.path.clone(), crumb.directory.clone(), cx),
                        false => this.close(cx),
                    }))
                    .trigger(trigger)
                    .track_focus(&self.cursor.focus)
                    .content(move |_, window, cx| this.update(cx, |this, cx| this.menu(window, cx))),
            )
    }
}

impl Render for Breadcrumbs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let crumbs = self.crumbs().into_iter().enumerate();
        let parts: Vec<_> = crumbs.map(|(at, crumb)| self.part(at, crumb, cx)).collect();
        h_flex()
            .id("file-path")
            .flex_1()
            .min_w_0()
            .overflow_x_scroll()
            .children(parts)
    }
}

fn parent(path: &str) -> &str {
    match path.rsplit_once('/') {
        Some((folder, _)) if !folder.is_empty() => folder,
        _ => "/",
    }
}
