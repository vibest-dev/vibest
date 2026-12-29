//! Opening, toggling, stepping through, right-splitting, loading and rendering evidence ("To look at": pull requests,
//! documents and pictures) for both a project's panel and the page Attention.

use rune::{Cx, El, Tx};
use rune_kit::{KitCx as _, Menu, MenuItem};
use vibest_client::preview::Content;
use vibest_client::store::{Page, PullOpen, STORE};
use vibest_kernel::App;
use vibest_state::evidence::{Evidence, EvidenceKind};
use vibest_state::focus::Waiting;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::identity::ProjectKey;
use vibest_state::model::out_of_core;
use vibest_state::panel_data::artifact_file;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{IssueRef, PanelFile};
use vibest_ui::look::for_menu;
use vibest_ui::tile::Arriving;
use vibest_ui::{icons, messages};

use super::choice::{EvidenceKey, Place, evidence_key, waiting_key};
use super::hub_slots::{HubTarget, sync_hub_viewers};
use super::{ATTENTION, pane, quick_look};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum OpenedChip {
    Evidence(EvidenceKind),
    Issue(IssueRef),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct PanelOpened {
    pub chip: OpenedChip,
    pub item: PanelItem,
    /// Whether the question itself opened this preview or split tab; user-kept tabs are never replaced or closed.
    pub owned: bool,
}

#[derive(Default)]
pub(super) struct PanelSlots {
    pub front: Option<PanelOpened>,
    pub right: Option<PanelOpened>,
}

#[derive(Clone)]
pub(super) struct PendingPanelOpen {
    pub owner: EvidenceKey,
    pub project: ProjectKey,
    pub environment_id: String,
    pub project_id: String,
    pub evidence: Evidence,
    pub right: bool,
}

pub(super) enum MenuOf {
    EvidenceRight {
        is_page: bool,
        owner: EvidenceKey,
        project: ProjectKey,
        project_id: String,
        evidence: Evidence,
        x: f32,
        y: f32,
    },
}

pub(super) enum ResolvedFile {
    Loading,
    Ready(PanelFile),
    Unavailable(String),
}

pub(super) fn exact_member<'a>(
    group: &'a ProjectGroup,
    environment_id: &str,
    project_id: &str,
) -> Option<&'a ProjectMember> {
    group
        .members
        .iter()
        .find(|m| m.place.environment_id == environment_id && m.project.id() == project_id)
}

pub(super) fn waiting_project_id<'a>(waiting: &'a Waiting<'_, '_>) -> &'a str {
    match waiting {
        Waiting::Item(open) => open.ask.info.project_id.as_str(),
        Waiting::Agent { session, .. } => session.session.project_id.as_str(),
    }
}

/// Resolves an evidence file path to an exact `PanelFile` using the exact `(environment_id, project_id)` member and
/// the `out_of_core` guard so a remote unmapped machine never reads from this computer.
pub(super) fn resolve_evidence_file(
    app: &App,
    group: &ProjectGroup,
    environment_id: &str,
    project_id: &str,
    path: &str,
    artifact: bool,
) -> ResolvedFile {
    let store = &app[&STORE];
    let Some(member) = exact_member(group, environment_id, project_id) else {
        return ResolvedFile::Unavailable("This project folder is not available.".into());
    };
    if let Some(why) = out_of_core(&store.snapshot().state, &member.place) {
        return ResolvedFile::Unavailable(why);
    }
    let on = member.place.machine.clone();
    if artifact {
        return match app[&ATTENTION].evidence.folder(environment_id, project_id) {
            None => ResolvedFile::Loading,
            Some(Err(why)) => ResolvedFile::Unavailable(why.clone()),
            Some(Ok(folder)) => ResolvedFile::Ready(artifact_file(folder, path, on.as_deref(), &group.label)),
        };
    }
    let full = if path.starts_with('/') {
        path.to_owned()
    } else {
        format!("{}/{path}", member.project.project.directory.trim_end_matches('/'))
    };
    ResolvedFile::Ready(PanelFile {
        path: full,
        on,
        ..PanelFile::default()
    })
}

