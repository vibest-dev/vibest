//! Wires `vibest_ui::markdown_files::Hooks` to the desktop client's file, favicon, session, and GitHub caches.

use vibest_client::favicons::FAVICONS;
use vibest_client::github_links::{GITHUB_LINKS, GitHubKey};
use vibest_client::prose_files::PROSE_FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::markdown_files::Scope;
use vibest_ui::markdown_files::{self, Hooks, LinkMeta, LinkMetaKey};

pub(super) fn join(app: &mut App) {
    markdown_files::join(
        app,
        Hooks {
            image: |app, scope, revision, src| app[&PROSE_FILES].lookup_image(&app[&STORE], scope, revision, src),
            code_paths: |app, scope, revision, candidates| {
                app[&PROSE_FILES].lookup_code_paths(&app[&STORE], scope, revision, candidates)
            },
            link_files: |app, scope, revision, links| {
                app[&PROSE_FILES].lookup_link_files(&app[&STORE], scope, revision, links)
            },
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
            lookup_meta,
            request_meta,
        },
    );
}

fn lookup_meta(app: &App, key: &LinkMetaKey) -> LinkMeta {
    match key {
        LinkMetaKey::Favicon(origin) => match app[&FAVICONS].lookup(origin) {
            Some(icon) => LinkMeta::Favicon(icon),
            None if app[&FAVICONS].is_known(origin) => LinkMeta::Pending,
            None => LinkMeta::Unasked,
        },
        LinkMetaKey::Pull(repo, number) => {
            if let Some(row) = vibest_feature_pulls::known(app)
                .iter()
                .find(|row| row.number == *number && row.repository.eq_ignore_ascii_case(repo))
            {
                return LinkMeta::Pull(row.state);
            }
            match app[&GITHUB_LINKS].pull_state(repo, *number) {
                Some(state) => LinkMeta::Pull(state),
                None if app[&GITHUB_LINKS].is_known(&GitHubKey::pull(repo, *number)) => LinkMeta::Pending,
                None => LinkMeta::Unasked,
            }
        }
        LinkMetaKey::GitHubIssue(repo, number) => match app[&GITHUB_LINKS].issue_state(repo, *number) {
            Some(state) => LinkMeta::GitHubIssue(state),
            None if app[&GITHUB_LINKS].is_known(&GitHubKey::issue(repo, *number)) => LinkMeta::Pending,
            None => LinkMeta::Unasked,
        },
    }
}

fn request_meta(app: &mut App, scope: &Scope, key: &LinkMetaKey) -> bool {
    let (exec, work) = (app[&STORE].exec().clone(), app[&STORE].work().clone());
    let gh_key = match key {
        LinkMetaKey::Favicon(origin) => return app[&FAVICONS].request(&exec, &work, origin),
        LinkMetaKey::Pull(repo, number) => GitHubKey::pull(repo, *number),
        LinkMetaKey::GitHubIssue(repo, number) => GitHubKey::issue(repo, *number),
    };
    let Some(on) = scope.machine.panel_on() else {
        return false;
    };
    app[&GITHUB_LINKS].request(&exec, &work, on.as_deref(), gh_key)
}
