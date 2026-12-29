//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/mod.rs at c1ba40413; changed: Rune's
//! elements, and what asks GitHub is in crates/client.
//!
//! The PRs page: the pull requests of the project on GitHub, and the page of one.

#![forbid(unsafe_code)]

mod card;
mod diff;
mod filter;
mod list;
mod next;
mod page;
mod standalone;

pub use self::standalone::{sync as sync_standalone, view as view_standalone};

use rune::{Color, Cx, El, TextEdit, Tx, col, text};
use rune_kit::diff::{DiffState, parse};
use rune_kit::{KitCx as _, MenuState};
use vibest_client::files_page::no_folder;
use vibest_client::panel_pages::{PageId, Pages};
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch};
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::identity::ProjectKey;
use vibest_state::issues::has_pull;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::{PullRow, is_no_failure};
use vibest_ui::motion::at_once;
use vibest_ui::parts::unread_tone;
use vibest_ui::prose::selectable;
use vibest_ui::style::{CONTROL_INSET_X, EDGE, TEXT_SM};
use vibest_ui::theme::Palette;

const NO_GITHUB: &str =
    "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests.";

#[derive(Default)]
pub(crate) struct Pulls {
    page: PullsPage,
    search: TextEdit,
    filter: MenuState,
    /// The diff of the open pull request, and the text it is made of.
    diff: DiffState,
    patch: String,
    /// Cached watch mode per store version so idle ticks do not rebuild Overview's review rows.
    watch: Option<(u64, PullsWatch)>,
}

pub(crate) static PULLS: Slot<Pages<Pulls>> = Slot::new();

#[derive(Clone, Copy)]
pub(crate) enum Target {
    Page(PageId),
    Slot(usize),
}

impl Target {
    pub(crate) fn key(self, name: &str) -> String {
        match self {
            Self::Page(id) => id.key(name),
            Self::Slot(slot) => format!("{name}-hub-{slot}"),
        }
    }

    pub(crate) fn pulls(self, app: &App) -> &Pulls {
        match self {
            Self::Page(id) => &app[&PULLS][id],
            Self::Slot(slot) => &app[&standalone::SLOTS][slot].pulls,
        }
    }

    pub(crate) fn pulls_mut(self, app: &mut App) -> &mut Pulls {
        match self {
            Self::Page(id) => &mut app[&PULLS][id],
            Self::Slot(slot) => &mut app[&standalone::SLOTS][slot].pulls,
        }
    }

    pub(crate) fn project_env(self, app: &App) -> Option<(ProjectKey, String)> {
        match self {
            Self::Page(_) => None,
            Self::Slot(slot) => {
                let entry = &app[&standalone::SLOTS][slot];
                entry.project.clone().zip(entry.environment_id.clone())
            }
        }
    }

    pub(crate) fn notice_tone(self, app: &App, notice: &str, p: &Palette) -> Color {
        match self {
            Self::Page(_) => notice_tone(app, notice, p),
            Self::Slot(slot) => {
                let on = app[&standalone::SLOTS][slot].pulls.page.on();
                unread_tone(is_no_failure(notice, on) || app[&STORE].is_away(on), p)
            }
        }
    }
}

pub fn register(app: &mut Builder) {
    app.slot(&PULLS)
        .slot(&standalone::SLOTS)
        .on_poll(poll)
        .layer(Layer::Menu, filter::menu)
        .layer(Layer::Menu, card::view);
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
    let patch = match pulls.page.page().map(|page| &page.patch) {
        Some(Patch::Read(patch)) => patch.as_str(),
        _ => "",
    };
    if pulls.patch != patch {
        pulls.diff.set_files(parse(patch));
        pulls.patch = patch.into();
    }
    said
}

/// What GitHub said last of the pull requests of the project on screen, while a page shows it.
pub fn known(app: &App) -> &[PullRow] {
    let list = app[&PULLS].id(&PanelItem::Tab(PanelTab::Prs));
    let list = list.and_then(|id| app[&PULLS][id].page.list()?.list.value.as_ref());
    list.map_or(&[], |list| &list.rows)
}

fn shows_issue_pulls(store: &Store, item: &PanelItem) -> bool {
    match item.file().and_then(|file| file.issue.as_ref()) {
        Some(at) => store.issue(at).is_some_and(has_pull),
        None => store.project().is_some_and(|data| data.issues.iter().any(has_pull)),
    }
}

/// Issues and Overview show the titles and states of pull requests, which the list has.
fn shows_pulls(store: &Store, item: &PanelItem) -> bool {
    match item.page() {
        PanelTab::Issues => shows_issue_pulls(store, item),
        PanelTab::Overview => store.shows_review_pulls(),
        _ => false,
    }
}

fn watch_for(app: &mut App, id: PageId, item: Option<&PanelItem>) -> PullsWatch {
    let version = app.version(&STORE);
    if let Some((seen, watch)) = app[&PULLS][id].watch
        && seen == version
    {
        return watch;
    }
    let store = &app[&STORE];
    let watch = match item {
        Some(item) if item.file().and_then(|file| file.pull.as_ref()).is_some() => PullsWatch::Live,
        Some(_) => {
            let live = store.panel().layout.visible().any(|each| match each.page() {
                PanelTab::Prs => true,
                PanelTab::Issues => shows_issue_pulls(store, each),
                _ => false,
            });
            match live {
                true => PullsWatch::Live,
                false => store.review_pulls_key().map_or(PullsWatch::Live, PullsWatch::Once),
            }
        }
        None => PullsWatch::Live,
    };
    app[&PULLS][id].watch = Some((version, watch));
    watch
}

fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let mut changed = false;
    for id in Pages::sync_for(app, &PULLS, PanelTab::Prs, shows_pulls) {
        let item = app[&PULLS].shown(id).cloned();
        let watch = watch_for(app, id, item.as_ref());
        if app[&PULLS][id].page.has_news(&app[&STORE], item.as_ref(), watch) {
            let update = with_page(app, id, |page, store| page.poll(store, item.as_ref(), watch));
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
    }
    changed |= standalone::poll(app);
    changed
}

pub fn view(app: &App, cx: &mut Cx<App>, item: &PanelItem) -> El {
    let Some(id) = app[&PULLS].id(item) else { return col() };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let page = &app[&PULLS][id].page;
    let shown = match (page.project(), page.pull()) {
        (None, _) => note(
            &no_folder(&app[&STORE]).unwrap_or_else(|| NO_GITHUB.into()),
            p.muted_foreground,
        ),
        (Some(_), Some(pull)) => page::view(app, cx, id, pull, &k, &p),
        (Some((_, github)), None) => list::view(app, id, github.repositories.len() > 1, &k, &p),
    };
    // The bar of a pull request stands right under the tabs, as that of an issue does.
    let top = if page.pull().is_some() { 0.0 } else { EDGE };
    // Another page of the panel is there at once.
    at_once(
        col()
            .key("prs")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .px(EDGE)
            .pt(top)
            .pb(EDGE)
            .child(at_once(shown)),
    )
}

/// The colour of why GitHub gave no answer.
fn notice_tone(app: &App, notice: &str, p: &Palette) -> Color {
    let place = app[&STORE].project_place();
    let on = place.as_ref().and_then(|place| place.place.on.as_deref());
    unread_tone(is_no_failure(notice, on) || app[&STORE].is_away(on), p)
}

/// Says what there is instead of pull requests.
fn note(words: &str, tone: Color) -> El {
    let words = text(words).font(TEXT_SM).color(tone).wrap().w_full().key("prs-note");
    col().w_full().padding(CONTROL_INSET_X).child(selectable(words))
}
