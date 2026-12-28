//! What a bot does by itself, beside its conversation: when, what, and the next time. A switch pauses it; to add or
//! change one the person tells the bot.

use rune::{Cx, El, ScrollSpec, col, icon, row, text};
use rune_kit::{Kit, KitCx as _, Switch};
use vibest_api::types::AutomationStatus;
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::attention::project_of;
use vibest_state::automations::{PlacedAutomation, next_run, trigger_label};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::is_disconnected;
use vibest_state::watch::List;
use vibest_ui::icons;
use vibest_ui::style::{INLINE_GAP, SIZE_ICON, SPACING_0_5, SPACING_1, SPACING_2, SPACING_3, TEXT_SM, TEXT_SM_MEDIUM};
use vibest_ui::theme::Palette;

use crate::automation::{Key, Step, TITLE, all, is_sent, take};
use crate::{empty, note, sheet};

pub fn beside(app: &App, cx: &Cx<App>, bar: El, bot: &ProjectGroup) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let own = |(on, info): &PlacedAutomation| {
        info.status != AutomationStatus::Done && project_of([bot], on, &info.project_id).is_some()
    };
    let rows: Vec<El> = all(app).filter(own).map(|each| line(app, each, &k)).collect();
    let body = match rows.is_empty() {
        true => {
            let tell = format!("Tell {} what to write about, and when.", bot.name);
            empty(app, &List::Automations, ("Nothing by itself yet", tell.as_str()), &p)
        }
        false => {
            let tell = format!("Tell {} to add or change one.", bot.name);
            let tell = note(tell, &p).wrap().px(SPACING_3);
            col()
                .w_full()
                .gap(SPACING_2)
                .child(sheet(&p).children(rows))
                .child(tell)
        }
    };
    let title = row()
        .center_y()
        .gap(INLINE_GAP)
        .px(SPACING_1)
        .child(icon(&icons::AUTOMATION, SIZE_ICON).color(p.muted_foreground))
        .child(text(TITLE).font(TEXT_SM_MEDIUM).color(p.foreground));
    let body = col()
        .key("bot-automations")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(SPACING_2)
        .child(body)
        .scroll(ScrollSpec::default());
    col().child(bar.child(title)).child(k.scroll_bar(body))
}

fn line(app: &App, (environment_id, info): PlacedAutomation, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let key: Key = (environment_id.into(), info.automation_id.to_string());
    let is_on = info.status == AutomationStatus::Active;
    let when = trigger_label(&info.trigger);
    let what = match is_on {
        true => format!("{} · Next run {}", info.name.as_str(), next_run(info, now())),
        false => info.name.to_string(),
    };
    let tone = if is_on { p.foreground } else { p.muted_foreground };
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(SPACING_0_5)
        .child(text(when.as_str()).font(TEXT_SM).color(tone).wrap())
        .child(note(what, &p).wrap());
    let is_away = is_disconnected(&app[&STORE].snapshot().state, environment_id);
    let step = if is_on { Step::Pause } else { Step::Resume };
    let switch = Switch::new(is_on)
        .key(format!("automation-on-{}", key.1))
        .label(when)
        .hide_label()
        .disabled(is_away || is_sent(app, &key));
    let (project_id, name) = (info.project_id.to_string(), info.name.to_string());
    let switch = switch.on_toggle(move |app: &mut App| take(app, step, key.clone(), &project_id, name.clone()));
    row()
        .w_full()
        .center_y()
        .gap(SPACING_3)
        .child(words)
        .child(row().shrink_by(0.0).child(switch.build(k)))
}
