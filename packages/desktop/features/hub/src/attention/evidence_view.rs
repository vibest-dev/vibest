//! Upper-pane evidence viewer for the page Attention (documents, pictures, pull requests and issues), shown in place of
//! the list or in a right-hand split pane.

use rune::{Cx, El, ScrollSpec, Tx, col, icon, row, spacer, text};
use rune_kit::{Kit, KitCx as _, SegmentedControl};
use vibest_client::live::now;
use vibest_client::preview::{Content, is_markdown};
use vibest_client::store::{Page, STORE};
use vibest_kernel::App;
use vibest_state::evidence::EvidenceKind;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{millis, relative_time};
use vibest_state::panel_tabs::{IssueRef, file_name};
use vibest_state::pulls::{CheckState, PullDetail, PullState, shown_of};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::changed::{line_count_words, line_counts, pull_color, pull_icon};
use vibest_ui::parts::{badge, file_glyph, icon_button, icon_place, issue_badge, list_line, pane_text, segmented};
use vibest_ui::prose::{markdown, readable, selectable};
use vibest_ui::style::{
    BORDER_LINE, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, RADIUS_MD, SIZE_ICON,
    SIZE_ICON_SM, SIZE_TOOLBAR, SPACING_1_5, SPACING_2, SPACING_3, SPACING_4, TAB_HEIGHT, TAB_ROUNDED, TAB_TYPOGRAPHY,
    TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM_MONO, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::picture_page;
use vibest_ui::{icons, picture};

use super::ATTENTION;
use super::evidence::{HubTarget, resolve_evidence_path};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum PullTab {
    #[default]
    Description,
    Changes,
    Commits,
    Checks,
    Reviews,
}

const PULL_TABS: [PullTab; 5] = [
    PullTab::Description,
    PullTab::Changes,
    PullTab::Commits,
    PullTab::Checks,
    PullTab::Reviews,
];

/// Renders an opened target (PR, document, picture or issue) above the question on the page Attention.
pub(super) fn view(app: &App, cx: &Cx<App>, group: &ProjectGroup, target: &HubTarget, is_right: bool) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    match target {
        HubTarget::Evidence {
            evidence,
            environment_id,
            project_id,
        } => match &evidence.kind {
            EvidenceKind::Pull {
                url,
                repository,
                number,
            } => pull_view(app, url, repository, *number, is_right, &k, &p),
            EvidenceKind::Document { path, artifact } | EvidenceKind::Picture { path, artifact } => file_view(
                app,
                group,
                environment_id,
                project_id.as_deref(),
                path,
                *artifact,
                is_right,
                &k,
                &p,
            ),
        },
        HubTarget::Issue(at) => issue_view(app, group, at, is_right, &k, &p),
    }
}

fn back_button(is_right: bool, k: &Kit) -> Option<El> {
    if is_right {
        return None;
    }
    Some(
        icon_button(&icons::CHEVRON_LEFT, "Back to the list", false)
            .on_press(|app: &mut App| app[&ATTENTION].close_hub_front())
            .build(k)
            .key("attention-ev-back"),
    )
}

fn close_right_button(is_right: bool, k: &Kit) -> Option<El> {
    if !is_right {
        return None;
    }
    Some(
        icon_button(&icons::X, "Close pane", false)
            .on_press(|app: &mut App| app[&ATTENTION].close_hub_right())
            .build(k)
            .key("attention-ev-close-right"),
    )
}

