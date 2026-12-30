//! The page Attention (single rounded pane with inline unfolded questions, plus optional right split from 800 points)
//! and its front/right evidence slots bridged to the real `files`, `pulls` and `project` standalone viewers.

use rune::{Color, Cx, El, ScrollSpec, col, icon, row, text};
use rune_kit::KitCx as _;
use vibest_client::model::ask_sections;
use vibest_client::pulls_page::Pull;
use vibest_client::store::{Page, STORE};
use vibest_kernel::App;
use vibest_state::evidence::{Evidence, EvidenceKind};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::out_of_core;
use vibest_state::panel_tabs::{FilePull, IssueRef, file_name};
use vibest_state::pulls::PullState;
use vibest_state::watch::{List, unread_lines};
use vibest_ui::parts::{file_glyph, icon_button, pane, unread_tone};
use vibest_ui::prose::selectable;
use vibest_ui::style::{
    BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_PADDING, PANE_GAP, SIZE_ICON_SM, SIZE_READ, SIZE_TOOLBAR,
    SPACING_0_5, SPACING_2, SPACING_4, TEXT_BASE_SEMIBOLD, TEXT_SM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, reading};

use super::choice::{EvidenceKey, Place, evidence_key, waiting_key};
use super::evidence::{OpenedChip, PanelOpened, ResolvedFile, exact_member, resolve_evidence_file};
use super::inline::{SPLIT_MIN, asks, section_of};
use super::{ATTENTION, TITLE};
use crate::{PAGE_X, PART_GAP, SECTION_GAP, Viewers, empty, unread};

const NO_GITHUB: &str =
    "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests.";
const HUB_PANES_KEY: &str = "attention-panes";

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

impl HubEvidence {
    fn contains(&self, pred: impl Fn(&HubTarget) -> bool) -> bool {
        [&self.front, &self.right].into_iter().flatten().any(pred)
    }

    pub(super) fn toggle(&mut self, target: HubTarget, right: bool) -> bool {
        if right {
            if self.front.as_ref() == Some(&target) {
                self.front = None;
            }
            self.right = Some(target);
            true
        } else if self.right.as_ref() == Some(&target) {
            self.right = None;
            false
        } else if self.front.as_ref() == Some(&target) {
            self.front = None;
            false
        } else {
            self.front = Some(target);
            true
        }
    }
}

fn clear_hub_viewers(app: &mut App, viewers: Viewers) -> bool {
    let mut changed = false;
    for slot in 0..2 {
        changed |= (viewers.sync_file)(app, slot, None);
        changed |= (viewers.sync_pull)(app, slot, None);
    }
    (viewers.sync_issue)(app, None);
    changed
}

