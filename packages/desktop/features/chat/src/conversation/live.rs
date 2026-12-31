//! Rows and foot-line work state from what the agent is currently streaming.

use vibest_state::chat::Work;
use vibest_state::live::Writing;

use crate::rows::{Line, Row, writes_epoch};

/// The lines of what the agent is writing and what it is at now. What the conversation has already is not said twice,
/// reasoning has no line of its own while a turn runs, and an unrecorded live stream takes precedence over `told`.
pub(super) fn live_rows<'a>(
    live: impl IntoIterator<Item = &'a Writing>,
    rows: &[Row],
    was: &[Row],
    told: &Work,
) -> (Vec<Row>, Work) {
    let mut written = Vec::new();
    let mut last: Option<&Writing> = None;
    for writing in live {
        last = Some(writing);
        if writing.is_thought || writing.text.trim().is_empty() {
            continue;
        }
        let key = format!("live-{}", writing.id);
        if !rows.iter().any(|row| row.key == key) {
            written.push(Row {
                line: Line::Writes(writing.text.clone(), writes_epoch(was, &key, &writing.text)),
                key,
                is_inside: false,
            });
        }
    }
    let work = last
        .filter(|last| !rows.iter().any(|row| row.key == format!("live-{}", last.id)))
        .map_or_else(
            || told.clone(),
            |last| if last.is_thought { Work::Thinking } else { Work::Any },
        );
    (written, work)
}
