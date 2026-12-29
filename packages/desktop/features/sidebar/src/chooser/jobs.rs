//! Background fetch, add, and clone jobs polled by the "Add project" folder chooser.

use rune::Tx;
use vibest_api::types::{ProjectAddInput, ProjectCloneInput};
use vibest_api::{CloneStep, DirectoryPage, Error, Older, ProjectSuggestion, Target};
use vibest_client::store::STORE;
use vibest_client::work::{Job, Patience, StreamJob};
use vibest_kernel::App;
use vibest_state::folder_chooser::{DirState, InputKind, SuggestionsState, clone_error_line, normalize_path, row_path};

use super::{CHOOSER, HostProjects, LIST, begin_host, current_hosts, finish_added, host_projects, row_el_key};

pub(super) struct DirJob {
    pub(super) host_id: String,
    pub(super) dir: String,
    pub(super) patience: Patience,
    pub(super) job: Job<Result<DirectoryPage, Error>>,
}

enum CloneMessage {
    Progress(String),
    Done(String),
    Failed(String),
}

pub(crate) struct Cloning {
    pub(crate) host_id: String,
    pub(crate) url: String,
    pub(crate) target_dir: Option<String>,
    pub(crate) progress: String,
    stream: StreamJob<CloneMessage>,
}

pub(super) type SuggestJob = (String, Job<Result<Vec<ProjectSuggestion>, Error>>);

pub(super) fn start_home(app: &mut App, host_id: &str) {
    let already = app[&CHOOSER]
        .as_ref()
        .is_some_and(|c| c.home_jobs.iter().any(|(id, _)| id == host_id));
    if already {
        return;
    }
    let store = &app[&STORE];
    let client = store.client().clone();
    let target = Target::environment(host_id);
    let job = store
        .work()
        .start(async move { client.fs_directory(&target, None).await });
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.home_jobs.push((host_id.into(), job));
    }
}

pub(super) fn start_suggestions(app: &mut App, host_id: &str) {
    let already = app[&CHOOSER]
        .as_ref()
        .is_some_and(|c| c.suggest_jobs.iter().any(|(id, _)| id == host_id));
    if already {
        return;
    }
    let store = &app[&STORE];
    let client = store.client().clone();
    let target = Target::environment(host_id);
    let job = store
        .work()
        .start(async move { client.project_suggestion(&target).await });
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.suggest_jobs.push((host_id.into(), job));
    }
}

pub(super) fn start_dirs(app: &mut App, host_id: &str, dirs: Vec<String>) {
    let store = &app[&STORE];
    let work = store.work().clone();
    let client = store.client().clone();
    for dir in dirs {
        let norm = normalize_path(&dir);
        let already = app[&CHOOSER]
            .as_ref()
            .is_some_and(|c| c.dir_jobs.iter().any(|j| j.host_id == host_id && j.dir == norm));
        if already {
            continue;
        }
        let target = Target::environment(host_id);
        let client = client.clone();
        let req_dir = norm.clone();
        let job = work.start(async move { client.fs_directory(&target, Some(&req_dir)).await });
        let patience = Patience::new(&work);
        if let Some(chooser) = app[&CHOOSER].as_mut() {
            chooser.dir_jobs.push(DirJob {
                host_id: host_id.into(),
                dir: norm,
                patience,
                job,
            });
        }
    }
}