/// Opens or toggles an evidence chip above the question (in the panel's preview in a project, or in place of the list
/// on the page Attention).
pub(super) fn toggle_evidence(
    app: &mut App,
    is_page: bool,
    owner: &EvidenceKey,
    project: &ProjectKey,
    project_id: &str,
    ev: &Evidence,
    tx: &mut Tx,
) {
    if is_page {
        note_choice_evidence(app, &Place::Page, owner);
        let target = HubTarget::Evidence {
            evidence: ev.clone(),
            environment_id: owner.0.clone(),
            project_id: project_id.to_owned(),
        };
        let opening = {
            let slot = app[&ATTENTION].hub_evidence.entry(owner.clone()).or_default();
            if slot.right.as_ref() == Some(&target) {
                slot.right = None;
                false
            } else if slot.front.as_ref() == Some(&target) {
                slot.front = None;
                false
            } else {
                slot.front = Some(target);
                true
            }
        };
        if opening
            && matches!(
                ev.kind,
                EvidenceKind::Document { artifact: true, .. } | EvidenceKind::Picture { artifact: true, .. }
            )
        {
            retry_folder(app, &owner.0, project_id);
        }
        sync_hub_viewers(app);
        return;
    }
    let chip = OpenedChip::Evidence(ev.kind.clone());
    if close_matching_panel_chip(app, owner, &chip) {
        return;
    }
    open_evidence_in_project(app, owner, project, project_id, ev, false, tx);
}

/// Opens or toggles an issue link from a question in a project's panel, tracking its exact `PanelFile`.
pub(super) fn toggle_issue_in_project(app: &mut App, owner: &EvidenceKey, project: &ProjectKey, at: &IssueRef) {
    let chip = OpenedChip::Issue(at.clone());
    if close_matching_panel_chip(app, owner, &chip) {
        return;
    }
    if app[&STORE].group().is_none_or(|group| group.key != *project) {
        app[&STORE].open(Page::Project(project.clone()));
    }
    let page = PanelFile {
        path: at.issue_id.clone(),
        issue: Some(at.clone().into()),
        ..PanelFile::default()
    };
    note_choice_evidence(app, &Place::Overview(project.clone()), owner);
    let mut attention = std::mem::take(&mut app[&ATTENTION]);
    open_panel_item_for(
        &mut attention,
        &mut app[&STORE],
        owner,
        chip,
        PanelItem::File(page),
        false,
    );
    app[&ATTENTION] = attention;
}

fn note_choice_evidence(app: &mut App, place: &Place, owner: &EvidenceKey) {
    if let Some(choice) = app[&ATTENTION].choices.get_mut(place)
        && choice.evidence_key.is_none()
        && choice.key.as_ref().is_some_and(|k| k.0 == owner.0 && k.1 == owner.1)
    {
        choice.evidence_key = Some(owner.clone());
    }
}

fn already_owned_in(attention: &super::Attention, owner: &EvidenceKey, item: &PanelItem) -> bool {
    attention.panel_opened.get(owner).is_some_and(|slot| {
        [slot.front.as_ref(), slot.right.as_ref()]
            .into_iter()
            .flatten()
            .any(|opened| opened.owned && opened.item.same(item))
    })
}

pub(super) fn owned_right_item(attention: &super::Attention, owner: &EvidenceKey) -> Option<PanelItem> {
    attention
        .panel_opened
        .get(owner)
        .and_then(|slot| slot.right.as_ref())
        .filter(|opened| opened.owned)
        .map(|opened| opened.item.clone())
}

fn close_replaced_front_in(
    attention: &super::Attention,
    store: &mut vibest_client::store::Store,
    owner: &EvidenceKey,
    next: &PanelItem,
) {
    let next_bucket = next.file().and_then(PanelFile::list_tab);
    let old = attention
        .panel_opened
        .get(owner)
        .and_then(|slot| slot.front.as_ref())
        .filter(|opened| {
            opened.owned && !opened.item.same(next) && opened.item.file().and_then(PanelFile::list_tab) != next_bucket
        })
        .map(|opened| opened.item.clone());
    if let Some(old) = old {
        store.change_panel(|panel| panel.close_evidence(&old));
    }
}

