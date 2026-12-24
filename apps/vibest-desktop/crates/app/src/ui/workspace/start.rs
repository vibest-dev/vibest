//! The start page of a project (herdr-app vibest-start): what to ask an agent, which one, and on which machine.

use std::collections::HashMap;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{InputEvent, Textarea, TextareaState};
use gpui_kit::component::menu::DropdownMenu as _;
use gpui_kit::component::{Disableable as _, Sizable as _, WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Render, Styled, Window, div,
};
use vibest_state::groups::ProjectGroup;
use vibest_state::harness::harness_view;
use vibest_state::project_page::StartPlace;
use vibest_state::start::{chosen_harness, first_prompt, short_path, switch_draft};

use super::new_menu;
use crate::store::{Store, TerminalChosen};
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, CHROME_ICON, INLINE_GAP, INLINE_ICON, META, RADIUS, SECTION_GAP, TITLE, palette,
    scaled,
};
use crate::ui::parts::{color, harness_label, harness_tile, icon, machine_icon, tile};
use crate::ui::sidebar::projects::machine_note;

const WIDTH: f32 = 720.;
const ROWS: usize = 3;
const MAX_ROWS: usize = 12;

pub struct StartPage {
    store: Entity<Store>,
    task: Entity<TextareaState>,
    /// What was typed for a project and not sent.
    drafts: HashMap<String, String>,
    /// The project the box has the draft of.
    project: Option<String>,
    shown: bool,
    /// The harness the person chose last.
    picked: Option<String>,
    /// Why the last start did not work.
    note: Option<String>,
}

