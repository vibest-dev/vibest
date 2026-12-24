//! The projects in the sidebar, each an app-icon tile with its status word and a card with more beside it; and what is
//! done with a project here: adding it, starting a session in it, archiving it.

use std::path::Path;
use std::time::Duration;

use gpui_kit::base::{HoverCard, TestSupportExt as _};
use gpui_kit::component::menu::{ContextMenuExt as _, PopupMenu, PopupMenuItem};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    Anchor, AnyElement, App, ClickEvent, ClipboardItem, Context, Div, Entity, InteractiveElement, IntoElement,
    ParentElement, PathPromptOptions, Stateful, StatefulInteractiveElement, Styled, Window, div,
};
use vibest_api::types::{ProjectAddInput, ProjectArchiveInput};
use vibest_api::{Error, Target};
use vibest_state::automations::ago;
use vibest_state::confirm_text::confirm_title;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::mark::{COLORS, project_mark};
use vibest_state::project_card::{self, archive_asks, archive_failure};
use vibest_state::project_tabs::TabEntry;

use super::{Sidebar, row, title};
use crate::glass;
use crate::live::now;
use crate::settings::{self, Marks};
use crate::store::{Page, Store};
use crate::style::{INLINE_GAP, META, RADIUS, hex, palette, scaled};
use crate::terminals;
use crate::ui::overlay::confirm::confirm;
use crate::ui::overlay::toast;
use crate::ui::parts::{color, group_status, icon_button, id, machine_icon, status_word, tile};

const TILE: f32 = 22.;
/// The dot that marks a project by its colour, and its room.
const DOT: f32 = 9.;
const DOT_ROOM: f32 = 14.;
const CARD_WIDTH: f32 = 280.;
const CARD_DELAY: Duration = Duration::from_millis(500);
/// How long Control is held before the projects show their numbers.
const NUMBERS_DELAY: Duration = Duration::from_secs(2);
/// The projects a key opens: Control with their number.
const NUMBERED: usize = 9;

impl Sidebar {
    /// Follows the Control key.
    pub fn control(&mut self, held: bool, cx: &mut Context<Self>) {
        if !held && self.control.is_none() {
            return;
        }
        self.numbered = false;
        self.control = held.then(|| {
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(NUMBERS_DELAY).await;
                let _ = this.update(cx, |this, cx| {
                    this.numbered = true;
                    cx.notify();
                });
            })
        });
        cx.notify();
    }

    /// Asks for a folder and makes it a project on this machine.
    pub fn add_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("Add project".into()),
        });
        let client = self.store.read(cx).client().clone();
        cx.spawn_in(window, async move |this, cx| {
            let Ok(Ok(Some(folders))) = picked.await else { return };
            let Some(folder) = folders.first() else { return };
            let input = ProjectAddInput {
                directory: folder.to_string_lossy().into_owned(),
            };
            let added = client.project_add(&Target::default(), &input).await;
            let _ = this.update_in(cx, |this, window, cx| match added {
                Ok(project) => {
                    this.added = Some(project.project_id.to_string());
                    this.open_added(cx);
                }
                Err(error) => toast::failed("Couldn't add the project", error.message(), window, cx),
            });
        })
        .detach();
    }

    /// Shows the project that was just added, once the lists have it: its start page while it has no session.
    pub(super) fn open_added(&mut self, cx: &mut Context<Self>) {
        let Some(added) = &self.added else { return };
        let listed = self.store.read(cx).groups().iter().find_map(|group| {
            let here = |m: &&ProjectMember| m.place.label.is_none() && m.project.id() == added;
            let member = group.members.iter().find(here)?;
            let environment_id = member.place.environment_id.clone();
            Some((group.key.clone(), environment_id, group.tops.is_empty()))
        });
        let Some((key, environment_id, new)) = listed else {
            return;
        };
        self.added = None;
        self.store.update(cx, |store, cx| match new {
            true => store.open_start(&key, Some(&environment_id), cx),
            false => store.open(Page::Project(key), cx),
        });
    }

    /// Archives a project on each of its machines. Its live sessions, on any of them, are asked about before the first one.
    pub fn archive(&mut self, key: &str, force: bool, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let Some(group) = store.group_of(key) else { return };
        let (key, name) = (key.to_string(), group.full_name());
        if !force && !group.sessions.is_empty() {
            return ask_archive(key, &name, window, cx);
        }
        let members = group.members.clone();
        let client = store.client().clone();
        let input = ProjectArchiveInput {
            force: force.then_some(true),
        };
        cx.spawn_in(window, async move |this, cx| {
            for ProjectMember { place, project } in members {
                let on = Target::environment(&place.environment_id);
                let Err(error) = client.project_archive(&on, project.id(), &input).await else {
                    continue;
                };
                let _ = this.update_in(cx, |_, window, cx| {
                    let asks = matches!(
                        &error,
                        Error::Api { tag, reason, .. } if archive_asks(force, tag, reason.as_deref())
                    );
                    match asks {
                        // One that this window does not know of, as when the sessions of a machine could not be read.
                        true => ask_archive(key, &name, window, cx),
                        false => toast::failed(archive_failure(place.label.as_deref()), error.message(), window, cx),
                    }
                });
                return;
            }
            let _ = this.update(cx, |this, cx| {
                this.store.update(cx, |store, cx| {
                    if *store.page() == Page::Project(key) {
                        store.open(Page::Home, cx);
                    }
                });
            });
        })
        .detach();
    }
}