#[allow(clippy::too_many_arguments)]
fn file_view(
    app: &App,
    group: &ProjectGroup,
    environment_id: &str,
    project_id: Option<&str>,
    path: &str,
    artifact: bool,
    is_right: bool,
    k: &Kit,
    p: &Palette,
) -> El {
    let resolved = resolve_evidence_path(app, group, environment_id, project_id, path, artifact);
    let name = file_name(path);
    let is_doc = is_markdown(path);
    let show_source = app[&ATTENTION].hub_md_source;
    let modes = is_doc.then(|| {
        let control = SegmentedControl::new(&["Preview", "Source"], Some(usize::from(show_source)))
            .key(if is_right { "hub-md-right" } else { "hub-md" })
            .segment_key(
                0,
                if is_right {
                    "hub-md-right-Preview"
                } else {
                    "hub-md-Preview"
                },
            )
            .segment_key(
                1,
                if is_right {
                    "hub-md-right-Source"
                } else {
                    "hub-md-Source"
                },
            )
            .label("View")
            .fit()
            .on_pick(|app: &mut App, at, _: &mut Tx| app[&ATTENTION].hub_md_source = at == 1);
        segmented(control, k)
    });
    let bar = row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .px(EDGE)
        .gap(INLINE_GAP)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .children(back_button(is_right, k))
        .child(file_glyph(path, p))
        .child(
            text(name)
                .font(TEXT_SM_MEDIUM)
                .color(p.foreground)
                .truncate()
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        )
        .children(modes)
        .children(close_right_button(is_right, k));

    let body = match resolved {
        None => pane_text("Loading file…", p.muted_foreground),
        Some((on, full_path)) => match app[&ATTENTION].evidence.file(on.as_deref(), &full_path) {
            None => pane_text("Loading file…", p.muted_foreground),
            Some(Content::Message(words)) => pane_text(words, p.muted_foreground),
            Some(Content::Unread(why)) => pane_text(why, p.destructive_foreground),
            Some(Content::Image(_)) => {
                let image = app[&ATTENTION].decoded_image(on.as_deref(), &full_path);
                let page = picture_page(image, p).key(if is_right { "hub-image-right" } else { "hub-image" });
                match image.cloned().filter(|img| img.error().is_none()) {
                    Some(img) => page
                        .label("Open image")
                        .role("button")
                        .focusable(true)
                        .on_press(move |app: &mut App| picture::open(app, img.clone())),
                    None => page,
                }
            }
            Some(Content::Text {
                text: _,
                document: Some(doc),
            }) if !show_source => {
                let suffix = if is_right { "-right" } else { "" };
                let rendered = markdown(app, &format!("hub-doc-{full_path}{suffix}"), doc, k).build(k);
                let scroll = col()
                    .key(if is_right { "hub-doc-right" } else { "hub-doc" })
                    .w_full()
                    .h_full()
                    .padding(SPACING_4)
                    .scroll(ScrollSpec { stick_bottom: false })
                    .child(selectable(rendered));
                k.scroll_bar(scroll)
            }
            Some(Content::Text { text: raw, .. }) => {
                let code = text(raw.as_str())
                    .font(TEXT_SM_MONO)
                    .color(p.foreground)
                    .wrap_anywhere()
                    .w_full();
                let scroll = col()
                    .key(if is_right { "hub-source-right" } else { "hub-source" })
                    .w_full()
                    .h_full()
                    .padding(SPACING_4)
                    .scroll(ScrollSpec { stick_bottom: false })
                    .child(selectable(code));
                k.scroll_bar(scroll)
            }
        },
    };
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(bar)
        .child(col().w_full().grow(1.0).shrink().min_h(0.0).child(body))
}

fn pull_view(app: &App, url: &str, repository: &str, number: u64, is_right: bool, k: &Kit, p: &Palette) -> El {
    let entry = app[&ATTENTION].evidence.pull(repository, number);
    let detail = entry.and_then(|e| e.detail.value());
    let tab = app[&ATTENTION].hub_pull_tab;
    let state = match detail {
        Some(Ok(detail)) => detail.state,
        _ => PullState::Open,
    };
    let open_url = url.to_owned();
    let bar = row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .px(EDGE)
        .gap(INLINE_GAP)
        .center_y()
        .children(back_button(is_right, k))
        .child(badge(pull_icon(state, p), state.label(), pull_color(state, p), k))
        .child(text(format!("#{number}")).font(TEXT_XS).color(p.muted_foreground))
        .child(spacer())
        .child(
            icon_button(&icons::EXTERNAL_LINK, "Open on GitHub", false)
                .on_press(move |_: &mut App, tx: &mut Tx| drop(tx.open_url(open_url.as_str())))
                .build(k)
                .key(if is_right {
                    "hub-pull-open-right"
                } else {
                    "hub-pull-open"
                }),
        )
        .children(close_right_button(is_right, k));

    let body = match detail {
        None => pane_text("Loading pull request…", p.muted_foreground),
        Some(Err(why)) => pane_text(why, p.destructive_foreground),
        Some(Ok(detail)) => pull_detail_view(app, detail, entry, tab, is_right, k, p),
    };
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .gap(INLINE_GAP_TIGHT)
        .child(bar)
        .child(col().w_full().grow(1.0).shrink().min_h(0.0).child(body))
}

