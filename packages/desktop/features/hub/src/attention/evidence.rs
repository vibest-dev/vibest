//! Opening, toggling, stepping through, right-splitting and loading evidence ("To look at": pull requests, documents
//! and pictures) for both a project's panel and the page Attention.

use rune::{Cx, El, Tx};
use rune_kit::{KitCx as _, Menu, MenuItem};
use vibest_client::preview::Content;
use vibest_client::store::{AskKey, Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::evidence::{Evidence, EvidenceKind};
use vibest_state::focus::Waiting;
use vibest_state::groups::ProjectGroup;
use vibest_state::identity::ProjectKey;
use vibest_state::panel_data::artifact_file;
use vibest_state::panel_state::{FIRST, PanelItem};
use vibest_state::panel_tabs::{IssueRef, PanelFile};
use vibest_state::pulls::github_pull;
use vibest_ui::icons;
use vibest_ui::look::for_menu;
use vibest_ui::tile::Arriving;

use super::choice::{Place, waiting_key};
use super::{ATTENTION, evidence_view, pane, quick_look};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum HubTarget {
    Evidence {
        evidence: Evidence,
        environment_id: String,
        project_id: Option<String>,
    },
    Issue(IssueRef),
}

#[derive(Default)]
pub(super) struct HubEvidence {
    pub front: Option<HubTarget>,
    pub right: Option<HubTarget>,
}

pub(super) enum MenuOf {
    EvidenceRight {
        is_page: bool,
        ask: AskKey,
        project: ProjectKey,
        project_id: Option<String>,
        evidence: Evidence,
        x: f32,
        y: f32,
    },
}

/// Resolves an evidence file path to `(machine, full_path)` using the project folder cache when it is an artifact.
pub(super) fn resolve_evidence_path(
    app: &App,
    group: &ProjectGroup,
    environment_id: &str,
    project_id: Option<&str>,
    path: &str,
    artifact: bool,
) -> Option<(Option<String>, String)> {
    let member = group
        .members
        .iter()
        .find(|m| m.place.environment_id == environment_id)
        .or_else(|| group.members.first())?;
    let on = member.place.machine.clone();
    if artifact {
        let pid = project_id.unwrap_or_else(|| member.project.id());
        let folder = app[&ATTENTION].evidence.folder(environment_id, pid)?;
        let folder = folder.as_ref().ok()?;
        let file = artifact_file(folder, path, on.as_deref(), &group.label);
        return Some((file.on, file.path));
    }
    if path.starts_with('/') {
        return Some((on, path.to_owned()));
    }
    let root = member.project.project.directory.trim_end_matches('/');
    Some((on, format!("{root}/{path}")))
}

pub(super) fn matching_panel_item(store: &Store, ev: &Evidence) -> Option<PanelItem> {
    store
        .panel()
        .layout
        .visible()
        .find_map(|item| panel_item_matches(item, ev).then(|| item.clone()))
}

fn panel_item_matches(item: &PanelItem, ev: &Evidence) -> bool {
    let Some(file) = item.file() else {
        return false;
    };
    match &ev.kind {
        EvidenceKind::Pull {
            url,
            repository,
            number,
        } => {
            file.pull.is_some()
                && (file.path == *url
                    || github_pull(&file.path)
                        .is_some_and(|p| p.number == *number && p.repository.eq_ignore_ascii_case(repository)))
        }
        EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
            file.pull.is_none()
                && file.issue.is_none()
                && (file.path == *path
                    || (*artifact && file.project.is_some() && file.path.ends_with(&format!("/{path}")))
                    || (!*artifact && file.path.ends_with(&format!("/{path}"))))
        }
    }
}

