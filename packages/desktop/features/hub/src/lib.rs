//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/mod.rs at aa0908a79; changed: Rune's elements.
//!
//! The pages that go over every project: Attention, with what the agents wait for, and Automation, with what runs by
//! itself. Overview of a project shares the same Attention view in place.

#![forbid(unsafe_code)]

mod attention;
mod automation;
mod form;

use rune::{Cx, El, KeyEvent, ScrollSpec, Tx, col, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::github::GitHub;
use vibest_client::pulls_page::Pull;
use vibest_client::store::{AskKey, Page, STORE};
use vibest_kernel::{App, Builder, Command};
use vibest_state::groups::ProjectGroup;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::markdown_files::Scope;
use vibest_state::panel_data::LOADING;
use vibest_state::panel_tabs::{FileMark, IssueRef, PanelFile};
use vibest_state::pulls::PullRow;
use vibest_state::watch::{List, is_reading, unread_lines};
use vibest_ui::beside::{ListWidth, Side, beside};
use vibest_ui::markdown_files::{self, Layout};
use vibest_ui::messages;
use vibest_ui::parts::{empty_state, raised};
use vibest_ui::prose::{markdown, readable, selectable};
use vibest_ui::stories::Story;
use vibest_ui::style::{
    INLINE_GAP, LIST_ROW_PADDING, SIZE_LIST, SIZE_TILE, SPACING_2, SPACING_3, SPACING_4, TEXT_BASE_SEMIBOLD, TEXT_SM,
    TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

pub use attention::{
    attention_view, on_key, overview_section, project_attention_view, ready, show_ask, show_session_ask, show_waiting,
};

const PAGE_X: f32 = SPACING_4;
const LIST_WIDTH: f32 = SIZE_LIST;
const SECTION_GAP: f32 = SPACING_2;
const PART_GAP: f32 = SPACING_4;
const TILE: f32 = SIZE_TILE;

/// The pages of this feature, for `--scene`.
pub const STORIES: &[Story] = &[
    ("attention", |app| app[&STORE].open(Page::Attention)),
    ("overview-attention", |app| {
        let project = ProjectKey::repository("h/focus");
        app[&STORE].open(Page::Project(project.clone()));
        app[&attention::ATTENTION].open_story(
            project,
            (
                "00000000-0000-4000-8000-000000000001".into(),
                "att_000000000002FixtureFixture".into(),
            ),
        );
    }),
    ("automation", |app| app[&STORE].open(Page::Automation)),
];

/// The card of a conversation on the page Attention, where an agent's question is answered. Another part of the app has
/// it, and the app hands it over with [`join`].
#[derive(Clone, Copy)]
pub struct Asking {
    /// The card and its field, of the agent in a pane; None until what it asks is read.
    pub view: fn(&App, &Cx<App>, &RowId) -> Option<El>,
    /// Keeps the card at what was read. The words that were not sent, once what they answer was answered elsewhere.
    pub follow: fn(&mut App, &RowId, &mut Tx) -> Option<String>,
}

/// Target passed to Attention's standalone viewer (a local project file or a live web address).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StandaloneTarget {
    File {
        ask: AskKey,
        file: PanelFile,
        mark: Option<FileMark>,
    },
    Web {
        ask: AskKey,
        url: String,
    },
}

/// Destination reached by following a link inside Attention's standalone viewer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StandaloneNavigated {
    File { ask: AskKey, file: PanelFile },
    Web { ask: AskKey, url: String },
}

/// Pull request target passed to Attention's standalone viewer.
pub type StandalonePull = (ProjectKey, String, String, GitHub, Pull);

/// Reads the currently loaded body (and optional raw Markdown document) for `review_key` from Attention's file viewer.
pub type LoadedTextFn = fn(&App, &str) -> Option<(String, Option<String>)>;

/// Reads the current URL and optional `<title>` of a web page open in Attention's standalone viewer.
pub type WebMetaFn = fn(&App) -> Option<(String, Option<String>)>;

