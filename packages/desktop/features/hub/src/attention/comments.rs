//! Page comments collected across pages opened from an Attention question: count button and list popover on the
//! floating answer card (and closed agent line), jumping to a comment's page and element, Dismiss confirmation when
//! comments are kept, and text formatting appended below the question's answer.

use std::borrow::Cow;

use rune::{Cursor, El, ScrollSpec, Tx, col, el, icon, row, text};
use rune_kit::{Kit, popover};
use vibest_client::exec::Exec;
use vibest_client::preview::{Content, read_file};
use vibest_client::store::{AskKey, STORE, attention_review_key, attention_web_review_key};
use vibest_kernel::App;
use vibest_state::attention_links::{
    AttentionLink, AttentionLinkKind, canonical_web_url, is_web_url, web_display_name,
};
use vibest_state::comments::{
    Anchor, Comment, GONE_PART, attention_file_comments_message, distinct_file_names, format_line_range, short_quote,
};
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::dialog;
use vibest_ui::icons;
use vibest_ui::motion::at_once;
use vibest_ui::parts::inline_icon_button;
use vibest_ui::style::{
    BADGE_TYPOGRAPHY, BORDER_FOCUS, BUTTON_XS_HEIGHT, BUTTON_XS_ROUNDED, RADIUS_LG, RADIUS_MD, SIZE_ICON_SM,
    SIZE_POPOVER, SIZE_TILE_SM, SPACING_0_5, SPACING_1, SPACING_2, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use super::ATTENTION;
use super::state::{Place, clean_link_target, known_roots, relative_in_roots, waiting_key};

const MIN_LIST_W: f32 = 180.0;
const MIN_LIST_H: f32 = 80.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum OpenedSource {
    File(PanelFile),
    Web(String),
}

#[derive(Clone, Debug)]
pub(crate) struct OpenedPage {
    pub review_key: String,
    pub source: OpenedSource,
    pub link: Option<AttentionLink>,
}

#[derive(Clone, Debug)]
pub(crate) struct PendingReveal {
    pub review_key: String,
    pub comment_id: u64,
}

pub(crate) struct CardComment {
    pub review_key: String,
    pub comment_id: u64,
    pub number: usize,
    pub text: String,
    pub subtitle: String,
    pub source: OpenedSource,
    pub link: Option<AttentionLink>,
}

pub(crate) struct CollectedPage {
    pub review_key: String,
    pub label: String,
    pub source: OpenedSource,
    pub loaded_text: Option<(String, Option<String>)>,
    pub comments: Vec<(Comment, bool)>,
}

pub(crate) fn plural(count: usize) -> String {
    match count {
        1 => "1 comment".into(),
        n => format!("{n} comments"),
    }
}

pub(crate) fn count(app: &App, ask: &AskKey) -> usize {
    app[&STORE].attention_comment_count(ask)
}

pub(crate) fn flush(app: &mut App) {
    if let Some(viewers) = app[&ATTENTION].viewers {
        (viewers.flush_file_comments)(app);
    }
}

pub(crate) fn reconcile(app: &mut App, ask: &AskKey) {
    if let Some(viewers) = app[&ATTENTION].viewers {
        (viewers.reconcile_file_comments)(app, ask);
    }
}

pub(crate) fn is_gone(app: &App, mark_id: u64) -> bool {
    app[&ATTENTION]
        .viewers
        .is_some_and(|viewers| (viewers.is_mark_gone)(app, mark_id))
}

/// Records the link and resolved file for a page opened from `ask` so multi-page comments stay ordered and jumpable.
pub(crate) fn record_opened_page(app: &mut App, ask: &AskKey, file: &PanelFile, link: &AttentionLink) {
    let review_key = attention_review_key(ask, file);
    record_opened_source(
        app,
        ask,
        review_key,
        OpenedSource::File(file.clone()),
        Some(link.clone()),
    );
}

/// Records a file reached by following an in-page link inside Attention's viewer, preserving any original question
/// link if that file was previously opened from the question.
pub(crate) fn record_navigated_page(app: &mut App, ask: &AskKey, file: &PanelFile) -> Option<AttentionLink> {
    let review_key = attention_review_key(ask, file);
    record_navigated_source(app, ask, review_key, OpenedSource::File(file.clone()))
}

/// Records a web address opened from a question link so multi-page comments stay ordered and jumpable.
pub(crate) fn record_opened_web_page(app: &mut App, ask: &AskKey, url: &str, link: &AttentionLink) {
    let review_key = attention_web_review_key(ask, url);
    record_opened_source(
        app,
        ask,
        review_key,
        OpenedSource::Web(canonical_web_url(url)),
        Some(link.clone()),
    );
}

/// Records a web address reached by following a link inside Attention's web view, preserving any original question link.
pub(crate) fn record_navigated_web_page(app: &mut App, ask: &AskKey, url: &str) -> Option<AttentionLink> {
    let review_key = attention_web_review_key(ask, url);
    record_navigated_source(app, ask, review_key, OpenedSource::Web(canonical_web_url(url)))
}

fn record_opened_source(
    app: &mut App,
    ask: &AskKey,
    review_key: String,
    source: OpenedSource,
    link: Option<AttentionLink>,
) {
    let pages = app[&ATTENTION].opened_pages.entry(ask.clone()).or_default();
    if let Some(existing) = pages.iter_mut().find(|page| page.review_key == review_key) {
        existing.source = source;
        existing.link = link;
    } else {
        pages.push(OpenedPage {
            review_key,
            source,
            link,
        });
    }
}

fn record_navigated_source(
    app: &mut App,
    ask: &AskKey,
    review_key: String,
    source: OpenedSource,
) -> Option<AttentionLink> {
    let pages = app[&ATTENTION].opened_pages.entry(ask.clone()).or_default();
    if let Some(existing) = pages.iter_mut().find(|page| page.review_key == review_key) {
        existing.source = source;
        return existing.link.clone();
    }
    pages.push(OpenedPage {
        review_key,
        source,
        link: None,
    });
    None
}

struct OrderedReview<'a> {
    review_key: String,
    source: OpenedSource,
    link: Option<AttentionLink>,
    review: &'a vibest_state::comments::Review,
}

