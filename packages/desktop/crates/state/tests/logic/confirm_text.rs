use serde_json::{Value, json};
use vibest_state::confirm_text::{TitledPane, confirm_title, name_list, thread_title};

use crate::input::{arg, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "confirmTitle" => json!(confirm_title(text(input, "verb"), text(input, "name"))),
        "nameList" => json!(name_list(&arg::<Vec<String>>(input, "names"))),
        "threadTitle" => {
            let panes: Vec<TitledPane> = arg(input, "panes");
            json!(thread_title(&arg(input, "tab"), &panes.iter().collect::<Vec<_>>()))
        }
        _ => panic!("unknown call {call}"),
    }
}
