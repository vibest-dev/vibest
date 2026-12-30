use serde_json::{Value, json};
use vibest_state::attention_links::{attention_link, attention_links};

use crate::input::{arg, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "attentionLink" => json!(attention_link(text(input, "href"))),
        "attentionLinks" => {
            let texts: Vec<String> = arg(input, "texts");
            json!(attention_links(texts.iter().map(String::as_str)))
        }
        _ => panic!("unknown call {call}"),
    }
}
