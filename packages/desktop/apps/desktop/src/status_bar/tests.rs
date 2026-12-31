//! Integration tests for the menu bar status item controller, settings toggle, five-minute usage
//! throttle, and Attention routing using a mock platform host.

use std::sync::{Arc, Mutex};

use serde_json::json;
use vibest_client::settings::files::FILES;
use vibest_client::store::{Page, STORE};
use vibest_state::menu_bar::{ClaudeUsage, MenuBarPanel, RowTarget};
use vibest_ui::look::Look;

use super::STATUS_BAR;
use super::platform::{HostEvent, StatusBarHost};
use crate::testing::Client;

#[derive(Default)]
struct Recorded {
    visible: Vec<bool>,
    counts: Vec<usize>,
    opened: Vec<MenuBarPanel>,
    updated: Vec<MenuBarPanel>,
    closes: usize,
    fronts: usize,
    events: Vec<HostEvent>,
}

#[derive(Clone, Default)]
struct MockHost(Arc<Mutex<Recorded>>);

impl MockHost {
    fn push(&self, event: HostEvent) {
        self.0.lock().unwrap().events.push(event);
    }

    fn state(&self) -> std::sync::MutexGuard<'_, Recorded> {
        self.0.lock().unwrap()
    }
}

impl StatusBarHost for MockHost {
    fn set_visible(&mut self, visible: bool) {
        self.0.lock().unwrap().visible.push(visible);
    }

    fn set_count(&mut self, count: usize) {
        self.0.lock().unwrap().counts.push(count);
    }

    fn open_panel(&mut self, panel: MenuBarPanel, _: Look) {
        self.0.lock().unwrap().opened.push(panel);
    }

    fn update_panel(&mut self, panel: MenuBarPanel, _: Look) {
        self.0.lock().unwrap().updated.push(panel);
    }

    fn close_panel(&mut self) {
        self.0.lock().unwrap().closes += 1;
    }

    fn bring_to_front(&mut self) {
        self.0.lock().unwrap().fronts += 1;
    }

    fn take_events(&mut self) -> Vec<HostEvent> {
        std::mem::take(&mut self.0.lock().unwrap().events)
    }
}

const FOCUS_FIXTURE: &str = "../state/fixtures/focus.json";
const LOCAL_ENV: &str = "00000000-0000-4000-8000-000000000001";

fn usage_answer(seven_day_pct: f64, five_hour_pct: f64) -> serde_json::Value {
    json!({
        "data": [{
            "harness": "claude",
            "provider": "",
            "account": { "type": "subscription" },
            "limits": [
                { "window": "5h", "percent": five_hour_pct, "status": "available", "resetAt": 1_800_000_000_000_i64 },
                { "window": "7d", "percent": seven_day_pct, "status": "available", "resetAt": 1_800_500_000_000_i64 }
            ],
            "updatedAt": 1_799_999_900_000_i64
        }],
        "cursor": {}
    })
}

fn attach_mock(client: &mut Client) -> MockHost {
    let mock = MockHost::default();
    client.state[&STATUS_BAR].host = Some(Box::new(mock.clone()));
    client.state[&STATUS_BAR].visible = false;
    client.state[&STATUS_BAR].count = None;
    client.advance(0.0);
    mock
}

#[test]
fn icon_tracks_attention_count_and_settings_switch_toggles_visibility() {
    let mut client = Client::open(FOCUS_FIXTURE);
    let mock = attach_mock(&mut client);
    let expected = client.state[&STORE].attention_count();
    assert!(expected > 0);
    assert_eq!(mock.state().visible, vec![true]);
    assert_eq!(mock.state().counts, vec![expected]);

    // Opening builds one snapshot and does not spuriously update on unrelated polls.
    mock.push(HostEvent::ToggleIcon);
    client.advance(0.0);
    assert_eq!(mock.state().opened.len(), 1);
    assert_eq!(mock.state().opened[0].total, expected);
    assert!(mock.state().updated.is_empty());

    client.advance(1.0);
    assert!(mock.state().updated.is_empty());

    client.state[&FILES].change(|settings| settings.menu_bar = false);
    client.advance(0.0);
    assert_eq!(mock.state().visible, vec![true, false]);

    // Re-enabling restores the icon and re-syncs the current count.
    client.state[&FILES].change(|settings| settings.menu_bar = true);
    client.advance(0.0);
    assert_eq!(mock.state().visible, vec![true, false, true]);
    assert_eq!(mock.state().counts, vec![expected, expected]);
}

#[test]
fn opening_reads_local_claude_usage_at_most_every_five_minutes() {
    let usage_key = format!("GET /api/experimental/usage {LOCAL_ENV}");
    let mut client = Client::open_with(
        FOCUS_FIXTURE,
        json!({ "answers": { usage_key: usage_answer(62.0, 25.0) } }),
    );
    let mock = attach_mock(&mut client);

    // First open triggers one local usage_list fetch and updates the open panel.
    mock.push(HostEvent::ToggleIcon);
    client.wait_until(|c| c.state[&STATUS_BAR].usage.is_some());
    assert_eq!(
        client.state[&STATUS_BAR].usage,
        Some(ClaudeUsage {
            label: "Claude, 7 days".into(),
            percent: 62,
            fraction: 0.62,
            resets: client.state[&STATUS_BAR].usage.as_ref().and_then(|u| u.resets.clone()),
        })
    );
    assert!(
        mock.state()
            .updated
            .last()
            .and_then(|panel| panel.usage.as_ref())
            .is_some_and(|usage| usage.percent == 62)
    );
    let fetched_first = client.state[&STATUS_BAR].usage_fetched_at.unwrap();

    // Second press on the icon closes the panel.
    mock.push(HostEvent::ToggleIcon);
    client.advance(0.0);
    assert_eq!(mock.state().closes, 1);

    // Reopening 60 seconds later does not re-fetch.
    client.advance(60.0);
    mock.push(HostEvent::ToggleIcon);
    client.advance(0.0);
    assert_eq!(client.state[&STATUS_BAR].usage_fetched_at, Some(fetched_first));

    // Closing and reopening after 5 minutes refreshes.
    mock.push(HostEvent::Closed);
    client.advance(0.0);
    client.advance(250.0);
    mock.push(HostEvent::ToggleIcon);
    client.advance(0.0);
    assert!(client.state[&STATUS_BAR].usage_fetched_at.unwrap() > fetched_first);
}

#[test]
fn activating_a_row_or_show_all_closes_panel_brings_client_front_and_opens_attention() {
    let mut client = Client::open(FOCUS_FIXTURE);
    let mock = attach_mock(&mut client);

    // Open panel and pick the first waiting row.
    mock.push(HostEvent::ToggleIcon);
    client.advance(0.0);
    let first = mock.state().opened[0].rows[0].key.clone();

    mock.push(HostEvent::Activate(RowTarget::Ask(first)));
    client.advance(0.0);
    assert_eq!(mock.state().closes, 1);
    assert_eq!(mock.state().fronts, 1);
    assert_eq!(*client.state[&STORE].page(), Page::Attention);

    // Switch away to Settings, then activate ShowAll -> opens Page::Attention.
    client.state[&STORE].open(Page::Settings);
    client.advance(0.0);
    assert_eq!(*client.state[&STORE].page(), Page::Settings);

    mock.push(HostEvent::ToggleIcon);
    client.advance(0.0);
    mock.push(HostEvent::Activate(RowTarget::ShowAll));
    client.advance(0.0);
    assert_eq!(*client.state[&STORE].page(), Page::Attention);
    assert_eq!(mock.state().fronts, 2);
}