fn close_matching_panel_chip(app: &mut App, owner: &EvidenceKey, chip: &OpenedChip) -> bool {
    let visible = |app: &App, item: &PanelItem| app[&STORE].panel().shows_item(item);
    let matching = |slot: Option<&PanelOpened>| {
        slot.filter(|opened| opened.chip == *chip && visible(app, &opened.item))
            .map(|opened| (opened.item.clone(), opened.owned))
    };
    let (in_right, found) = match app[&ATTENTION].panel_opened.get(owner) {
        Some(slot) => match matching(slot.right.as_ref()) {
            Some(found) => (true, Some(found)),
            None => (false, matching(slot.front.as_ref())),
        },
        None => (false, None),
    };
    let Some((item, owned)) = found else {
        return false;
    };
    if owned {
        app[&STORE].change_panel(|panel| panel.close_evidence(&item));
    }
    if let Some(slot) = app[&ATTENTION].panel_opened.get_mut(owner) {
        if in_right {
            slot.right = None;
        } else {
            slot.front = None;
        }
    }
    true
}

fn open_evidence_right(
    app: &mut App,
    is_page: bool,
    owner: &EvidenceKey,
    project: &ProjectKey,
    project_id: &str,
    ev: &Evidence,
    tx: &mut Tx,
) {
    if is_page {
        note_choice_evidence(app, &Place::Page, owner);
        let target = HubTarget::Evidence {
            evidence: ev.clone(),
            environment_id: owner.0.clone(),
            project_id: project_id.to_owned(),
        };
        {
            let slot = app[&ATTENTION].hub_evidence.entry(owner.clone()).or_default();
            if slot.front.as_ref() == Some(&target) {
                slot.front = None;
            }
            slot.right = Some(target);
        }
        if matches!(
            ev.kind,
            EvidenceKind::Document { artifact: true, .. } | EvidenceKind::Picture { artifact: true, .. }
        ) {
            retry_folder(app, &owner.0, project_id);
        }
        sync_hub_viewers(app);
        return;
    }
    open_evidence_in_project(app, owner, project, project_id, ev, true, tx);
}

fn retry_folder(app: &mut App, environment_id: &str, project_id: &str) {
    let mut cache = std::mem::take(&mut app[&ATTENTION].evidence);
    cache.ensure_folder(&app[&STORE], environment_id, project_id, true);
    app[&ATTENTION].evidence = cache;
}

fn record_panel_slot(
    attention: &mut super::Attention,
    owner: &EvidenceKey,
    chip: OpenedChip,
    item: PanelItem,
    right: bool,
    owned: bool,
) -> Option<PanelItem> {
    let orphaned_right = right
        .then(|| owned_right_item(attention, owner).filter(|old| !old.same(&item)))
        .flatten();
    let slot = attention.panel_opened.entry(owner.clone()).or_default();
    let opened = PanelOpened { chip, item, owned };
    if right {
        if slot.front.as_ref().is_some_and(|f| f.item.same(&opened.item)) {
            slot.front = None;
        }
        slot.right = Some(opened);
    } else {
        if slot.right.as_ref().is_some_and(|r| r.item.same(&opened.item)) {
            slot.right = None;
        }
        slot.front = Some(opened);
    }
    orphaned_right
}

pub(super) fn open_panel_item_for(
    attention: &mut super::Attention,
    store: &mut vibest_client::store::Store,
    owner: &EvidenceKey,
    chip: OpenedChip,
    item: PanelItem,
    right: bool,
) {
    let owned = already_owned_in(attention, owner, &item) || !store.panel().is_kept_tab(&item);
    let replacing = right.then(|| owned_right_item(attention, owner)).flatten();
    if right {
        store.open_item_right(item.clone(), replacing.as_ref());
    } else {
        close_replaced_front_in(attention, store, owner, &item);
        store.open_item(item.clone(), false);
    }
    if let Some(old) = record_panel_slot(attention, owner, chip, item, right, owned) {
        store.change_panel(|panel| panel.close_evidence(&old));
    }
}