/// Standalone viewers for files, web pages, pull requests and issues shown in place under Attention's header, wired
/// from the real `files`, `pulls` and `project` features via [`join`].
#[derive(Clone, Copy)]
pub struct Viewers {
    pub sync_file: fn(&mut App, Option<StandaloneTarget>) -> bool,
    pub take_navigated_file: fn(&mut App) -> Option<StandaloneNavigated>,
    pub web_meta: WebMetaFn,
    pub view_file: fn(&App, &mut Cx<App>, f32) -> El,
    pub file_comment_button: fn(&App, &Kit) -> Option<El>,
    pub flush_file_comments: fn(&mut App),
    pub sync_file_comment_words: fn(&mut App),
    pub drawing_ask: fn(&App) -> Option<AskKey>,
    pub escape_file: fn(&mut App, &mut Tx) -> bool,
    pub file_on_key: fn(&mut App, &KeyEvent, &mut Tx) -> bool,
    pub file_captures_keys: fn(&App) -> bool,
    pub reveal_file_comment: fn(&mut App, &str, u64, &mut Tx) -> bool,
    pub reconcile_file_comments: fn(&mut App, &AskKey),
    pub is_mark_gone: fn(&App, u64) -> bool,
    pub comment_place: fn(&App, &str, u64) -> Option<vibest_state::comments::Place>,
    pub loaded_text: LoadedTextFn,
    pub sync_pull: fn(&mut App, Option<StandalonePull>) -> bool,
    pub view_pull: fn(&App, &mut Cx<App>, f32) -> El,
    pub sync_issue: fn(&mut App, Option<&IssueRef>),
    pub view_issue: fn(&App, &mut Cx<App>, &IssueRef, f32) -> El,
}

/// Hands over the asking card, known pull requests, and standalone viewers before the window opens.
pub fn join(app: &mut App, asking: Asking, pulls: fn(&App) -> &[PullRow], viewers: Viewers) {
    app[&attention::ATTENTION].asking = Some(asking);
    app[&attention::ATTENTION].pulls_fn = Some(pulls);
    app[&attention::ATTENTION].viewers = Some(viewers);
}

pub fn register(app: &mut Builder) {
    app.slot(&attention::ATTENTION)
        .on_start(|app, _| messages::keep_off(app, attention::answers))
        .on_poll(attention::poll);
    app.slot(&automation::AUTOMATION).on_poll(automation::poll);
    app.command(Command::new(
        "go-to.needs-you",
        "Go to what needs you next",
        attention::next,
    ));
}

/// The page Automation under the window's first bar.
pub fn view(app: &App, cx: &mut Cx<App>, bar: El) -> El {
    match app[&STORE].page() {
        Page::Automation => automation::view(app, cx, &cx.kit(), bar),
        _ => attention::attention_view(app, cx, bar),
    }
}

/// The page Automation: its title level with the traffic lights, its one-line description, which machines could not say
/// their part of its list, then its body.
fn page(app: &App, bar: El, (title, description): (&str, &str), list: &List, body: El, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let title = text(title).font(TEXT_BASE_SEMIBOLD).color(p.foreground).truncate();
    let bar = match store.sidebar_open() {
        true => bar.pl(PAGE_X),
        false => bar,
    };
    let page = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(PAGE_X)
        .gap(PART_GAP)
        .child(
            text(description)
                .font(TEXT_SM)
                .color(p.muted_foreground)
                .wrap()
                .w_full(),
        )
        .children(unread(unread_lines(&store.snapshot().state, list), &p))
        .child(body);
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(bar.gap(PART_GAP).child(title))
        .child(page)
}

/// What stands in place of a list without items. The page says which machines could not say theirs.
fn empty(app: &App, list: &List, (title, description): (&str, &str), p: &Palette) -> El {
    let state = &app[&STORE].snapshot().state;
    let words = match (is_reading(state, list), unread_lines(state, list).is_empty()) {
        (true, _) => LOADING,
        (false, true) => return empty_state(title, description, p),
        (false, false) => "",
    };
    text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full()
}

