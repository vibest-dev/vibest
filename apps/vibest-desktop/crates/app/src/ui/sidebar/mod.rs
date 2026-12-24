//! The sidebar (herdr-app vibest-sidebar-header, vibest-sidebar, vibest-sidebar-footer): the traffic lights and the
//! sidebar toggle; Attention and Automation with their counts; the projects; the machines that need something; the
//! used limits; and the settings button at the bottom.

mod limits;
pub mod machines;
pub mod projects;

use gpui_kit::base::{ElementExt as _, TestSupportExt as _};
use gpui_kit::component::menu::ContextMenuExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, Div, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement, Render,
    SharedString, Stateful, StatefulInteractiveElement, Styled, Task, Window, div, px, transparent_black,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::machine_links::machine_link_rows;
use vibest_state::watch::{List, is_reading, unread_lines};

use super::feedback::connection_note;
use super::parts::{Reveal, color, drag_area, icon, icon_button, id};
use super::shell::sidebar_toggle;
use crate::keys::{AddProject, OpenSettings, OpenShortcuts};
use crate::motion::Rows;
use crate::store::{Page, Store};
use crate::style::{
    BAR_TOP, BODY, CHROME_ICON, HIT_BOX, LIGHTS_INSET, META, RADIUS, SECTION, SIDEBAR_FOOTER, SIDEBAR_HEADER, palette,
    scaled,
};
use machines::{machine_row, unread_row};
use projects::project_row;

/// projects-view.ts and sidebar.ts.
const ROW: f32 = 32.;
const HEADING: f32 = 32.;
const ROW_GAP: f32 = 4.;
const HUB_TOP: f32 = 8.;
const BOTTOM: f32 = 16.;

pub struct Sidebar {
    store: Entity<Store>,
    /// The projects, without their sessions.
    projects: Rows<ProjectGroup, ()>,
    /// The projects and machines, scrolled to the project on screen.
    lists: Reveal,
    /// The project under the pointer.
    hovered: Option<String>,
    /// The project that was just added, until the lists have it.
    added: Option<String>,
    /// Runs while Control is held.
    control: Option<Task<()>>,
    /// Control was held long enough: the projects show the numbers that open them.
    numbered: bool,
}

impl Sidebar {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |this, store, cx| {
            if !store.read(cx).sidebar_open() {
                this.projects = Rows::default();
            }
            this.open_added(cx);
            cx.notify();
        })
        .detach();
        Self {
            store,
            projects: Rows::default(),
            lists: Reveal::default(),
            hovered: None,
            added: None,
            control: None,
            numbered: false,
        }
    }
}

fn row(name: impl Into<String>, on: bool, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let hover = color(p.hover);
    h_flex()
        .id(id(name))
        .flex_none()
        .h(scaled(ROW))
        .mx(scaled(4.))
        .px(scaled(8.))
        .gap(scaled(8.))
        .rounded(scaled(RADIUS))
        .border_1()
        .border_color(if on { color(p.border) } else { transparent_black() })
        .when(on, |el| el.bg(color(p.selected)).shadow_xs())
        .when(!on, |el| el.hover(move |s| s.bg(hover)))
        .cursor_pointer()
}

fn title(text: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .flex_1()
        .min_w_0()
        .truncate()
        .text_size(scaled(BODY))
        .font_weight(FontWeight::MEDIUM)
        .text_color(color(palette(cx).foreground))
        .child(text.into())
}

fn hub_row(page: Page, label: &'static str, count: usize, loud: bool, store: &Entity<Store>, cx: &App) -> AnyElement {
    let p = palette(cx);
    let on = *store.read(cx).page() == page;
    let name = match page {
        Page::Attention => "attention",
        _ => "automation",
    };
    row(name, on, cx)
        .child(
            icon(&format!("mods/vibest-sidebar/{name}.svg"), CHROME_ICON).text_color(color(if on {
                p.foreground
            } else {
                p.muted
            })),
        )
        .child(title(label, cx))
        .when(count > 0, |el| {
            el.child(
                div()
                    .flex_none()
                    .text_size(scaled(META))
                    .text_color(color(if loud { p.foreground } else { p.dim }))
                    .when(loud, |s| s.font_weight(FontWeight::MEDIUM))
                    .child(count.to_string()),
            )
        })
        .on_click(Store::on(store, move |store, cx| store.open(page.clone(), cx)))
        .test_support()
        .into_any_element()
}

/// A section's heading with its note and its add button (projects-view.ts section header).
fn heading(text: &'static str, note: String, add: Stateful<Div>, cx: &App) -> impl IntoElement + use<> {
    let p = palette(cx);
    h_flex()
        .flex_none()
        .h(scaled(HEADING))
        .pl(scaled(12.))
        .pr(scaled(8.))
        .gap(scaled(8.))
        .text_size(scaled(META))
        .text_color(color(p.dim))
        .child(
            div()
                .flex_none()
                .text_size(scaled(SECTION))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.muted))
                .child(text),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_right()
                .child(connection_note(&note)),
        )
        .child(add.test_support())
}