fn open_evidence_in_project(
    app: &mut App,
    owner: &EvidenceKey,
    project: &ProjectKey,
    project_id: &str,
    ev: &Evidence,
    right: bool,
    tx: &mut Tx,
) {
    if app[&STORE].group().is_none_or(|g| g.key != *project) {
        app[&STORE].open(Page::Project(project.clone()));
    }
    let replacing = right.then(|| owned_right_item(&app[&ATTENTION], owner)).flatten();
    let chip = OpenedChip::Evidence(ev.kind.clone());
    match &ev.kind {
        EvidenceKind::Pull { url, .. } => {
            if !right {
                let probe = PanelItem::File(PanelFile {
                    path: url.clone(),
                    pull: Some(Box::new(vibest_state::panel_tabs::FilePull::new(
                        0,
                        vibest_state::pulls::PullState::Open,
                    ))),
                    ..PanelFile::default()
                });
                let attention = std::mem::take(&mut app[&ATTENTION]);
                close_replaced_front_in(&attention, &mut app[&STORE], owner, &probe);
                app[&ATTENTION] = attention;
            }
            match app[&STORE].open_pull_for(&owner.0, project_id, url, false, right, replacing.as_ref()) {
                PullOpen::Opened { file, was_kept } => {
                    let item = PanelItem::File(file);
                    let owned = already_owned_in(&app[&ATTENTION], owner, &item) || !was_kept;
                    note_choice_evidence(app, &Place::Overview(project.clone()), owner);
                    if let Some(old) = record_panel_slot(&mut app[&ATTENTION], owner, chip, item, right, owned) {
                        app[&STORE].change_panel(|panel| panel.close_evidence(&old));
                    }
                }
                PullOpen::NoRemote => drop(tx.open_url(url)),
                PullOpen::Failed => {}
            }
        }
        EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
            let Some(group) = app[&STORE].group().cloned() else {
                return;
            };
            match resolve_evidence_file(app, &group, &owner.0, project_id, path, *artifact) {
                ResolvedFile::Ready(file) => {
                    note_choice_evidence(app, &Place::Overview(project.clone()), owner);
                    let mut attention = std::mem::take(&mut app[&ATTENTION]);
                    open_panel_item_for(
                        &mut attention,
                        &mut app[&STORE],
                        owner,
                        chip,
                        PanelItem::File(file),
                        right,
                    );
                    app[&ATTENTION] = attention;
                }
                ResolvedFile::Loading => {
                    retry_folder(app, &owner.0, project_id);
                    app[&ATTENTION].pending_panel_open = Some(PendingPanelOpen {
                        owner: owner.clone(),
                        project: project.clone(),
                        environment_id: owner.0.clone(),
                        project_id: project_id.to_owned(),
                        evidence: ev.clone(),
                        right,
                    });
                }
                ResolvedFile::Unavailable(why) => {
                    if *artifact
                        && matches!(app[&ATTENTION].evidence.folder(&owner.0, project_id), Some(Err(_)))
                        && exact_member(&group, &owner.0, project_id)
                            .is_some_and(|m| out_of_core(&app[&STORE].snapshot().state, &m.place).is_none())
                    {
                        retry_folder(app, &owner.0, project_id);
                        app[&ATTENTION].pending_panel_open = Some(PendingPanelOpen {
                            owner: owner.clone(),
                            project: project.clone(),
                            environment_id: owner.0.clone(),
                            project_id: project_id.to_owned(),
                            evidence: ev.clone(),
                            right,
                        });
                    } else {
                        messages::failed(app, format!("Couldn't open {path}"), why, tx);
                    }
                }
            }
        }
    }
}

/// Closes whatever previews `owner` itself opened in `project`'s panel when leaving, answering, or putting away.
pub(super) fn close_panel_opened_in(
    attention: &mut super::Attention,
    store: &mut vibest_client::store::Store,
    project: &ProjectKey,
    owner: &EvidenceKey,
) {
    if attention
        .pending_panel_open
        .as_ref()
        .is_some_and(|pending| pending.owner == *owner)
    {
        attention.pending_panel_open = None;
    }
    let Some(slot) = attention.panel_opened.remove(owner) else {
        return;
    };
    let items: Vec<PanelItem> = [slot.right, slot.front]
        .into_iter()
        .flatten()
        .filter(|opened| opened.owned)
        .map(|opened| opened.item)
        .collect();
    if items.is_empty() {
        return;
    }
    store.update_panel(project, |panel| {
        for item in &items {
            panel.close_evidence(item);
        }
    });
}

pub(super) fn close_panel_opened(app: &mut App, project: &ProjectKey, owner: &EvidenceKey) {
    let mut attention = std::mem::take(&mut app[&ATTENTION]);
    close_panel_opened_in(&mut attention, &mut app[&STORE], project, owner);
    app[&ATTENTION] = attention;
}

