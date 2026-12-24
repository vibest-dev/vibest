//! The Library page: what a person reads in the folder of the project, the newest files first, then all of them.

use std::collections::{HashMap, HashSet};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AppContext as _, Context, Entity, FontWeight, InteractiveElement as _, IntoElement, ParentElement as _,
    Render, SharedString, StatefulInteractiveElement as _, Styled as _, Subscription, Task, Window, div,
};
use vibest_api::{Client, Error, Location, Target};
use vibest_state::file_meta::{PROJECT_FILES, markdown_document};
use vibest_state::library::{
    LibraryColumn, LibraryEntry, LibrarySort, file_size, folder_key, library_entries, library_rows, modified_date,
    recent_files,
};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FileProject, PanelFile, PanelTab, file_name};
use vibest_state::worktrees::out_of_reach;

use super::files::drag::draggable;
use super::no_folder;
use crate::store::Store;
use crate::style::{BODY, CARD_INSET_X, INLINE_ICON, META, RADIUS, color, palette, scaled};
use crate::ui::Slot;
use crate::ui::parts::{file_badge, icon, icon_button, id, tip};

pub const VIEW: Slot = Some(|store, window, cx| cx.new(|cx| Library::new(store, window, cx)).into());

/// The most a Markdown file may hold to be read for its preview.
const PREVIEW_BYTES: u64 = 1024 * 1024;
const PREVIEW_CHARS: usize = 120;

/// The project whose folder is shown.
#[derive(Clone, PartialEq)]
struct Project {
    environment_id: String,
    project_id: String,
    /// The machine of herdr-core; None for this computer.
    on: Option<String>,
    label: String,
}

pub struct Library {
    store: Entity<Store>,
    project: Option<Project>,
    /// The page is on screen.
    shown: bool,
    /// The path of the project's folder.
    directory: String,
    entries: Vec<LibraryEntry>,
    /// The title or the first words of the newest documents, by path.
    previews: HashMap<String, SharedString>,
    sort: LibrarySort,
    /// The keys of the open folders.
    open: HashSet<String>,
    message: SharedString,
    reading: Option<Task<()>>,
    _changes: Subscription,
}

impl Library {
    pub fn new(store: Entity<Store>, _: &mut Window, cx: &mut Context<Self>) -> Library {
        let mut library = Library {
            _changes: cx.observe(&store, |this, _, cx| this.locate(cx)),
            store,
            project: None,
            shown: false,
            directory: String::new(),
            entries: vec![],
            previews: HashMap::new(),
            sort: LibrarySort {
                column: LibraryColumn::Name,
                descending: false,
            },
            open: HashSet::new(),
            message: "".into(),
            reading: None,
        };
        library.locate(cx);
        library
    }

    /// Reads the folder of the project each time the page comes on screen.
    fn locate(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        if !store.shows(PanelTab::Library) {
            self.shown = false;
            return;
        }
        let project = store.project().zip(store.group());
        let project = project.filter(|(data, _)| !out_of_reach(&data.member.place));
        let project = project.map(|(data, group)| Project {
            environment_id: data.member.place.environment_id.clone(),
            project_id: data.member.project.id().into(),
            on: data.member.place.machine.clone(),
            label: group.label.clone(),
        });
        let same = project == self.project;
        if same && self.shown && self.project.is_some() {
            return;
        }
        self.shown = true;
        if !same {
            self.project = project;
            self.entries.clear();
            self.previews.clear();
        }
        self.refresh(cx);
    }