/// The title-bar row: the traffic lights' room and the button that hides the sidebar.
fn header(store: &Entity<Store>, cx: &App) -> impl IntoElement + use<> {
    let glyph = "mods/vibest-sidebar-header/panel-left-close.svg";
    drag_area()
        .flex()
        .flex_none()
        .items_center()
        .h(scaled(SIDEBAR_HEADER))
        .pl(px(LIGHTS_INSET))
        .pr(scaled(16.))
        .pt(scaled(BAR_TOP))
        .child(sidebar_toggle(store, glyph, "Hide sidebar", cx))
}

/// The settings button.
fn footer(store: &Entity<Store>, cx: &App) -> impl IntoElement + use<> {
    let button = icon_button("settings", "settings", "Settings", false, cx)
        .on_click(Store::on(store, |store, cx| store.open(Page::Settings, cx)));
    h_flex()
        .flex_none()
        .h(scaled(SIDEBAR_FOOTER))
        .px(scaled(4. + (HIT_BOX - CHROME_ICON) / 2.))
        .gap(scaled(8.))
        .child(button.test_support())
}

impl Render for Sidebar {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // Something over the window can have the keyboard when Control is let go.
        self.numbered &= window.modifiers().control;
        let store = self.store.read(cx);
        let open = store.group().map(|group| group.key.clone());
        let state = &store.snapshot().state;
        let groups = store.groups();
        let listed = groups.iter().map(|group| {
            let project = ProjectGroup {
                key: group.key.clone(),
                label: group.label.clone(),
                name: group.name.clone(),
                machine: group.machine.clone(),
                members: group.members.clone(),
                tops: vec![],
                sessions: vec![],
            };
            (group.key.clone(), project)
        });
        self.projects.follow(state.note.is_empty().then_some(()), listed, cx);
        let rows = self.projects.rows();
        let at = rows.iter().position(|row| Some(&row.item.key) == open.as_ref());
        // The projects follow their heading in the list.
        self.lists.show(open.clone().zip(at.map(|at| at + 1)));
        let hubs = [
            hub_row(
                Page::Attention,
                "Attention",
                store.attention_count(),
                true,
                &self.store,
                cx,
            ),
            hub_row(
                Page::Automation,
                "Automation",
                store.automation_count(),
                false,
                &self.store,
                cx,
            ),
        ];
        let connected = state.note.is_empty();
        let unread: Vec<String> = [List::Projects, List::Sessions]
            .iter()
            .filter(|_| connected)
            .flat_map(|list| unread_lines(state, list))
            .collect();
        let none = store.groups().is_empty() && unread.is_empty() && !is_reading(state, &List::Projects);
        let empty = none.then(|| {
            div()
                .mx(scaled(4.))
                .px(scaled(8.))
                .pt(scaled(8.))
                .text_size(scaled(BODY))
                .text_color(color(palette(cx).muted))
                .child("No vibest projects yet.")
        });
        let projects = rows.iter().map(|row| {
            let at = groups.iter().position(|group| group.key == row.item.key);
            let group = at.map_or(&row.item, |at| &groups[at]);
            let on = open.as_ref() == Some(&group.key);
            row.draw(ROW_GAP, project_row(self, group, at, on, cx), window, cx)
        });
        let projects: Vec<Div> = projects.collect();
        let links = match connected {
            true => machine_link_rows(&state.environments),
            false => vec![],
        };
        let links: Vec<AnyElement> = links.into_iter().map(|link| machine_row(self, link, cx)).collect();
        let add_project = icon_button("add-project", "plus", "Add project", false, cx)
            .on_click(cx.listener(|this, _, window, cx| this.add_project(window, cx)));
        v_flex()
            .flex_1()
            .min_w_0()
            .h_full()
            .child(header(&self.store, cx))
            .child(
                v_flex()
                    .flex_1()
                    .min_h_0()
                    .gap(scaled(4.))
                    .child(v_flex().flex_none().pt(scaled(HUB_TOP)).gap(scaled(4.)).children(hubs))
                    .child(
                        v_flex()
                            .id("sidebar-lists")
                            .flex_1()
                            .min_h_0()
                            .gap(scaled(ROW_GAP))
                            .overflow_y_scroll()
                            .track_scroll(&self.lists.scroll)
                            .child(heading("Projects", state.note.clone(), add_project, cx))
                            .children(empty)
                            .children(projects)
                            .children(links)
                            .children(unread.into_iter().map(|line| unread_row(line, cx)))
                            .child(div().flex_none().h(scaled(BOTTOM)))
                            .context_menu(|menu, _, _| {
                                menu.menu("Add project…", Box::new(AddProject))
                                    .separator()
                                    .menu("Keyboard shortcuts", Box::new(OpenShortcuts))
                                    .menu("Settings", Box::new(OpenSettings))
                            }),
                    )
                    .on_prepaint(self.lists.measure(|size| size.height, cx)),
            )
            .children(limits::limits(self.store.read(cx), cx))
            .child(footer(&self.store, cx))
    }
}
