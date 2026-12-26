use serde_json::{Value, json};
use vibest_state::panel_tabs::{PanelFile, PanelTab, active_panel_tab, close_tab, move_tab, open_tabs, tab_closable};

use crate::input::arg;

pub fn answer(call: &str, input: &Value) -> Value {
    let open = || arg::<Vec<PanelTab>>(input, "open");
    match call {
        "openTabs" => json!(open_tabs(&arg::<Vec<String>>(input, "saved"))),
        "moveTab" => json!(move_tab(&open(), arg(input, "tab"), arg(input, "onto"))),
        "closeTab" => {
            let (open, next) = close_tab(&open(), arg(input, "tab"));
            json!({ "open": open, "next": next })
        }
        "tabClosable" => json!(tab_closable(arg(input, "tab"), &open())),
        "activePanelTab" => {
            let files: Vec<PanelFile> = arg(input, "files");
            let file: Option<PanelFile> = arg(input, "file");
            match active_panel_tab(&open(), &files, arg(input, "shown"), file.as_ref()) {
                Some((index, key)) => json!({ "index": index, "key": key }),
                None => json!({ "index": -1, "key": null }),
            }
        }
        _ => panic!("unknown call {call}"),
    }
}
