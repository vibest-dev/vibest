use serde_json::{Value, json};
use vibest_state::zoom::{Zoomed, fit_in};

use crate::input::arg;

pub fn answer(call: &str, input: &Value) -> Value {
    let view = || arg::<Zoomed>(input, "view");
    match call {
        "fitIn" => json!(fit_in(arg(input, "box"), arg(input, "natural"))),
        "panTo" => json!(view().pan_to(arg(input, "to"), arg(input, "canvas"))),
        "zoomBy" => json!(view().zoom_by(arg(input, "factor"), arg(input, "canvas"), arg(input, "at"))),
        _ => panic!("unknown call {call}"),
    }
}