fn pull_detail_view(
    app: &App,
    detail: &PullDetail,
    entry: Option<&vibest_client::evidence::PullCacheEntry>,
    shown: PullTab,
    is_right: bool,
    k: &Kit,
    p: &Palette,
) -> El {
    let title = col().w_full().px(SPACING_4).child(selectable(
        text(detail.title.as_str())
            .font(TEXT_BASE_SEMIBOLD)
            .color(p.foreground)
            .wrap()
            .w_full(),
    ));
    let branches = row()
        .w_full()
        .px(SPACING_4)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .children(
            detail
                .author
                .as_deref()
                .map(|who| text(who).font(TEXT_XS).color(p.muted_foreground)),
        )
        .child(text(detail.head.as_str()).font(TEXT_XS).color(p.muted_foreground))
        .child(text("→").font(TEXT_XS).color(p.muted_foreground))
        .child(text(detail.base.as_str()).font(TEXT_XS).color(p.muted_foreground));
    let suffix = if is_right { "-right" } else { "" };
    let tabs = row()
        .w_full()
        .px(SPACING_4)
        .gap(INLINE_GAP_TIGHT)
        .children(PULL_TABS.map(|tab| {
            let is_on = tab == shown;
            let count = match tab {
                PullTab::Changes => line_count_words(detail.additions, detail.deletions, p)
                    .map(|(w, c)| text(w).font(TEXT_XS).color(c))
                    .collect::<Vec<_>>(),
                PullTab::Commits => vec![
                    text(detail.commit_count.to_string())
                        .font(TEXT_XS)
                        .color(p.muted_foreground),
                ],
                PullTab::Checks => vec![
                    text(format!("{}/{}", detail.passed, detail.check_count))
                        .font(TEXT_XS)
                        .color(p.muted_foreground),
                ],
                PullTab::Reviews if detail.review_count > 0 => {
                    vec![
                        text(detail.review_count.to_string())
                            .font(TEXT_XS)
                            .color(p.muted_foreground),
                    ]
                }
                _ => vec![],
            };
            let btn = row()
                .key(format!("hub-pull-tab-{tab:?}{suffix}"))
                .role("tab")
                .label(format!("{tab:?}"))
                .focusable(true)
                .focus_selected(is_on)
                .h(TAB_HEIGHT)
                .px(INLINE_GAP_TIGHT)
                .gap(INLINE_GAP_TIGHT)
                .center_y()
                .radius(TAB_ROUNDED)
                .child(text(format!("{tab:?}")).font(TAB_TYPOGRAPHY).color(if is_on {
                    p.foreground
                } else {
                    p.muted_foreground
                }))
                .children(count)
                .on_press(move |app: &mut App| app[&ATTENTION].hub_pull_tab = tab);
            if is_on {
                btn.fill(p.selected)
            } else {
                btn.hover_fill(p.accent)
            }
        }));

    let content = match shown {
        PullTab::Description => {
            if detail.body.trim().is_empty() {
                pane_text("No description provided.", p.muted_foreground)
            } else {
                let md = markdown(app, &format!("hub-pr-body-{}{suffix}", detail.number), &detail.body, k).build(k);
                col().w_full().px(SPACING_4).pb(SPACING_4).child(md)
            }
        }
        PullTab::Changes => {
            let patch = entry.and_then(|e| e.patch.as_ref()).and_then(|p| p.value());
            match patch {
                Some(Ok(Some(raw))) if !raw.trim().is_empty() => {
                    let fenced = format!("```diff\n{raw}\n```");
                    let md = markdown(app, &format!("hub-pr-diff-{}{suffix}", detail.number), &fenced, k).build(k);
                    col().w_full().px(SPACING_4).pb(SPACING_4).child(md)
                }
                _ => {
                    let rows = detail.files.iter().map(|file| {
                        list_line()
                            .px(SPACING_4)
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
                    });
                    let more = shown_of(detail.files.len(), detail.file_count, "files");
                    col().w_full().children(rows).children(more.map(|words| {
                        col()
                            .px(SPACING_4)
                            .child(text(words).font(TEXT_XS).color(p.muted_foreground))
                    }))
                }
            }
        }
        PullTab::Commits => col().w_full().children(detail.commits.iter().map(|commit| {
            list_line()
                .px(SPACING_4)
                .child(text(commit.oid.as_str()).font(TEXT_XS.mono()).color(p.muted_foreground))
                .child(
                    text(commit.headline.as_str())
                        .font(TEXT_SM)
                        .color(p.foreground)
                        .truncate()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0),
                )
                .child(
                    text(relative_time(Some(commit.at), now()))
                        .font(TEXT_XS)
                        .color(p.muted_foreground),
                )
        })),
        PullTab::Checks => col().w_full().children(detail.checks.iter().map(|check| {
            let (glyph, tone) = match check.state {
                CheckState::Pass => (&icons::CHECK, p.done),
                CheckState::Fail => (&icons::X, p.destructive_foreground),
                CheckState::Pending => (&icons::MINUS, p.blocked),
            };
            list_line()
                .px(SPACING_4)
                .child(icon_place(icon(glyph, SIZE_ICON_SM).color(tone)))
                .child(text(check.name.as_str()).font(TEXT_SM).color(p.foreground).truncate())
        })),
        PullTab::Reviews => {
            if detail.reviews.is_empty() {
                pane_text("No reviews yet.", p.muted_foreground)
            } else {
                col()
                    .w_full()
                    .px(SPACING_4)
                    .gap(SPACING_2)
                    .children(detail.reviews.iter().enumerate().map(|(at, review)| {
                        let who = review.author.as_deref().unwrap_or("ghost");
                        let body = (!review.body.trim().is_empty()).then(|| {
                            markdown(
                                app,
                                &format!("hub-pr-rev-{}-{at}{suffix}", detail.number),
                                &review.body,
                                k,
                            )
                            .build(k)
                        });
                        col()
                            .w_full()
                            .gap(INLINE_GAP_TIGHT)
                            .child(
                                row()
                                    .gap(INLINE_GAP)
                                    .child(text(who).font(TEXT_SM_MEDIUM).color(p.foreground))
                                    .child(text(review.state.as_str()).font(TEXT_XS).color(p.muted_foreground)),
                            )
                            .children(body)
                    }))
            }
        }
    };
    let scroll = col()
        .key(format!("hub-pull-scroll-{}{suffix}", detail.number))
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(readable(content));
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .gap(SPACING_2)
        .child(title)
        .child(branches)
        .child(tabs)
        .child(k.scroll_bar(scroll))
}

