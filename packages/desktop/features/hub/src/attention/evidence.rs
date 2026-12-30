//! Opening, toggling, stepping through, right-splitting, loading and rendering evidence ("To look at": pull requests,
//! documents and pictures) for both a project's panel and the page Attention.

use rune::{Cx, El, Tx};
use rune_kit::{KitCx as _, Menu, MenuItem};
use vibest_client::preview::Content;
use vibest_client::store::{Page, PullFile, STORE};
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
use super::{ATTENTION, inline, quick_look};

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

pub(super) struct EvidenceMenu {
    pub is_page: bool,
    pub owner: EvidenceKey,
    pub project: ProjectKey,
    pub project_id: String,
    pub evidence: Evidence,
    pub x: f32,
    pub y: f32,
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

fn full_member_path(member: &ProjectMember, path: &str) -> String {
    if path.starts_with('/') {
        path.to_owned()
    } else {
        format!("{}/{path}", member.project.project.directory.trim_end_matches('/'))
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
    ResolvedFile::Ready(PanelFile {
        path: full_member_path(member, path),
        on,
        ..PanelFile::default()
    })
}

fn set_hub_evidence(app: &mut App, owner: &EvidenceKey, project_id: &str, ev: &Evidence, right: bool) {
    note_choice_evidence(app, &Place::Page, owner);
    let target = HubTarget::Evidence {
        evidence: ev.clone(),
        environment_id: owner.0.clone(),
        project_id: project_id.to_owned(),
    };
    let opening = app[&ATTENTION]
        .hub_evidence
        .entry(owner.clone())
        .or_default()
        .toggle(target, right);
    if opening
        && matches!(
            ev.kind,
            EvidenceKind::Document { artifact: true, .. } | EvidenceKind::Picture { artifact: true, .. }
        )
    {
        retry_folder(app, &owner.0, project_id);
    }
    sync_hub_viewers(app);
}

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
        set_hub_evidence(app, owner, project_id, ev, false);
        return;
    }
    let chip = OpenedChip::Evidence(ev.kind.clone());
    if !close_matching_panel_chip(app, owner, &chip) {
        open_evidence_in_project(app, owner, project, project_id, ev, false, tx);
    }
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
    open_in_project_panel(app, owner, project, chip, page, false);
}

