//! Wires `vibest_ui::markdown_files::Hooks` to the desktop client's file, favicon, session, and GitHub caches.

use vibest_client::favicons::FAVICONS;
use vibest_client::github_links::GITHUB_LINKS;
use vibest_client::prose_files::PROSE_FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::pulls::PullState;
use vibest_ui::markdown_files::{self, Hooks};

pub(super) fn join(app: &mut App) {
    markdown_files::join(
        app,
        Hooks {
            image: |app, scope, revision, src| app[&PROSE_FILES].lookup_image(&app[&STORE], scope, revision, src),
            code_paths: |app, scope, candidates| app[&PROSE_FILES].lookup_code_paths(&app[&STORE], scope, candidates),
            link_files: |app, scope, links| app[&PROSE_FILES].lookup_link_files(&app[&STORE], scope, links),
            cached_link_file: |app, scope, link| app[&PROSE_FILES].cached_link_file_state(scope, link),
            open_picture: |app, scope, path| {
                if let Some((file, project_key)) = app[&PROSE_FILES].picture_file(scope, path) {
                    app[&STORE].open_file_link(file, project_key);
                }
            },
            open_file_link: |app, scope, link| {
                let scope = app[&PROSE_FILES].resolved_scope(scope);
                app[&STORE].open_markdown_link(scope, link.to_owned());
            },
            open_pull: |app, url| app[&STORE].open_pull(url),
            known_sessions: |app, scope| {
                let env = scope.vibest_project.as_ref().map(|(env, _, _)| env.as_str());
                app[&STORE].known_session_harnesses(env)
            },
            open_session: |app, scope, id| {
                let env = scope.vibest_project.as_ref().map(|(env, _, _)| env.as_str());
                app[&STORE].open_linked_session(env, id);
            },
            pull_state: |app, repo, number| known_pull_state(app, repo, number),
            is_pull_requested: |app, repo, number| {
                known_pull_state(app, repo, number).is_some() || app[&GITHUB_LINKS].is_pull_known(repo, number)
            },
            request_pull_state: |app, scope, repo, number| {
                let Some(on) = scope.machine.panel_on() else {
                    return false;
                };
                let exec = app[&STORE].exec().clone();
                let work = app[&STORE].work().clone();
                app[&GITHUB_LINKS].request_pull(&exec, &work, on.as_deref(), repo, number)
            },
            github_issue_state: |app, repo, number| app[&GITHUB_LINKS].issue_state(repo, number),
            is_issue_requested: |app, repo, number| app[&GITHUB_LINKS].is_issue_known(repo, number),
            request_github_issue: |app, scope, repo, number| {
                let Some(on) = scope.machine.panel_on() else {
                    return false;
                };
                let exec = app[&STORE].exec().clone();
                let work = app[&STORE].work().clone();
                app[&GITHUB_LINKS].request_issue(&exec, &work, on.as_deref(), repo, number)
            },
            favicon: |app, origin| app[&FAVICONS].lookup(origin),
            is_favicon_requested: |app, origin| app[&FAVICONS].is_known(origin),
            request_favicon: |app, origin| {
                let exec = app[&STORE].exec().clone();
                let work = app[&STORE].work().clone();
                app[&FAVICONS].request(&exec, &work, origin)
            },
            links_version: |app| {
                app[&PROSE_FILES]
                    .version()
                    .wrapping_add(app[&FAVICONS].version().wrapping_mul(31))
                    .wrapping_add(app[&GITHUB_LINKS].version().wrapping_mul(97))
                    .wrapping_add(vibest_feature_pulls::known(app).len() as u64)
            },
        },
    );
}

fn known_pull_state(app: &App, repo: &str, number: u64) -> Option<PullState> {
    vibest_feature_pulls::known(app)
        .iter()
        .find(|row| row.number == number && row.repository.eq_ignore_ascii_case(repo))
        .map(|row| row.state)
        .or_else(|| app[&GITHUB_LINKS].pull_state(repo, number))
}