fn ask_archive(key: String, name: &str, window: &mut Window, cx: &mut Context<Sidebar>) {
    let sidebar = cx.entity();
    confirm(
        confirm_title("Archive", name),
        "It still has live sessions. Archive them too?",
        "Archive",
        move |window, cx| sidebar.update(cx, |this, cx| this.archive(&key, true, window, cx)),
        window,
        cx,
    );
}

/// The menu of the right mouse button on a project.
fn project_menu(
    menu: PopupMenu,
    sidebar: &Entity<Sidebar>,
    key: &str,
    window: &mut Window,
    cx: &mut Context<PopupMenu>,
) -> PopupMenu {
    let store = &sidebar.read(cx).store.clone();
    let shown = store.read(cx);
    let Some(group) = shown.group_of(key) else { return menu };
    let chosen = shown.project_color(group).map(String::from);
    let folder = |member: &ProjectMember| member.project.project.directory.clone();
    let mut menu = menu
        .item(PopupMenuItem::new("New session…").on_click(new_session(store, key)))
        .separator();
    if let Some(folder) = group.members.first().map(folder) {
        menu = menu.item(
            PopupMenuItem::new("Copy path")
                .on_click(move |_, _, cx| cx.write_to_clipboard(ClipboardItem::new_string(folder.clone()))),
        );
    }
    if let Some(folder) = group.members.iter().find(|m| m.place.label.is_none()).map(folder) {
        menu = menu.item(
            PopupMenuItem::new("Open in Finder").on_click(move |_, _, cx| cx.open_with_system(Path::new(&folder))),
        );
    }
    let extra = shown.tabs(key).iter().filter(|tab| tab.closable());
    let extra: Vec<String> = extra.map(TabEntry::key).collect();
    if !extra.is_empty() {
        let (store, key) = (store.clone(), key.to_string());
        let close = move |_: &ClickEvent, window: &mut Window, cx: &mut App| {
            terminals::close(&store, &key, &extra, window, cx);
        };
        menu = menu.item(PopupMenuItem::new("Close extra tabs").on_click(close));
    }
    let (colored, project) = (store.clone(), key.to_string());
    let menu = menu.submenu("Color", window, cx, move |menu, _, _| {
        color_menu(menu, &colored, &project, chosen.as_deref())
    });
    let (sidebar, key) = (sidebar.clone(), key.to_string());
    menu.separator()
        .item(PopupMenuItem::new("Archive project").on_click(move |_, window, cx| {
            sidebar.update(cx, |this, cx| this.archive(&key, false, window, cx));
        }))
}

/// The colours a project can have.
fn color_menu(menu: PopupMenu, store: &Entity<Store>, project: &str, chosen: Option<&str>) -> PopupMenu {
    let choose = |color: Option<&'static str>| {
        let project = project.to_string();
        Store::on(store, move |store, cx| {
            store.choose_project_color(&project, color, cx);
        })
    };
    let names = ["Teal", "Orange", "Blue", "Violet", "Green", "Pink"];
    let menu = COLORS.into_iter().zip(names).fold(menu, |menu, (color, name)| {
        let row = move |_: &mut Window, _: &mut App| h_flex().gap(scaled(8.)).child(dot(color)).child(name);
        let row = PopupMenuItem::element(row).accessibility_label(name);
        menu.item(row.checked(chosen == Some(color)).on_click(choose(Some(color))))
    });
    menu.separator()
        .item(PopupMenuItem::new("Usual color").on_click(choose(None)))
}

/// Opens the project's start page, where a session starts.
fn new_session(store: &Entity<Store>, key: &str) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static + use<> {
    let key = key.to_string();
    Store::on(store, move |store, cx| store.open_start(&key, None, cx))
}

