//! The panel's Overview (herdr-app vibest-agents overview-panel.ts): where the open conversation works, what waits for
//! the person in this project, and the way to its agents and issues.

use std::time::Duration;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, Entity, FontWeight, Hsla, InteractiveElement, IntoElement,
    ParentElement, Render, Stateful, StatefulInteractiveElement, Styled, Task, Window, div,
};
use vibest_state::branch::{
    WorkContext, branch_label, change_totals, changes_label, parse_status, short_folder, sync_label,
};
use vibest_state::focus::{FocusItem, FocusKind, waits_for_you};
use vibest_state::groups::ProjectMember;
use vibest_state::model::is_disconnected;
use vibest_state::panel_data::{FocusTarget, ISSUES_NOT_LOADED, LOADING, focus_card_target, folder_unavailable};
use vibest_state::panel_tabs::PanelTab;

use super::changes::read::{Git, NO_REPOSITORY};
use super::open_session;
use crate::exec::Exec;
use crate::motion::Rows;
use crate::store::{ProjectData, Store};
use crate::style::{
    BODY, CARD_INSET_X, CARD_PART_GAP, CARD_STACK_GAP, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, PANEL_INSET,
    RADIUS_SMALL, ROW_HEIGHT, SECTION_GAP, palette, scaled,
};
use crate::theme::{Palette, Rgba};
use crate::ui::Slot;
use crate::ui::parts::{card, color, icon, id, pane_text, raised, section_label, small};

const DETAIL_ROW: f32 = 28.;

pub const VIEW: Slot = Some(|store, _, cx| cx.new(|cx| Overview::new(store, cx)).into());

pub struct Overview {
    store: Entity<Store>,
    folder: Option<Folder>,
    /// What git said last about the folder.
    work: Option<Result<WorkContext, String>>,
    /// Asks git again and again; None while the page is not shown.
    reading: Option<Task<()>>,
    needs_you: Rows<FocusItem>,
    to_review: Rows<FocusItem>,
}

fn focus_card(item: &FocusItem, disconnected: bool, store: &Entity<Store>, cx: &App) -> AnyElement {
    let p = palette(cx);
    let unanswerable = disconnected && item.kind == FocusKind::Attention;
    let detail = match (unanswerable, item.detail.as_str()) {
        (true, "") => "disconnected".to_string(),
        (true, detail) => format!("disconnected · {detail}"),
        (false, detail) => detail.to_string(),
    };
    let hover = color(p.hover);
    let card = card(format!("focus-{}", item.id), p)
        .gap(scaled(CARD_PART_GAP))
        .child(
            div()
                .text_size(scaled(BODY))
                .text_color(color(if unanswerable { p.dim } else { p.foreground }))
                .child(item.title.clone()),
        )
        .when(!detail.is_empty(), |el| {
            el.child(
                div()
                    .truncate()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(detail),
            )
        });
    let Some(target) = focus_card_target(item) else {
        return card.into_any_element();
    };
    let session = match target {
        FocusTarget::Session(session) => Some(session.clone()),
        FocusTarget::Issues => None,
    };
    let store = store.clone();
    card.cursor_pointer()
        .hover(move |s| s.bg(hover))
        .on_click(move |_, window, cx| match &session {
            Some(session) => open_session(&store, session, window, cx),
            None => store.update(cx, |store, cx| store.show_tab(PanelTab::Issues, cx)),
        })
        .test_support()
        .into_any_element()
}

/// The cards under a heading, which goes with the last one.
fn focus_section(title: &str, tone: Hsla, cards: Vec<Div>) -> Option<Div> {
    (!cards.is_empty()).then(|| {
        v_flex()
            .flex_none()
            .gap(scaled(CARD_STACK_GAP))
            .child(section_label(title, tone))
            .children(cards)
    })
}

fn jump(name: &'static str, tab: PanelTab, label: String, store: &Entity<Store>, cx: &App) -> impl IntoElement + use<> {
    let p = palette(cx);
    let foreground = color(p.foreground);
    h_flex()
        .id(name)
        .h(scaled(ROW_HEIGHT))
        .text_size(scaled(META))
        .text_color(color(p.dim))
        .hover(move |s| s.text_color(foreground))
        .cursor_pointer()
        .on_click(Store::on(store, move |store, cx| store.show_tab(tab, cx)))
        .child(label)
        .test_support()
}

