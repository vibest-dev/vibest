//! What the conversation with a bot has beside its messages: when something was said, and what the bot asks.

use jiff::{Timestamp, ZonedDateTime, tz::TimeZone};

const WEEK: i64 = 7;

/// What a bot asked the person in Attention. It stands in its conversation too, also once it was answered.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Question {
    /// Its environment and its id.
    pub key: (String, String),
    pub text: String,
    pub at: i64,
    pub is_open: bool,
}

/// The words of a message without the question they answer: vibestd puts that before them for the bot, in a line of its
/// own.
pub fn without_question(text: &str) -> &str {
    let is_question = |line: &str| {
        let line = line.strip_prefix("Re: ").unwrap_or_default();
        let line = match line.starts_with("att_") {
            true => line.split_once(' ').map_or("", |(_, summary)| summary),
            false => line,
        };
        line.len() > 1 && line.starts_with('"') && line.ends_with('"')
    };
    match text.split_once('\n') {
        Some((line, words)) if is_question(line) => words,
        _ => text,
    }
}

/// The day on which a message was sent `at` that time: "Today", "Yesterday", "Monday" within a week, else "3 February".
pub fn day(at: i64, now: i64) -> String {
    day_in(&TimeZone::system(), at, now)
}

/// The time of day of a message: "09:04".
pub fn clock(at: i64) -> String {
    clock_in(&TimeZone::system(), at)
}

fn day_in(zone: &TimeZone, at: i64, now: i64) -> String {
    let (Some(sent), Some(today)) = (there(zone, at), there(zone, now)) else {
        return String::new();
    };
    match today.date().duration_since(sent.date()).as_hours() / 24 {
        0 => "Today".into(),
        1 => "Yesterday".into(),
        2..WEEK => sent.strftime("%A").to_string(),
        _ => sent.strftime("%-d %B").to_string(),
    }
}

fn clock_in(zone: &TimeZone, at: i64) -> String {
    there(zone, at).map_or_else(String::new, |sent| sent.strftime("%H:%M").to_string())
}

fn there(zone: &TimeZone, at: i64) -> Option<ZonedDateTime> {
    let at = Timestamp::from_millisecond(at).ok()?;
    Some(at.to_zoned_datetime(zone.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_shows_without_the_question_before_it() {
        for answer in ["Re: \"Start it?\"\nYes, now.", "Re: att_01 \"Start it?\"\nYes, now."] {
            assert_eq!(without_question(answer), "Yes, now.");
        }
        for said in ["Re: the shop\nStart it.", "Yes, now.", "\"Start it?\"\nYes"] {
            assert_eq!(without_question(said), said);
        }
    }

    #[test]
    fn a_day_goes_by_its_name_within_a_week_and_a_message_has_its_time() {
        let at = |time: &str| time.parse::<Timestamp>().unwrap().as_millisecond();
        let now = at("2027-02-10T12:00:00Z");
        let day = |time| day_in(&TimeZone::UTC, at(time), now);
        assert_eq!(day("2027-02-10T00:04:00Z"), "Today");
        assert_eq!(day("2027-02-09T23:59:00Z"), "Yesterday");
        assert_eq!(day("2027-02-08T18:20:00Z"), "Monday");
        assert_eq!(
            day("2027-02-03T18:20:00Z"),
            "3 February",
            "this would be called like today"
        );
        assert_eq!(clock_in(&TimeZone::UTC, at("2027-02-10T09:04:00Z")), "09:04");
    }
}
