//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/mod.rs at c1ba40413; changed: Rune's
//! elements, and what asks GitHub is in crates/client.
//!
//! The PRs page: the pull requests of the project on GitHub, and the page of one.

#![forbid(unsafe_code)]

mod card;
mod filter;
mod list;
mod next;
mod page;

use rune::{Cx, El, TextEdit, Transition, Tx, col, text};
use rune_kit::diff::{DiffState, parse};
use rune_kit::{KitCx as _, MenuState};
use vibest_client::files_page::no_folder;
use vibest_client::pulls_page::{Patch, PullsPage};
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_ui::style::{BODY, CONTROL_INSET_X, EDGE};
use vibest_ui::theme::Palette;

/// How high a heading of the list and a row of a page's part are.
const ROW: f32 = 28.0;
const NO_GITHUB: &str =
    "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests.";

#[derive(Default)]
pub(crate) struct Pulls {
    page: PullsPage,
    /// The project whose words the search has.
    project: Option<String>,
    search: TextEdit,
    filter: MenuState,
    /// The diff of the open pull request, and the text it is made of.
    diff: DiffState,
    patch: String,
    card: card::Card,
}

pub(crate) static PULLS: Slot<Pulls> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&PULLS)
        .on_poll(poll)
        .on_poll(card::poll)
        .layer(Layer::Menu, filter::menu)
        .layer(Layer::Menu, card::view);
}

/// Lets the page follow the store. The search and the diff on screen follow the page.
fn with_page<T>(app: &mut App, change: impl FnOnce(&mut PullsPage, &Store) -> T) -> T {
    let mut page = std::mem::take(&mut app[&PULLS].page);
    let said = change(&mut page, &app[&STORE]);
    let pulls = &mut app[&PULLS];
    pulls.page = page;
    let project = pulls.page.project().map(|(project, _)| project);
    if pulls.project.as_deref() != project {
        pulls.project = project.map(String::from);
        let words = pulls.page.list().map(|list| list.filter.query.as_str());
        pulls.search = TextEdit::new(words.unwrap_or_default());
    }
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

fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let has_news = app[&PULLS].page.has_news(&app[&STORE]);
    if has_news {
        let states = with_page(app, PullsPage::poll);
        let project = app[&STORE].group().map(|group| group.key.clone());
        // The tabs of the open pull requests show their state.
        if let Some(project) = project.filter(|_| !states.is_empty()) {
            app[&STORE].update_panel(&project, |panel| panel.set_pull_states(&states));
        }
    }
    has_news
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let page = &app[&PULLS].page;
    let shown = match (page.project(), page.pull()) {
        (None, _) => note(&no_folder(&app[&STORE]).unwrap_or_else(|| NO_GITHUB.into()), &p),
        (Some(_), Some(pull)) => page::view(app, cx, pull, &k, &p),
        (Some((_, github)), None) => list::view(app, github.repositories.len() > 1, &k, &p),
    };
    col()
        .key("prs")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(EDGE)
        .child(shown)
        // Another page of the panel is there at once.
        .mount_whole()
        .transition(Transition::none())
}

/// Says what there is instead of pull requests.
fn note(words: &str, p: &Palette) -> El {
    let words = text(words).font(BODY).color(p.muted).wrap().w_full().key("prs-note");
    col().w_full().padding(CONTROL_INSET_X).child(words)
}