fn open_in_project_panel(
    app: &mut App,
    owner: &EvidenceKey,
    project: &ProjectKey,
    chip: OpenedChip,
    file: PanelFile,
    right: bool,
) {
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

fn owned_right(attention: &super::Attention, owner: &EvidenceKey) -> Option<PanelItem> {
    attention
        .panel_opened
        .get(owner)?
        .right
        .as_ref()
        .filter(|opened| opened.owned)
        .map(|opened| opened.item.clone())
}

fn close_matching_panel_chip(app: &mut App, owner: &EvidenceKey, chip: &OpenedChip) -> bool {
    let found = app[&ATTENTION].panel_opened.get(owner).and_then(|slot| {
        [(true, &slot.right), (false, &slot.front)]
            .into_iter()
            .find_map(|(in_right, opened)| {
                let opened = opened.as_ref()?;
                (opened.chip == *chip && app[&STORE].panel().shows_item(&opened.item))
                    .then(|| (in_right, opened.item.clone(), opened.owned))
            })
    });
    let Some((in_right, item, owned)) = found else {
        return false;
    };
    if owned && (in_right || !app[&STORE].panel().is_kept_tab(&item)) {
        app[&STORE].change_panel(|panel| panel.close_evidence(&item));
        if let Some(slot) = app[&ATTENTION].panel_opened.get_mut(owner) {
            *(if in_right { &mut slot.right } else { &mut slot.front }) = None;
        }
    } else if !in_right {
        let mut returned = false;
        app[&STORE].change_panel(|panel| returned = panel.return_to_overview(&item));
        if returned && let Some(slot) = app[&ATTENTION].panel_opened.get_mut(owner) {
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
        set_hub_evidence(app, owner, project_id, ev, true);
    } else {
        open_evidence_in_project(app, owner, project, project_id, ev, true, tx);
    }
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
        .then(|| owned_right(attention, owner).filter(|old| !old.same(&item)))
        .flatten();
    let slot = attention.panel_opened.entry(owner.clone()).or_default();
    let opened = PanelOpened { chip, item, owned };
    let (same, other) = if right {
        (&mut slot.right, &mut slot.front)
    } else {
        (&mut slot.front, &mut slot.right)
    };
    if other.as_ref().is_some_and(|o| o.item.same(&opened.item)) {
        *other = None;
    }
    *same = Some(opened);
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
    if right {
        let replacing = owned_right(attention, owner);
        store.open_item_right(item.clone(), replacing.as_ref());
    } else {
        if !owned
            && let Some(old) = attention
                .panel_opened
                .get(owner)
                .and_then(|slot| slot.front.as_ref())
                .filter(|o| o.owned && !o.item.same(&item) && !store.panel().is_kept_tab(&o.item))
                .map(|o| o.item.clone())
        {
            store.change_panel(|panel| panel.close_evidence(&old));
        }
        store.open_evidence(item.clone());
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
    let chip = OpenedChip::Evidence(ev.kind.clone());
    match &ev.kind {
        EvidenceKind::Pull { url, .. } => match app[&STORE].pull_file_for(&owner.0, project_id, url) {
            PullFile::Ready(file) => open_in_project_panel(app, owner, project, chip, file, right),
            PullFile::NoRemote => drop(tx.open_url(url)),
            PullFile::Failed => {}
        },
        EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
            let Some(group) = app[&STORE].group().cloned() else {
                return;
            };
            match resolve_evidence_file(app, &group, &owner.0, project_id, path, *artifact) {
                ResolvedFile::Ready(file) => open_in_project_panel(app, owner, project, chip, file, right),
                ResolvedFile::Loading => queue_pending_open(app, owner, project, project_id, ev, right),
                ResolvedFile::Unavailable(why) => {
                    let retry = *artifact
                        && matches!(app[&ATTENTION].evidence.folder(&owner.0, project_id), Some(Err(_)))
                        && exact_member(&group, &owner.0, project_id)
                            .is_some_and(|m| out_of_core(&app[&STORE].snapshot().state, &m.place).is_none());
                    if retry {
                        queue_pending_open(app, owner, project, project_id, ev, right);
                    } else {
                        messages::failed(app, format!("Couldn't open {path}"), why, tx);
                    }
                }
            }
        }
    }
}

fn queue_pending_open(
    app: &mut App,
    owner: &EvidenceKey,
    project: &ProjectKey,
    project_id: &str,
    ev: &Evidence,
    right: bool,
) {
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
    let items: Vec<(PanelItem, bool)> = [slot.right.map(|o| (o, true)), slot.front.map(|o| (o, false))]
        .into_iter()
        .flatten()
        .filter_map(|(opened, is_right)| opened.owned.then_some((opened.item, is_right)))
        .collect();
    if !items.is_empty() {
        store.update_panel(project, |panel| {
            for (item, is_right) in &items {
                if *is_right || !panel.is_kept_tab(item) {
                    panel.close_evidence(item);
                }
            }
        });
    }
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
        let (_, Some(shown)) = app[&ATTENTION].listed(&place, store) else {
            return false;
        };
        let owner = evidence_key(store, &shown);
        let project_key = shown.group().key.clone();
        let project_id = waiting_project_id(&shown).to_owned();
        let all = inline::evidence_of(app, &shown);
        if all.len() < 2 {
            return false;
        }
        let slot_kind = |is_right: bool| -> Option<EvidenceKind> {
            if is_page {
                let slot = app[&ATTENTION].hub_evidence.get(&owner)?;
                match if is_right { &slot.right } else { &slot.front } {
                    Some(HubTarget::Evidence { evidence, .. }) => Some(evidence.kind.clone()),
                    _ => None,
                }
            } else {
                let slot = app[&ATTENTION].panel_opened.get(&owner)?;
                let opened = if is_right { &slot.right } else { &slot.front }.as_ref()?;
                if !store.panel().shows_item(&opened.item) {
                    return None;
                }
                match &opened.chip {
                    OpenedChip::Evidence(kind) => Some(kind.clone()),
                    OpenedChip::Issue(_) => None,
                }
            }
        };
        let Some(front_kind) = slot_kind(false) else {
            return false;
        };
        let right_kind = slot_kind(true);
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
            open_in_project_panel(app, &pending.owner, &pending.project, chip, file, pending.right);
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
                    } else {
                        Some(full_member_path(member, path))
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
    let Some(menu) = attention.menu_of.as_ref().filter(|_| attention.menu.is_open()) else {
        return;
    };
    let k = cx.kit();
    let (is_page, owner, project, project_id, evidence) = (
        menu.is_page,
        menu.owner.clone(),
        menu.project.clone(),
        menu.project_id.clone(),
        menu.evidence.clone(),
    );
    Menu::new("attention-evidence-menu")
        .at(menu.x, menu.y)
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
