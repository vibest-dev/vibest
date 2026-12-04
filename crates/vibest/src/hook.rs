use std::env;
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use vibest_api::{ApiError, CallerHeaders, Client, append_server_log, socket_path_in, vibest_home};

use crate::rpc::block_on;

const USAGE: &str = "usage: vibest harness hook <route> [header: value]...\n";
const RETRY_DELAYS_MS: [u64; 3] = [100, 300, 900];
const ATTEMPT_TIMEOUT: Duration = Duration::from_millis(5_000);

struct Failure {
    retry: bool,
    reason: String,
    detail: String,
}

fn failure(retry: bool, reason: impl Into<String>, detail: impl Into<String>) -> Failure {
    Failure {
        retry,
        reason: reason.into(),
        detail: detail.into(),
    }
}

fn classify(error: ApiError) -> Failure {
    if error.is_connect_error() {
        return failure(true, "vibestd unreachable", error.to_string());
    }
    if error.is_timeout() {
        return failure(
            false,
            "vibest harness hook failed (timeout)",
            "timeout: request timed out",
        );
    }
    match error.status() {
        Some(status) => {
            let detail = match &error {
                ApiError::Status { body, .. } => body.clone(),
                other => other.to_string(),
            };
            failure(
                status == 503,
                format!("vibest harness hook failed (HTTP {status})"),
                format!("http={status}: {detail}"),
            )
        }
        None => failure(
            false,
            "vibest harness hook failed (response)",
            error.to_string(),
        ),
    }
}

async fn post_with_retry(
    client: &Client,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
) -> Result<Vec<u8>, Failure> {
    for delay_ms in RETRY_DELAYS_MS {
        match client
            .post_text(route, headers, body.to_vec())
            .await
            .map_err(classify)
        {
            Err(failure) if failure.retry => {
                tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            }
            done => return done,
        }
    }
    client
        .post_text(route, headers, body.to_vec())
        .await
        .map_err(classify)
}

fn header_lines(lines: &[String]) -> Vec<(String, String)> {
    lines
        .iter()
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_ascii_lowercase(), value.trim().to_string()))
        .filter(|(name, _)| !name.is_empty())
        .collect()
}

fn caller() -> CallerHeaders {
    let non_empty = |name: &str| env::var(name).ok().filter(|value| !value.is_empty());
    CallerHeaders {
        process: non_empty("VIBEST_PROCESS"),
        ..CallerHeaders::session(
            env::var("VIBEST_SESSION_ID").unwrap_or_default(),
            Some(env::var("VIBEST_PROJECT_ID").unwrap_or_default()),
        )
    }
}

fn append_failure_log(home: &Path, headers: &[(String, String)], route: &str, detail: &str) {
    let value = |name: &str| {
        headers
            .iter()
            .rev()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    };
    let harness = value("vibest-harness").unwrap_or("hook");
    let session_id = env::var("VIBEST_SESSION_ID").unwrap_or_default();
    let session_id = value("vibest-session-id").unwrap_or(&session_id);
    let line = format!(
        "{} vibest: {harness} {route} of session {session_id} did not reach vibestd ({detail})",
        utc_now_iso(),
    );
    append_server_log(home, &line);
}

pub fn run_from_stdio(args: &[String]) -> u8 {
    let mut stderr = io::stderr().lock();
    let Some((route, lines)) = args.split_first().filter(|(route, _)| {
        route.starts_with('/') && !route.bytes().any(|b| b <= 0x20 || b == 0x7f)
    }) else {
        let _ = stderr.write_all(USAGE.as_bytes());
        return 2;
    };
    let mut body = Vec::new();
    if let Err(error) = io::stdin().read_to_end(&mut body) {
        let _ = writeln!(stderr, "vibest harness hook failed (stdin: {error})");
        return 1;
    }
    let home = vibest_home();
    let headers = header_lines(lines);
    let sent = block_on(async {
        let client = Client::unix_with_headers(socket_path_in(&home), caller())
            .map_err(classify)?
            .with_timeout(ATTEMPT_TIMEOUT);
        post_with_retry(&client, route, &headers, &body).await
    });
    match sent {
        Ok(answer) => {
            let _ = io::stdout().lock().write_all(&answer);
            0
        }
        Err(failure) => {
            append_failure_log(&home, &headers, route, &failure.detail);
            let _ = writeln!(stderr, "{}", failure.reason);
            1
        }
    }
}

fn utc_now_iso() -> String {
    let since_epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format_utc_iso8601(since_epoch)
}

fn format_utc_iso8601(since_epoch: Duration) -> String {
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
    fn formats_utc_timestamps() {
        assert_eq!(
            format_utc_iso8601(Duration::ZERO),
            "1970-01-01T00:00:00.000Z"
        );
        assert_eq!(
            format_utc_iso8601(Duration::new(951_868_799, 999_000_000)),
            "2000-02-29T23:59:59.999Z"
        );
    }
}