/// Synchronizes Attention's front (0) and right (1) standalone viewers with the real `files`, `pulls` and `project`
/// features. Clearing a slot resets it so reopening re-reads fresh from disk or GitHub.
pub(super) fn sync_hub_viewers(app: &mut App) -> bool {
    let Some(viewers) = app[&ATTENTION].viewers else {
        return false;
    };
    if *app[&STORE].page() != Page::Attention || app[&ATTENTION].hub_evidence.is_empty() {
        return clear_hub_viewers(app, viewers);
    }
    let active = {
        let store = &app[&STORE];
        let (_, shown) = app[&ATTENTION].listed(&Place::Page, store);
        shown.and_then(|waiting| {
            let owner = evidence_key(store, &waiting);
            let slot = app[&ATTENTION].hub_evidence.get(&owner)?;
            if slot.front.is_none() && slot.right.is_none() {
                return None;
            }
            Some((waiting.group().key.clone(), [slot.front.clone(), slot.right.clone()]))
        })
    };
    let Some((group_key, targets)) = active else {
        return clear_hub_viewers(app, viewers);
    };
    let mut changed = false;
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
                    let target = app[&STORE].group_of(&group_key).and_then(|group| {
                        match app[&STORE].github_for(group, &environment_id, &project_id) {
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
                        }
                    });
                    changed |= (viewers.sync_pull)(app, slot, target);
                }
                EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
                    changed |= (viewers.sync_pull)(app, slot, None);
                    if *artifact
                        && app[&STORE]
                            .group_of(&group_key)
                            .and_then(|group| exact_member(group, &environment_id, &project_id))
                            .is_some_and(|m| out_of_core(&app[&STORE].snapshot().state, &m.place).is_none())
                    {
                        let mut cache = std::mem::take(&mut app[&ATTENTION].evidence);
                        cache.ensure_folder(&app[&STORE], &environment_id, &project_id, false);
                        app[&ATTENTION].evidence = cache;
                    }
                    let file = app[&STORE].group_of(&group_key).and_then(|group| {
                        match resolve_evidence_file(app, group, &environment_id, &project_id, path, *artifact) {
                            ResolvedFile::Ready(file) => Some(file),
                            ResolvedFile::Loading | ResolvedFile::Unavailable(_) => None,
                        }
                    });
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
    let note = |sign: El, title: &str, words: &str, tone: Color| {
        note_pane(sign, title, words, tone, is_right, on_close, &k, &p)
    };
    let away_tone = |env: &str, pid: &str| {
        let on = exact_member(group, env, pid).and_then(|m| m.place.machine.as_deref());
        unread_tone(app[&STORE].is_away(on), &p)
    };
    match target {
        HubTarget::Issue(at) => (viewers.view_issue)(app, cx, at, is_right, on_close),
        HubTarget::Evidence {
            evidence,
            environment_id,
            project_id,
        } => match &evidence.kind {
            EvidenceKind::Pull { number, .. } => match app[&STORE].github_for(group, environment_id, project_id) {
                Ok(Some(_)) => (viewers.view_pull)(app, cx, slot, is_right, on_close),
                Ok(None) => note(
                    icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
                    &format!("#{number}"),
                    NO_GITHUB,
                    p.muted_foreground,
                ),
                Err(why) => note(
                    icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
                    &format!("#{number}"),
                    &why,
                    away_tone(environment_id, project_id),
                ),
            },
            EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => {
                match resolve_evidence_file(app, group, environment_id, project_id, path, *artifact) {
                    ResolvedFile::Ready(_) => (viewers.view_file)(app, cx, slot, is_right, on_close),
                    ResolvedFile::Loading => note(
                        file_glyph(path, &p),
                        file_name(path),
                        "Loading file…",
                        p.muted_foreground,
                    ),
                    ResolvedFile::Unavailable(why) => note(
                        file_glyph(path, &p),
                        file_name(path),
                        &why,
                        away_tone(environment_id, project_id),
                    ),
                }
            }
        },
    }
}

fn hub_slot_mut(app: &mut App) -> Option<&mut HubEvidence> {
    let key = app[&ATTENTION].choices.get(&Place::Page)?.evidence_key.clone()?;
    app[&ATTENTION].hub_evidence.get_mut(&key)
}

fn close_hub_front_action(app: &mut App) {
    if let Some(slot) = hub_slot_mut(app) {
        slot.front = None;
        sync_hub_viewers(app);
    }
}

fn close_hub_right_action(app: &mut App) {
    if let Some(slot) = hub_slot_mut(app) {
        slot.right = None;
        sync_hub_viewers(app);
    }
}

pub(super) fn toggle_hub_issue_ask(app: &mut App, owner: EvidenceKey, at: IssueRef) {
    if let Some(choice) = app[&ATTENTION].choices.get_mut(&Place::Page)
        && choice.evidence_key.is_none()
        && choice.key.as_ref().is_some_and(|k| k.0 == owner.0 && k.1 == owner.1)
    {
        choice.evidence_key = Some(owner.clone());
    }
    app[&ATTENTION]
        .hub_evidence
        .entry(owner)
        .or_default()
        .toggle(HubTarget::Issue(at), false);
    sync_hub_viewers(app);
}

pub fn close_active_hub_evidence(app: &mut App) -> bool {
    let closed = hub_slot_mut(app).is_some_and(|slot| slot.front.take().or_else(|| slot.right.take()).is_some());
    if closed {
        sync_hub_viewers(app);
    }
    closed
}

impl super::Attention {
    pub(super) fn is_issue_open(&self, app: &App, is_page: bool, owner: &EvidenceKey, at: &IssueRef) -> bool {
        if is_page {
            return self
                .hub_evidence
                .get(owner)
                .is_some_and(|slot| slot.contains(|t| matches!(t, HubTarget::Issue(open) if open == at)));
        }
        self.is_panel_chip_visible(app, owner, &OpenedChip::Issue(at.clone()))
    }

