//! Hover quick-look cards for "To look at" chips (pull requests, documents, pictures) and I-N issue links. Positioned
//! beside the panel (over the conversation) when there is room, or above the question pane so it never covers buttons.

use rune::{Cx, El, ScrollSpec, SurfaceFit, col, el, icon, row, text};
use rune_kit::{HoverCard, Kit, KitCx as _, Placement};
use vibest_client::live::now;
use vibest_client::model::issue_of;
use vibest_client::preview::Content;
use vibest_client::store::{Page, PanelMode, STORE};
use vibest_kernel::App;
use vibest_state::evidence::{Evidence, EvidenceKind};
use vibest_state::focus::Waiting;
use vibest_state::model::{millis, relative_time};
use vibest_state::pulls::PullRow;
use vibest_ui::apps::{row_of, tile};
use vibest_ui::changed::{line_counts, pull_color, pull_icon};
use vibest_ui::parts::{file_glyph, icon_place, list_line, status_icon, unread_tone};
use vibest_ui::prose::markdown;
use vibest_ui::style::{
    BORDER_LINE, CONTROL_INSET_X, INLINE_GAP, LIST_ROW_HEIGHT, SIZE_ICON, SIZE_ICON_SM, SPACING_1_5, SPACING_2,
    SPACING_3, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{hover, icons};

use super::ATTENTION;
use super::choice::{Place, waiting_key};
use super::evidence::{ResolvedFile, exact_member, resolve_evidence_file, waiting_project_id};
use super::pane::evidence_of;

const CARD_WIDTH: f32 = 420.0;
const CARD_MAX_HEIGHT: f32 = 420.0;
const PIC_MAX_HEIGHT: f32 = 340.0;

/// What hover trigger is currently active on the question pane.
pub(super) enum Hovered<'a> {
    Evidence {
        waiting: Waiting<'a, 'a>,
        evidence: Evidence,
    },
    Issue {
        waiting: Waiting<'a, 'a>,
        issue: &'a vibest_api::types::IssueInfo,
    },
}

/// Resolves the active hover key (if it belongs to a question pane chip or issue link).
pub(super) fn hovered<'a>(app: &'a App) -> Option<(String, Hovered<'a>)> {
    let anchor = hover::open(app)?;
    let store = &app[&STORE];
    let place = Place::on_screen(store)?;
    let (_, shown) = app[&ATTENTION].listed(&place, store, false);
    let shown = shown?;
    let ask_key = waiting_key(&shown);
    let issue_anchor = format!("issue-look-{}", ask_key.1);
    if anchor == issue_anchor
        && let Waiting::Item(ask) = &shown
        && let Some(issue) = issue_of(store.snapshot(), ask.ask.info, ask.ask.environment_id)
    {
        return Some((anchor.to_owned(), Hovered::Issue { waiting: shown, issue }));
    }
    let prefix = format!("ev-look-{}-", ask_key.1);
    let ev_id = anchor.strip_prefix(&prefix)?;
    let evidence = evidence_of(app, &shown).into_iter().find(|ev| ev.id == ev_id)?;
    Some((
        anchor.to_owned(),
        Hovered::Evidence {
            waiting: shown,
            evidence,
        },
    ))
}

/// Draws the hover quick-look card in `Layer::Menu`.
pub(crate) fn view(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some((anchor, target)) = hovered(app) else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let panel_rect = cx.layout_with("panel-column", |r| r);
    let question_rect = cx.layout_with("question-pane", |r| r);
    let chip_rect = cx.layout_with(&anchor_element_key(&target), |r| r);

    // Place to the left of the panel in split mode when there is room, else strictly above the question pane so the
    // preview never covers the answer bar or buttons.
    let in_split = *store.page() != Page::Attention && store.panel_mode() == PanelMode::Split;
    let beside_panel = in_split && panel_rect.is_some_and(|[px, _, _, _]| px >= CARD_WIDTH + 20.0);

    let max_h = if beside_panel {
        CARD_MAX_HEIGHT
    } else if let Some([_, qy, _, _]) = question_rect {
        (qy - 48.0).clamp(120.0, CARD_MAX_HEIGHT)
    } else {
        CARD_MAX_HEIGHT
    };

    let body = match &target {
        Hovered::Evidence { waiting, evidence } => evidence_body(app, waiting, evidence, max_h, &k, &p),
        Hovered::Issue { waiting, issue } => issue_body(waiting, issue, max_h, &k, &p),
    };

    let mut card = HoverCard::new("question-quick-look")
        .width(CARD_WIDTH)
        .open(true)
        .label("Preview")
        .on_hover_tx(hover::content)
        .child(body);

    if beside_panel && let Some([px, py, _, _]) = panel_rect {
        let cy = chip_rect.map_or(py + 120.0, |[_, cy, _, _]| cy);
        let ch = chip_rect.map_or(28.0, |[_, _, _, ch]| ch);
        card = card
            .anchor_rect([px, cy, 1.0, ch])
            .placement(Placement::LeftEnd)
            .gutter(SPACING_3);
    } else if let Some([qx, qy, qw, _]) = question_rect {
        let (ax, aw) = match chip_rect {
            Some([cx, _, cw, _]) => (cx, cw),
            None => (qx + 12.0, qw.min(200.0)),
        };
        card = card
            .anchor_rect([ax, qy, aw, 1.0])
            .placement(Placement::TopStart)
            .gutter(SPACING_1_5);
    } else {
        card = card
            .anchor_key(anchor)
            .placement(Placement::TopStart)
            .gutter(SPACING_1_5);
    }
    card.build_overlay(&k, over);
}

