use serde_json::{Value, json};
use vibest_state::panel_state::{PanelItem, PanelState, panel_child, project_panel};

use crate::input::{arg, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let item = || arg::<PanelItem>(input, "item");
    let changed = |change: &dyn Fn(&mut PanelState)| {
        let mut panel: PanelState = arg(input, "panel");
        change(&mut panel);
        json!(panel)
    };
    match call {
        "projectPanel" => json!(project_panel(&arg(input, "panels"), text(input, "project"))),
        "panelChild" => json!(panel_child(&item())),
        "openItem" => changed(&|panel| panel.open_item(item(), arg(input, "keep"))),
        "closeItem" => changed(&|panel| panel.close_item(&item())),
        "keepOnly" => changed(&|panel| panel.keep_only(item())),
        "withPullStates" => changed(&|panel| panel.set_pull_states(&arg(input, "states"))),
        _ => panic!("unknown call {call}"),
    }
}
