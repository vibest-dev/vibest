//! Menu bar status item and popover panel logic: waiting rows, age wording, Claude usage selection,
//! keyboard navigation, refresh throttling, and panel placement.

use jiff::Timestamp;
use jiff::tz::TimeZone;
use vibest_api::types::{UsagePage, UsagePageDataItemLimitsItemResetAt};

use crate::asked::{Ask, asked};
use crate::attention::one_line;
use crate::focus::{OpenAsk, Waiting};
use crate::model::{Session, millis};

pub const MAX_ROWS: usize = 5;
pub const USAGE_REFRESH_SECS: f64 = 5.0 * 60.0;

const MINUTE_MS: i64 = 60_000;
const HOUR_MS: i64 = 60 * MINUTE_MS;
const DAY_MS: i64 = 24 * HOUR_MS;
const SCREEN_MARGIN: f32 = 8.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WaitingRow {
    pub key: (String, String),
    pub summary: String,
    pub project: String,
    pub age: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ClaudeUsage {
    pub label: String,
    pub percent: u8,
    pub fraction: f32,
    pub resets: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MenuBarPanel {
    pub rows: Vec<WaitingRow>,
    pub total: usize,
    pub usage: Option<ClaudeUsage>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RowTarget {
    Ask((String, String)),
    ShowAll,
}

impl MenuBarPanel {
    pub fn has_more(&self) -> bool {
        self.total > MAX_ROWS
    }

    pub fn action_count(&self) -> usize {
        self.rows.len() + usize::from(self.has_more())
    }

    pub fn row_target(&self, index: usize) -> Option<RowTarget> {
        if let Some(row) = self.rows.get(index) {
            return Some(RowTarget::Ask(row.key.clone()));
        }
        (self.has_more() && index == self.rows.len()).then_some(RowTarget::ShowAll)
    }
}

pub fn tray_title(count: usize) -> String {
    match count {
        0 => String::new(),
        n => n.to_string(),
    }
}

pub fn age(at_ms: i64, now_ms: i64) -> String {
    let elapsed = now_ms.saturating_sub(at_ms).max(0);
    let (unit, suffix) = match elapsed {
        ..MINUTE_MS => {
            crate::clock::note_change(at_ms.checked_add(MINUTE_MS));
            return "just now".into();
        }
        MINUTE_MS..HOUR_MS => (MINUTE_MS, "min ago"),
        HOUR_MS..DAY_MS => (HOUR_MS, "h ago"),
        _ => (DAY_MS, "d ago"),
    };
    let count = elapsed / unit;
    crate::clock::note_change((count + 1).checked_mul(unit).and_then(|step| at_ms.checked_add(step)));
    format!("{count} {suffix}")
}

pub fn waiting_rows<'g, 'a, 's>(
    waiting: &[Waiting<'g, 'a>],
    asked_of: impl Fn(&Session) -> Option<&'s Ask>,
    now_ms: i64,
) -> (Vec<WaitingRow>, usize) {
    let total = waiting.len();
    let rows = waiting
        .iter()
        .take(MAX_ROWS)
        .map(|each| {
            let (key, summary) = match each {
                Waiting::Item(OpenAsk { ask, .. }) => {
                    let key = (ask.environment_id.to_owned(), ask.info.attention_id.to_string());
                    (key, one_line(ask.info.summary.as_str()))
                }
                Waiting::Agent { session, .. } => {
                    let key = (session.environment_id().to_owned(), session.id().to_owned());
                    let ask = asked_of(session);
                    let is_question = ask.is_some_and(|ask| !ask.questions().is_empty() && ask.plan().is_none());
                    let detail = asked(session, ask);
                    let full = if is_question {
                        format!("{} asks", session.session.title)
                    } else {
                        detail.head.map_or(detail.line, str::to_owned)
                    };
                    (key, one_line(&full))
                }
            };
            WaitingRow {
                key,
                summary: if summary.is_empty() {
                    "Attention".into()
                } else {
                    summary
                },
                project: each.group().full_name(),
                age: age(each.at() as i64, now_ms),
            }
        })
        .collect();
    (rows, total)
}

pub fn claude_usage_local(usage: &UsagePage, now_ms: i64) -> Option<ClaudeUsage> {
    claude_usage(usage, now_ms, &TimeZone::system())
}

pub fn claude_usage(usage: &UsagePage, now_ms: i64, tz: &TimeZone) -> Option<ClaudeUsage> {
    let mut best: Option<(f64, &str, Option<i64>)> = None;
    for row in usage
        .data
        .iter()
        .filter(|row| row.harness == "claude" && row.error.is_none())
    {
        for limit in &row.limits {
            let pct = millis(&limit.percent);
            if !pct.is_finite() {
                continue;
            }
            let reset_ms = match limit.reset_at {
                UsagePageDataItemLimitsItemResetAt::Number(at) if at.is_finite() => Some(at.round() as i64),
                _ => None,
            };
            if best.is_none_or(|(best_pct, _, _)| pct > best_pct) {
                best = Some((pct, limit.window.as_str(), reset_ms));
            }
        }
    }
    let (pct, window, reset_ms) = best?;
    let clamped = pct.clamp(0.0, 100.0);
    let (label, short_reset) = match window {
        "5h" | "five_hour" => ("Claude, 5 hours".into(), true),
        "7d" | "seven_day" | "weekly" => ("Claude, 7 days".into(), false),
        other => (
            format!("Claude, {other}"),
            reset_ms.is_some_and(|at| at.saturating_sub(now_ms) < DAY_MS),
        ),
    };
    let resets = reset_ms.and_then(|ms| format_reset(ms, short_reset, tz));
    Some(ClaudeUsage {
        label,
        percent: clamped.round() as u8,
        fraction: (clamped / 100.0) as f32,
        resets,
    })
}

fn format_reset(reset_ms: i64, short: bool, tz: &TimeZone) -> Option<String> {
    let zoned = Timestamp::from_millisecond(reset_ms)
        .ok()?
        .to_zoned_datetime(tz.clone());
    if short {
        Some(zoned.strftime("Resets %H:%M").to_string())
    } else {
        Some(format!("Resets {} {}", zoned.strftime("%b"), zoned.day()))
    }
}

pub fn should_refresh_usage(last_fetched_at: Option<f64>, now: f64, in_flight: bool) -> bool {
    if in_flight {
        return false;
    }
    match last_fetched_at {
        None => true,
        Some(at) => now - at >= USAGE_REFRESH_SECS,
    }
}

pub fn step_selection(current: Option<usize>, delta: i32, count: usize) -> Option<usize> {
    if count == 0 || delta == 0 {
        return current.filter(|&i| i < count);
    }
    if delta > 0 {
        Some(match current {
            Some(i) if i < count => (i + 1) % count,
            _ => 0,
        })
    } else {
        Some(match current {
            Some(i) if i < count => (i + count - 1) % count,
            _ => count - 1,
        })
    }
}

pub fn panel_origin(
    icon_rect_pt: [f32; 4],
    screen_bounds_pt: [f32; 4],
    card_width: f32,
    gap: f32,
    pad_x: f32,
    pad_top: f32,
) -> (f32, f32) {
    let [ix, iy, iw, ih] = icon_rect_pt;
    let [sx, _sy, sw, _sh] = screen_bounds_pt;
    let desired_card_x = ix + iw - card_width;
    let min_x = sx + SCREEN_MARGIN;
    let max_x = (sx + sw - card_width - SCREEN_MARGIN).max(min_x);
    let card_x = desired_card_x.clamp(min_x, max_x);
    let card_y = iy + ih + gap;
    (card_x - pad_x, card_y - pad_top)
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vibest_api::types::AttentionInfo;

    use super::*;
    use crate::focus::Attention;
    use crate::groups::ProjectGroup;
    use crate::identity::ProjectKey;

    fn project_group(label: &str) -> ProjectGroup {
        ProjectGroup {
            key: ProjectKey::repository(label),
            label: label.into(),
            name: label.into(),
            machine: None,
            members: vec![],
            tops: vec![],
            sessions: vec![],
            earlier: vec![],
        }
    }

    fn attention_info(id: &str, summary: &str, updated_at: i64) -> AttentionInfo {
        serde_json::from_value(json!({
            "attentionId": id,
            "projectId": "prj_000000000001FixtureFixture",
            "sessionId": null,
            "issueId": null,
            "summary": summary,
            "ui": null,
            "createdAt": updated_at,
            "updatedAt": updated_at,
            "resolvedAt": null,
        }))
        .unwrap()
    }

    #[test]
    fn ages_follow_minutes_hours_days_and_wake_on_boundaries() {
        for &(now, expected_text, expected_next) in &[
            (0, "just now", MINUTE_MS),
            (59_999, "just now", MINUTE_MS),
            (MINUTE_MS, "1 min ago", 2 * MINUTE_MS),
            (2 * MINUTE_MS + 30_000, "2 min ago", 3 * MINUTE_MS),
            (59 * MINUTE_MS, "59 min ago", HOUR_MS),
            (HOUR_MS, "1 h ago", 2 * HOUR_MS),
            (3 * HOUR_MS + 10_000, "3 h ago", 4 * HOUR_MS),
            (23 * HOUR_MS, "23 h ago", DAY_MS),
            (DAY_MS, "1 d ago", 2 * DAY_MS),
            (2 * DAY_MS + 5_000, "2 d ago", 3 * DAY_MS),
        ] {
            let (words, next) = crate::clock::measure(now, || age(0, now));
            assert_eq!(words, expected_text, "at now={now}");
            assert_eq!(next, Some(expected_next), "at now={now}");
            assert_eq!(age(0, expected_next - 1), expected_text);
            assert_ne!(age(0, expected_next), expected_text);
        }
        assert_eq!(age(100_000, 90_000), "just now");
    }

    #[test]
    fn claude_usage_picks_the_highest_limit_and_formats_window_and_reset() {
        let tz = TimeZone::UTC;
        let jan4 = "2027-01-04T12:00:00Z".parse::<Timestamp>().unwrap().as_millisecond();
        let today_18 = "2027-01-01T18:00:00Z".parse::<Timestamp>().unwrap().as_millisecond();
        let now = "2027-01-01T14:00:00Z".parse::<Timestamp>().unwrap().as_millisecond();

        let seven_day_wins: UsagePage = serde_json::from_value(json!({
            "data": [
                {
                    "harness": "pi",
                    "provider": "",
                    "account": { "type": "subscription" },
                    "limits": [{ "window": "7d", "percent": 99, "status": "available", "resetAt": jan4 }],
                    "updatedAt": now
                },
                {
                    "harness": "claude",
                    "provider": "",
                    "account": { "type": "subscription" },
                    "limits": [
                        { "window": "5h", "percent": 31.4, "status": "available", "resetAt": today_18 },
                        { "window": "7d", "percent": 62.2, "status": "available", "resetAt": jan4 }
                    ],
                    "updatedAt": now
                }
            ],
            "cursor": {}
        }))
        .unwrap();
        assert_eq!(
            claude_usage(&seven_day_wins, now, &tz),
            Some(ClaudeUsage {
                label: "Claude, 7 days".into(),
                percent: 62,
                fraction: 0.622,
                resets: Some("Resets Jan 4".into()),
            })
        );

        let five_hour_wins: UsagePage = serde_json::from_value(json!({
            "data": [{
                "harness": "claude",
                "provider": "",
                "account": { "type": "subscription" },
                "limits": [
                    { "window": "5h", "percent": 84.6, "status": "available", "resetAt": today_18 },
                    { "window": "7d", "percent": 62.0, "status": "available", "resetAt": jan4 }
                ],
                "updatedAt": now
            }],
            "cursor": {}
        }))
        .unwrap();
        assert_eq!(
            claude_usage(&five_hour_wins, now, &tz),
            Some(ClaudeUsage {
                label: "Claude, 5 hours".into(),
                percent: 85,
                fraction: 0.846,
                resets: Some("Resets 18:00".into()),
            })
        );

        let no_limits: UsagePage = serde_json::from_value(json!({
            "data": [
                {
                    "harness": "claude",
                    "provider": "",
                    "account": { "type": "api_key" },
                    "limits": [],
                    "updatedAt": now
                },
                {
                    "harness": "claude",
                    "provider": "",
                    "account": { "type": "subscription" },
                    "limits": [{ "window": "7d", "percent": 80, "status": "available", "resetAt": jan4 }],
                    "updatedAt": now,
                    "error": "offline"
                }
            ],
            "cursor": {}
        }))
        .unwrap();
        assert_eq!(claude_usage(&no_limits, now, &tz), None);

        let null_reset: UsagePage = serde_json::from_value(json!({
            "data": [{
                "harness": "claude",
                "provider": "",
                "account": { "type": "subscription" },
                "limits": [{ "window": "seven_day", "percent": 100, "status": "limited", "resetAt": null }],
                "updatedAt": now
            }],
            "cursor": {}
        }))
        .unwrap();
        assert_eq!(
            claude_usage(&null_reset, now, &tz),
            Some(ClaudeUsage {
                label: "Claude, 7 days".into(),
                percent: 100,
                fraction: 1.0,
                resets: None,
            })
        );
    }

    #[test]
    fn waiting_rows_cap_at_five_and_keep_total_count() {
        let now = 10 * HOUR_MS;
        let vibest = project_group("vibest");
        let website = project_group("website");
        let infos: Vec<AttentionInfo> = (1..=8)
            .map(|n| {
                attention_info(
                    &format!("att_00000000000{n}FixtureFixture"),
                    &format!("Question {n}\nwith a second line"),
                    now - (n as i64) * 2 * MINUTE_MS,
                )
            })
            .collect();
        let waiting: Vec<Waiting> = infos
            .iter()
            .enumerate()
            .map(|(i, info)| {
                Waiting::Item(OpenAsk {
                    ask: Attention {
                        info,
                        environment_id: "env-1",
                    },
                    group: if i % 2 == 0 { &vibest } else { &website },
                })
            })
            .collect();

        let (rows, total) = waiting_rows(&waiting, |_| None, now);
        assert_eq!(total, 8);
        assert_eq!(rows.len(), MAX_ROWS);
        assert_eq!(rows[0].summary, "Question 1 with a second line");
        assert_eq!(rows[0].project, "vibest");
        assert_eq!(rows[0].age, "2 min ago");
        assert_eq!(rows[1].project, "website");
        assert_eq!(rows[4].summary, "Question 5 with a second line");

        let panel = MenuBarPanel {
            rows,
            total,
            usage: None,
        };
        assert!(panel.has_more());
        assert_eq!(panel.action_count(), 6);
        assert_eq!(
            panel.row_target(0),
            Some(RowTarget::Ask((
                "env-1".into(),
                "att_000000000001FixtureFixture".into()
            )))
        );
        assert_eq!(panel.row_target(5), Some(RowTarget::ShowAll));
        assert_eq!(panel.row_target(6), None);

        let (exact_five, exact_total) = waiting_rows(&waiting[..5], |_| None, now);
        let five_panel = MenuBarPanel {
            rows: exact_five,
            total: exact_total,
            usage: None,
        };
        assert!(!five_panel.has_more());
        assert_eq!(five_panel.action_count(), 5);
        assert_eq!(five_panel.row_target(5), None);
    }

    #[test]
    fn selection_wraps_and_throttles_usage_to_five_minutes() {
        assert_eq!(step_selection(None, 1, 0), None);
        assert_eq!(step_selection(None, 1, 3), Some(0));
        assert_eq!(step_selection(Some(0), 1, 3), Some(1));
        assert_eq!(step_selection(Some(2), 1, 3), Some(0));
        assert_eq!(step_selection(None, -1, 3), Some(2));
        assert_eq!(step_selection(Some(0), -1, 3), Some(2));
        assert_eq!(step_selection(Some(2), -1, 3), Some(1));

        assert!(should_refresh_usage(None, 10.0, false));
        assert!(!should_refresh_usage(None, 10.0, true));
        assert!(!should_refresh_usage(Some(10.0), 309.0, false));
        assert!(should_refresh_usage(Some(10.0), 310.0, false));
    }

    #[test]
    fn panel_aligns_right_edge_under_icon_and_clamps_to_screen() {
        assert_eq!(
            panel_origin(
                [1200.0, 0.0, 36.0, 24.0],
                [0.0, 0.0, 1440.0, 900.0],
                310.0,
                4.0,
                16.0,
                4.0
            ),
            (1236.0 - 310.0 - 16.0, 24.0)
        );
        assert_eq!(
            panel_origin(
                [10.0, 0.0, 36.0, 24.0],
                [0.0, 0.0, 1440.0, 900.0],
                310.0,
                4.0,
                16.0,
                4.0
            ),
            (8.0 - 16.0, 24.0)
        );
        assert_eq!(tray_title(0), "");
        assert_eq!(tray_title(3), "3");
    }
}
