use serde_json::{Value, json};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::{PanelItem, PanelState, panel_child, project_panel};
use vibest_state::panel_tabs::PanelTab;

use crate::input::{arg, text};

// The shared fixtures describe a single row, before panels could split and had the tab Attention.
fn single(panel: &PanelState) -> Value {
    let row = panel.focused();
    let is_shared = |tab: &&PanelItem| tab.file().is_none() && **tab != PanelItem::Tab(PanelTab::Attention);
    let tabs = row.tabs.iter().filter(is_shared).collect::<Vec<_>>();
    let files = row.tabs.iter().filter_map(PanelItem::file).collect::<Vec<_>>();
    json!({"badges": panel.badges, "open": tabs, "files": files, "preview": panel.preview,
        "active": row.active(), "issuesView": panel.issues_view, "flipped": panel.flipped,
        "filesTreeOpen": row.options.files_tree_open, "mdSource": row.options.md_source})
}

pub fn answer(call: &str, input: &Value) -> Value {
    let item = || arg::<PanelItem>(input, "item");
    let changed = |change: &dyn Fn(&mut PanelState)| {
        let mut panel: PanelState = arg(input, "panel");
        change(&mut panel);
        single(&panel)
    };
    match call {
        "projectPanel" => {
            let panels: std::collections::BTreeMap<String, PanelState> = arg(input, "panels");
            let panels = panels
                .into_iter()
                .map(|(key, panel)| (ProjectKey::repository(&key), panel))
                .collect();
            single(project_panel(
                &panels,
                Some(&ProjectKey::repository(text(input, "project"))),
                false,
            ))
        }
        "panelChild" => json!(panel_child(&item())),
        "openItem" => changed(&|panel| panel.open_item(item(), arg(input, "keep"))),
        "closeItem" => changed(&|panel| panel.close_item(&item())),
        "keepOnly" => changed(&|panel| panel.keep_only(item())),
        "withPullStates" => changed(&|panel| panel.set_pull_states(&arg(input, "states"))),
        _ => panic!("unknown call {call}"),
    }
}