pub(super) fn drain_panel_closes(app: &mut App) {
    let closes = std::mem::take(&mut app[&ATTENTION].close_in_panel);
    for (project, owner) in closes {
        close_panel_opened(app, &project, &owner);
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
    let (owner, project_key, project_id, items, current_idx) = {
        let store = &app[&STORE];
        let (_, Some(shown)) = app[&ATTENTION].listed(&place, store, false) else {
            return false;
        };
        let owner = evidence_key(store, &shown);
        let project_key = shown.group().key.clone();
        let project_id = waiting_project_id(&shown).to_owned();
        let all = pane::evidence_of(app, &shown);
        if all.len() < 2 {
            return false;
        }
        let front_kind: Option<EvidenceKind> = if is_page {
            app[&ATTENTION]
                .hub_evidence
                .get(&owner)
                .and_then(|slot| match &slot.front {
                    Some(HubTarget::Evidence { evidence, .. }) => Some(evidence.kind.clone()),
                    _ => None,
                })
        } else {
            app[&ATTENTION]
                .panel_opened
                .get(&owner)
                .and_then(|slot| slot.front.as_ref())
                .filter(|opened| store.panel().is_front_item(&opened.item))
                .and_then(|opened| match &opened.chip {
                    OpenedChip::Evidence(kind) => Some(kind.clone()),
                    OpenedChip::Issue(_) => None,
                })
        };
        let Some(front_kind) = front_kind else {
            return false;
        };
        let right_kind: Option<EvidenceKind> = if is_page {
            app[&ATTENTION]
                .hub_evidence
                .get(&owner)
                .and_then(|slot| match &slot.right {
                    Some(HubTarget::Evidence { evidence, .. }) => Some(evidence.kind.clone()),
                    _ => None,
                })
        } else {
            app[&ATTENTION]
                .panel_opened
                .get(&owner)
                .and_then(|slot| slot.right.as_ref())
                .filter(|opened| store.panel().shows_item(&opened.item))
                .and_then(|opened| match &opened.chip {
                    OpenedChip::Evidence(kind) => Some(kind.clone()),
                    OpenedChip::Issue(_) => None,
                })
        };
        let walkable: Vec<Evidence> = all
            .into_iter()
            .filter(|ev| right_kind.as_ref() != Some(&ev.kind))
            .collect();
        let Some(idx) = walkable.iter().position(|ev| ev.kind == front_kind) else {
            return false;
        };
        (owner, project_key, project_id, walkable, idx)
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
            environment_id: owner.0.clone(),
            project_id,
        };
        app[&ATTENTION].hub_evidence.entry(owner).or_default().front = Some(target);
        sync_hub_viewers(app);
    } else {
        open_evidence_in_project(app, &owner, &project_key, &project_id, next, false, tx);
    }
    if tx.focused() == Some(old_key.as_str()) {
        tx.focus(next_key, true);
    }
    true
}

/// Polls pending artifact opens, loads hover quick-look evidence on demand, and keeps Attention's standalone viewers
/// synchronized.
pub(super) fn ensure_evidence_loaded(app: &mut App, tx: &mut Tx) -> bool {
    let mut changed = resolve_pending_panel_open(app, tx);
    changed |= load_hovered_evidence(app);
    changed |= sync_hub_viewers(app);
    changed
}

fn resolve_pending_panel_open(app: &mut App, tx: &mut Tx) -> bool {
    let Some(pending) = app[&ATTENTION].pending_panel_open.clone() else {
        return false;
    };
    if app[&ATTENTION].current_evidence() != Some(&pending.owner)
        || app[&STORE].group().is_none_or(|group| group.key != pending.project)
    {
        app[&ATTENTION].pending_panel_open = None;
        return false;
    }
    let Some(result) = app[&ATTENTION]
        .evidence
        .folder(&pending.environment_id, &pending.project_id)
        .cloned()
    else {
        return false;
    };
    app[&ATTENTION].pending_panel_open = None;
    let (EvidenceKind::Document { path, .. } | EvidenceKind::Picture { path, .. }) = &pending.evidence.kind else {
        return false;
    };
    match result {
        Ok(folder) => {
            let Some(group) = app[&STORE].group().cloned() else {
                return false;
            };
            let Some(member) = exact_member(&group, &pending.environment_id, &pending.project_id) else {
                return false;
            };
            if let Some(why) = out_of_core(&app[&STORE].snapshot().state, &member.place) {
                messages::failed(app, format!("Couldn't open {path}"), why, tx);
                return true;
            }
            let file = artifact_file(&folder, path, member.place.machine.as_deref(), &group.label);
            let chip = OpenedChip::Evidence(pending.evidence.kind.clone());
            note_choice_evidence(app, &Place::Overview(pending.project), &pending.owner);
            let mut attention = std::mem::take(&mut app[&ATTENTION]);
            open_panel_item_for(
                &mut attention,
                &mut app[&STORE],
                &pending.owner,
                chip,
                PanelItem::File(file),
                pending.right,
            );
            app[&ATTENTION] = attention;
            true
        }
        Err(why) => {
            messages::failed(app, format!("Couldn't open {path}"), why, tx);
            true
        }
    }
}