fn ordered_reviews<'a>(app: &'a App, ask: &AskKey) -> Vec<OrderedReview<'a>> {
    let raw = app[&STORE].attention_reviews(ask);
    if raw.is_empty() {
        return vec![];
    }
    let known = app[&ATTENTION].opened_pages.get(ask);
    let mut out = Vec::with_capacity(raw.len());
    if let Some(pages) = known {
        for page in pages {
            if let Some(&(_, _, _, review)) = raw.iter().find(|(key, ..)| *key == page.review_key) {
                out.push(OrderedReview {
                    review_key: page.review_key.clone(),
                    source: page.source.clone(),
                    link: page.link.clone(),
                    review,
                });
            }
        }
    }
    for (key, on, path, review) in raw {
        if out.iter().any(|existing| existing.review_key == key) {
            continue;
        }
        let source = if on.is_none() && is_web_url(path) {
            OpenedSource::Web(canonical_web_url(path))
        } else {
            OpenedSource::File(PanelFile {
                path: path.to_owned(),
                on: on.map(str::to_owned),
                project: review.project.clone(),
                ..PanelFile::default()
            })
        };
        out.push(OrderedReview {
            review_key: key.to_owned(),
            source,
            link: None,
            review,
        });
    }
    out
}

/// All unsent comments across every HTML page, web page, Markdown document, and code file opened from `ask`, numbered
/// `1..=N`.
pub(crate) fn items(app: &App, ask: &AskKey) -> Vec<CardComment> {
    let reviews: Vec<_> = ordered_reviews(app, ask)
        .into_iter()
        .filter(|entry| entry.review.comments.iter().any(Comment::is_unsent))
        .collect();
    let file_paths: Vec<&str> = reviews
        .iter()
        .filter_map(|entry| match &entry.source {
            OpenedSource::File(file) => Some(file.path.as_str()),
            OpenedSource::Web(_) => None,
        })
        .collect();
    let mut file_names = distinct_file_names(&file_paths).into_iter();
    let labels: Vec<String> = reviews
        .iter()
        .map(|entry| match &entry.source {
            OpenedSource::File(_) => file_names.next().unwrap_or_default(),
            OpenedSource::Web(url) => web_display_name(url),
        })
        .collect();
    let multi_page = reviews.len() > 1;
    let place_fn = app[&ATTENTION].viewers.map(|viewers| viewers.comment_place);
    let mut out = vec![];
    let mut number = 0usize;
    for (entry, name) in reviews.into_iter().zip(labels) {
        let is_open_here = app[&ATTENTION]
            .viewers
            .and_then(|viewers| (viewers.loaded_text)(app, &entry.review_key))
            .is_some();
        for comment in entry.review.comments.iter().filter(|comment| comment.is_unsent()) {
            number += 1;
            let part = match &comment.anchor {
                Anchor::Page(page) if is_gone(app, page.mark_id) => GONE_PART.to_owned(),
                Anchor::Page(page) => page
                    .about
                    .as_ref()
                    .map(|about| page.shape.label(about))
                    .unwrap_or_else(|| name.clone()),
                Anchor::TextLines(lines) => match is_open_here {
                    true => {
                        let place = place_fn.and_then(|f| f(app, &entry.review_key, comment.id));
                        comment.location_label(place.as_ref(), false)
                    }
                    false => format_line_range(&(lines.start..=lines.end)),
                },
                Anchor::Passage(passage) => match is_open_here {
                    true => {
                        let place = place_fn.and_then(|f| f(app, &entry.review_key, comment.id));
                        comment.location_label(place.as_ref(), false)
                    }
                    false => format!("“{}”", short_quote(&passage.quote)),
                },
                Anchor::Lines(_) => name.clone(),
            };
            let subtitle = if multi_page { format!("{name} · {part}") } else { part };
            out.push(CardComment {
                review_key: entry.review_key.clone(),
                comment_id: comment.id,
                number,
                text: comment.text.clone(),
                subtitle,
                source: entry.source.clone(),
                link: entry.link.clone(),
            });
        }
    }
    out
}