pub fn tick(app: &mut App, _now: f64, tx: &mut Tx) -> bool {
    let Some(chooser) = app[&CHOOSER].as_ref() else {
        return false;
    };
    let needs_host = chooser.state.host_id.is_empty() && chooser.story.is_none();
    let home_ready = chooser.home_jobs.iter().any(|(_, j)| j.is_ready());
    let suggest_ready = chooser.suggest_jobs.iter().any(|(_, j)| j.is_ready());
    let dir_ready = chooser
        .dir_jobs
        .iter()
        .any(|j| j.job.is_ready() || j.patience.has_news());
    let add_ready = chooser.adding.as_ref().is_some_and(|(_, j)| j.is_ready());
    let clone_ready = chooser.cloning.as_ref().is_some_and(|c| c.stream.has_news());

    if !needs_host && !home_ready && !suggest_ready && !dir_ready && !add_ready && !clone_ready {
        return false;
    }

    let mut changed = false;

    if needs_host {
        let hosts = current_hosts(app, None);
        if let Some(host) = hosts
            .iter()
            .find(|h| h.is_local && h.offline.is_none())
            .or_else(|| hosts.iter().find(|h| h.offline.is_none()))
            .cloned()
        {
            begin_host(app, &host);
            return true;
        }
    }

    if home_ready {
        let mut ready_homes = vec![];
        if let Some(chooser) = app[&CHOOSER].as_mut() {
            let mut idx = 0;
            while idx < chooser.home_jobs.len() {
                if chooser.home_jobs[idx].1.is_ready() {
                    let (host_id, mut job) = chooser.home_jobs.remove(idx);
                    if let Some(res) = job.take() {
                        ready_homes.push((host_id, res));
                    }
                } else {
                    idx += 1;
                }
            }
        }
        for (host_id, result) in ready_homes {
            changed = true;
            let hp = host_projects(app, &host_id, app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()));
            if let Err(ref error) = result
                && let Some(older) = error.unknown_to()
            {
                mark_browse_unsupported(app, &host_id, older, &hp);
                continue;
            }
            let (fetch, mark_scroll) = {
                let Some(chooser) = app[&CHOOSER].as_mut() else {
                    return true;
                };
                match result {
                    Ok(page) => {
                        if chooser.state.host_id == host_id {
                            chooser.home_error = None;
                        }
                        let text = chooser.field.text.clone();
                        let fetch =
                            chooser
                                .state
                                .on_home_loaded(&host_id, page, hp.last_dir.as_deref(), &hp.dirs, &text);
                        let mark = (chooser.state.host_id == host_id && chooser.state.kind(&text) == InputKind::Dir)
                            .then(|| chooser.state.mark.clone())
                            .flatten();
                        (fetch, mark)
                    }
                    Err(error) => {
                        if chooser.state.host_id == host_id {
                            chooser.home_error = Some(error.message());
                        }
                        (vec![], None)
                    }
                }
            };
            if !fetch.is_empty() {
                start_dirs(app, &host_id, fetch);
            }
            if let Some(key) = mark_scroll {
                tx.scroll_into_view_in(LIST, row_el_key(&key));
            }
        }
    }

    if suggest_ready {
        let mut ready_suggests = vec![];
        if let Some(chooser) = app[&CHOOSER].as_mut() {
            let mut idx = 0;
            while idx < chooser.suggest_jobs.len() {
                if chooser.suggest_jobs[idx].1.is_ready() {
                    let (host_id, mut job) = chooser.suggest_jobs.remove(idx);
                    if let Some(res) = job.take() {
                        ready_suggests.push((host_id, res));
                    }
                } else {
                    idx += 1;
                }
            }
        }
        for (host_id, result) in ready_suggests {
            changed = true;
            if let Some(chooser) = app[&CHOOSER].as_mut() {
                let state = match result {
                    Ok(items) => SuggestionsState::Loaded(items.into_iter().map(|s| s.directory).collect()),
                    Err(_) => SuggestionsState::Unsupported,
                };
                chooser.state.on_suggestions(&host_id, state);
            }
        }
    }

    if dir_ready {
        let mut ready_dirs = vec![];
        if let Some(chooser) = app[&CHOOSER].as_mut() {
            let mut idx = 0;
            while idx < chooser.dir_jobs.len() {
                if chooser.dir_jobs[idx].job.is_ready() {
                    let mut item = chooser.dir_jobs.remove(idx);
                    if let Some(res) = item.job.take() {
                        ready_dirs.push((item.host_id, item.dir, res));
                    }
                } else {
                    if chooser.dir_jobs[idx].patience.has_news() {
                        chooser.dir_jobs[idx].patience.poll();
                        let h = chooser.dir_jobs[idx].host_id.clone();
                        let d = chooser.dir_jobs[idx].dir.clone();
                        changed |= chooser.state.mark_loading_slow(&h, &d);
                    }
                    idx += 1;
                }
            }
        }
        for (host_id, dir, result) in ready_dirs {
            changed = true;
            let hp = host_projects(app, &host_id, app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()));
            if let Err(ref error) = result
                && let Some(older) = error.unknown_to()
            {
                mark_browse_unsupported(app, &host_id, older, &hp);
                continue;
            }
            let (fetch, mark_scroll, note_scroll) = {
                let Some(chooser) = app[&CHOOSER].as_mut() else {
                    return true;
                };
                let state = match result {
                    Ok(page) => DirState::Loaded(page.data),
                    Err(error) => classify_dir_error(error),
                };
                let has_note = matches!(state, DirState::Unreadable | DirState::NotFound | DirState::Failed(_))
                    || matches!(&state, DirState::Loaded(items) if items.is_empty());
                let text = chooser.field.text.clone();
                let before_mark = chooser.state.mark.clone();
                let fetch = chooser.state.on_dir_loaded(&host_id, &dir, state, &hp.dirs, &text);
                let scroll = (chooser.state.host_id == host_id && chooser.state.mark != before_mark)
                    .then(|| chooser.state.mark.clone())
                    .flatten();
                let note = (chooser.state.host_id == host_id && has_note)
                    .then(|| {
                        let norm = normalize_path(&dir);
                        chooser
                            .state
                            .mark
                            .as_deref()
                            .filter(|k| normalize_path(row_path(k)) == norm)
                            .map(|k| format!("chooser-note-n:{k}"))
                    })
                    .flatten();
                (fetch, scroll, note)
            };
            if !fetch.is_empty() {
                start_dirs(app, &host_id, fetch);
            }
            if let Some(key) = mark_scroll {
                tx.scroll_into_view_in(LIST, row_el_key(&key));
            }
            if let Some(note_key) = note_scroll {
                tx.scroll_into_view_in(LIST, note_key);
            }
        }
    }

    if add_ready {
        changed = true;
        let finished = app[&CHOOSER]
            .as_mut()
            .and_then(|c| c.adding.take())
            .and_then(|(host_id, mut job)| Some((host_id, job.take()?)));
        if let Some((host_id, result)) = finished {
            match result {
                Ok(project_id) => finish_added(app, host_id, project_id),
                Err(why) => {
                    if let Some(chooser) = app[&CHOOSER].as_mut() {
                        chooser.state.say = Some(why);
                    }
                }
            }
        }
    }

    if clone_ready {
        changed = true;
        let (host_id, url, messages) = {
            let Some(chooser) = app[&CHOOSER].as_mut() else {
                return true;
            };
            let Some(cloning) = chooser.cloning.as_mut() else {
                return true;
            };
            (cloning.host_id.clone(), cloning.url.clone(), cloning.stream.drain())
        };
        for message in messages {
            match message {
                CloneMessage::Progress(line) => {
                    if let Some(cloning) = app[&CHOOSER].as_mut().and_then(|c| c.cloning.as_mut()) {
                        cloning.progress = line;
                    }
                }
                CloneMessage::Done(project_id) => {
                    finish_added(app, host_id, project_id);
                    return true;
                }
                CloneMessage::Failed(raw) => {
                    if let Some(chooser) = app[&CHOOSER].as_mut() {
                        chooser.cloning = None;
                        chooser.clone_error = Some(clone_error_line(&raw, &url));
                    }
                    break;
                }
            }
        }
    }

    changed
}