/// Opens or toggles an evidence chip above the question (in the panel's preview in a project, or in place of the list
/// on the page Attention).
pub(super) fn toggle_evidence(
    app: &mut App,
    is_page: bool,
    ask: &AskKey,
    project: &ProjectKey,
    project_id: Option<&str>,
    ev: &Evidence,
    tx: &mut Tx,
) {
    if is_page {
        let target = HubTarget::Evidence {
            evidence: ev.clone(),
            environment_id: ask.0.clone(),
            project_id: project_id.map(str::to_owned),
        };
        let slot = app[&ATTENTION].hub_evidence.entry(ask.clone()).or_default();
        if slot.right.as_ref() == Some(&target) {
            slot.right = None;
        } else if slot.front.as_ref() == Some(&target) {
            slot.front = None;
        } else {
            slot.front = Some(target);
        }
        return;
    }
    if let Some(open) = matching_panel_item(&app[&STORE], ev) {
        app[&STORE].change_panel(|panel| panel.close_evidence(&open));
        return;
    }
    open_evidence_in_project(app, ask, project, project_id, ev, false, tx);
}

fn open_evidence_right(
    app: &mut App,
    is_page: bool,
    ask: &AskKey,
    project: &ProjectKey,
    project_id: Option<&str>,
    ev: &Evidence,
    tx: &mut Tx,
) {
    if is_page {
        let target = HubTarget::Evidence {
            evidence: ev.clone(),
            environment_id: ask.0.clone(),
            project_id: project_id.map(str::to_owned),
        };
        let slot = app[&ATTENTION].hub_evidence.entry(ask.clone()).or_default();
        if slot.front.as_ref() == Some(&target) {
            slot.front = None;
        }
        slot.right = Some(target);
        return;
    }
    open_evidence_in_project(app, ask, project, project_id, ev, true, tx);
}

fn open_evidence_in_project(
    app: &mut App,
    ask: &AskKey,
    project: &ProjectKey,
    project_id: Option<&str>,
    ev: &Evidence,
    right: bool,
    tx: &mut Tx,
) {
    if app[&STORE].group().is_none_or(|g| g.key != *project) {
        app[&STORE].open(Page::Project(project.clone()));
    }
    match &ev.kind {
        EvidenceKind::Pull { url, .. } => {
            if app[&STORE].open_pull_in(url, false, right) {
                app[&ATTENTION]
                    .opened_in_panel
                    .entry(ask.clone())
                    .or_default()
                    .push(ev.clone());
            } else {
                let _ = tx.open_url(url);
            }
        }
        EvidenceKind::Document { path, artifact: true } | EvidenceKind::Picture { path, artifact: true } => {
            let pid = project_id.map(str::to_owned).or_else(|| {
                app[&STORE]
                    .group()
                    .and_then(|g| g.members.iter().find(|m| m.place.environment_id == ask.0))
                    .map(|m| m.project.id().to_owned())
            });
            if let Some(pid) = pid {
                app[&STORE].open_artifact_in(&ask.0, &pid, path, false, right);
                app[&ATTENTION]
                    .opened_in_panel
                    .entry(ask.clone())
                    .or_default()
                    .push(ev.clone());
            }
        }
        EvidenceKind::Document { path, artifact: false } | EvidenceKind::Picture { path, artifact: false } => {
            let resolved = app[&STORE]
                .group()
                .cloned()
                .and_then(|group| resolve_evidence_path(app, &group, &ask.0, project_id, path, false));
            if let Some((on, full_path)) = resolved {
                let file = PanelFile {
                    path: full_path,
                    on,
                    ..PanelFile::default()
                };
                let item = PanelItem::File(file);
                if right {
                    app[&STORE].open_item_right(item);
                } else {
                    app[&STORE].open_item(item, false);
                }
                app[&ATTENTION]
                    .opened_in_panel
                    .entry(ask.clone())
                    .or_default()
                    .push(ev.clone());
            }
        }
    }
}

