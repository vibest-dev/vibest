//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/mod.rs at c1ba40413; changed: Rune's
//! elements, and what asks GitHub is in crates/client.
//!
//! The PRs page: the pull requests of the project on GitHub, and the page of one.

#![forbid(unsafe_code)]

mod card;
mod comments;
mod diff;
mod filter;
mod list;
mod next;
mod page;
mod standalone;

pub use self::standalone::{sync as sync_standalone, view as view_standalone};

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use rune::{Color, Cx, El, TextEdit, Tx, col, text};
use rune_kit::diff::{DiffState, parse};
use rune_kit::{KitCx as _, MenuState};
use vibest_client::files_page::no_folder;
use vibest_client::panel_pages::{PageId, Pages};
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch, shows_pulls, watch_for};
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::comments::{Line, Place, shown_lines, split_file_patches};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::{PullRow, is_no_failure};
use vibest_ui::beside::{ListWidth, PageEdge, Side, beside, drawn_width, keeps_on_double, narrow_list};
use vibest_ui::comments::CommentBox;
use vibest_ui::messages;
use vibest_ui::motion::at_once;
use vibest_ui::parts::unread_tone;
use vibest_ui::prose::selectable;
use vibest_ui::style::{CONTROL_INSET_X, EDGE, SIZE_LIST, TEXT_SM};
use vibest_ui::theme::Palette;

const NO_GITHUB: &str =
    "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests.";

pub(crate) struct Pulls {
    page: PullsPage,
    search: TextEdit,
    filter: MenuState,
    /// The diff of the open pull request, and the text it is made of.
    diff: DiffState,
    patch: String,
    file_patches: Vec<(String, String)>,
    file_lines: Rc<Vec<HashSet<Line>>>,
    places: HashMap<u64, Place>,
    comments: CommentBox,
    data_version: u64,
    list_width: ListWidth,
    /// Cached watch mode per store version so idle ticks do not rebuild Overview's review rows.
    watch: Option<(u64, PullsWatch)>,
}

impl Default for Pulls {
    fn default() -> Self {
        Self {
            page: PullsPage::default(),
            search: TextEdit::default(),
            filter: MenuState::default(),
            diff: DiffState::default(),
            patch: String::new(),
            file_patches: vec![],
            file_lines: Rc::new(vec![]),
            places: HashMap::new(),
            comments: CommentBox::default(),
            data_version: 0,
            list_width: ListWidth::of(SIZE_LIST),
            watch: None,
        }
    }
}

pub(crate) static PULLS: Slot<Pages<Pulls>> = Slot::new();

#[derive(Clone, Copy)]
pub(crate) enum Target {
    Page(PageId),
    Slot,
}

impl Target {
    pub(crate) fn key(self, name: &str) -> String {
        match self {
            Self::Page(id) => id.key(name),
            Self::Slot => format!("{name}-hub"),
        }
    }

    pub(crate) fn pulls(self, app: &App) -> &Pulls {
        match self {
            Self::Page(id) => &app[&PULLS][id],
            Self::Slot => &app[&standalone::SLOT].pulls,
        }
    }

    pub(crate) fn pulls_mut(self, app: &mut App) -> &mut Pulls {
        match self {
            Self::Page(id) => &mut app[&PULLS][id],
            Self::Slot => &mut app[&standalone::SLOT].pulls,
        }
    }

    pub(crate) fn project_env(self, app: &App) -> Option<(ProjectKey, String)> {
        match self {
            Self::Page(id) => {
                let env_id = app[&PULLS][id].page.pull_environment_id()?;
                Some((app[&PULLS].project(id).clone(), env_id.to_owned()))
            }
            Self::Slot => {
                let entry = &app[&standalone::SLOT];
                entry.project.clone().zip(entry.environment_id.clone())
            }
        }
    }

    pub(crate) fn notice_tone(self, app: &App, notice: &str, p: &Palette) -> Color {
        let on = self.pulls(app).page.on();
        unread_tone(is_no_failure(notice, on) || app[&STORE].is_away(on), p)
    }
}

