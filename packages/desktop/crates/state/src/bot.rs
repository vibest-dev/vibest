//! When something was said to a bot or by it. A conversation of messages says that only after a pause.

use jiff::{Timestamp, tz::TimeZone};

/// So long nothing was said, in milliseconds, before a message stands under its time.
const PAUSE: i64 = 5 * 60_000;
const WEEK: i64 = 7;

/// What stands above a message that was sent `at` that time; None soon after the one `before`. The first one of a day
/// other than today says the day too: "09:04", "Monday 18:20" within a week, else "3 February 18:20".
pub fn time_above(before: Option<i64>, at: i64, now: i64) -> Option<String> {
    time_in(&TimeZone::system(), before, at, now)
}

fn time_in(zone: &TimeZone, before: Option<i64>, at: i64, now: i64) -> Option<String> {
    if before.is_some_and(|before| at - before < PAUSE) {
        return None;
    }
    let there = |millis| {
        Some(
            Timestamp::from_millisecond(millis)
                .ok()?
                .to_zoned_datetime(zone.clone()),
        )
    };
    let (sent, today) = (there(at)?, there(now)?.date());
    let is_known = before
        .and_then(there)
        .is_some_and(|before| before.date() == sent.date());
    let days = today.duration_since(sent.date()).as_hours() / 24;
    let form = match days {
        _ if is_known || days == 0 => "%H:%M",
        1..WEEK => "%A %H:%M",
        _ => "%-d %B %H:%M",
    };
    Some(sent.strftime(form).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_says_its_time_after_a_pause_and_the_day_once() {
        let at = |time: &str| time.parse::<Timestamp>().unwrap().as_millisecond();
        let now = at("2027-02-10T12:00:00Z");
        let above = |before: Option<&str>, sent| time_in(&TimeZone::UTC, before.map(at), at(sent), now);
        assert_eq!(above(None, "2027-02-10T09:04:00Z").as_deref(), Some("09:04"));
        let soon = above(Some("2027-02-10T09:04:00Z"), "2027-02-10T09:08:59Z");
        assert_eq!(soon, None);
        let monday = "2027-02-08T18:20:00Z";
        assert_eq!(above(None, monday).as_deref(), Some("Monday 18:20"));
        let later = above(Some(monday), "2027-02-08T19:00:00Z");
        assert_eq!(later.as_deref(), Some("19:00"));
        let old = above(None, "2027-02-03T18:20:00Z");
        assert_eq!(
            old.as_deref(),
            Some("3 February 18:20"),
            "this would be called like today"
        );
    }
}
