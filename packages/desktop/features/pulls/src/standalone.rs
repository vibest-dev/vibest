//! Standalone pull request page for Attention: reuses `page`'s body, tabs, diff viewer and actions with fresh fetches
//! on reopen and bottom padding to clear the floating question card.

use rune::{Cx, El, Tx, col};
use rune_kit::KitCx as _;
use vibest_client::github::GitHub;
use vibest_client::pulls_page::{Pull, PullsWatch};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::identity::ProjectKey;
use vibest_ui::messages;
use vibest_ui::motion::at_once;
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

pub(crate) static SLOT: Slot<Standalone> = Slot::new();

/// Points Attention's standalone pull request viewer at `target`, or clears it on `None` so reopening fetches fresh.
pub fn sync(app: &mut App, target: Option<(ProjectKey, String, String, GitHub, Pull)>) -> bool {
    let entry = &app[&SLOT];
    let Some((project, environment_id, project_id, github, pull)) = target else {
        if entry.pull.is_none() {
            return false;
        }
        app[&SLOT] = Standalone::default();
        return true;
    };
    let same = entry.project.as_ref() == Some(&project)
        && entry.environment_id.as_deref() == Some(environment_id.as_str())
        && entry.project_id.as_deref() == Some(project_id.as_str())
        && entry.pull.as_ref() == Some(&pull);
    if same {
        app[&SLOT].github = Some(github);
        return false;
    }
    app[&SLOT] = Standalone {
        pulls: Pulls::default(),
        project: Some(project),
        environment_id: Some(environment_id),
        project_id: Some(project_id),
        github: Some(github),
        pull: Some(pull),
    };
    poll_slot(app, None);
    true
}

pub(crate) fn poll(app: &mut App, tx: &mut Tx) -> bool {
    poll_slot(app, Some(tx))
}

fn poll_slot(app: &mut App, tx: Option<&mut Tx>) -> bool {
    let target = {
        let entry = &app[&SLOT];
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
    let has_news = app[&SLOT].pulls.page.has_news_for(
        &app[&STORE],
        Some((&env_id, &proj_id, &github, &pull)),
        PullsWatch::Live,
    );
    if !has_news {
        return false;
    }
    let update = with_target(app, Target::Slot, |page, store| {
        page.poll_for(store, Some((&env_id, &proj_id, &github, &pull)), PullsWatch::Live)
    });
    if let Some(tx) = tx {
        for (title, why) in update.refused {
            messages::failed(app, &title, why, tx);
        }
    }
    if !update.states.is_empty()
        && let Some(project) = app[&SLOT].project.clone()
    {
        app[&STORE].update_panel(&project, |panel| panel.set_pull_states(&update.states));
    }
    true
}

pub fn view(app: &App, cx: &mut Cx<App>, bottom_inset: f32) -> El {
    let Some(pull) = app[&SLOT].pull.as_ref() else {
        return col();
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let body = page::view_target(app, cx, Target::Slot, pull, None, bottom_inset, &k, &p);
    at_once(
        col()
            .key("attention-pull-view")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(at_once(body)),
    )
}
