//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/limits.rs at 2698519fe; changed: Rune's
//! elements.
//!
//! What each harness has used of its limits, at the foot of the sidebar: a line for a harness on a machine, and nothing
//! where vibestd has no numbers of a window that still runs.

use rune::{El, ScrollSpec, col, row, text};
use rune_kit::Kit;
use vibest_api::types::{UsagePageDataItem, UsagePageDataItemLimitsItemStatus};
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::model::{environment_place, is_connected};
use vibest_state::usage::{is_running, limit_text};
use vibest_ui::apps::harness_label;
use vibest_ui::style::META;
use vibest_ui::theme::Palette;

use super::{PAD, ROW_GAP, SIDE};

/// More lines than this scroll.
const MAX: f32 = 120.0;

pub fn limits(app: &App, k: &Kit) -> Option<El> {
    let snapshot = app[&STORE].snapshot();
    let state = &snapshot.state;
    let here = state.local_environment_id.as_deref();
    let others = state.environments.iter().filter(|each| is_connected(each));
    let others = others
        .map(|each| each.environment_id.as_str())
        .filter(|id| Some(*id) != here);
    let mut lines = vec![];
    for environment_id in here.into_iter().chain(others) {
        let machine = environment_place(state, environment_id).label.unwrap_or_default();
        let told = snapshot.usage.get(environment_id).into_iter().flatten();
        lines.extend(told.filter_map(|used| line(used, environment_id, &machine, k)));
    }
    let list = col()
        .key("limits")
        .w_full()
        .max_h(MAX)
        .px(SIDE + PAD)
        .pt(PAD)
        .gap(ROW_GAP)
        .scroll(ScrollSpec::default());
    (!lines.is_empty()).then(|| list.children(lines))
}

/// None when no window is left.
fn line(used: &UsagePageDataItem, environment_id: &str, machine: &str, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let name = [harness_label(&used.harness), &used.provider, machine];
    let name: Vec<&str> = name.into_iter().filter(|part| !part.is_empty()).collect();
    let name = name.join(" · ");
    let limits = used.limits.iter().filter(|limit| is_running(limit, now()));
    let limits = limits.map(|limit| {
        let tone = match limit.status {
            UsagePageDataItemLimitsItemStatus::Limited => p.blocked,
            UsagePageDataItemLimitsItemStatus::Available => p.dim,
        };
        (limit_text(limit), tone)
    });
    let limits: Vec<_> = limits.collect();
    if limits.is_empty() {
        return None;
    }
    let texts = limits.iter().map(|(text, _)| text.as_str());
    let label: Vec<&str> = std::iter::once(name.as_str()).chain(texts).collect();
    let label = label.join(" ");
    let words = |words: String, tone| text(words).font(META).color(tone).wrap().shrink().min_w(0.0);
    let line = row()
        .key(format!("limits-{environment_id}-{}-{}", used.harness, used.provider))
        .role("group")
        .label(label)
        .w_full()
        .flex_wrap()
        .gaps(0.0, PAD)
        .child(words(name, p.muted))
        .children(limits.into_iter().map(|(text, tone)| words(text, tone)));
    Some(line)
}