impl StartPage {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let task = cx.new(|cx| {
            TextareaState::new(window, cx)
                .placeholder("What should the agent do?")
                .auto_grow(ROWS, MAX_ROWS)
                .submit_on_enter(true)
        });
        cx.subscribe_in(&task, window, |this, _, event: &InputEvent, window, cx| {
            if let InputEvent::PressEnter { shift: false, .. } = event {
                this.send(window, cx);
            }
        })
        .detach();
        cx.observe_in(&store, window, |this, _, window, cx| {
            let typing = window.has_focused_input(cx) || window.has_active_dialog(cx);
            this.follow(!typing, window, cx);
        })
        .detach();
        cx.subscribe_in(&store, window, |this, _, _: &TerminalChosen, window, cx| {
            if this.store.read(cx).start().is_some() {
                this.task.update(cx, |task, cx| task.focus(window, cx));
            }
        })
        .detach();
        let mut page = Self {
            store,
            task,
            drafts: HashMap::new(),
            project: None,
            shown: false,
            picked: None,
            note: None,
        };
        page.follow(true, window, cx);
        page
    }

    /// Takes the draft of the project whose start page is on screen, and a `free` keyboard when it comes there.
    fn follow(&mut self, free: bool, window: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        let store = self.store.read(cx);
        let project = store.start().and(store.group()).map(|group| group.key.clone());
        let shown = std::mem::replace(&mut self.shown, project.is_some());
        let Some(project) = project else { return };
        if self.project.as_ref() != Some(&project) {
            let typed = self.task.read(cx).value();
            let draft = switch_draft(&mut self.drafts, self.project.as_deref(), &typed, &project);
            self.task.update(cx, |task, cx| task.set_value(draft, window, cx));
            self.project = Some(project);
            self.note = None;
        }
        if !shown && free {
            self.task.update(cx, |task, cx| task.focus(window, cx));
        }
    }

    /// The harness that starts: the one the person chose last, when it can on the page's machine.
    fn chosen(&self, cx: &App) -> Option<String> {
        let store = self.store.read(cx);
        let view = harness_view(&store.snapshot().state, &store.start()?.environment_id);
        Some(chosen_harness(&view.harnesses, self.picked.as_deref())?.id.clone())
    }

    fn send(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let page = store.group().zip(store.start()).filter(|_| store.starting().is_none());
        let Some((project, environment_id)) = page.map(|(group, at)| (group.key.clone(), at.environment_id.clone()))
        else {
            return;
        };
        let Some(harness) = self.chosen(cx) else { return };
        let typed = self.task.read(cx).value();
        let started = self.store.update(cx, |store, cx| {
            store.launch(&project, &environment_id, &harness, first_prompt(&typed), cx)
        });
        self.note = None;
        cx.spawn_in(window, async move |this, cx| {
            let started = started.await;
            let _ = this.update_in(cx, |this, window, cx| {
                let on_screen = this.project.as_ref() == Some(&project);
                match started {
                    Ok(()) => {
                        this.drafts.remove(&project);
                        if on_screen {
                            this.task.update(cx, |task, cx| task.set_value("", window, cx));
                        }
                    }
                    Err(error) if on_screen => {
                        let harness = harness_label(&harness);
                        this.note = Some(format!("Couldn't start {harness}: {}", error.message()));
                    }
                    Err(_) => {}
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn harness_picker(&self, chosen: Option<&str>, cx: &Context<Self>) -> impl IntoElement + use<> {
        let page = cx.entity();
        let label = chosen.map_or("No harness", harness_label).to_string();
        let tile = chosen.map(|harness| harness_tile(harness, CHROME_ICON, None, color(palette(cx).background)));
        Button::new("start-harness")
            .ghost()
            .small()
            .accessibility_label(format!("Choose harness: {label}"))
            .children(tile)
            .child(label)
            .dropdown_caret(true)
            .dropdown_menu(move |menu, _, cx| {
                let shown = page.read(cx);
                let store = shown.store.clone();
                let Some(at) = store.read(cx).start().map(|at| at.environment_id.clone()) else {
                    return menu;
                };
                let chosen = shown.chosen(cx);
                let page = page.clone();
                let pick = move |harness: &str, _: &mut Window, cx: &mut App| {
                    page.update(cx, |page, cx| {
                        page.picked = Some(harness.into());
                        cx.notify();
                    });
                };
                new_menu::harnesses(menu, &store, &at, chosen.as_deref(), pick, cx)
            })
    }

    /// Offers the machines a project is on when there are several.
    fn place_picker(&self, group: &ProjectGroup, at: &StartPlace, cx: &App) -> Option<AnyElement> {
        let place = |environment_id: &str| {
            let mut places = group.members.iter().map(|member| &member.place);
            places.find(|place| place.environment_id == environment_id)
        };
        let here = place(&at.environment_id).filter(|_| group.members.len() > 1)?;
        let label = new_menu::machine_label(here);
        let (store, project) = (self.store.clone(), group.key.clone());
        let button = Button::new("start-place")
            .ghost()
            .small()
            .accessibility_label(format!("Choose machine: {label}"))
            .icon(machine_icon(self.store.read(cx), &here.environment_id))
            .label(label)
            .dropdown_caret(true)
            .dropdown_menu(move |mut menu, _, cx| {
                let shown = store.read(cx);
                let at = shown.start().map(|at| at.environment_id.clone());
                for member in shown.group_of(&project).into_iter().flat_map(|group| &group.members) {
                    let (project, environment_id) = (project.clone(), member.place.environment_id.clone());
                    let machine = machine_icon(shown, &environment_id);
                    let lead = move |_: &App| machine.clone().into_any_element();
                    let label = new_menu::machine_label(&member.place);
                    let item = new_menu::entry(format!("machine-{environment_id}"), lead, label, String::new())
                        .checked(at.as_ref() == Some(&environment_id))
                        .on_click(Store::on(&store, move |store, cx| {
                            store.open_start(&project, Some(&environment_id), cx)
                        }));
                    menu = menu.item(item);
                }
                menu
            });
        Some(button.into_any_element())
    }
}

impl Render for StartPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let page = v_flex()
            .flex_1()
            .min_h_0()
            .px(scaled(16.))
            .items_center()
            .justify_center();
        let Some((group, at)) = store.group().zip(store.start()) else {
            return page;
        };
        let here = group
            .members
            .iter()
            .find(|m| m.place.environment_id == at.environment_id);
        let home = std::env::var("HOME").unwrap_or_default();
        let folder = here.map(|member| short_path(&member.project.project.directory, &home));
        let view = harness_view(&store.snapshot().state, &at.environment_id);
        let chosen = self.chosen(cx);
        let failed = view.failed.then(|| "Couldn't load harnesses".to_string());
        let status = match store.starting() {
            Some(harness) => Some(format!("Starting {}…", harness_label(harness))),
            None if view.loading => Some("Loading harnesses…".into()),
            None => None,
        };
        let (says, tone) = match self.note.clone().or(failed) {
            Some(problem) => (Some(problem), p.blocked),
            None => (status, p.dim),
        };
        let heading = h_flex()
            .pb(scaled(4.))
            .gap(scaled(INLINE_GAP))
            .child(tile(&group.name, store.favicon(group), 24.))
            .child(
                div()
                    .flex_none()
                    .text_size(scaled(TITLE))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(group.label.clone()),
            )
            .children(machine_note(group, cx))
            .children(folder.map(|folder| {
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(folder)
            }));
        let send = Button::new("start-send")
            .primary()
            .small()
            .icon(icon("mods/vibest-start/arrow-up.svg", INLINE_ICON))
            .tooltip("Send")
            .loading(store.starting().is_some())
            .disabled(chosen.is_none())
            .on_click(cx.listener(|this, _, window, cx| this.send(window, cx)));
        let task = h_flex()
            .px(scaled(CARD_INSET_X))
            .py(scaled(CARD_INSET_Y))
            .gap(scaled(INLINE_GAP))
            .items_end()
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .child(
                Textarea::new(&self.task)
                    .appearance(false)
                    .bordered(false)
                    .aria_label("Task")
                    .flex_1()
                    .min_w_0()
                    .text_size(scaled(BODY)),
            )
            .child(send);
        let choices = h_flex()
            .gap(scaled(4.))
            .children((!view.harnesses.is_empty()).then(|| self.harness_picker(chosen.as_deref(), cx)))
            .children(self.place_picker(group, at, cx));
        page.child(
            v_flex()
                .w_full()
                .max_w(scaled(WIDTH))
                .gap(scaled(SECTION_GAP))
                .child(heading)
                .child(task)
                .child(choices)
                .children(says.map(|says| {
                    div()
                        .id("start-says")
                        .text_size(scaled(META))
                        .text_color(color(tone))
                        .child(says)
                        .test_support()
                })),
        )
    }
}
