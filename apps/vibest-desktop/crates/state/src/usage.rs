//! usage.ts: the words for what is used of a limit.

use jiff::{Timestamp, tz::TimeZone};
use vibest_api::types::{UsagePageDataItemLimitsItem, UsagePageDataItemLimitsItemStatus};

use crate::model::millis;

/// "5h 42%", and when it is used up "5h 100%, resets Thu 15:00".
pub fn limit_text(limit: &UsagePageDataItemLimitsItem) -> String {
    text_in(limit, TimeZone::system())
}

fn text_in(limit: &UsagePageDataItemLimitsItem, zone: TimeZone) -> String {
    let used = format!("{} {}%", limit.window, millis(&limit.percent).round());
    let resets = millis(&limit.reset_at);
    match Timestamp::from_millisecond(resets as i64) {
        Ok(at) if resets > 0. && limit.status == UsagePageDataItemLimitsItemStatus::Limited => {
            format!("{used}, resets {}", at.to_zoned_datetime(zone).strftime("%a %H:%M"))
        }
        _ => used,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_limit_says_what_is_used_and_when_a_used_up_one_resets() {
        let text = |percent: f64, status: &str| {
            let limit =
                json!({ "window": "5h", "percent": percent, "status": status, "resetAt": 1_800_000_000_000_i64 });
            text_in(&serde_json::from_value(limit).unwrap(), TimeZone::UTC)
        };
        assert_eq!(text(12.5, "available"), "5h 13%");
        assert_eq!(text(100., "limited"), "5h 100%, resets Fri 08:00");
    }
}