pub fn register(app: &mut Builder) {
    app.slot(&PULLS)
        .slot(&standalone::SLOT)
        .on_poll(poll)
        .layer(Layer::Menu, filter::menu)
        .layer(Layer::Menu, card::view)
        .layer(Layer::Menu, comments::agents);
}

/// Lets the page follow the store. The search and the diff on screen follow the page.
fn with_page<T>(app: &mut App, id: PageId, change: impl FnOnce(&mut PullsPage, &Store) -> T) -> T {
    with_target(app, Target::Page(id), change)
}

pub(crate) fn with_target<T>(app: &mut App, target: Target, change: impl FnOnce(&mut PullsPage, &Store) -> T) -> T {
    let mut page = std::mem::take(&mut target.pulls_mut(app).page);
    let said = change(&mut page, &app[&STORE]);
    let pulls = target.pulls_mut(app);
    pulls.page = page;
    pulls.data_version += 1;
    let patch = match pulls.page.page().map(|page| &page.patch) {
        Some(Patch::Read(patch)) => patch.as_str(),
        _ => "",
    };
    let patch_changed = pulls.patch != patch;
    if patch_changed {
        let files = parse(patch);
        let split = split_file_patches(patch);
        let mut file_patches = Vec::with_capacity(files.len());
        let mut file_lines = Vec::with_capacity(files.len());
        for file in &files {
            let path = file.path().to_string();
            let section = split
                .iter()
                .find(|(each, _)| *each == path)
                .map_or("", |(_, section)| *section);
            file_lines.push(shown_lines(section));
            file_patches.push((path, section.to_string()));
        }
        pulls.diff.set_files(files);
        pulls.file_patches = file_patches;
        pulls.file_lines = Rc::new(file_lines);
        pulls.patch = patch.into();
    }
    if patch_changed && let Target::Page(id) = target {
        comments::sync(app, id);
    }
    said
}

/// What GitHub said last of the pull requests of the project on screen, while a page shows it.
pub fn known(app: &App) -> &[PullRow] {
    let list = app[&PULLS].id(&PanelItem::Tab(PanelTab::Prs));
    let list = list.and_then(|id| app[&PULLS][id].page.list()?.list.value.as_ref());
    list.map_or(&[], |list| &list.rows)
}

fn cached_watch(app: &mut App, id: PageId, item: Option<&PanelItem>) -> PullsWatch {
    let version = app.version(&STORE);
    if let Some((seen, watch)) = app[&PULLS][id].watch
        && seen == version
    {
        return watch;
    }
    let watch = watch_for(&app[&STORE], item);
    app[&PULLS][id].watch = Some((version, watch));
    watch
}

/// Flushes any locally typed comment edits on open pull requests into `Store` (on focus loss or quit).
pub fn keep_unsent(app: &mut App) {
    let ids: Vec<PageId> = app[&PULLS].ids().collect();
    for id in ids {
        CommentBox::flush_in(
            app,
            &STORE,
            move |app| &app[&PULLS][id].comments,
            move |app| &mut app[&PULLS][id].comments,
        );
    }
}

/// Whether all open pull-request comment editors have flushed typed edits to `Store`.
pub fn ready(app: &App) -> bool {
    let store = &app[&STORE];
    app[&PULLS].ids().all(|id| app[&PULLS][id].comments.is_settled(store))
}

fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    for id in app[&PULLS].closing(&app[&STORE], app.version(&STORE)) {
        CommentBox::flush_in(
            app,
            &STORE,
            move |app| &app[&PULLS][id].comments,
            move |app| &mut app[&PULLS][id].comments,
        );
    }
    for id in Pages::sync_for(app, &PULLS, PanelTab::Prs, shows_pulls) {
        let item = app[&PULLS].shown(id).cloned();
        let watch = cached_watch(app, id, item.as_ref());
        if app[&PULLS][id].page.has_news(&app[&STORE], item.as_ref(), watch) {
            let update = with_page(app, id, |page, store| page.poll(store, item.as_ref(), watch));
            for (title, why) in update.refused {
                messages::failed(app, &title, why, tx);
            }
            let project = app[&PULLS].project(id);
            if update.regroup
                && let Some(list) = app[&PULLS].find(project, &PanelItem::Tab(PanelTab::Prs))
            {
                with_page(app, list, PullsPage::regroup);
            }
            if !update.states.is_empty() {
                let project = app[&PULLS].project(id).clone();
                app[&STORE].update_panel(&project, |panel| panel.set_pull_states(&update.states));
            }
            changed = true;
        }
        changed |= comments::poll(app, id, now, tx);
    }
    changed |= standalone::poll(app, tx);
    changed
}

pub fn view(app: &App, cx: &mut Cx<App>, item: &PanelItem) -> El {
    let Some(id) = app[&PULLS].id(item) else { return col() };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let pulls = &app[&PULLS][id];
    let page = &pulls.page;
    let is_tab = *item == PanelItem::Tab(PanelTab::Prs);
    let room = || col().w_full().grow(1.0).shrink().min_h(0.0);
    let shown = match (page.project(), page.pull()) {
        (None, Some(pull)) if page.has_pull_target() => room()
            .key("prs-kept")
            .child(page::view(app, cx, id, pull, None, &k, &p)),
        (None, _) => room().key("prs-empty").px(EDGE).pb(EDGE).child(note(
            &no_folder(&app[&STORE]).unwrap_or_else(|| NO_GITHUB.into()),
            p.muted_foreground,
        )),
        (Some((_, github)), None) => room().key("prs-full").px(EDGE).pb(EDGE).child(list::view(
            app,
            id,
            github.repositories.len() > 1,
            true,
            &k,
            &p,
        )),
        (Some(_), Some(pull)) if !is_tab => room()
            .key("prs-kept")
            .child(page::view(app, cx, id, pull, None, &k, &p)),
        (Some((_, github)), Some(pull)) => {
            if narrow_list(cx, "prs") {
                room()
                    .key("prs-narrow")
                    .child(page::view(app, cx, id, pull, Some(PageEdge::Back), &k, &p))
            } else {
                let list_shown = app[&STORE].panel().lists.list_shown(PanelTab::Prs);
                let detail = room().child(page::view(
                    app,
                    cx,
                    id,
                    pull,
                    Some(PageEdge::ListToggle(list_shown)),
                    &k,
                    &p,
                ));
                let wide_rows = drawn_width(cx, "prs-list-edge", pulls.list_width) >= 380.0;
                let many = github.repositories.len() > 1;
                let side = list_shown.then(|| {
                    room()
                        .px(EDGE)
                        .pb(EDGE)
                        .child(list::view(app, id, many, wide_rows, &k, &p))
                });
                beside(
                    cx,
                    Side::Right,
                    detail,
                    side,
                    "prs-list-edge",
                    pulls.list_width,
                    move |app| &mut app[&PULLS][id].list_width,
                )
            }
        }
    };
    let page = room().key("prs").child(at_once(shown));
    let page = match is_tab {
        true => keeps_on_double(page, PanelTab::Prs, |app, file, _| {
            app[&STORE].keep_list_item(PanelTab::Prs, file)
        }),
        false => page,
    };
    // Another page of the panel is there at once.
    at_once(page)
}

/// The colour of why GitHub gave no answer for the project's pull request list.
fn list_notice_tone(app: &App, id: PageId, notice: &str, p: &Palette) -> Color {
    let on = app[&PULLS][id]
        .page
        .project()
        .and_then(|(_, github)| github.on.as_deref());
    unread_tone(is_no_failure(notice, on) || app[&STORE].is_away(on), p)
}

/// Says what there is instead of pull requests.
fn note(words: &str, tone: Color) -> El {
    let words = text(words).font(TEXT_SM).color(tone).wrap().w_full().key("prs-note");
    col().w_full().padding(CONTROL_INSET_X).child(selectable(words))
}
