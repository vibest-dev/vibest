use serde_json::{Value, json};
use vibest_state::branch::{
    WorkContext, branch_label, change_totals, changes_label, parse_status, short_folder, sync_label,
};
use vibest_state::changes::ChangedFile;

use crate::input::{arg, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "parseStatus" => json!(parse_status(text(input, "porcelain"))),
        "labels" => {
            let work: WorkContext = arg(input, "work");
            json!({
                "branch": branch_label(&work.status),
                "sync": sync_label(&work),
                "changes": changes_label(work.totals.files),
            })
        }
        "changeTotals" => json!(change_totals(&arg::<Vec<ChangedFile>>(input, "files"))),
        "shortFolder" => json!(short_folder(text(input, "directory"), text(input, "root"))),
        _ => panic!("unknown call {call}"),
    }
}
