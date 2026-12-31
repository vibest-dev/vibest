//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/overview.rs at 90756ef52; changed: Rune's
//! elements, what git says is read by crates/client, and what waits is drawn in place with the page Attention.
//!
//! The panel's Overview: where the open conversation works, what waits for the person in this project, and the way to its
//! agents and issues.

use rune::{Cx, El, Icon, Tx, col, icon, row, text};
use rune_kit::KitCx as _;
use vibest_client::changes::NO_REPOSITORY;
use vibest_client::checkout::Checkout;
use vibest_client::store::{ProjectData, STORE};
use vibest_kernel::{App, Slot};
use vibest_state::branch::{WorkContext, branch_label, changes_label, short_folder, sync_label};
use vibest_state::focus::working_among;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::model::{HERE, is_disconnected};
use vibest_state::panel_data::{LOADING, folder_unavailable};
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::changed::line_counts;
use vibest_ui::icons;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{icon_place, machine_icon, pane_text, raised};
use vibest_ui::style::{
    EDGE, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_PADDING, RADIUS_SM, SIZE_ICON, SIZE_TILE_SM, SPACING_1, SPACING_2,
    TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

use crate::{project_attention, ready, scrolls, unread_tone, waiting};

pub(crate) static CHECKOUT: Slot<Checkout> = Slot::new();

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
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
    let ready_news = ready::poll(app, tx);
    checkout_news || ready_news
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    if let Some(attention) = project_attention(app, cx) {
        return at_once(attention);
    }
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let Some((data, group)) = store.project().filter(|data| !data.loading).zip(store.group()) else {
        return pane_text(LOADING, p.muted_foreground);
    };
    let environment_id = data.member.place.environment_id.as_str();
    let disconnected = is_disconnected(&store.snapshot().state, environment_id);
    let focus = &data.focus;
    let problem = data.problem.as_ref();
    let page = col()
        .label("Overview")
        .px(EDGE)
        .pb(EDGE)
        .gap(SPACING_2)
        .child(context_section(app, group, data, disconnected, &p))
        .children(crate::workflows::section(app, &p))
        .children(problem.map(|problem| {
            let problem = text(problem.as_str())
                .font(TEXT_SM)
                .color(unread_tone(app, environment_id, &p));
            problem.wrap().w_full().key("overview-problem")
        }))
        .children(ready::section(app, &k, &p))
        .child(elsewhere(working_among(focus, &data.agents), data.open_issues, &p))
        .children(waiting(app, cx));
    at_once(scrolls(app, "overview", page.scroll_anchor(), &k))
}

/// Where the open conversation or terminal works: its machine and its folder, and in a project with a repository its branch
/// and what is changed there.
fn context_section(app: &App, group: &ProjectGroup, data: &ProjectData, disconnected: bool, p: &Palette) -> El {
    let store = &app[&STORE];
    let place = store.work_place();
    let member = place.as_ref().and_then(|place| {
        let there = |member: &&ProjectMember| member.place.environment_id == place.environment_id;
        group.members.iter().find(there)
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
    let tile = icon_place(project_tile(
        app,
        &group.name,
        store.project_color(group),
        store.favicon(group),
        SIZE_TILE_SM,
    ));
    raised(col(), p)
        .key("overview-context")
        .w_full()
        .padding(SPACING_1)
        .child(detail_row("project", tile, &group.full_name(), vec![], p))
        .child(detail_row("machine", detail_icon(glyph, p), machine, vec![], p))
        .children((folder != group.label).then(|| {
            let worktree = own.then(|| "worktree".to_string());
            detail_row(
                "folder",
                detail_icon(&icons::FOLDER, p),
                &folder,
                said_of(worktree, p),
                p,
            )
        }))
        .children(branch.filter(|_| store.has_repositories()).map(|branch| {
            let sync = said_of(work.map(sync_label), p);
            detail_row("branch", detail_icon(&icons::GIT_BRANCH, p), &branch, sync, p)
        }))
        .children(work.map(|work| changes_row(work, p)))
}

fn changes_row(work: &WorkContext, p: &Palette) -> El {
    let counts = line_counts(work.totals.add, work.totals.del, p).collect();
    let label = changes_label(work.totals.files);
    detail_row("changes", detail_icon(&icons::GIT_COMPARE, p), &label, counts, p)
        .hover(p.accent)
        .focusable(true)
        .on_press(|app: &mut App| app[&STORE].show_changes())
}

fn said_of(detail: Option<String>, p: &Palette) -> Vec<El> {
    let detail = detail.filter(|detail| !detail.is_empty());
    detail
        .map(|detail| text(detail).font(TEXT_XS).color(p.muted_foreground))
        .into_iter()
        .collect()
}

fn detail_icon(glyph: &'static Icon, p: &Palette) -> El {
    icon(glyph, SIZE_ICON).color(p.muted_foreground)
}

fn detail_row(name: &str, glyph: El, value: &str, details: Vec<El>, p: &Palette) -> El {
    row()
        .key(format!("context-{name}"))
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(SPACING_1)
        .radius(RADIUS_SM)
        .gap(INLINE_GAP)
        .center_y()
        .child(glyph)
        .child(text(value).font(TEXT_SM).color(p.foreground).grow(1.0).truncate())
        .children(details)
}

fn elsewhere(working: usize, open_issues: usize, p: &Palette) -> El {
    let jump = |name: &str, label: String, tab: PanelTab| {
        row()
            .key(name)
            .h(LIST_ROW_HEIGHT)
            .center_y()
            .hover_group()
            .child(
                text(label)
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .group_color(p.foreground),
            )
            .focusable(true)
            .on_press(move |app: &mut App| app[&STORE].show_tab(tab))
    };
    let agents = (working > 0).then(|| jump("overview-agents", format!("{working} working"), PanelTab::Agents));
    let issues = (open_issues > 0).then(|| {
        let label = match open_issues {
            1 => "1 open issue".into(),
            n => format!("{n} open issues"),
        };
        jump("overview-issues", label, PanelTab::Issues)
    });
    let dot = (agents.is_some() && issues.is_some()).then(|| text("·").font(TEXT_SM).color(p.muted_foreground));
    row()
        .key("overview-elsewhere")
        .px(LIST_ROW_PADDING)
        .gap(INLINE_GAP)
        .center_y()
        .children(agents)
        .children(dot)
        .children(issues)
}
