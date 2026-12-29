//! Attention-page evidence slots (front = 0, right split = 1): bridges to the real `files`, `pulls` and `project`
//! standalone viewers and renders clear loading or error states when a folder or GitHub remote cannot be read.

use rune::{Color, Cx, El, col, icon, row, text};
use rune_kit::KitCx as _;
use vibest_client::pulls_page::Pull;
use vibest_client::store::{Page, STORE};
use vibest_kernel::App;
use vibest_state::evidence::{Evidence, EvidenceKind};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::out_of_core;
use vibest_state::panel_tabs::{FilePull, IssueRef, file_name};
use vibest_state::pulls::PullState;
use vibest_ui::icons;
use vibest_ui::parts::{file_glyph, icon_button, unread_tone};
use vibest_ui::prose::selectable;
use vibest_ui::style::{
    BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON_SM, SIZE_TOOLBAR, SPACING_0_5, SPACING_4, TEXT_SM,
};
use vibest_ui::theme::Palette;

use super::ATTENTION;
use super::choice::{Place, evidence_key};
use super::evidence::{ResolvedFile, exact_member, resolve_evidence_file};

const NO_GITHUB: &str =
    "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests.";

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum HubTarget {
    Evidence {
        evidence: Evidence,
        environment_id: String,
        project_id: String,
    },
    Issue(IssueRef),
}

#[derive(Default)]
pub(super) struct HubEvidence {
    pub front: Option<HubTarget>,
    pub right: Option<HubTarget>,
}

/// Synchronizes Attention's front (0) and right (1) standalone viewers with the real `files`, `pulls` and `project`
/// features. Clearing a slot resets it so reopening re-reads fresh from disk or GitHub.
pub(super) fn sync_hub_viewers(app: &mut App) -> bool {
    let Some(viewers) = app[&ATTENTION].viewers else {
        return false;
    };
    let mut changed = false;
    if *app[&STORE].page() != Page::Attention {
        for slot in 0..2 {
            changed |= (viewers.sync_file)(app, slot, None);
            changed |= (viewers.sync_pull)(app, slot, None);
        }
        (viewers.sync_issue)(app, None);
        return changed;
    }
    let active = {
        let store = &app[&STORE];
        let (_, shown) = app[&ATTENTION].listed(&Place::Page, store, false);
        shown.map(|waiting| {
            let owner = evidence_key(store, &waiting);
            let group = waiting.group().clone();
            let (front, right) = app[&ATTENTION]
                .hub_evidence
                .get(&owner)
                .map_or((None, None), |slot| (slot.front.clone(), slot.right.clone()));
            (group, [front, right])
        })
    };
    let Some((group, targets)) = active else {
        for slot in 0..2 {
            changed |= (viewers.sync_file)(app, slot, None);
            changed |= (viewers.sync_pull)(app, slot, None);
        }
        (viewers.sync_issue)(app, None);
        return changed;
    };
    for (slot, target) in targets.into_iter().enumerate() {
        match target {
            None => {
                changed |= (viewers.sync_file)(app, slot, None);
                changed |= (viewers.sync_pull)(app, slot, None);
            }
            Some(HubTarget::Issue(at)) => {
                changed |= (viewers.sync_file)(app, slot, None);
                changed |= (viewers.sync_pull)(app, slot, None);
                (viewers.sync_issue)(app, Some(&at));
            }
            Some(HubTarget::Evidence {
                evidence,
                environment_id,
                project_id,
            }) => match &evidence.kind {
                EvidenceKind::Pull {
                    url,
                    repository,
                    number,
                } => {
                    changed |= (viewers.sync_file)(app, slot, None);
                    let target = match app[&STORE].github_for(&group, &environment_id, &project_id) {
                        Ok(Some(github)) => Some((
                            group.key.clone(),
                            environment_id.clone(),
                            project_id.clone(),
                            github,
                            Pull {
                                url: url.clone(),
                                repository: repository.clone(),
                                tab: FilePull {
                                    number: *number,
                                    state: PullState::Open,
                                    environment_id: Some(environment_id.clone()),
                                    project_id: Some(project_id.clone()),
                                },
                            },
                        )),
                        Ok(None) | Err(_) => None,
                    };
                    changed |= (viewers.sync_pull)(app, slot, target);
                }
                EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
                    changed |= (viewers.sync_pull)(app, slot, None);
                    if *artifact
                        && exact_member(&group, &environment_id, &project_id)
                            .is_some_and(|m| out_of_core(&app[&STORE].snapshot().state, &m.place).is_none())
                    {
                        let mut cache = std::mem::take(&mut app[&ATTENTION].evidence);
                        cache.ensure_folder(&app[&STORE], &environment_id, &project_id, false);
                        app[&ATTENTION].evidence = cache;
                    }
                    let file = match resolve_evidence_file(app, &group, &environment_id, &project_id, path, *artifact) {
                        ResolvedFile::Ready(file) => Some(file),
                        ResolvedFile::Loading | ResolvedFile::Unavailable(_) => None,
                    };
                    changed |= (viewers.sync_file)(app, slot, file);
                }
            },
        }
    }
    changed
}

