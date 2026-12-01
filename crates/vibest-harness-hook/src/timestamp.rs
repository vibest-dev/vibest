use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub fn utc_iso8601_now() -> String {
    let since_epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format_utc_iso8601(since_epoch)
}

pub fn format_utc_iso8601(since_epoch: Duration) -> String {
    let total_secs = since_epoch.as_secs();
    let millis = since_epoch.subsec_millis();
    let days = (total_secs / 86_400) as i64;
    let seconds_of_day = total_secs % 86_400;
    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;

    let shifted_days = days + 719_468;
    let era = shifted_days.div_euclid(146_097);
    let day_of_era = shifted_days.rem_euclid(146_097) as u64;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era as i64 + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let march_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * march_month + 2) / 5 + 1;
    let month = if march_month < 10 {
        march_month + 3
    } else {
        march_month - 9
    };
    let calendar_year = if month <= 2 { year + 1 } else { year };

    format!("{calendar_year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_unix_epoch() {
        assert_eq!(
            format_utc_iso8601(Duration::ZERO),
            "1970-01-01T00:00:00.000Z"
        );
    }

    #[test]
    fn formats_leap_day() {
        let secs = 951_868_799;
        assert_eq!(
            format_utc_iso8601(Duration::new(secs, 999_000_000)),
            "2000-02-29T23:59:59.999Z"
        );
    }

    #[test]
    fn formats_modern_timestamp() {
        let secs = 1_796_139_045;
        assert_eq!(
            format_utc_iso8601(Duration::new(secs, 123_000_000)),
            "2026-12-01T15:30:45.123Z"
        );
    }
}
