//! A cron expression in words, as the cronstrue package that automations.ts uses writes it.

const DAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

enum Field {
    Every,
    Step(u32),
    /// Ranges in order; a single value is a range of one.
    List(Vec<(u32, u32)>),
}

impl Field {
    /// `names` are those of the values from `min` on.
    fn read(text: &str, min: u32, max: u32, names: &[&str]) -> Option<Field> {
        if text == "*" {
            return Some(Field::Every);
        }
        if let Some(step) = text.strip_prefix("*/") {
            return match step.parse().ok()? {
                0 => None,
                1 => Some(Field::Every),
                step => Some(Field::Step(step)),
            };
        }
        let value = |text: &str| {
            let mut named = names.iter().zip(min..);
            named
                .find(|(name, _)| name[..3].eq_ignore_ascii_case(text))
                .map(|(_, value)| value)
                .or_else(|| text.parse().ok())
                .filter(|value| (min..=max).contains(value))
        };
        let mut list = vec![];
        for part in text.split(',') {
            let (from, to) = part.split_once('-').unwrap_or((part, part));
            let range = (value(from)?, value(to)?);
            if range.0 > range.1 {
                return None;
            }
            if !list.contains(&range) {
                list.push(range);
            }
        }
        list.sort_by_key(|(from, _)| *from);
        Some(Field::List(list))
    }

    fn only(&self) -> Option<(u32, u32)> {
        match self {
            Field::List(list) if list.len() == 1 => Some(list[0]),
            _ => None,
        }
    }

    fn single(&self) -> Option<u32> {
        self.only().filter(|(from, to)| from == to).map(|(from, _)| from)
    }

    fn range(&self) -> Option<(u32, u32)> {
        self.only().filter(|(from, to)| from != to)
    }
}

fn time(hour: u32, minute: u32) -> String {
    format!("{hour:02}:{minute:02}")
}

/// `a`, `a and b`, `a, b, and c`.
fn listed(parts: &[String]) -> String {
    match parts {
        [rest @ .., last] if rest.len() > 1 => format!("{}, and {last}", rest.join(", ")),
        _ => parts.join(" and "),
    }
}

fn ranges(list: &[(u32, u32)], name: impl Fn(u32) -> String) -> String {
    let range = |&(from, to): &(u32, u32)| {
        if from == to {
            name(from)
        } else {
            format!("{} through {}", name(from), name(to))
        }
    };
    listed(&list.iter().map(range).collect::<Vec<_>>())
}

fn times(minute: &Field, hour: &Field) -> String {
    if let (Some(minute), Field::List(hours)) = (minute.single(), hour)
        && hours.iter().all(|(from, to)| from == to)
    {
        let times: Vec<String> = hours.iter().map(|(hour, _)| time(*hour, minute)).collect();
        return match times.as_slice() {
            [rest @ .., last] if !rest.is_empty() => format!("at {} and {last}", rest.join(", ")),
            _ => format!("at {}", times.concat()),
        };
    }
    if let (Some((from, to)), Some(hour)) = (minute.range(), hour.single()) {
        return format!("every minute between {} and {}", time(hour, from), time(hour, to));
    }
    let on_the_hour = minute.single() == Some(0);
    let minutes = match minute {
        Field::Every => "every minute".into(),
        Field::Step(step) => format!("every {step} minutes"),
        Field::List(_) if on_the_hour && matches!(hour, Field::Step(_)) => "on the hour".into(),
        Field::List(_) if on_the_hour => "every hour".into(),
        Field::List(list) => match minute.range() {
            Some((from, to)) => format!("minutes {from} through {to} past the hour"),
            None => {
                let unit = if minute.single() == Some(1) {
                    "minute"
                } else {
                    "minutes"
                };
                format!("at {} {unit} past the hour", ranges(list, |value| value.to_string()))
            }
        },
    };
    let varies = !matches!(minute, Field::List(_));
    let last = if on_the_hour { 0 } else { 59 };
    let hours = match hour {
        Field::Every => return minutes,
        Field::Step(step) => format!("every {step} hours"),
        Field::List(list) => match hour.only() {
            Some((from, to)) if from != to || varies => format!("between {} and {}", time(from, 0), time(to, last)),
            _ => {
                let whole = varies || minute.range().is_some();
                let hours = list.iter().map(|&(from, to)| {
                    if from == to && !whole {
                        time(from, 0)
                    } else {
                        format!("{} through {}", time(from, 0), time(to, last))
                    }
                });
                format!("at {}", listed(&hours.collect::<Vec<_>>()))
            }
        },
    };
    format!("{minutes}, {hours}")
}

pub(crate) fn capitalized(mut text: String) -> String {
    if let Some(first) = text.get_mut(..1) {
        first.make_ascii_uppercase();
    }
    text
}

/// `At 09:00, only on Monday`; None for an expression that is not five fields of values, ranges, lists and `*/n`.
pub fn cron_text(cron: &str) -> Option<String> {
    let fields: Vec<&str> = cron.split_whitespace().collect();
    let &[minute, hour, day, month, week] = fields.as_slice() else {
        return None;
    };
    let minute = Field::read(minute, 0, 59, &[])?;
    let hour = Field::read(hour, 0, 23, &[])?;
    let day = Field::read(day, 1, 31, &[])?;
    let month = Field::read(month, 1, 12, &MONTHS)?;
    let week = Field::read(week, 0, 7, &DAYS)?;
    let and = if matches!(day, Field::Every) { "" } else { "and " };
    let days = match (&day, day.range()) {
        (Field::Every, _) => String::new(),
        (Field::Step(step), _) => format!(", every {step} days in a month"),
        (_, Some((from, to))) => format!(", between day {from} and {to} of the month"),
        (Field::List(list), None) => format!(", on day {} of the month", ranges(list, |value| value.to_string())),
    };
    let day_name = |value: u32| DAYS[value as usize % 7].to_string();
    let week_days = match &week {
        Field::Every => String::new(),
        Field::Step(step) => format!(", {and}every {step} days of the week"),
        Field::List(list) if week.range().is_some() => format!(", {and}{}", ranges(list, day_name)),
        Field::List(list) if and.is_empty() => format!(", only on {}", ranges(list, day_name)),
        Field::List(list) => format!(", and on {}", ranges(list, day_name)),
    };
    let month_name = |value: u32| MONTHS[value as usize - 1].to_string();
    let months = match &month {
        Field::Every => String::new(),
        Field::Step(step) => format!(", every {step} months"),
        Field::List(list) if month.range().is_some() => format!(", {}", ranges(list, month_name)),
        Field::List(list) => format!(", only in {}", ranges(list, month_name)),
    };
    Some(capitalized(times(&minute, &hour) + &days + &week_days + &months))
}