/// Walks left or right through the open question's "To look at" items while one of them is open in front.
pub fn step_evidence(app: &mut App, is_page: bool, delta: isize, tx: &mut Tx) -> bool {
    let place = match is_page {
        true => Place::Page,
        false => match app[&STORE].group() {
            Some(group) => Place::Overview(group.key.clone()),
            None => return false,
        },
    };
    let (ask_key, project_key, project_id, items, current_idx) = {
        let store = &app[&STORE];
        let (_, Some(shown)) = app[&ATTENTION].listed(&place, store, false) else {
            return false;
        };
        let key = waiting_key(&shown);
        let project_key = shown.group().key.clone();
        let project_id = match &shown {
            Waiting::Item(open) => Some(open.ask.info.project_id.to_string()),
            Waiting::Agent { session, .. } => Some(session.session.project_id.to_string()),
        };
        let all = pane::evidence_of(app, &shown);
        if all.len() < 2 {
            return false;
        }
        let front_kind: Option<EvidenceKind> = if is_page {
            app[&ATTENTION]
                .hub_evidence
                .get(&key)
                .and_then(|slot| match &slot.front {
                    Some(HubTarget::Evidence { evidence, .. }) => Some(evidence.kind.clone()),
                    _ => None,
                })
        } else {
            let first = store.panel().layout.places.get(FIRST).map(|place| place.active());
            first.and_then(|active| {
                all.iter()
                    .find(|ev| panel_item_matches(active, ev))
                    .map(|ev| ev.kind.clone())
            })
        };
        let Some(front_kind) = front_kind else {
            return false;
        };
        let walkable: Vec<Evidence> = if is_page {
            let right_kind = app[&ATTENTION]
                .hub_evidence
                .get(&key)
                .and_then(|slot| match &slot.right {
                    Some(HubTarget::Evidence { evidence, .. }) => Some(evidence.kind.clone()),
                    _ => None,
                });
            all.into_iter()
                .filter(|ev| right_kind.as_ref() != Some(&ev.kind))
                .collect()
        } else {
            let other_active: Vec<&PanelItem> = store
                .panel()
                .layout
                .places
                .iter()
                .filter(|(id, _)| id.as_str() != FIRST)
                .map(|(_, place)| place.active())
                .collect();
            all.into_iter()
                .filter(|ev| !other_active.iter().any(|item| panel_item_matches(item, ev)))
                .collect()
        };
        let Some(idx) = walkable.iter().position(|ev| ev.kind == front_kind) else {
            return false;
        };
        (key, project_key, project_id, walkable, idx)
    };
    let next_idx = current_idx.checked_add_signed(delta).filter(|&i| i < items.len());
    let Some(next_idx) = next_idx else {
        return false;
    };
    let old_key = format!("ev-{}", items[current_idx].id);
    let next = &items[next_idx];
    let next_key = format!("ev-{}", next.id);
    if is_page {
        let target = HubTarget::Evidence {
            evidence: next.clone(),
            environment_id: ask_key.0.clone(),
            project_id,
        };
        app[&ATTENTION].hub_evidence.entry(ask_key).or_default().front = Some(target);
    } else {
        open_evidence_in_project(app, &ask_key, &project_key, project_id.as_deref(), next, false, tx);
    }
    if tx.focused() == Some(old_key.as_str()) {
        tx.focus(next_key, true);
    }
    true
}

