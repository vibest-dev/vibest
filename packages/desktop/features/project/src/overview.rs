//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/overview.rs at 90756ef52; changed: Rune's
//! elements, what git says is read by crates/client, and what waits is drawn in place with the page Attention.
//!
//! The panel's Overview: where the open conversation works, what waits for the person in this project, and who is at
//! work there.

use rune::{Cx, El, Icon, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::changes::NO_REPOSITORY;
use vibest_client::checkout::Checkout;
use vibest_client::live::now;
use vibest_client::store::{ProjectData, STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::branch::{WorkContext, branch_label, changes_label, short_folder, sync_label};
use vibest_state::finish::BranchPull;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::model::{HERE, Session, is_busy, is_disconnected, relative_time, shown_status};
use vibest_state::panel_data::{LOADING, folder_unavailable};
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::apps;
use vibest_ui::changed::{line_counts, pull_icon};
use vibest_ui::icons;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{group, icon_place, machine_icon, pane_text, section_label};
use vibest_ui::prose::open_url;
use vibest_ui::style::{
    EDGE, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_PADDING, RADIUS_SM, SIZE_ICON, SIZE_ICON_SM, SIZE_TILE_SM, SPACING_1,
    SPACING_2, SPACING_4, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::agents::can_open;
use crate::{scrolls, unread_tone, waiting};

/// So many agents at work show; the page Agents has all.
const AGENTS: usize = 5;

pub(crate) static CHECKOUT: Slot<Checkout> = Slot::new();

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let unnamed: Vec<Session> = match store.shows(PanelTab::Overview) {
        true => at_work(store)
            .into_iter()
            .filter(|session| store.lacks_model_names(session))
            .cloned()
            .collect(),
        false => vec![],
    };
    let checkout_news = app[&CHECKOUT].has_news(&app[&STORE]);
    if checkout_news {
        let owner = app[&STORE].group().map(|group| group.key.clone());
        if vibest_ui::reading::is_scrolled(app, owner, "overview") {
            tx.keep_on_screen("overview-needs-you");
        }
        let mut checkout = std::mem::take(&mut app[&CHECKOUT]);
        checkout.poll(&app[&STORE]);
        app[&CHECKOUT] = checkout;
    }
    // Taking the store to write counts as a change, so only with something to read.
    let read = !unnamed.is_empty();
    if read {
        app[&STORE].read_model_names(&unnamed);
    }
    checkout_news || read
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let Some((data, group)) = store.project().filter(|data| !data.loading).zip(store.group()) else {
        return pane_text(LOADING, p.muted_foreground);
    };
    let environment_id = data.member.place.environment_id.as_str();
    let disconnected = is_disconnected(&store.snapshot().state, environment_id);
    let problem = data.problem.as_ref();
    let page = col()
        .label("Overview")
        .px(EDGE)
        .pb(EDGE)
        .gap(SPACING_2)
        .child(context_section(app, group, data, disconnected, &k))
        .children(problem.map(|problem| {
            let problem = text(problem.as_str())
                .font(TEXT_SM)
                .color(unread_tone(app, environment_id, &p));
            problem.wrap().w_full().key("overview-problem")
        }))
        .children(waiting(app, cx))
        .children(agents_section(app, &k))
        .children(crate::workflows::section(app, &k));
    at_once(scrolls(app, "overview", page.scroll_anchor(), &k))
}

/// Where the open conversation or terminal works: its machine and its folder, and in a project with a repository its
/// branch, what is changed there, and the repository and pull request on GitHub.
fn context_section(app: &App, project: &ProjectGroup, data: &ProjectData, disconnected: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let place = store.work_place();
    let member = place.as_ref().and_then(|place| {
        let there = |member: &&ProjectMember| member.place.environment_id == place.environment_id;
        project.members.iter().find(there)
    });
    let member = member.unwrap_or(&data.member);
    let directory = place.as_ref().map_or(&data.directory, |place| &place.wanted);
    let said = app[&CHECKOUT].said(store);
    let work = said.and_then(|said| said.as_ref().ok());
    let branch = match said {
        Some(Ok(work)) => Some(branch_label(&work.status)),
        _ if disconnected || place.is_none() => Some(folder_unavailable(&store.snapshot().state, &data.member.place)),
        None => Some(LOADING.into()),
        // Without herdr-core git cannot be asked, so there is nothing to say of the folder.
        Some(Err(why)) => (why == NO_REPOSITORY).then(|| why.clone()),
    };
    let root = member.project.project.directory.as_str();
    let glyph = machine_icon(store.machine_kind(&member.place.environment_id));
    let machine = member.place.label.as_deref().unwrap_or(HERE);
    // A session outside the project's folder has a worktree of its own; a terminal may be anywhere.
    let own = store.has_repositories() && *directory == data.directory && directory != root;
    let folder = short_folder(directory, root);
    let repository = place.as_ref().and_then(|place| store.github_of(place));
    let pull = app[&CHECKOUT].pull(store);
    let rows = col()
        .child(detail_row(
            "machine",
            detail_icon(glyph, &p),
            words(machine, &p),
            vec![],
        ))
        .children((folder != project.label).then(|| {
            let worktree = own.then(|| "worktree".to_string());
            detail_row(
                "folder",
                detail_icon(&icons::FOLDER, &p),
                words(&folder, &p),
                said_of(worktree, &p),
            )
        }))
        .children(branch.filter(|_| store.has_repositories()).map(|branch| {
            let sync = said_of(work.map(sync_label), &p);
            detail_row("branch", detail_icon(&icons::GIT_BRANCH, &p), words(&branch, &p), sync)
        }))
        .children(work.map(|work| changes_row(work, &p)))
        .children(repository.map(|name| repository_row(name, &p)))
        .children(pull.map(|pull| pull_row(pull, &p)));
    group(section_label("Workspace", p.muted_foreground), rows, k).key("overview-context")
}

fn changes_row(work: &WorkContext, p: &Palette) -> El {
    let counts = line_counts(work.totals.add, work.totals.del, p).collect();
    let label = words(&changes_label(work.totals.files), p);
    detail_row("changes", detail_icon(&icons::GIT_COMPARE, p), label, counts)
        .hover(p.accent)
        .focusable(true)
        .on_press(|app: &mut App| app[&STORE].show_changes())
}

fn repository_row(name: &str, p: &Palette) -> El {
    let url = format!("https://github.com/{name}");
    let outside = icon(&icons::EXTERNAL_LINK, SIZE_ICON_SM).color(p.muted_foreground);
    detail_row(
        "repository",
        detail_icon(&icons::GITHUB, p),
        words(name, p),
        vec![outside],
    )
    .label(name)
    .hover(p.accent)
    .focusable(true)
    .on_press(move |app: &mut App, tx: &mut Tx| open_url(app, &url, tx))
}

fn pull_row(pull: &BranchPull, p: &Palette) -> El {
    let number = format!("#{}", pull.number);
    let said = row()
        .gap(SPACING_1)
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(number.as_str()).font(TEXT_SM).color(p.muted_foreground))
        .child(words(&pull.title, p));
    let onward = icon(&icons::CHEVRON_RIGHT, SIZE_ICON_SM).color(p.muted_foreground);
    detail_row("pull", icon_place(pull_icon(pull.state, p)), said, vec![onward])
        .label(format!("{number} {}", pull.title))
        .hover(p.accent)
        .focusable(true)
        .on_press(|app: &mut App| app[&STORE].show_tab(PanelTab::Prs))
}

/// The project's agents that are at work, the one longest in its turn first.
fn at_work(store: &Store) -> Vec<&Session> {
    let sessions = store.group().map_or(&[][..], |group| group.sessions.as_slice());
    let mut busy: Vec<&Session> = sessions
        .iter()
        .filter(|session| session.is_live() && !session.away && is_busy(shown_status(session)))
        .collect();
    busy.sort_by(|a, b| {
        let began = |session: &Session| session.turn_started_at().unwrap_or(f64::MAX);
        began(a).total_cmp(&began(b))
    });
    busy.truncate(AGENTS);
    busy
}

fn agents_section(app: &App, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let busy = at_work(store);
    if busy.is_empty() {
        return None;
    }
    let heading = row()
        .key("overview-agents-title")
        .label("Agents")
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(LIST_ROW_PADDING)
        .center_y()
        .radius(RADIUS_SM)
        .hover(p.accent)
        .focusable(true)
        .child(section_label("Agents", p.muted_foreground).px(0.0).grow(1.0))
        .child(icon(&icons::CHEVRON_RIGHT, SIZE_ICON_SM).color(p.muted_foreground))
        .on_press(|app: &mut App| app[&STORE].show_tab(PanelTab::Agents));
    let rows = col().children(busy.into_iter().map(|session| agent_row(store, session, k, &p)));
    Some(group(heading, rows, k).key("overview-agents"))
}

fn agent_row(store: &Store, session: &Session, k: &Kit, p: &Palette) -> El {
    let title = session.session.title.as_str();
    let tile = icon_place(apps::tile(
        apps::row_of(&session.session.harness),
        SIZE_TILE_SM,
        None,
        k,
    ));
    let model = said_of(store.model_name(session), p);
    let since = session
        .turn_started_at()
        .map(|at| relative_time(Some(at as i64), now()));
    // The times have one width, so that the models end in a line.
    let since = row().min_w(SPACING_4 * 2.0).justify_end().children(said_of(since, p));
    let details = model.into_iter().chain([since]).collect();
    let agent = detail_row(&session.widget(), tile, words(title, p), details)
        .key(format!("overview-agent-{}", session.widget()));
    if !can_open(store, session) {
        return agent.label(title);
    }
    let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
    agent
        .label(title)
        .hover(p.accent)
        .focusable(true)
        .on_press(move |app: &mut App| app[&STORE].open_session(&environment_id, &id))
}

fn said_of(detail: Option<String>, p: &Palette) -> Vec<El> {
    let detail = detail.filter(|detail| !detail.is_empty());
    detail
        .map(|detail| text(detail).font(TEXT_XS).color(p.muted_foreground))
        .into_iter()
        .collect()
}

fn detail_icon(glyph: &'static Icon, p: &Palette) -> El {
    icon_place(icon(glyph, SIZE_ICON).color(p.muted_foreground))
}

/// The name of a row: it takes the room and gives way, so that the fact at its end is never cut.
fn words(value: &str, p: &Palette) -> El {
    text(value).font(TEXT_SM).color(p.foreground).grow(1.0).truncate()
}

fn detail_row(name: &str, glyph: El, value: El, details: Vec<El>) -> El {
    row()
        .key(format!("context-{name}"))
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(SPACING_1)
        .radius(RADIUS_SM)
        .gap(INLINE_GAP)
        .center_y()
        .child(glyph)
        .child(value)
        .children(details)
}
