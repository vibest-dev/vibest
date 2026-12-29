//! Standalone per-slot pull request pages for the page Attention (front and right split), reusing `page`'s body,
//! tabs, diff viewer and actions with independent state per slot and fresh fetches on reopen.

use rune::{Cx, El, Tx, col};
use rune_kit::KitCx as _;
use vibest_client::github::GitHub;
use vibest_client::pulls_page::{Pull, PullsWatch};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::identity::ProjectKey;
use vibest_ui::icons;
use vibest_ui::messages;
use vibest_ui::motion::at_once;
use vibest_ui::parts::icon_button;
use vibest_ui::style::EDGE;
use vibest_ui::theme::Palette;

use crate::{Pulls, Target, page, with_target};

#[derive(Default)]
pub(crate) struct Standalone {
    pub pulls: Pulls,
    pub project: Option<ProjectKey>,
    pub environment_id: Option<String>,
    project_id: Option<String>,
    github: Option<GitHub>,
    pub pull: Option<Pull>,
}

pub(crate) static SLOTS: Slot<[Standalone; 2]> = Slot::new();

/// Points standalone slot `slot` (0 = front, 1 = right) at a pull request, or clears it on `None` so reopening fetches
/// fresh from GitHub.
pub fn sync(app: &mut App, slot: usize, target: Option<(ProjectKey, String, String, GitHub, Pull)>) -> bool {
    let Some(entry) = app[&SLOTS].get(slot) else {
        return false;
    };
    let Some((project, environment_id, project_id, github, pull)) = target else {
        if entry.pull.is_none() {
            return false;
        }
        app[&SLOTS][slot] = Standalone::default();
        return true;
    };
    let same = entry.project.as_ref() == Some(&project)
        && entry.environment_id.as_deref() == Some(environment_id.as_str())
        && entry.project_id.as_deref() == Some(project_id.as_str())
        && entry.pull.as_ref() == Some(&pull);
    if same {
        app[&SLOTS][slot].github = Some(github);
        return false;
    }
    app[&SLOTS][slot] = Standalone {
        pulls: Pulls::default(),
        project: Some(project),
        environment_id: Some(environment_id),
        project_id: Some(project_id),
        github: Some(github),
        pull: Some(pull),
    };
    poll_slot(app, slot, None);
    true
}

pub(crate) fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let mut changed = false;
    for slot in 0..2 {
        changed |= poll_slot(app, slot, Some(tx));
    }
    changed
}

fn poll_slot(app: &mut App, slot: usize, tx: Option<&mut Tx>) -> bool {
    let target = {
        let entry = &app[&SLOTS][slot];
        let (Some(env_id), Some(proj_id), Some(github), Some(pull)) = (
            entry.environment_id.clone(),
            entry.project_id.clone(),
            entry.github.clone(),
            entry.pull.clone(),
        ) else {
            return false;
        };
        (env_id, proj_id, github, pull)
    };
    let (env_id, proj_id, github, pull) = target;
    let has_news = app[&SLOTS][slot].pulls.page.has_news_for(
        &app[&STORE],
        Some((&env_id, &proj_id, &github, &pull)),
        PullsWatch::Live,
    );
    if !has_news {
        return false;
    }
    let update = with_target(app, Target::Slot(slot), |page, store| {
        page.poll_for(store, Some((&env_id, &proj_id, &github, &pull)), PullsWatch::Live)
    });
    if let Some(tx) = tx {
        for (title, why) in update.refused {
            messages::failed(app, &title, why, tx);
        }
    }
    if !update.states.is_empty()
        && let Some(project) = app[&SLOTS][slot].project.clone()
    {
        app[&STORE].update_panel(&project, |panel| panel.set_pull_states(&update.states));
    }
    true
}

pub fn view(app: &App, cx: &mut Cx<App>, slot: usize, is_right: bool, on_close: fn(&mut App)) -> El {
    let Some(pull) = app[&SLOTS].get(slot).and_then(|entry| entry.pull.as_ref()) else {
        return col();
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let close = match is_right {
        false => icon_button(&icons::CHEVRON_LEFT, "Back to list", false)
            .on_press(on_close)
            .build(&k)
            .key("attention-ev-back"),
        true => icon_button(&icons::X, "Close split", false)
            .on_press(on_close)
            .build(&k)
            .key("attention-ev-close-right"),
    };
    let body = page::view_target(app, cx, Target::Slot(slot), pull, page::PullBar::Leading(close), &k, &p);
    at_once(
        col()
            .key(format!("hub-pull-{slot}"))
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .px(EDGE)
            .pb(EDGE)
            .child(at_once(body)),
    )
}