fn load_hovered_evidence(app: &mut App) -> bool {
    let hovered = quick_look::hovered(app).map(|(anchor, target)| match target {
        quick_look::Hovered::Evidence { waiting, evidence } => {
            let key = waiting_key(&waiting);
            let pid = waiting_project_id(&waiting).to_owned();
            (anchor, Some((waiting.group().clone(), key.0, pid, evidence)))
        }
        quick_look::Hovered::Issue { .. } => (anchor, None),
    });
    let anchor = hovered.as_ref().map(|(anchor, _)| anchor.clone());
    let fresh = anchor.is_some() && app[&ATTENTION].last_hover != anchor;
    app[&ATTENTION].last_hover = anchor;
    let Some((_, Some((group, env_id, project_id, evidence)))) = hovered else {
        return false;
    };
    let mut to_decode: Option<(Option<String>, String, std::sync::Arc<[u8]>)> = None;
    let mut cache = std::mem::take(&mut app[&ATTENTION].evidence);
    {
        let store = &app[&STORE];
        match &evidence.kind {
            EvidenceKind::Pull { repository, number, .. } => {
                cache.ensure_pull(store, &group, &env_id, &project_id, repository, *number, fresh);
            }
            EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
                if let Some(member) = exact_member(&group, &env_id, &project_id)
                    && out_of_core(&store.snapshot().state, &member.place).is_none()
                {
                    let on = member.place.machine.clone();
                    let full_path = if *artifact {
                        cache.ensure_folder(store, &env_id, &project_id, fresh);
                        cache
                            .folder(&env_id, &project_id)
                            .and_then(|res| res.as_ref().ok())
                            .map(|folder| artifact_file(folder, path, on.as_deref(), &group.label).path)
                    } else if path.starts_with('/') {
                        Some(path.clone())
                    } else {
                        Some(format!(
                            "{}/{path}",
                            member.project.project.directory.trim_end_matches('/')
                        ))
                    };
                    if let Some(full_path) = full_path {
                        cache.ensure_file(store, on.as_deref(), &full_path, fresh);
                        if let Some(Content::Image(bytes)) = cache.file(on.as_deref(), &full_path) {
                            let key = (on.clone(), full_path.clone());
                            let needs_decode = app[&ATTENTION].decoded.get(&key).is_none_or(|a| !a.is_of(bytes));
                            if needs_decode {
                                to_decode = Some((on, full_path, bytes.clone()));
                            }
                        }
                    }
                }
            }
        }
    }
    app[&ATTENTION].evidence = cache;
    if let Some((on, path, bytes)) = to_decode {
        if app[&ATTENTION].decoded.len() >= 32 {
            app[&ATTENTION].decoded.clear();
        }
        let arriving = Arriving::new(app, bytes);
        app[&ATTENTION].decoded.insert((on, path), arriving);
        return true;
    }
    fresh
}

/// Context menu for right-clicking a "To look at" chip ("Open to the right").
pub(crate) fn menus(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let attention = &app[&ATTENTION];
    let Some(MenuOf::EvidenceRight {
        is_page,
        owner,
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
    let (is_page, owner, project, project_id, evidence) = (
        *is_page,
        owner.clone(),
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
                    open_evidence_right(app, is_page, &owner, &project, &project_id, &evidence, tx);
                }),
        )
        .open_state(&attention.menu, |app: &mut App| &mut app[&ATTENTION].menu)
        .build_overlay(&for_menu(&k), over);
}