/// A list beside the item chosen from it; the list has the whole page while none is.
fn list_and_detail(
    cx: &Cx<App>,
    name: &str,
    list: Vec<El>,
    detail: Option<El>,
    edge: &'static str,
    width: ListWidth,
    kept: impl Fn(&mut App) -> &mut ListWidth + 'static,
) -> El {
    let k = cx.kit();
    let column = |part: &str, contents: El| {
        let contents = contents.key(format!("{name}-{part}")).w_full().pb(PAGE_X);
        let contents = contents.grow(1.0).shrink().min_h(0.0);
        let bar = k.scroll_bar(contents.scroll(ScrollSpec::default()));
        let column = col().key(format!("{name}-{part}-column"));
        column.h_full().min_w(0.0).child(bar)
    };
    let list = column("list", col().gap(SECTION_GAP).children(list));
    match detail {
        None => row()
            .mx(-LIST_ROW_PADDING)
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(list.grow(1.0).shrink()),
        Some(detail) => {
            let detail = column("detail", readable(col().child(detail)));
            row().ml(-LIST_ROW_PADDING).grow(1.0).shrink().min_h(0.0).child(beside(
                cx,
                Side::Left,
                detail,
                Some(list),
                edge,
                width,
                kept,
            ))
        }
    }
}

/// The surface of the chosen item.
fn sheet(p: &Palette) -> El {
    raised(col(), p).w_full().padding(SPACING_3).gap(PART_GAP)
}

/// The first line of a sheet: the project of the item, and what else places it.
fn heading(app: &App, group: Option<&ProjectGroup>, facts: &str, p: &Palette) -> El {
    let project = group.map_or("Unknown project", |group| &group.label);
    let facts = text(format!("{project} · {facts}"))
        .font(TEXT_XS)
        .color(p.muted_foreground);
    row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .children(group.map(|group| tile(app, group)))
        .child(facts.truncate())
}

fn tile(app: &App, group: &ProjectGroup) -> El {
    let store = &app[&STORE];
    project_tile(app, &group.name, store.project_color(group), store.favicon(group), TILE)
}

fn part(label: &str, body: El, p: &Palette) -> El {
    col()
        .key(label)
        .w_full()
        .gap(INLINE_GAP)
        .child(
            text(label)
                .font(TEXT_XS_MEDIUM)
                .color(p.muted_foreground)
                .selection_enabled(false),
        )
        .child(body)
}

fn line(words: impl Into<String>, p: &Palette) -> El {
    text(words.into()).font(TEXT_SM).color(p.foreground)
}

/// The lines of the machines that could not say their part of a list.
fn unread(lines: Vec<String>, p: &Palette) -> Vec<El> {
    let line = |why: String| text(why).font(TEXT_SM).color(p.destructive_foreground).wrap().w_full();
    lines.into_iter().map(line).map(selectable).collect()
}

fn note(words: impl Into<String>, p: &Palette) -> El {
    text(words.into()).font(TEXT_XS).color(p.muted_foreground)
}

fn prose(app: &App, name: &str, words: &str, k: &Kit) -> El {
    markdown(app, name, words, k).build(k)
}

fn prose_in(app: &App, name: &str, words: &str, scope: Scope, (text_width, pane_height): (f32, f32), k: &Kit) -> El {
    let drawn = markdown(app, name, words, k);
    markdown_files::attach(
        app,
        drawn,
        name,
        words,
        scope,
        Layout {
            text_width: text_width.max(160.0),
            pane_height: pane_height.max(160.0),
            image_key: format!("hub-img-{name}"),
            revision: format!("hub:{name}:{:x}", rune::memo::digest(&words).0),
            is_live: false,
        },
        k,
    )
    .build(k)
}

/// Markdown that scrolls past this height.
fn scrolled(app: &App, name: String, words: &str, height: f32, k: &Kit) -> El {
    let words = prose(app, &format!("{name}-text"), words, k);
    let scrolls = col().key(name).w_full().max_h(height);
    scrolls.scroll(ScrollSpec::default()).child(words)
}
