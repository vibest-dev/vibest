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

use rune::{Color, Cx, El, TextEdit, Tx, col, text};
use rune_kit::diff::{DiffState, parse};
use rune_kit::{KitCx as _, MenuState};
use vibest_client::files_page::no_folder;
use vibest_client::panel_pages::{PageId, Pages};
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch};
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::issues::has_pull;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::{PullRow, is_no_failure};
use vibest_ui::beside::{ListWidth, PageEdge, Side, beside, drawn_width, keeps_on_double, narrow_list};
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
            list_width: ListWidth::of(SIZE_LIST),
            watch: None,
        }
    }
}

pub(crate) static PULLS: Slot<Pages<Pulls>> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&PULLS)
        .on_poll(poll)
        .layer(Layer::Menu, filter::menu)
        .layer(Layer::Menu, card::view);
}

/// Lets the page follow the store. The search and the diff on screen follow the page.
fn with_page<T>(app: &mut App, id: PageId, change: impl FnOnce(&mut PullsPage, &Store) -> T) -> T {
    let mut page = std::mem::take(&mut app[&PULLS][id].page);
    let said = change(&mut page, &app[&STORE]);
    let pulls = &mut app[&PULLS][id];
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
    let open = match item {
        PanelItem::Tab(PanelTab::Issues) => store.panel().lists.open(PanelTab::Issues),
        _ => item.file(),
    };
    let open_has = open
        .and_then(|file| file.issue.as_ref())
        .is_some_and(|at| store.issue(at).is_some_and(has_pull));
    let list_has = *item == PanelItem::Tab(PanelTab::Issues)
        && store.project().is_some_and(|data| data.issues.iter().any(has_pull));
    open_has || list_has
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

fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    for id in Pages::sync_for(app, &PULLS, PanelTab::Prs, shows_pulls) {
        let item = app[&PULLS].shown(id).cloned();
        let watch = watch_for(app, id, item.as_ref());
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
    }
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
        (None, _) => room().key("prs-empty").padding(EDGE).child(note(
            &no_folder(&app[&STORE]).unwrap_or_else(|| NO_GITHUB.into()),
            p.muted_foreground,
        )),
        (Some((_, github)), None) => {
            room()
                .key("prs-full")
                .padding(EDGE)
                .child(list::view(app, id, github.repositories.len() > 1, true, &k, &p))
        }
        (Some(_), Some(pull)) if !is_tab => room()
            .key("prs-kept")
            .px(EDGE)
            .pb(EDGE)
            .child(page::view(app, cx, id, pull, None, &k, &p)),
        (Some((_, github)), Some(pull)) => {
            if narrow_list(cx, "prs") {
                room().key("prs-narrow").px(EDGE).pb(EDGE).child(page::view(
                    app,
                    cx,
                    id,
                    pull,
                    Some(PageEdge::Back),
                    &k,
                    &p,
                ))
            } else {
                let list_shown = app[&STORE].panel().lists.list_shown(PanelTab::Prs);
                let detail = room().px(EDGE).pb(EDGE).child(page::view(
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
                let side = list_shown.then(|| room().padding(EDGE).child(list::view(app, id, many, wide_rows, &k, &p)));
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