/// Renders one Attention evidence pane (`slot` 0 = front, 1 = right) using the real `files`, `pulls`, or `project`
/// viewer body, or a clear loading/error note when a folder or GitHub remote cannot be read.
pub(super) fn hub_slot_view(app: &App, cx: &mut Cx<App>, group: &ProjectGroup, target: &HubTarget, slot: usize) -> El {
    let Some(viewers) = app[&ATTENTION].viewers else {
        return col();
    };
    let is_right = slot == 1;
    let on_close: fn(&mut App) = if is_right {
        close_hub_right_action
    } else {
        close_hub_front_action
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    match target {
        HubTarget::Issue(at) => (viewers.view_issue)(app, cx, at, is_right, on_close),
        HubTarget::Evidence {
            evidence,
            environment_id,
            project_id,
        } => match &evidence.kind {
            EvidenceKind::Pull { number, .. } => match app[&STORE].github_for(group, environment_id, project_id) {
                Ok(Some(_)) => (viewers.view_pull)(app, cx, slot, is_right, on_close),
                Ok(None) => note_pane(
                    icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
                    &format!("#{number}"),
                    NO_GITHUB,
                    p.muted_foreground,
                    is_right,
                    on_close,
                    &k,
                    &p,
                ),
                Err(why) => {
                    let on = exact_member(group, environment_id, project_id).and_then(|m| m.place.machine.as_deref());
                    let tone = unread_tone(app[&STORE].is_away(on), &p);
                    note_pane(
                        icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
                        &format!("#{number}"),
                        &why,
                        tone,
                        is_right,
                        on_close,
                        &k,
                        &p,
                    )
                }
            },
            EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
                match resolve_evidence_file(app, group, environment_id, project_id, path, *artifact) {
                    ResolvedFile::Ready(_) => (viewers.view_file)(app, cx, slot, is_right, on_close),
                    ResolvedFile::Loading => note_pane(
                        file_glyph(path, &p),
                        file_name(path),
                        "Loading file…",
                        p.muted_foreground,
                        is_right,
                        on_close,
                        &k,
                        &p,
                    ),
                    ResolvedFile::Unavailable(why) => {
                        let on =
                            exact_member(group, environment_id, project_id).and_then(|m| m.place.machine.as_deref());
                        let tone = unread_tone(app[&STORE].is_away(on), &p);
                        note_pane(
                            file_glyph(path, &p),
                            file_name(path),
                            &why,
                            tone,
                            is_right,
                            on_close,
                            &k,
                            &p,
                        )
                    }
                }
            }
        },
    }
}

fn close_hub_front_action(app: &mut App) {
    app[&ATTENTION].close_hub_front();
    sync_hub_viewers(app);
}

fn close_hub_right_action(app: &mut App) {
    app[&ATTENTION].close_hub_right();
    sync_hub_viewers(app);
}

#[allow(clippy::too_many_arguments)]
fn note_pane(
    sign: El,
    title: &str,
    words: &str,
    tone: Color,
    is_right: bool,
    on_close: fn(&mut App),
    k: &rune_kit::Kit,
    p: &Palette,
) -> El {
    let close = match is_right {
        false => icon_button(&icons::CHEVRON_LEFT, "Back to list", false)
            .on_press(on_close)
            .build(k)
            .key("attention-ev-back"),
        true => icon_button(&icons::X, "Close split", false)
            .on_press(on_close)
            .build(k)
            .key("attention-ev-close-right"),
    };
    let head = row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .pl(SPACING_4)
        .pr(EDGE)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .child(close)
        .child(
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .pl(SPACING_0_5)
                .gap(INLINE_GAP)
                .center_y()
                .child(sign)
                .child(text(title).font(TEXT_SM).color(p.foreground).truncate()),
        );
    let body = col()
        .w_full()
        .padding(EDGE)
        .child(selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full()));
    col().w_full().grow(1.0).shrink().min_h(0.0).child(head).child(body)
}