/// Ensures cached folders, files and PRs are loaded for any active hover quick-look or Attention-page evidence pane.
pub(super) fn ensure_evidence_loaded(app: &mut App) {
    let mut needed: Vec<(ProjectGroup, String, Option<String>, Evidence, bool)> = vec![];
    if let Some((_, quick_look::Hovered::Evidence { waiting, evidence })) = quick_look::hovered(app) {
        let key = waiting_key(&waiting);
        let pid = match &waiting {
            Waiting::Item(open) => Some(open.ask.info.project_id.to_string()),
            Waiting::Agent { session, .. } => Some(session.session.project_id.to_string()),
        };
        needed.push((waiting.group().clone(), key.0, pid, evidence, false));
    }
    if *app[&STORE].page() == Page::Attention {
        let want_diff = app[&ATTENTION].hub_pull_tab == evidence_view::PullTab::Changes;
        let current = app[&ATTENTION].choices.get(&Place::Page).and_then(|c| c.key.clone());
        if let Some(key) = current
            && let Some(slot) = app[&ATTENTION].hub_evidence.get(&key)
        {
            let targets: Vec<HubTarget> = [slot.front.clone(), slot.right.clone()].into_iter().flatten().collect();
            let group = app[&ATTENTION]
                .listed(&Place::Page, &app[&STORE], false)
                .1
                .map(|w| w.group().clone());
            if let Some(group) = group {
                for target in targets {
                    if let HubTarget::Evidence {
                        evidence,
                        environment_id,
                        project_id,
                    } = target
                    {
                        needed.push((group.clone(), environment_id, project_id, evidence, want_diff));
                    }
                }
            }
        }
    }
    if needed.is_empty() {
        return;
    }
    let mut files_to_decode: Vec<(Option<String>, String, std::sync::Arc<[u8]>)> = vec![];
    let mut page = std::mem::take(&mut app[&ATTENTION]);
    {
        let store = &app[&STORE];
        for (group, env_id, pid, ev, want_diff) in needed {
            match &ev.kind {
                EvidenceKind::Pull { repository, number, .. } => {
                    if want_diff {
                        page.evidence.ensure_diff(store, &group, repository, *number);
                    } else {
                        page.evidence.ensure_pull(store, &group, repository, *number);
                    }
                }
                EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
                    let member = group
                        .members
                        .iter()
                        .find(|m| m.place.environment_id == env_id)
                        .or_else(|| group.members.first());
                    let Some(member) = member else { continue };
                    let on = member.place.machine.clone();
                    let full_path = if *artifact {
                        let project_id = pid.as_deref().unwrap_or_else(|| member.project.id());
                        page.evidence.ensure_folder(store, &env_id, project_id);
                        let Some(Ok(folder)) = page.evidence.folder(&env_id, project_id) else {
                            continue;
                        };
                        artifact_file(folder, path, on.as_deref(), &group.label).path
                    } else if path.starts_with('/') {
                        path.clone()
                    } else {
                        format!("{}/{path}", member.project.project.directory.trim_end_matches('/'))
                    };
                    page.evidence.ensure_file(store, on.as_deref(), &full_path);
                    if let Some(Content::Image(bytes)) = page.evidence.file(on.as_deref(), &full_path) {
                        let key = (on.clone(), full_path.clone());
                        let needs_decode = page.decoded.get(&key).is_none_or(|a| !a.is_of(bytes));
                        if needs_decode {
                            files_to_decode.push((on, full_path, bytes.clone()));
                        }
                    }
                }
            }
        }
    }
    app[&ATTENTION] = page;
    for (on, path, bytes) in files_to_decode {
        if app[&ATTENTION].decoded.len() >= 32 {
            app[&ATTENTION].decoded.clear();
        }
        let arriving = Arriving::new(app, bytes);
        app[&ATTENTION].decoded.insert((on, path), arriving);
    }
}

/// Context menu for right-clicking a "To look at" chip ("Open to the right").
pub(crate) fn menus(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let attention = &app[&ATTENTION];
    let Some(MenuOf::EvidenceRight {
        is_page,
        ask,
        project,
        project_id,
        evidence,
        x,
        y,
    }) = attention.menu_of.as_ref().filter(|_| attention.menu.is_open())
    else {
        return;
    };
    let k = cx.kit();
    let (is_page, ask, project, project_id, evidence) = (
        *is_page,
        ask.clone(),
        project.clone(),
        project_id.clone(),
        evidence.clone(),
    );
    Menu::new("attention-evidence-menu")
        .at(*x, *y)
        .item(
            MenuItem::new("Open to the right")
                .key("attention-open-right")
                .icon(&icons::SPLIT_RIGHT)
                .on_select_tx(move |app: &mut App, tx: &mut Tx| {
                    open_evidence_right(app, is_page, &ask, &project, project_id.as_deref(), &evidence, tx);
                }),
        )
        .open_state(&attention.menu, |app: &mut App| &mut app[&ATTENTION].menu)
        .build_overlay(&for_menu(&k), over);
}