fn mark_browse_unsupported(app: &mut App, host_id: &str, older: Older, hp: &HostProjects) {
    let is_local = app[&STORE].snapshot().state.local_environment_id.as_deref() == Some(host_id);
    let local_home = is_local
        .then(|| app[&STORE].cores().home())
        .flatten()
        .and_then(|p| p.to_str().map(String::from));
    let Some(chooser) = app[&CHOOSER].as_mut() else {
        return;
    };
    if chooser.state.host_id == host_id {
        chooser.home_error = None;
    }
    chooser
        .state
        .on_browse_unsupported(host_id, older, local_home.as_deref());
    if chooser.state.host_id == host_id {
        let text = chooser.field.text.clone();
        chooser.state.on_text_changed(&text, &hp.dirs, &hp.parents);
    }
}

fn classify_dir_error(error: Error) -> DirState {
    if error.unknown_to().is_some() {
        return DirState::Failed(error.message());
    }
    match &error {
        Error::Api { tag, .. } if tag == "DirectoryUnreadable" => DirState::Unreadable,
        Error::Api { tag, .. } if tag == "DirectoryNotFound" => DirState::NotFound,
        Error::Api { status: 403, .. } => DirState::Unreadable,
        Error::Api { status: 404, .. } => DirState::NotFound,
        _ => DirState::Failed(error.message()),
    }
}

pub(super) fn start_project_add(app: &mut App, host_id: String, directory: String) {
    let store = &app[&STORE];
    let client = store.client().clone();
    let target = Target::environment(&host_id);
    let input = ProjectAddInput { directory };
    let job = store.work().start(async move {
        client
            .project_add(&target, &input)
            .await
            .map(|project| project.project_id.to_string())
            .map_err(|error| error.message())
    });
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.adding = Some((host_id, job));
    }
}

pub(super) fn start_project_clone(app: &mut App, host_id: String, url: String, directory: Option<String>) {
    let store = &app[&STORE];
    let client = store.client().clone();
    let target = Target::environment(&host_id);
    let input = ProjectCloneInput {
        url: url.clone(),
        directory: directory.clone(),
    };
    let stream = store.work().stream(move |send| async move {
        let mut clones = match client.project_clone(&target, &input).await {
            Ok(clones) => clones,
            Err(error) => {
                send.send(CloneMessage::Failed(error.message()));
                return;
            }
        };
        let mut finished = false;
        while let Some(step) = clones.next().await {
            match step {
                Ok(CloneStep::Progress { progress }) => {
                    send.send(CloneMessage::Progress(progress));
                }
                Ok(CloneStep::Cloned { project_id, .. }) => {
                    finished = true;
                    send.send(CloneMessage::Done(project_id));
                    break;
                }
                Err(Error::Stream(message)) => {
                    finished = true;
                    send.send(CloneMessage::Failed(message));
                    break;
                }
                Err(error) => {
                    finished = true;
                    send.send(CloneMessage::Failed(error.message()));
                    break;
                }
            }
        }
        if !finished {
            send.send(CloneMessage::Failed("Clone ended unexpectedly.".into()));
        }
    });
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.clone_error = None;
        chooser.cloning = Some(Cloning {
            host_id,
            url,
            target_dir: directory,
            progress: "Starting git clone…".into(),
            stream,
        });
    }
}