    fn refresh(&mut self, cx: &mut Context<Self>) {
        cx.notify();
        let Some(project) = self.project.clone() else {
            self.reading = None;
            let why = no_folder(self.store.read(cx));
            self.message = why.unwrap_or_else(|| "Project folder unavailable".into()).into();
            return;
        };
        if self.entries.is_empty() {
            self.message = "Loading…".into();
        }
        let client = self.store.read(cx).client().clone();
        self.reading = Some(cx.spawn(async move |this, cx| {
            let at = Target::project(&project.environment_id, &project.project_id);
            let place = Location::Folder(project.project_id);
            let found = async {
                let folder = client.project_current(&at).await?;
                // The folder also holds what the agents of the project left in it, which may be much.
                let mut entries = vec![];
                for name in PROJECT_FILES {
                    entries.extend(library_entries(name, client.fs_find(&at, &place, name).await?));
                }
                Ok::<_, Error>((folder.directory, entries))
            };
            let found = found.await;
            let newest: Vec<LibraryEntry> = match &found {
                Ok((_, entries)) => recent_files(entries).into_iter().cloned().collect(),
                Err(_) => vec![],
            };
            let shown = this.update(cx, |this, cx| {
                match found {
                    Ok((directory, entries)) => {
                        let none = entries.is_empty();
                        this.message = if none { "No project files yet." } else { "" }.into();
                        this.directory = directory;
                        this.entries = entries;
                    }
                    Err(error) => {
                        this.message = format!("Couldn't read the project folder. {}", error.message()).into();
                    }
                }
                cx.notify();
            });
            if shown.is_err() {
                return;
            }
            for entry in newest {
                if let Some(preview) = preview(&client, &at, &place, &entry).await {
                    let _ = this.update(cx, |this, cx| {
                        this.previews.insert(entry.path, preview);
                        cx.notify();
                    });
                }
            }
        }));
    }

    fn file(&self, path: &str) -> Option<PanelFile> {
        let project = self.project.as_ref()?;
        Some(PanelFile {
            path: format!("{}/{path}", self.directory),
            on: project.on.clone(),
            project: Some(FileProject {
                directory: self.directory.clone(),
                label: project.label.clone(),
            }),
            ..PanelFile::default()
        })
    }

    fn open_file(&self, path: &str, cx: &mut Context<Self>) {
        if let Some(file) = self.file(path) {
            self.store
                .update(cx, |store, cx| store.open_item(PanelItem::File(file), false, cx));
        }
    }

    /// One of the newest files, as a small page.
    fn card(&self, entry: &LibraryEntry, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let name = file_name(&entry.path).to_string();
        let kind = match is_markdown(&name) {
            true => "Markdown".to_string(),
            false => name.rsplit('.').next().unwrap_or(&name).to_uppercase(),
        };
        let path = entry.path.clone();
        let page = v_flex()
            .size_full()
            .p(scaled(10.))
            .bg(color(p.background))
            .rounded(scaled(RADIUS))
            .overflow_hidden()
            .text_size(scaled(META))
            .map(|page| match self.previews.get(&entry.path) {
                Some(preview) => page.child(preview.clone()),
                None => page.items_center().justify_center().child(file_badge(&name, false, p)),
            });
        let hover = color(p.border);
        let card = v_flex()
            .id(id(format!("recent-{path}")))
            .w(scaled(168.))
            .flex_none()
            .gap(scaled(6.))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| this.open_file(&path, cx)))
            .child(
                div()
                    .h(scaled(144.))
                    .p(scaled(10.))
                    .rounded(scaled(RADIUS))
                    .bg(color(p.hover))
                    .hover(move |card| card.bg(hover))
                    .child(page),
            )
            .child(div().truncate().child(name))
            .child(
                div()
                    .truncate()
                    .text_size(scaled(META))
                    .text_color(color(p.muted))
                    .child(format!("{kind} · {}", modified_date(entry.modified))),
            );
        let card = match self.file(&entry.path) {
            Some(file) => draggable(card, &file),
            None => card,
        };
        tip(card, entry.path.clone()).test_support()
    }

    fn heading(&self, column: LibraryColumn, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let (name, label) = match column {
            LibraryColumn::Name => ("library-name", "Name"),
            LibraryColumn::Size => ("library-size", "Size"),
            LibraryColumn::Modified => ("library-modified", "Modified"),
        };
        let arrow = match self.sort {
            LibrarySort { column: shown, .. } if shown != column => "",
            LibrarySort { descending: true, .. } => " ↓",
            LibrarySort { descending: false, .. } => " ↑",
        };
        div()
            .id(name)
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.sort = this.sort.clicked(column);
                cx.notify();
            }))
            .child(format!("{label}{arrow}"))
            .test_support()
    }

    fn row(&self, entry: &LibraryEntry, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let key = folder_key(&entry.path);
        let depth = entry.path.matches('/').count() as f32;
        let hover = color(p.hover);
        let (path, dir) = (entry.path.clone(), entry.dir);
        let size = if dir { String::new() } else { file_size(entry.size) };
        let row = h_flex()
            .id(id(key.clone()))
            .h(scaled(40.))
            .flex_none()
            .pl(scaled(10. + depth * 16.))
            .pr(scaled(10.))
            .gap(scaled(6.))
            .rounded(scaled(RADIUS))
            .cursor_pointer()
            .hover(move |row| row.bg(hover))
            .map(|row| match (dir, self.open.contains(&key)) {
                (true, open) => row
                    .child(
                        icon(if open { "chevron-down" } else { "chevron-right" }, INLINE_ICON).text_color(color(p.dim)),
                    )
                    .child(icon("folder", INLINE_ICON).text_color(color(p.muted))),
                (false, _) => row.child(file_badge(&entry.path, true, p)),
            })
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .child(file_name(&entry.path).to_string()),
            )
            .child(columns(size, modified_date(entry.modified), cx))
            .on_click(cx.listener(move |this, _, _, cx| {
                if !dir {
                    this.open_file(&path, cx);
                } else if !this.open.remove(&key) {
                    this.open.insert(key.clone());
                }
                cx.notify();
            }));
        let row = match self.file(&entry.path) {
            Some(file) => draggable(row, &file),
            None => row,
        };
        tip(row, entry.path.clone()).test_support()
    }
}