fn anchor_element_key(target: &Hovered<'_>) -> String {
    match target {
        Hovered::Evidence { evidence, .. } => format!("ev-{}", evidence.id),
        Hovered::Issue { waiting, .. } => format!("attention-issue-{}", waiting_key(waiting).1),
    }
}

fn evidence_body(app: &App, waiting: &Waiting, ev: &Evidence, max_h: f32, k: &Kit, p: &Palette) -> El {
    let key = waiting_key(waiting);
    let project_id = waiting_project_id(waiting);
    match &ev.kind {
        EvidenceKind::Pull { repository, number, .. } => {
            pull_card(app, &key.0, project_id, repository, *number, max_h, p)
        }
        EvidenceKind::Document { path, artifact } => {
            doc_card(app, waiting.group(), &key.0, project_id, path, *artifact, max_h, k, p)
        }
        EvidenceKind::Picture { path, artifact } => {
            pic_card(app, waiting.group(), &key.0, project_id, path, *artifact, max_h, p)
        }
    }
}

fn head_row(sign: El, title: &str, meta: &str, p: &Palette) -> El {
    row()
        .w_full()
        .px(CONTROL_INSET_X)
        .py(SPACING_1_5)
        .gap(INLINE_GAP)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .child(sign)
        .child(
            text(title)
                .font(TEXT_SM_MEDIUM)
                .color(p.foreground)
                .truncate()
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        )
        .child(text(meta).font(TEXT_XS).color(p.muted_foreground))
}

fn pull_card(
    app: &App,
    environment_id: &str,
    project_id: &str,
    repository: &str,
    number: u64,
    max_h: f32,
    p: &Palette,
) -> El {
    let pulls: &[PullRow] = app[&ATTENTION].pulls(app);
    let known = pulls
        .iter()
        .find(|row| row.number == number && row.repository.eq_ignore_ascii_case(repository));
    let cached = app[&ATTENTION]
        .evidence
        .pull(environment_id, project_id, repository, number);
    let (title, state) = match (cached, known) {
        (Some(Ok(detail)), _) => (detail.title.as_str(), Some(detail.state)),
        (_, Some(row)) => (row.title.as_str(), Some(row.state)),
        _ => ("Pull request", None),
    };
    let sign = match state {
        Some(state) => pull_icon(state, p),
        None => icon(&icons::PULL_REQUEST, SIZE_ICON_SM).color(p.muted_foreground),
    };
    let head = head_row(sign, title, &format!("#{number}"), p);
    let sub = state.map(|state| {
        let checks = match cached {
            Some(Ok(detail)) if detail.check_count > 0 => Some(if detail.passed == detail.check_count {
                ("Checks passed".into(), p.done)
            } else {
                (format!("{}/{} checks", detail.passed, detail.check_count), p.blocked)
            }),
            _ => None,
        };
        row()
            .w_full()
            .px(CONTROL_INSET_X)
            .py(SPACING_1_5)
            .gap(INLINE_GAP)
            .child(text(state.label()).font(TEXT_XS).color(pull_color(state, p)))
            .children(checks.map(|(w, c)| text(w).font(TEXT_XS).color(c)))
    });
    let body = match cached {
        Some(Ok(detail)) => col()
            .w_full()
            .max_h((max_h - 80.0).max(80.0))
            .scroll(ScrollSpec { stick_bottom: false })
            .children(detail.files.iter().take(12).map(|file| {
                list_line()
                    .child(icon_place(
                        icon(&icons::FILE_TEXT, SIZE_ICON_SM).color(p.muted_foreground),
                    ))
                    .child(
                        text(file.path.as_str())
                            .font(TEXT_SM)
                            .color(p.foreground)
                            .truncate()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0),
                    )
                    .children(line_counts(file.additions, file.deletions, p))
            })),
        Some(Err(why)) => col()
            .px(CONTROL_INSET_X)
            .py(SPACING_2)
            .child(text(why.as_str()).font(TEXT_XS).color(p.destructive_foreground).wrap()),
        None => col()
            .px(CONTROL_INSET_X)
            .py(SPACING_2)
            .child(text("Loading pull request…").font(TEXT_XS).color(p.muted_foreground)),
    };
    col().w_full().child(head).children(sub).child(body)
}