fn answer_labels(app: &App, ask: &AskKey, entries: &[(&OpenedSource, Option<&AttentionLink>)]) -> Vec<String> {
    let file_entries: Vec<(usize, &PanelFile, Option<&AttentionLink>)> = entries
        .iter()
        .enumerate()
        .filter_map(|(idx, (source, link))| match source {
            OpenedSource::File(file) => Some((idx, file, *link)),
            OpenedSource::Web(_) => None,
        })
        .collect();
    let file_inputs: Vec<(&PanelFile, Option<&AttentionLink>)> =
        file_entries.iter().map(|(_, file, link)| (*file, *link)).collect();
    let file_labels = if file_inputs.is_empty() {
        vec![]
    } else {
        file_answer_labels(app, ask, &file_inputs)
    };
    let mut out = vec![String::new(); entries.len()];
    for ((idx, _, _), label) in file_entries.into_iter().zip(file_labels) {
        out[idx] = label;
    }
    for (idx, (source, _)) in entries.iter().enumerate() {
        if let OpenedSource::Web(url) = source {
            out[idx] = canonical_web_url(url);
        }
    }
    out
}

fn file_answer_labels(app: &App, ask: &AskKey, entries: &[(&PanelFile, Option<&AttentionLink>)]) -> Vec<String> {
    let waiting = app[&STORE].waiting().into_iter().find(|item| waiting_key(item) == *ask);
    let mut roots = known_roots(app, ask, waiting.as_ref());
    for (file, _) in entries {
        if let Some(dir) = file.project.as_ref().map(|fp| fp.directory.trim_end_matches('/'))
            && !dir.is_empty()
            && !roots.iter().any(|existing| existing == dir)
        {
            roots.push(dir.to_owned());
        }
    }
    roots.sort_by_key(|root| std::cmp::Reverse(root.len()));
    let question_targets: Vec<String> = waiting
        .as_ref()
        .map(|item| {
            super::links::in_place_links(app, item)
                .into_iter()
                .filter(|link| {
                    matches!(
                        link.kind,
                        AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document
                    )
                })
                .map(|link| clean_link_target(&link.target))
                .filter(|clean| !clean.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let paths: Vec<&str> = entries.iter().map(|(file, _)| file.path.as_str()).collect();
    let distinct = distinct_file_names(&paths);
    let rels: Vec<Option<String>> = entries
        .iter()
        .map(|(file, link)| {
            relative_in_roots(&file.path, &roots).map(str::to_owned).or_else(|| {
                let clean = clean_link_target(&(*link)?.target);
                (!clean.is_empty() && !clean.starts_with('/')).then_some(clean)
            })
        })
        .collect();

    entries
        .iter()
        .enumerate()
        .map(|(idx, (file, _))| {
            let name = file_name(&file.path);
            let rel = rels[idx].as_deref();
            let rel_is_unique = rel.is_some_and(|r| {
                !rels
                    .iter()
                    .enumerate()
                    .any(|(j, other)| j != idx && other.as_deref() == Some(r))
            });
            let other_targets: Vec<&str> = question_targets
                .iter()
                .map(String::as_str)
                .filter(|target| {
                    if file_name(target) != name {
                        return false;
                    }
                    if target.starts_with('/') {
                        *target != file.path.as_str()
                    } else {
                        match rel {
                            Some(rel) => rel != *target,
                            None => !file
                                .path
                                .strip_suffix(*target)
                                .is_some_and(|prefix| prefix.ends_with('/')),
                        }
                    }
                })
                .collect();
            let needs_question_disambiguation = !other_targets.is_empty()
                && (distinct[idx] == name
                    || other_targets.iter().any(|target| {
                        *target == distinct[idx]
                            || target
                                .strip_suffix(distinct[idx].as_str())
                                .is_some_and(|prefix| prefix.ends_with('/'))
                    }));
            if needs_question_disambiguation {
                if let Some(rel) = rel.filter(|_| rel_is_unique) {
                    return rel.to_owned();
                }
                let mut all = Vec::with_capacity(1 + other_targets.len());
                all.push(file.path.as_str());
                all.extend(other_targets);
                return distinct_file_names(&all)
                    .into_iter()
                    .next()
                    .unwrap_or_else(|| distinct[idx].clone());
            }
            distinct[idx].clone()
        })
        .collect()
}

/// Snapshots every unsent comment across all opened files of `ask` so an async answer job can format them once.
pub(crate) fn collect_for_answer(app: &mut App, ask: &AskKey) -> Vec<CollectedPage> {
    flush(app);
    let loaded = app[&ATTENTION].viewers.map(|viewers| viewers.loaded_text);
    let raw: Vec<(OrderedReview<'_>, Vec<(Comment, bool)>)> = ordered_reviews(app, ask)
        .into_iter()
        .filter_map(|entry| {
            let unsent: Vec<(Comment, bool)> = entry
                .review
                .comments
                .iter()
                .filter(|comment| comment.is_unsent())
                .map(|comment| {
                    let gone = comment.page().is_some_and(|page| is_gone(app, page.mark_id));
                    (comment.clone(), gone)
                })
                .collect();
            (!unsent.is_empty()).then_some((entry, unsent))
        })
        .collect();
    let label_inputs: Vec<(&OpenedSource, Option<&AttentionLink>)> = raw
        .iter()
        .map(|(entry, _)| (&entry.source, entry.link.as_ref()))
        .collect();
    let labels = answer_labels(app, ask, &label_inputs);
    raw.into_iter()
        .zip(labels)
        .map(|((entry, unsent), label)| {
            let text = match &entry.source {
                OpenedSource::File(_) => loaded.and_then(|f| f(app, &entry.review_key)),
                OpenedSource::Web(_) => None,
            };
            CollectedPage {
                review_key: entry.review_key,
                label,
                source: entry.source,
                loaded_text: text,
                comments: unsent,
            }
        })
        .collect()
}

/// Reads any non-open file text needed for line numbers or passage matching one file at a time and formats all
/// collected comments into plain text blocks.
pub(crate) async fn format_collected(exec: Exec, pages: &[CollectedPage]) -> String {
    let mut out = String::new();
    for page in pages {
        let (body, doc): (Cow<'_, str>, Option<Cow<'_, str>>) = match &page.source {
            OpenedSource::Web(_) => (Cow::Borrowed(""), None),
            OpenedSource::File(file) => match &page.loaded_text {
                Some((text, document)) => (Cow::Borrowed(text.as_str()), document.as_deref().map(Cow::Borrowed)),
                None => match read_file(&exec, file).await {
                    Content::Text { text, document } => (Cow::Owned(text), document.map(Cow::Owned)),
                    _ => (Cow::Borrowed(""), None),
                },
            },
        };
        let entries: Vec<(&Comment, bool)> = page.comments.iter().map(|(comment, gone)| (comment, *gone)).collect();
        out += &attention_file_comments_message(&page.label, &body, doc.as_deref(), &entries);
    }
    out
}

/// Polls any pending jump to a comment's mark once its page finishes loading.
pub(crate) fn poll_reveal(app: &mut App, tx: &mut Tx) -> bool {
    let Some(pending) = app[&ATTENTION].pending_reveal.clone() else {
        return false;
    };
    let Some(viewers) = app[&ATTENTION].viewers else {
        app[&ATTENTION].pending_reveal = None;
        return false;
    };
    if (viewers.reveal_file_comment)(app, &pending.review_key, pending.comment_id, tx) {
        app[&ATTENTION].pending_reveal = None;
        return true;
    }
    false
}

/// Dismisses `ask` directly when no page comments or unfinished drawings exist, or asks once before dropping them.
pub(crate) fn dismiss_with_check(app: &mut App, ask: AskKey, project_id: String, tx: &mut Tx) {
    if let Some(viewers) = app[&ATTENTION].viewers {
        (viewers.sync_file_comment_words)(app);
    }
    let drawing = app[&ATTENTION]
        .viewers
        .and_then(|viewers| (viewers.drawing_ask)(app))
        .as_ref()
        == Some(&ask);
    let unsent = app[&STORE].unsent_attention_comment_count(&ask) + usize::from(drawing);
    if unsent == 0 {
        super::resolve_dismiss(app, &ask, &project_id, tx);
        return;
    }
    let words = match unsent {
        1 => "You have 1 comment on this question that has not been sent. Dismissing drops it.".to_owned(),
        n => format!("You have {n} comments on this question that have not been sent. Dismissing drops them."),
    };
    dialog::confirm(
        app,
        "Dismiss with unsent comments?",
        words,
        "Dismiss",
        move |app, tx| super::resolve_dismiss(app, &ask, &project_id, tx),
    );
}

/// Jumps from a row in the answer card's comment list to that comment's page and element mark.
#[allow(clippy::too_many_arguments)]
pub(crate) fn open_place(
    app: &mut App,
    place: &Place,
    ask: &AskKey,
    review_key: String,
    comment_id: u64,
    source: OpenedSource,
    link: Option<AttentionLink>,
    tx: &mut Tx,
) {
    if let Some(scope) = app[&ATTENTION].scopes.get_mut(place) {
        scope.comments_list_open = false;
    }
    let revealed = app[&ATTENTION]
        .viewers
        .is_some_and(|viewers| (viewers.reveal_file_comment)(app, &review_key, comment_id, tx));
    if revealed {
        super::fold_card_if_open(app, place);
        return;
    }
    match source {
        OpenedSource::File(file) => super::open_file(app, place, ask, file, link),
        OpenedSource::Web(url) => super::open_web(app, place, ask, url, link),
    }
    app[&ATTENTION].pending_reveal = Some(PendingReveal { review_key, comment_id });
}

/// Removes one comment from the answer card's list and updates marks on any open page.
pub(crate) fn remove_item(app: &mut App, place: &Place, ask: &AskKey, review_key: &str, comment_id: u64) {
    app[&STORE].remove_comment(review_key, comment_id);
    reconcile(app, ask);
    if count(app, ask) == 0
        && let Some(scope) = app[&ATTENTION].scopes.get_mut(place)
    {
        scope.comments_list_open = false;
    }
}

/// Compact `"2 comments"` button shown on the floating answer card handle (folded and unfolded) and on the closed
/// agent line when comments are kept.
pub(crate) fn pill_button(place: &Place, kept: usize, is_open: bool, opens_up: bool, p: &Palette) -> Option<El> {
    if kept == 0 {
        return None;
    }
    let label = plural(kept);
    let target = place.clone();
    let chevron = if opens_up == is_open {
        &icons::CHEVRON_DOWN
    } else {
        &icons::CHEVRON_UP
    };
    let btn = row()
        .key("attention-card-comments")
        .role("button")
        .label(label.clone())
        .h(BUTTON_XS_HEIGHT)
        .px(SPACING_2)
        .gap(SPACING_1)
        .radius(BUTTON_XS_ROUNDED)
        .center_y()
        .focusable(true)
        .expanded(is_open)
        .hover_group()
        .child(
            text(label)
                .font(TEXT_XS_MEDIUM)
                .color(if is_open { p.foreground } else { p.muted_foreground })
                .group_color(p.foreground),
        )
        .child(
            icon(chevron, SIZE_ICON_SM)
                .color(if is_open { p.foreground } else { p.muted_foreground })
                .group_color(p.foreground),
        )
        .on_press(move |app: &mut App| super::toggle_comments_list(app, &target));
    Some(match is_open {
        true => btn.fill(p.selected),
        false => btn.hover_fill(p.accent),
    })
}

/// Scrollable popover listing every unsent page comment kept on `ask`, with jump-to-place and remove actions.
pub(crate) fn list_popover(
    app: &App,
    place: &Place,
    ask: &AskKey,
    max_w: f32,
    max_h: f32,
    k: &Kit,
    p: &Palette,
) -> Option<El> {
    let list = items(app, ask);
    if list.is_empty() {
        return None;
    }
    let width = SIZE_POPOVER.min(max_w.max(MIN_LIST_W));
    let height = max_h.max(MIN_LIST_H);
    let rows = list.into_iter().map(|item| {
        let open_place_arg = place.clone();
        let open_ask = ask.clone();
        let open_key = item.review_key.clone();
        let open_id = item.comment_id;
        let open_source = item.source.clone();
        let open_link = item.link.clone();
        let rem_place = place.clone();
        let rem_ask = ask.clone();
        let rem_key = item.review_key;
        let rem_id = item.comment_id;
        let num = item.number;
        let badge = el()
            .size(SIZE_TILE_SM, SIZE_TILE_SM)
            .mt(SPACING_0_5)
            .radius(SIZE_TILE_SM / 2.0)
            .fill(p.link)
            .center()
            .child(text(num.to_string()).font(BADGE_TYPOGRAPHY).color(p.link_foreground));
        let words = col()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .child(
                text(item.text.as_str())
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap()
                    .w_full(),
            )
            .child(
                text(item.subtitle.as_str())
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .truncate()
                    .w_full()
                    .key(format!("attention-comment-part-{num}")),
            );
        let open_row = row()
            .key(format!("attention-comment-open-{num}"))
            .role("button")
            .label(format!("Comment {num}: {}, {}", item.text, item.subtitle))
            .focusable(true)
            .focus_ring(BORDER_FOCUS, -BORDER_FOCUS, p.ring)
            .cursor(Cursor::Pointer)
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .items_start()
            .gap(SPACING_2)
            .px(SPACING_2)
            .py(SPACING_1)
            .radius(RADIUS_MD)
            .hover_fill(p.accent)
            .on_press(move |app: &mut App, tx: &mut Tx| {
                open_place(
                    app,
                    &open_place_arg,
                    &open_ask,
                    open_key.clone(),
                    open_id,
                    open_source.clone(),
                    open_link.clone(),
                    tx,
                );
            })
            .child(badge)
            .child(words);
        let remove = inline_icon_button(&icons::X, "Remove", false)
            .on_press(move |app: &mut App| remove_item(app, &rem_place, &rem_ask, &rem_key, rem_id))
            .build(k)
            .key(format!("attention-comment-remove-{num}"))
            .mt(SPACING_1);
        at_once(
            row()
                .key(format!("attention-comment-item-{num}"))
                .w_full()
                .items_start()
                .gap(SPACING_0_5)
                .child(open_row)
                .child(remove),
        )
    });

    let inner = col()
        .w_full()
        .max_h(height)
        .padding(SPACING_1)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(rows);
    Some(
        popover::raised(
            k,
            col().w(width).clip_rounded(RADIUS_LG).child(k.scroll_bar(inner)),
            RADIUS_LG,
        )
        .key("attention-comments-list")
        .role("region")
        .label("Comments on this question")
        .hit(),
    )
}
