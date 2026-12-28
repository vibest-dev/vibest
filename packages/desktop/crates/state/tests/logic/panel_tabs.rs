use serde_json::{Value, json};
use vibest_state::panel_tabs::{PanelTab, close_tab, move_tab, open_tabs, tab_closable};

use crate::input::arg;

pub fn answer(call: &str, input: &Value) -> Value {
    let open = || arg::<Vec<PanelTab>>(input, "open");
    match call {
        "openTabs" => {
            let mut open = open_tabs(&arg::<Vec<String>>(input, "saved"));
            // Only the client has it.
            open.retain(|tab| *tab != PanelTab::Attention);
            json!(open)
        }
        "moveTab" => json!(move_tab(&open(), arg(input, "tab"), arg(input, "onto"))),
        "closeTab" => {
            let (open, next) = close_tab(&open(), arg(input, "tab"));
            json!({ "open": open, "next": next })
        }
        "tabClosable" => json!(tab_closable(arg(input, "tab"), &open())),
        _ => panic!("unknown call {call}"),
    }
}