impl Render for Library {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let cards: Vec<_> = recent_files(&self.entries)
            .into_iter()
            .map(|entry| self.card(entry, cx))
            .collect();
        let rows: Vec<AnyElement> = library_rows(&self.entries, &self.open, self.sort)
            .into_iter()
            .map(|entry| self.row(entry, cx).into_any_element())
            .collect();
        let head = h_flex()
            .h(scaled(36.))
            .px(scaled(10.))
            .rounded(scaled(RADIUS))
            .bg(color(p.hover))
            .child(div().flex_1().child(self.heading(LibraryColumn::Name, cx)))
            .child(columns(
                self.heading(LibraryColumn::Size, cx),
                self.heading(LibraryColumn::Modified, cx),
                cx,
            ));
        v_flex()
            .id("library")
            .size_full()
            .min_h_0()
            .overflow_y_scroll()
            .p(scaled(CARD_INSET_X))
            .gap(scaled(12.))
            .text_size(scaled(BODY))
            .child(
                h_flex()
                    .justify_between()
                    .child(div().font_weight(FontWeight::SEMIBOLD).child("Recent files"))
                    .child(
                        icon_button(
                            "library-refresh",
                            "mods/vibest-agents/refresh-cw.svg",
                            "Refresh library",
                            false,
                            cx,
                        )
                        .on_click(cx.listener(|this, _, _, cx| this.refresh(cx))),
                    ),
            )
            .when(!self.message.is_empty(), |page| {
                page.child(
                    div()
                        .id("library-message")
                        .aria_label(self.message.clone())
                        .text_color(color(p.dim))
                        .child(self.message.clone())
                        .test_support(),
                )
            })
            .when(!cards.is_empty(), |page| {
                page.child(
                    h_flex()
                        .id("library-recent")
                        .w_full()
                        .flex_none()
                        .items_start()
                        .gap(scaled(12.))
                        .pb(scaled(8.))
                        .overflow_x_scroll()
                        .children(cards),
                )
            })
            .when(!rows.is_empty(), |page| {
                page.child(v_flex().flex_none().child(head).children(rows))
            })
    }
}

/// The two columns on the right.
fn columns<S: IntoElement, M: IntoElement>(size: S, modified: M, cx: &gpui_kit::App) -> impl IntoElement + use<S, M> {
    h_flex()
        .flex_none()
        .text_size(scaled(META))
        .text_color(color(palette(cx).muted))
        .child(div().w(scaled(76.)).child(size.into_any_element()))
        .child(h_flex().w(scaled(80.)).justify_end().child(modified.into_any_element()))
}

pub fn is_markdown(path: &str) -> bool {
    path.ends_with(".md") || path.ends_with(".markdown")
}

async fn preview(client: &Client, at: &Target, place: &Location, entry: &LibraryEntry) -> Option<SharedString> {
    if !is_markdown(&entry.path) || entry.size > PREVIEW_BYTES {
        return None;
    }
    let bytes = client.fs_read(at, place, &entry.path).await.ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let document = markdown_document(&text);
    let words = document.body.trim().chars().take(PREVIEW_CHARS).collect::<String>();
    let preview = document.title.map_or(words, |title| title.to_string());
    (!preview.is_empty()).then(|| preview.into())
}
