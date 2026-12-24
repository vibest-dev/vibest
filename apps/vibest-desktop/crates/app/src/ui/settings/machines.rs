//! The Machines page: the machines whose projects are shown here. A machine is an environment of vibestd.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::menu::{DropdownMenu as _, PopupMenuItem};
use gpui_kit::component::setting::{SettingField, SettingItem, SettingPage};
use gpui_kit::component::{Sizable as _, h_flex};
use gpui_kit::{App, Entity, IntoElement, ParentElement, SharedString, StatefulInteractiveElement, Styled, Window};
use serde_json::json;
use vibest_api::types::{EnvironmentInfo, EnvironmentInfoKind, EnvironmentInfoStatus};
use vibest_state::machine_links::{Help, MachineLinkRow, advice, away, machine_link_rows};
use vibest_state::model::is_connected;

use super::{group, page as page_of};
use crate::store::Store;
use crate::style::{INLINE_GAP, scaled};
use crate::ui::overlay::confirm::confirm;
use crate::ui::overlay::machine::{command, open};
use crate::ui::overlay::toast;
use crate::ui::parts::{id, machine_icon, pill};

static KINDS: [(EnvironmentInfoKind, &str); 7] = [
    (EnvironmentInfoKind::Laptop, "Laptop"),
    (EnvironmentInfoKind::Desktop, "Desktop"),
    (EnvironmentInfoKind::MacMini, "Mac mini"),
    (EnvironmentInfoKind::MacStudio, "Mac Studio"),
    (EnvironmentInfoKind::Linux, "Linux"),
    (EnvironmentInfoKind::Server, "Server"),
    (EnvironmentInfoKind::Cloud, "Cloud"),
];

pub fn page(store: &Entity<Store>, cx: &App) -> SettingPage {
    let state = &store.read(cx).snapshot().state;
    let mut links = machine_link_rows(&state.environments);
    let here = state.local_environment_id.clone().map(|id| {
        let store = store.clone();
        let icon = SettingField::<SharedString>::render(move |_, _, cx| icon_menu(&store, &id, cx));
        SettingItem::new("This computer", icon)
    });
    let machines = state.environments.iter().map(|environment| {
        let id = environment.environment_id.as_str();
        let at = links.iter().position(|link| link.environment_id == id);
        row(store, environment, at.map(|at| links.swap_remove(at)))
    });
    let on = store.clone();
    let add = SettingField::<SharedString>::render(move |_, _, cx| {
        let store = on.clone();
        pill("add-machine", "Add…", false, false, cx)
            .on_click(move |_, window, cx| open(store.clone(), window, cx))
            .test_support()
    });
    let add = SettingItem::new("Another machine", add).description("Over SSH, or with an invite code from it.");
    let items: Vec<SettingItem> = here.into_iter().chain(machines).chain([add]).collect();
    page_of("Machines", [group("Machines", items)])
}

/// The icon of a machine, which opens a menu with the others.
fn icon_menu(store: &Entity<Store>, environment_id: &str, cx: &App) -> impl IntoElement + use<> {
    let button = Button::new(id(format!("machine-icon-{environment_id}")))
        .ghost()
        .small()
        .icon(machine_icon(store.read(cx), environment_id))
        .tooltip("Choose its icon");
    let (store, machine) = (store.clone(), environment_id.to_string());
    button.dropdown_menu(move |menu, _, _| {
        KINDS.iter().fold(menu, |menu, (kind, label)| {
            let (store, machine) = (store.clone(), machine.clone());
            menu.item(PopupMenuItem::new(*label).on_click(move |_, _, cx| {
                store.update(cx, |store, cx| store.choose_machine_kind(&machine, *kind, cx));
            }))
        })
    })
}

/// Where the machine is, how it is doing, and what helps.
fn about(environment: &EnvironmentInfo, link: Option<&MachineLinkRow>, help: Option<&Help>) -> String {
    let status = match environment.status {
        EnvironmentInfoStatus::Connected => "Connected",
        EnvironmentInfoStatus::Unreachable => "Cannot be reached",
        _ => link.map_or("", |link| link.note),
    };
    let target = json!(environment.target);
    let address = target["destination"].as_str().unwrap_or("added with an invite code");
    let version = environment.version.as_ref().map(|version| format!("vibest {version}"));
    let facts = [Some(status.to_string()), Some(address.to_string()), version];
    let facts = facts.into_iter().flatten().collect::<Vec<_>>().join(" · ");
    match help.map(|help| help.line.as_str()).or(advice(environment)) {
        Some(helps) => format!("{facts}\n{helps}"),
        None => facts,
    }
}

fn row(store: &Entity<Store>, environment: &EnvironmentInfo, link: Option<MachineLinkRow>) -> SettingItem {
    let help = link.as_ref().and_then(MachineLinkRow::help);
    let about = about(environment, link.as_ref(), help.as_ref());
    let (id, name) = (environment.environment_id.to_string(), environment.name.to_string());
    let connected = is_connected(environment);
    let store = store.clone();
    let title = name.clone();
    let field = SettingField::<SharedString>::render(move |_, _, cx| {
        let help = help
            .clone()
            .map(|help| command(&format!("{}-{id}", help.name), help.label.into(), help.line, &store, cx));
        let (on, machine) = (store.clone(), (id.clone(), name.clone()));
        let connect = (!connected).then(|| {
            pill(format!("connect-{id}"), "Connect", false, false, cx)
                .on_click(move |_, window, cx| connect(&on, machine.clone(), window, cx))
                .test_support()
        });
        let (on, machine) = (store.clone(), (id.clone(), name.clone()));
        let remove = pill(format!("remove-{id}"), "Remove", false, false, cx)
            .on_click(move |_, window, cx| ask_remove(on.clone(), machine.clone(), window, cx))
            .test_support();
        h_flex()
            .gap(scaled(INLINE_GAP))
            .child(icon_menu(&store, &id, cx))
            .children(help)
            .children(connect)
            .child(remove)
    });
    SettingItem::new(title, field).description(about)
}

/// The id and the name of a machine.
type Machine = (String, String);

fn connect(store: &Entity<Store>, (id, name): Machine, window: &mut Window, cx: &mut App) {
    let store = store.clone();
    let client = store.read(cx).client().clone();
    let tried = window.spawn(cx, async move |cx| {
        let answer = client.environment_connect(&id).await;
        let _ = cx.update(|window, cx| {
            let why = match answer {
                Ok(environment) if is_connected(&environment) => {
                    return toast::done(format!("{name} is connected"), window, cx);
                }
                Ok(environment) => {
                    let environments = &store.read(cx).snapshot().state.environments;
                    away(environments, &environment).unwrap_or_default()
                }
                Err(error) => error.message(),
            };
            toast::failed(format!("Couldn't connect {name}"), why, window, cx);
        });
    });
    tried.detach();
}

fn ask_remove(store: Entity<Store>, (id, name): Machine, window: &mut Window, cx: &mut App) {
    let title = format!("Remove {name}?");
    let text = "Its projects are no longer shown here. Nothing on the machine changes.";
    let remove = move |window: &mut Window, cx: &mut App| {
        let client = store.read(cx).client().clone();
        let (id, name) = (id.clone(), name.clone());
        let removed = window.spawn(cx, async move |cx| {
            let answer = client.environment_remove(&id).await;
            let _ = cx.update(|window, cx| {
                if let Err(error) = answer {
                    toast::failed(format!("Couldn't remove {name}"), error.message(), window, cx);
                }
            });
        });
        removed.detach();
    };
    confirm(title, text, "Remove", remove, window, cx);
}