fn elsewhere(working: usize, open_issues: usize, store: &Entity<Store>, cx: &App) -> impl IntoElement + use<> {
    let p = palette(cx);
    let agents = (working > 0).then(|| {
        jump(
            "overview-agents",
            PanelTab::Agents,
            format!("{working} working"),
            store,
            cx,
        )
    });
    let issues = (open_issues > 0).then(|| {
        let label = match open_issues {
            1 => "1 open issue".into(),
            n => format!("{n} open issues"),
        };
        jump("overview-issues", PanelTab::Issues, label, store, cx)
    });
    let dot = (agents.is_some() && issues.is_some())
        .then(|| div().text_size(scaled(META)).text_color(color(p.dim)).child("·"));
    h_flex()
        .flex_none()
        .px(scaled(CARD_INSET_X))
        .gap(scaled(INLINE_GAP))
        .children(agents)
        .children(dot)
        .children(issues)
}

fn detail_row(name: &str, glyph: &str, value: String, detail: impl IntoElement, p: &Palette) -> Stateful<Div> {
    h_flex()
        .id(id(format!("context-{name}")))
        .flex_none()
        .h(scaled(DETAIL_ROW))
        .px(scaled(CARD_INSET_X - CARD_PART_GAP))
        .rounded(scaled(RADIUS_SMALL))
        .gap(scaled(INLINE_GAP))
        .child(icon(glyph, INLINE_ICON).text_color(color(p.dim)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_size(scaled(BODY))
                .text_color(color(p.foreground))
                .child(value),
        )
        .child(
            h_flex()
                .flex_none()
                .gap(scaled(INLINE_GAP_TIGHT))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child(detail),
        )
}

/// Where the open conversation or terminal works: its machine, its folder and its branch, and what is changed there.
fn context_section(
    data: &ProjectData,
    member: &ProjectMember,
    directory: &str,
    work: Option<&WorkContext>,
    pending: &str,
    store: &Entity<Store>,
    p: &Palette,
) -> impl IntoElement + use<> {
    let machine = member.place.label.clone();
    let root = member.project.project.directory.as_str();
    let glyph = if machine.is_some() { "server" } else { "monitor" };
    // A session outside the project's folder has a worktree of its own; a terminal may be anywhere.
    let own = directory == data.directory && directory != root;
    let worktree = if own { "worktree" } else { "" };
    raised(v_flex(), p)
        .flex_none()
        .p(scaled(CARD_PART_GAP))
        .child(detail_row(
            "machine",
            glyph,
            machine.unwrap_or_else(|| "This machine".into()),
            div(),
            p,
        ))
        .child(detail_row(
            "folder",
            "folder",
            short_folder(directory, root),
            worktree,
            p,
        ))
        .child(detail_row(
            "branch",
            "git-branch",
            work.map_or(pending.into(), |work| branch_label(&work.status)),
            work.map(sync_label).unwrap_or_default(),
            p,
        ))
        .children(work.map(|work| {
            let count = |sign: &str, count: u64, tone: Rgba| {
                (count > 0).then(|| div().text_color(color(tone)).child(format!("{sign}{count}")))
            };
            let counts = h_flex()
                .gap(scaled(INLINE_GAP_TIGHT))
                .children(count("+", work.totals.add, p.ansi[2]))
                .children(count("−", work.totals.del, p.ansi[1]));
            let hover = color(p.hover);
            detail_row("changes", "git-compare", changes_label(work.totals.files), counts, p)
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .on_click(Store::on(store, Store::show_changes))
                .test_support()
        }))
}

const REFRESH: Duration = Duration::from_secs(10);

/// A folder git is asked about, and its machine as herdr-core knows it.
type Folder = (String, Option<String>);

async fn read(exec: &Exec, (folder, on): &Folder) -> Result<WorkContext, String> {
    let git = Git {
        exec,
        on: on.as_deref(),
        folder,
    };
    let (status, files, base) = tokio::join!(
        git.ask(&["status", "--porcelain=v2", "--branch"]),
        git.changed(&["HEAD"], true),
        git.base(),
    );
    let base = base?;
    let commits = match &base {
        Some(base) => git.commits(base, "HEAD").await?,
        None => None,
    };
    Ok(WorkContext {
        status: parse_status(&status?),
        // A repository without a commit has no HEAD to compare with.
        totals: change_totals(&files.unwrap_or_default()),
        base,
        commits: commits.map_or(0, |(_, count)| count),
    })
}

impl Overview {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |overview, _, cx| overview.follow(cx)).detach();
        let mut overview = Self {
            store,
            folder: None,
            work: None,
            reading: None,
            needs_you: Rows::default(),
            to_review: Rows::default(),
        };
        overview.follow(cx);
        overview
    }

    /// Asks git about the folder the panel works in, every few seconds while the page is shown.
    fn follow(&mut self, cx: &mut Context<Self>) {
        cx.notify();
        let store = self.store.read(cx);
        let folder = store.work_place().map(|place| (place.wanted, place.on));
        if self.folder != folder {
            self.folder = folder;
            self.work = None;
            self.reading = None;
        }
        let shown = store.shows(PanelTab::Overview);
        if !shown {
            self.needs_you = Rows::default();
            self.to_review = Rows::default();
        }
        let Some(folder) = self.folder.clone().filter(|_| shown) else {
            self.reading = None;
            return;
        };
        if self.reading.is_some() {
            return;
        }
        let exec = store.exec().clone();
        self.reading = Some(cx.spawn(async move |this, cx| {
            loop {
                let work = read(&exec, &folder).await;
                let shown = this.update(cx, |overview, cx| {
                    overview.work = Some(work);
                    cx.notify();
                });
                if shown.is_err() {
                    return;
                }
                cx.background_executor().timer(REFRESH).await;
            }
        }));
    }
}

