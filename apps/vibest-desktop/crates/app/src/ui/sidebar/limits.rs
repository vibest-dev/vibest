//! What each harness has used of its limits, at the foot of the sidebar: a line for a harness on a machine, and nothing
//! where vibestd has no numbers of a window that still runs.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    AnyElement, App, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled, div,
};
use vibest_api::types::{UsagePageDataItem, UsagePageDataItemLimitsItemStatus};
use vibest_state::model::{environment_place, is_connected};
use vibest_state::usage::{is_running, limit_text};

use crate::live::now;
use crate::store::Store;
use crate::style::{META, palette, scaled};
use crate::ui::parts::{color, harness_label, id};

/// More lines than this scroll.
const MAX: f32 = 120.;

pub fn limits(store: &Store, cx: &App) -> Option<AnyElement> {
    let snapshot = store.snapshot();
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
        lines.extend(told.filter_map(|used| line(used, environment_id, &machine, cx)));
    }
    let list = v_flex()
        .id("limits")
        .flex_none()
        .max_h(scaled(MAX))
        .overflow_y_scroll()
        .px(scaled(12.))
        .pt(scaled(8.))
        .gap(scaled(4.))
        .text_size(scaled(META));
    (!lines.is_empty()).then(|| list.children(lines).into_any_element())
}

/// None when no window is left.
fn line(used: &UsagePageDataItem, environment_id: &str, machine: &str, cx: &App) -> Option<AnyElement> {
    let p = palette(cx);
    let name = [harness_label(&used.harness), &used.provider, machine];
    let name = name
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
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
    let label = std::iter::once(name.as_str())
        .chain(texts)
        .collect::<Vec<_>>()
        .join(" ");
    let line = h_flex()
        .id(id(format!(
            "limits-{environment_id}-{}-{}",
            used.harness, used.provider
        )))
        .aria_label(label)
        .flex_none()
        .flex_wrap()
        .gap_x(scaled(8.))
        .child(div().text_color(color(p.muted)).child(name))
        .children(
            limits
                .into_iter()
                .map(|(text, tone)| div().text_color(color(tone)).child(text)),
        )
        .test_support();
    Some(line.into_any_element())
}