#[allow(clippy::too_many_arguments)]
fn doc_card(
    app: &App,
    group: &vibest_state::groups::ProjectGroup,
    environment_id: &str,
    project_id: &str,
    path: &str,
    artifact: bool,
    max_h: f32,
    k: &Kit,
    p: &Palette,
) -> El {
    let name = vibest_state::panel_tabs::file_name(path);
    let head = head_row(file_glyph(path, p), name, "", p);
    let body = match resolve_evidence_file(app, group, environment_id, project_id, path, artifact) {
        ResolvedFile::Unavailable(why) => {
            let on = exact_member(group, environment_id, project_id).and_then(|m| m.place.machine.as_deref());
            let tone = unread_tone(app[&STORE].is_away(on), p);
            col()
                .px(CONTROL_INSET_X)
                .py(SPACING_2)
                .child(text(why).font(TEXT_XS).color(tone).wrap())
        }
        ResolvedFile::Loading => col()
            .px(CONTROL_INSET_X)
            .py(SPACING_2)
            .child(text("Loading preview…").font(TEXT_XS).color(p.muted_foreground)),
        ResolvedFile::Ready(file) => match app[&ATTENTION].evidence.file(file.on.as_deref(), &file.path) {
            None => col()
                .px(CONTROL_INSET_X)
                .py(SPACING_2)
                .child(text("Loading preview…").font(TEXT_XS).color(p.muted_foreground)),
            Some(Content::Text {
                document: Some(doc), ..
            }) => {
                let excerpt: String = doc.chars().take(1800).collect();
                col()
                    .w_full()
                    .max_h((max_h - 56.0).max(80.0))
                    .px(SPACING_3)
                    .py(SPACING_2)
                    .scroll(ScrollSpec { stick_bottom: false })
                    .child(markdown(app, &format!("ql-doc-{}", file.path), &excerpt, k).build(k))
            }
            Some(Content::Text { text: raw, .. }) => {
                let excerpt: String = raw.chars().take(1200).collect();
                col()
                    .w_full()
                    .max_h((max_h - 56.0).max(80.0))
                    .px(SPACING_3)
                    .py(SPACING_2)
                    .scroll(ScrollSpec { stick_bottom: false })
                    .child(text(excerpt).font(TEXT_XS).color(p.foreground).wrap().w_full())
            }
            Some(Content::Message(words)) => col()
                .px(CONTROL_INSET_X)
                .py(SPACING_2)
                .child(text(words.as_str()).font(TEXT_XS).color(p.muted_foreground).wrap()),
            Some(Content::Unread(words)) => {
                let tone = unread_tone(app[&STORE].is_away(file.on.as_deref()), p);
                col()
                    .px(CONTROL_INSET_X)
                    .py(SPACING_2)
                    .child(text(words.as_str()).font(TEXT_XS).color(tone).wrap())
            }
            Some(Content::Image(_)) => col(),
        },
    };
    col().w_full().child(head).child(body)
}