impl Render for Overview {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let Some(data) = store.project().filter(|data| !data.loading) else {
            return pane_text(LOADING, p).into_any_element();
        };
        let disconnected = is_disconnected(&store.snapshot().state, &data.member.place.environment_id);
        let work = self.work.as_ref().and_then(|work| work.as_ref().ok());
        let pending = match &self.work {
            _ if disconnected || self.folder.is_none() => {
                folder_unavailable(&store.snapshot().state, &data.member.place)
            }
            Some(Err(_)) => NO_REPOSITORY.into(),
            _ => LOADING.into(),
        };
        let place = store.work_place();
        let member = place.as_ref().zip(store.group()).and_then(|(place, group)| {
            let there = |member: &&ProjectMember| member.place.environment_id == place.environment_id;
            group.members.iter().find(there)
        });
        let directory = place.as_ref().map_or(&data.directory, |place| &place.wanted);
        let context = context_section(
            data,
            member.unwrap_or(&data.member),
            directory,
            work,
            &pending,
            &self.store,
            p,
        );
        let focus = &data.focus;
        let list = store
            .group()
            .filter(|_| store.snapshot().state.note.is_empty())
            .map(|group| group.key.clone());
        let cards = |rows: &mut Rows<FocusItem>, items: &[FocusItem]| -> Vec<Div> {
            rows.follow(
                list.clone(),
                items.iter().map(|item| (item.id.clone(), item.clone())),
                cx,
            )
            .iter()
            .map(|row| {
                let card = focus_card(&row.item, disconnected, &self.store, cx);
                row.draw(CARD_STACK_GAP, card, window, cx)
            })
            .collect()
        };
        let needs_you = cards(&mut self.needs_you, &focus.needs_you);
        let to_review = cards(&mut self.to_review, &focus.to_review);
        v_flex()
            .id("overview")
            .flex_1()
            .min_h_0()
            .p(scaled(PANEL_INSET))
            .gap(scaled(SECTION_GAP))
            .overflow_y_scroll()
            .child(context)
            .when(data.load_failed, |page| page.child(small(ISSUES_NOT_LOADED, p)))
            .when(waits_for_you(focus.status), |page| {
                page.child(
                    div()
                        .text_size(scaled(BODY))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(color(p.foreground))
                        .child(focus.headline.clone()),
                )
            })
            .children(focus_section("Waiting for you", color(p.blocked), needs_you))
            .children(focus_section("Ready to review", color(p.done), to_review))
            .child(elsewhere(focus.working.len(), data.open_issues, &self.store, cx))
            .into_any_element()
    }
}