    pub(super) fn is_evidence_open(&self, app: &App, is_page: bool, owner: &EvidenceKey, ev: &Evidence) -> bool {
        if is_page {
            return self.hub_evidence.get(owner).is_some_and(|slot| {
                slot.contains(|t| matches!(t, HubTarget::Evidence { evidence, .. } if evidence.kind == ev.kind))
            });
        }
        self.is_panel_chip_visible(app, owner, &OpenedChip::Evidence(ev.kind.clone()))
    }

    fn is_panel_chip_visible(&self, app: &App, owner: &EvidenceKey, chip: &OpenedChip) -> bool {
        self.panel_opened.get(owner).is_some_and(|slot| {
            [&slot.front, &slot.right]
                .into_iter()
                .flatten()
                .any(|o: &PanelOpened| o.chip == *chip && app[&STORE].panel().shows_item(&o.item))
        })
    }
}

/// The page Attention: one rounded pane with the single-column waiting list (each question unfolding inline under its
/// row) or opened evidence in place of the list, plus an optional right split from 800 points.
pub fn attention_view(app: &App, cx: &mut Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (listed, shown) = app[&ATTENTION].listed(&Place::Page, store);
    let selected = shown.as_ref().map(waiting_key);
    let selected_ev = shown.as_ref().map(|waiting| evidence_key(store, waiting));
    let window = cx.window_size();
    let upper_w = cx
        .layout_size(HUB_PANES_KEY)
        .map_or((window.0 - 280.0).max(320.0), |[w, _]| w);

    let active_hub = selected_ev
        .as_ref()
        .and_then(|key| app[&ATTENTION].hub_evidence.get(key));
    let front = active_hub.and_then(|slot| slot.front.as_ref());
    let right = active_hub
        .filter(|_| upper_w >= SPLIT_MIN)
        .and_then(|slot| slot.right.as_ref());

    let top_bar = if store.sidebar_open() { bar.pl(PAGE_X) } else { bar }
        .gap(PART_GAP)
        .child(text(TITLE).font(TEXT_BASE_SEMIBOLD).color(p.foreground).truncate());
    let unread = unread(unread_lines(&store.snapshot().state, &List::Attention), &p);

    let main_body = match (front, shown.as_ref()) {
        (Some(target), Some(waiting)) => hub_slot_view(app, cx, waiting.group(), target, 0),
        _ => {
            let list = match listed.is_empty() {
                true => empty(app, &List::Attention, ("Nothing needs you right now.", ""), &p).px(LIST_ROW_PADDING),
                false => {
                    let sections = ask_sections(&listed);
                    let sections = sections
                        .iter()
                        .map(|section| section_of(app, cx, section, selected.as_ref(), &k));
                    asks(sections.collect()).gap(SECTION_GAP)
                }
            };
            let centered = row()
                .w_full()
                .justify_center()
                .child(col().w_full().max_w(SIZE_READ).child(list));
            let scroll = reading::remember(
                col()
                    .w_full()
                    .grow(1.0)
                    .shrink()
                    .min_h(0.0)
                    .px(SPACING_2)
                    .pb(PAGE_X)
                    .child(centered)
                    .scroll(ScrollSpec::default()),
                "attention",
                "attention-list",
            );
            k.scroll_bar(scroll)
        }
    };
    let main_pane = pane(
        &k,
        col()
            .w_full()
            .h_full()
            .min_h(0.0)
            .child(top_bar)
            .children(unread.into_iter().map(|line| line.px(PAGE_X)))
            .child(main_body),
    )
    .grow(1.0)
    .shrink()
    .min_w(0.0);

    let right_pane = right.zip(shown.as_ref()).map(|(target, waiting)| {
        pane(
            &k,
            col()
                .key("attention-right-pane")
                .w_full()
                .h_full()
                .min_h(0.0)
                .child(hub_slot_view(app, cx, waiting.group(), target, 1)),
        )
        .grow(1.0)
        .shrink()
        .min_w(0.0)
    });

    let panes = row()
        .key(HUB_PANES_KEY)
        .w_full()
        .h_full()
        .min_w(0.0)
        .min_h(0.0)
        .gap(PANE_GAP)
        .child(main_pane)
        .children(right_pane);
    col().w_full().h_full().min_w(0.0).min_h(0.0).child(panes)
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
