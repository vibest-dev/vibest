//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/overview.rs at 90756ef52; changed: Rune's
//! elements, and what git says is read by crates/client.
//!
//! The panel's Overview: where the open conversation works, what waits for the person in this project, and the way to its
//! agents and issues.

use rune::{Color, Cx, El, Icon, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::changes::NO_REPOSITORY;
use vibest_client::checkout::Checkout;
use vibest_client::store::{ProjectData, STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::branch::{WorkContext, branch_label, changes_label, short_folder, sync_label};
use vibest_state::focus::{FocusItem, FocusKind, working_among};
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::model::{HERE, failure, is_disconnected};
use vibest_state::panel_data::{FocusTarget, LOADING, focus_card_target, folder_unavailable};
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::apps::harness_label;
use vibest_ui::changed::line_counts;
use vibest_ui::parts::{card, pane_text, raised, section_label};
use vibest_ui::style::{
    EDGE, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_PADDING, RADIUS_SM, SIZE_ICON, SPACING_1, SPACING_2, TEXT_SM, TEXT_XS,
    TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;
use vibest_ui::{icons, motion};

use crate::{scrolls, show_ask, unread_tone};

pub(crate) static CHECKOUT: Slot<Checkout> = Slot::new();

pub(crate) fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let has_news = app[&CHECKOUT].has_news(&app[&STORE]);
    if has_news {
        let mut checkout = std::mem::take(&mut app[&CHECKOUT]);
        checkout.poll(&app[&STORE]);
        app[&CHECKOUT] = checkout;
    }
    has_news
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
    let focus = &data.focus;
    let cards = |items: &[FocusItem]| -> Vec<El> {
        let card = |item: &FocusItem| focus_card(store, item, environment_id, disconnected, &k);
        items.iter().map(card).collect()
    };
    let problem = data.problem.as_ref();
    let page = col()
        .label("Overview")
        .padding(EDGE)
        .gap(SPACING_2)
        .child(context_section(app, group, data, disconnected, &p))
        .children(crate::workflows::section(app, &p))
        .children(problem.map(|problem| {
            let problem = text(problem.as_str())
                .font(TEXT_XS)
                .color(unread_tone(app, environment_id, &p));
            problem.wrap().w_full().key("overview-problem")
        }))
        .children(focus_section(
            "overview-needs-you",
            &focus.headline,
            p.blocked,
            cards(&focus.needs_you),
        ))
        .children(focus_section(
            "overview-to-review",
            "Ready to review",
            p.done,
            cards(&focus.to_review),
        ))
        .child(elsewhere(working_among(focus, &data.agents), data.open_issues, &p));
    scrolls(app, "overview", page, &k)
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
    let (glyph, machine) = match &member.place.label {
        Some(machine) => (&icons::SERVER, machine.as_str()),
        None => (&icons::MONITOR, HERE),
    };
    // A session outside the project's folder has a worktree of its own; a terminal may be anywhere.
    let own = store.has_repositories() && *directory == data.directory && directory != root;
    let folder = short_folder(directory, root);
    let tile = project_tile(
        app,
        &group.name,
        store.project_color(group),
        store.favicon(group),
        SIZE_ICON,
    );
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

/// A click opens an item of Attention there, and an agent that asks in its terminal or its chat, in its tab.
fn focus_card(store: &Store, item: &FocusItem, environment_id: &str, disconnected: bool, k: &Kit) -> El {
    let p = &k.ext::<Palette>();
    let unanswerable = disconnected && item.kind == FocusKind::Attention;
    let detail = match (unanswerable, item.detail.as_str()) {
        (true, "") => "disconnected".to_string(),
        (true, detail) => format!("disconnected · {detail}"),
        (false, detail) => detail.to_string(),
    };
    let has_failed = item.kind == FocusKind::Session && item.session.as_ref().and_then(failure).is_some();
    let title = match &item.session {
        // The heading says already that it waits; this says who.
        Some(waiting) if item.kind == FocusKind::Session && !has_failed => {
            format!(
                "{} · {}",
                harness_label(&waiting.session.harness),
                waiting.session.title
            )
        }
        _ => item.title.clone(),
    };
    let title = text(title).font(TEXT_SM).wrap().w_full();
    let tone = if has_failed {
        p.destructive_foreground
    } else {
        p.muted_foreground
    };
    let detail = (!detail.is_empty()).then(|| text(detail).font(TEXT_XS).color(tone).truncate());
    let card = card(p)
        .key(format!("focus-{}", item.id))
        .w_full()
        .gap(SPACING_1)
        .transition(motion::fade())
        .child(title.color(if unanswerable { p.dim } else { p.foreground }))
        .children(detail);
    if item.kind == FocusKind::Attention {
        let ask = (environment_id.to_string(), item.id.clone());
        let card = card.hover(p.accent).focusable(true);
        return card.on_press(move |app: &mut App| show_ask(app, ask.clone()));
    }
    let Some(target) = focus_card_target(item) else {
        return card;
    };
    let session = match target {
        FocusTarget::Session(session) => Some(session.clone()),
        FocusTarget::Issues => None,
    };
    let recovery = session
        .as_ref()
        .filter(|_| item.kind == FocusKind::Session)
        .and_then(|s| vibest_ui::recovery::recovery(s, store.at_reset(s), k));
    card.children(recovery)
        .hover(p.accent)
        .focusable(true)
        .on_press(move |app: &mut App| match &session {
            Some(session) => app[&STORE].open_session(session.environment_id(), session.id()),
            None => app[&STORE].show_tab(PanelTab::Issues),
        })
}

/// The cards under a heading, which goes with the last one.
fn focus_section(name: &str, title: &str, tone: Color, cards: Vec<El>) -> Option<El> {
    (!cards.is_empty()).then(|| {
        col()
            .key(name)
            .w_full()
            .gap(SPACING_1)
            .child(section_label(title, tone))
            .children(cards)
    })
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
                    .font(TEXT_XS_MEDIUM)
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
    let dot = (agents.is_some() && issues.is_some()).then(|| text("·").font(TEXT_XS_MEDIUM).color(p.muted_foreground));
    row()
        .key("overview-elsewhere")
        .px(LIST_ROW_PADDING)
        .gap(INLINE_GAP)
        .center_y()
        .children(agents)
        .children(dot)
        .children(issues)
}
