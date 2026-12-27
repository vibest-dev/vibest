//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/list.rs at c1ba40413; changed: the menu of
//! Rune's kit, whose parts open beside it.
//!
//! What the list of pull requests is filtered by.

use rune::{Cx, El, icon};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _, Menu, MenuEntry, MenuItem, MenuState};
use vibest_client::pulls_page::toggle;
use vibest_kernel::App;
use vibest_state::pulls::{BLOCKERS, PULL_STATES, PullFilter, pull_agents};
use vibest_ui::icons;
use vibest_ui::parts::menu_note;
use vibest_ui::style::SIZE_ICON;
use vibest_ui::theme::Palette;

use crate::{PULLS, PageId};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;

const MENU: &str = "prs-filter";
const WIDTH: f32 = 208.0;

pub fn button(id: PageId, menu: &MenuState, filter: &PullFilter, k: &Kit, p: &Palette) -> El {
    let is_on = !(filter.states.is_empty() && filter.blockers.is_empty() && filter.agents.is_empty());
    let glyph = icon(&icons::FILTER, SIZE_ICON).color(if is_on { p.link } else { p.muted_foreground });
    let button = IconButton::from_el(glyph)
        .variant(IconButtonVariant::GhostMuted)
        .help("Filter");
    Menu::new(MENU)
        .trigger(button.build(k).key("prs-filter-button"))
        .open(menu.is_open())
        .on_toggle(move |app: &mut App| app[&PULLS][id].filter.toggle())
        .build_trigger(k)
}

/// A choice, which a click takes and gives back.
fn choice(id: PageId, label: &str, is_on: bool, change: impl Fn(&mut PullFilter) + 'static) -> MenuEntry {
    MenuEntry::item(
        MenuItem::new(label)
            .key(format!("prs-choice-{label}"))
            .checked(is_on)
            .close_on_select(false)
            .on_select(move |app: &mut App| app[&PULLS][id].page.change_list(|list| change(&mut list.filter))),
    )
}

pub(crate) fn menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(id) = app[&PULLS].id(&PanelItem::Tab(PanelTab::Prs)) else {
        return;
    };
    let pulls = &app[&PULLS][id];
    let (true, Some(list)) = (pulls.filter.is_open(), pulls.page.list()) else {
        return;
    };
    let filter = &list.filter;
    let states = PULL_STATES.map(|state| {
        let is_on = filter.states.contains(&state);
        choice(id, state.label(), is_on, move |filter| {
            toggle(&mut filter.states, state)
        })
    });
    let blockers = BLOCKERS.map(|blocker| {
        let is_on = filter.blockers.contains(&blocker);
        choice(id, blocker.label(), is_on, move |filter| {
            toggle(&mut filter.blockers, blocker)
        })
    });
    let agents = list.list.value.as_ref().map(|list| pull_agents(&list.rows));
    let agents = agents.unwrap_or_default().into_iter().map(|agent| {
        let (is_on, chosen) = (filter.agents.contains(agent), agent.to_string());
        choice(id, agent, is_on, move |filter| {
            toggle(&mut filter.agents, chosen.clone())
        })
    });
    let mut agents: Vec<MenuEntry> = agents.collect();
    if agents.is_empty() {
        agents.push(MenuEntry::item(menu_note("No agents")));
    }
    let parts = [
        ("Status", filter.states.len(), states.into()),
        ("Blockers", filter.blockers.len(), blockers.into()),
        ("Agent", filter.agents.len(), agents),
    ];
    let mut menu = Menu::new(MENU).min_width(WIDTH).max_width(WIDTH);
    for (label, count, choices) in parts {
        let part = MenuItem::new(label)
            .key(format!("prs-filter-{label}"))
            .submenu_entries(choices);
        menu = menu.item(match count {
            0 => part,
            count => part.badge(count.to_string()),
        });
    }
    menu.open_state(&pulls.filter, move |app: &mut App| &mut app[&PULLS][id].filter)
        .build_overlay(&cx.kit(), over);
}