#[allow(clippy::too_many_arguments)]
fn pic_card(
    app: &App,
    group: &vibest_state::groups::ProjectGroup,
    environment_id: &str,
    project_id: &str,
    path: &str,
    artifact: bool,
    max_h: f32,
    p: &Palette,
) -> El {
    let name = vibest_state::panel_tabs::file_name(path);
    let head = head_row(file_glyph(path, p), name, "", p);
    let pic_h = (max_h - 56.0).clamp(80.0, PIC_MAX_HEIGHT);
    let body = match resolve_evidence_file(app, group, environment_id, project_id, path, artifact) {
        ResolvedFile::Unavailable(why) => {
            let on = exact_member(group, environment_id, project_id).and_then(|m| m.place.machine.as_deref());
            let tone = unread_tone(app[&STORE].is_away(on), p);
            col()
                .px(CONTROL_INSET_X)
                .py(SPACING_2)
                .child(text(why).font(TEXT_XS).color(tone).wrap())
        }
        ResolvedFile::Loading => col()
            .px(CONTROL_INSET_X)
            .py(SPACING_2)
            .child(text("Loading image…").font(TEXT_XS).color(p.muted_foreground)),
        ResolvedFile::Ready(file) => match app[&ATTENTION].decoded_image(file.on.as_deref(), &file.path) {
            Some(image) if image.error().is_none() => {
                let [iw, ih] = image.intrinsic_size().unwrap_or([CARD_WIDTH - 24.0, pic_h]);
                let scale = ((CARD_WIDTH - 24.0) / iw.max(1.0)).min(pic_h / ih.max(1.0)).min(1.0);
                row().w_full().padding(SPACING_2).center().child(
                    el().size((iw * scale).max(1.0), (ih * scale).max(1.0))
                        .pixels_fit(image.pixels(), SurfaceFit::Fit),
                )
            }
            Some(_) => col().px(CONTROL_INSET_X).py(SPACING_2).child(
                text("Unable to load image preview")
                    .font(TEXT_XS)
                    .color(p.destructive_foreground),
            ),
            None => match app[&ATTENTION].evidence.file(file.on.as_deref(), &file.path) {
                Some(Content::Message(words)) => col()
                    .px(CONTROL_INSET_X)
                    .py(SPACING_2)
                    .child(text(words.as_str()).font(TEXT_XS).color(p.muted_foreground).wrap()),
                Some(Content::Unread(words)) => {
                    let tone = unread_tone(app[&STORE].is_away(file.on.as_deref()), p);
                    col()
                        .px(CONTROL_INSET_X)
                        .py(SPACING_2)
                        .child(text(words.as_str()).font(TEXT_XS).color(tone).wrap())
                }
                _ => col()
                    .px(CONTROL_INSET_X)
                    .py(SPACING_2)
                    .child(text("Loading image…").font(TEXT_XS).color(p.muted_foreground)),
            },
        },
    };
    col().w_full().child(head).child(body)
}

fn issue_body(waiting: &Waiting, issue: &vibest_api::types::IssueInfo, max_h: f32, k: &Kit, p: &Palette) -> El {
    let head = head_row(
        status_icon(issue.status, SIZE_ICON_SM, p),
        issue.title.as_str(),
        &format!("I-{}", issue.number),
        p,
    );
    let changed = relative_time(Some(millis(&issue.updated_at) as i64), now());
    let sub = row()
        .w_full()
        .px(CONTROL_INSET_X)
        .py(SPACING_1_5)
        .gap(INLINE_GAP)
        .child(
            text(vibest_state::focus::issue_label(issue.status))
                .font(TEXT_XS_MEDIUM)
                .color(p.muted_foreground),
        )
        .child(
            text(format!("Changed {changed}"))
                .font(TEXT_XS)
                .color(p.muted_foreground),
        );
    let agents: Vec<El> = waiting
        .group()
        .listed()
        .filter(|s| {
            issue
                .sessions
                .iter()
                .any(|link| s.is(link.environment_id.as_str(), link.session_id.as_str()))
        })
        .map(|s| {
            row()
                .w_full()
                .h(LIST_ROW_HEIGHT)
                .px(CONTROL_INSET_X)
                .gap(INLINE_GAP)
                .center_y()
                .child(tile(row_of(&s.session.harness), SIZE_ICON, None, k))
                .child(
                    text(s.session.title.as_str())
                        .font(TEXT_SM)
                        .color(p.foreground)
                        .truncate()
                        .grow(1.0),
                )
                .child(
                    text(relative_time(Some(s.active_at() as i64), now()))
                        .font(TEXT_XS)
                        .color(p.muted_foreground),
                )
        })
        .collect();
    let body = if agents.is_empty() {
        col()
            .px(CONTROL_INSET_X)
            .py(SPACING_2)
            .child(text("No agent yet").font(TEXT_XS).color(p.muted_foreground))
    } else {
        col()
            .w_full()
            .max_h((max_h - 84.0).max(80.0))
            .scroll(ScrollSpec { stick_bottom: false })
            .children(agents)
    };
    col().w_full().child(head).child(sub).child(body)
}