fn issue_view(app: &App, group: &ProjectGroup, at: &IssueRef, is_right: bool, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let Some(issue) = store.issue(at) else {
        return col()
            .w_full()
            .grow(1.0)
            .child(
                row()
                    .h(SIZE_TOOLBAR)
                    .px(EDGE)
                    .center_y()
                    .children(back_button(is_right, k))
                    .child(spacer())
                    .children(close_right_button(is_right, k)),
            )
            .child(pane_text("Issue not available.", p.muted_foreground));
    };
    let project_key = group.key.clone();
    let open_at = at.clone();
    let bar = row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .px(EDGE)
        .gap(INLINE_GAP)
        .center_y()
        .children(back_button(is_right, k))
        .child(issue_badge(issue.status, k))
        .child(
            text(format!("I-{}", issue.number))
                .font(TEXT_XS)
                .color(p.muted_foreground),
        )
        .child(spacer())
        .child(
            icon_button(&icons::EXTERNAL_LINK, "Open issue in project", false)
                .on_press(move |app: &mut App| {
                    app[&STORE].open(Page::Project(project_key.clone()));
                    app[&STORE].show_issue(&open_at);
                })
                .build(k)
                .key(if is_right {
                    "hub-issue-open-right"
                } else {
                    "hub-issue-open"
                }),
        )
        .children(close_right_button(is_right, k));

    let agents: Vec<El> = group
        .listed()
        .filter(|s| {
            issue
                .sessions
                .iter()
                .any(|link| s.is(link.environment_id.as_str(), link.session_id.as_str()))
        })
        .map(|s| {
            let (env, sid) = (s.environment_id().to_owned(), s.id().to_owned());
            let title = s.session.title.to_string();
            let accessible = if title.trim().is_empty() {
                "Open session"
            } else {
                title.as_str()
            };
            row()
                .key(format!("hub-issue-agent-{sid}"))
                .label(accessible)
                .focusable(true)
                .w_full()
                .h(LIST_ROW_HEIGHT)
                .px(CONTROL_INSET_X)
                .gap(INLINE_GAP)
                .center_y()
                .radius(RADIUS_MD)
                .hover_fill(p.accent)
                .child(tile(row_of(&s.session.harness), SIZE_ICON, None, k))
                .child(text(title).font(TEXT_SM).color(p.foreground).truncate().grow(1.0))
                .child(
                    text(relative_time(Some(s.active_at() as i64), now()))
                        .font(TEXT_XS)
                        .color(p.muted_foreground),
                )
                .on_press(move |app: &mut App| app[&STORE].open_session(&env, &sid))
        })
        .collect();
    let changed = relative_time(Some(millis(&issue.updated_at) as i64), now());
    let body = col()
        .w_full()
        .px(SPACING_4)
        .pb(SPACING_4)
        .gap(SPACING_3)
        .child(
            text(issue.title.as_str())
                .font(TEXT_BASE_SEMIBOLD)
                .color(p.foreground)
                .wrap()
                .w_full(),
        )
        .child(
            text(format!("Changed {changed}"))
                .font(TEXT_XS)
                .color(p.muted_foreground),
        )
        .children((!agents.is_empty()).then(|| {
            col()
                .w_full()
                .gap(SPACING_1_5)
                .child(text("Agents").font(TEXT_XS_MEDIUM).color(p.muted_foreground))
                .children(agents)
        }));
    let scroll = col()
        .key(if is_right {
            "hub-issue-scroll-right"
        } else {
            "hub-issue-scroll"
        })
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(readable(body));
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(bar)
        .child(k.scroll_bar(scroll))
}