/// What the card beside a project says: its machines and folders, its agents, and when one was last active.
fn project_card(store: &Store, group: &ProjectGroup, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let card = project_card::project_card(group, &std::env::var("HOME").unwrap_or_default());
    let active = card.last_active.map(|at| format!("Active {}", ago(at as i64, now())));
    let places = group.members.iter().zip(card.places).map(|(member, place)| {
        h_flex()
            .gap(scaled(8.))
            .text_size(scaled(META))
            .child(machine_icon(store, &member.place.environment_id).text_color(color(p.dim)))
            .child(div().flex_none().text_color(color(p.foreground)).child(place.machine))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(color(p.dim))
                    .child(place.folder),
            )
    });
    glass::surface(v_flex(), cx)
        .id(id(format!("project-card-{}", group.key)))
        .w(scaled(CARD_WIDTH))
        .p(scaled(10.))
        .gap(scaled(8.))
        .rounded(scaled(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .shadow_md()
        .child(
            h_flex()
                .gap(scaled(8.))
                .child(tile(group, store, TILE))
                .child(title(group.label.clone(), cx))
                .children(status_word(group_status(group), cx)),
        )
        .children(places)
        .child(
            div()
                .pt(scaled(8.))
                .border_t_1()
                .border_color(color(p.border))
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .child(
                    [Some(card.agents), active]
                        .into_iter()
                        .flatten()
                        .collect::<Vec<_>>()
                        .join(" · "),
                ),
        )
}

/// The machine after a project's name, while another machine has a project of that name.
pub fn machine_note(group: &ProjectGroup, cx: &App) -> Option<Div> {
    let note = div()
        .min_w_0()
        .truncate()
        .text_size(scaled(META))
        .text_color(color(palette(cx).dim));
    group.machine.clone().map(|machine| note.child(machine))
}

fn dot(color: &str) -> Div {
    div().flex_none().size(scaled(DOT)).rounded_full().bg(hex(color))
}

/// What marks a project in the list, as the settings say: a dot in its colour, or its favicon or letters.
fn mark(group: &ProjectGroup, store: &Store, cx: &App) -> AnyElement {
    match settings::get(cx).project_marks {
        Marks::Letter => tile(group, store, TILE).into_any_element(),
        Marks::Color => h_flex()
            .id(id(format!("project-dot-{}", group.key)))
            .flex_none()
            .size(scaled(DOT_ROOM))
            .justify_center()
            .child(dot(store
                .project_color(group)
                .unwrap_or(project_mark(&group.name).color)))
            .test_support()
            .into_any_element(),
    }
}

/// The project at this place of the list, which has none once it goes; `on` while it is the one on screen. Its right end
/// says its status, starts a session under the pointer, and is its number while Control is held.
pub fn project_row(
    sidebar: &Sidebar,
    group: &ProjectGroup,
    at: Option<usize>,
    on: bool,
    cx: &Context<Sidebar>,
) -> AnyElement {
    let store = &sidebar.store;
    let key = group.key.clone();
    let end = if let Some(at) = at.filter(|at| sidebar.numbered && *at < NUMBERED) {
        let number = div()
            .id(id(format!("project-number-{key}")))
            .flex_none()
            .text_size(scaled(META))
            .text_color(color(palette(cx).dim))
            .child(format!("⌃{}", at + 1));
        Some(number.test_support().into_any_element())
    } else if sidebar.hovered.as_ref() == Some(&key) {
        let label = format!("New session in {}", group.full_name());
        let button = icon_button(format!("new-session-{key}"), "plus", &label, false, cx);
        let button = button.on_click(new_session(store, &key));
        Some(button.test_support().into_any_element())
    } else {
        status_word(group_status(group), cx)
    };
    let row = row(format!("project-{key}"), on, cx)
        .child(mark(group, store.read(cx), cx))
        .child(
            h_flex()
                .flex_1()
                .min_w_0()
                .gap(scaled(INLINE_GAP))
                .child(title(group.label.clone(), cx).flex_initial())
                .children(machine_note(group, cx)),
        )
        .children(end)
        .on_hover(cx.listener({
            let key = key.clone();
            move |this, over: &bool, _, cx| {
                if *over {
                    this.hovered = Some(key.clone());
                } else if this.hovered.as_ref() == Some(&key) {
                    this.hovered = None;
                }
                cx.notify();
            }
        }))
        .on_click(Store::on(store, {
            let key = key.clone();
            move |store, cx| store.open(Page::Project(key.clone()), cx)
        }))
        .test_support()
        .context_menu({
            let (sidebar, key) = (cx.entity(), key.clone());
            move |menu, window, cx| project_menu(menu, &sidebar, &key, window, cx)
        });
    let store = store.clone();
    HoverCard::new(id(format!("project-hover-{key}")))
        .anchor(Anchor::LeftCenter)
        .open_delay(CARD_DELAY)
        .close_delay(Duration::ZERO)
        .trigger(row)
        .content(move |_, _, cx| {
            let store = store.read(cx);
            match store.group_of(&key) {
                Some(group) => project_card(store, group, cx),
                None => div().id("project-gone"),
            }
        })
        .into_any_element()
}
