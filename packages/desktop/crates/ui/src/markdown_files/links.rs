//! Shared link icons, link styling, gone-file handling, long-filename truncation, bare-file detection, and
//! visibility-gated favicon/GitHub fetches across Attention, conversations, pull requests, and Markdown documents.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::rc::Rc;

use rune::memo::digest;
use rune::{InlineAlign, InlineBox, IntersectionSpec, LinkPaint, Span, SurfaceFit, Tx, el};
use rune_kit::markdown::{InlineBoxItem, InlineDecorations, InputEdit, TextLink};
use rune_kit::{Kit, Markdown};
use vibest_kernel::App;
use vibest_state::attention_links::{AttentionLinkKind, attention_link, web_origin};
use vibest_state::github_links::{
    FaviconImage, GitHubIssueState, MAX_FILE_LABEL_CHARS, github_issue, middle_truncate_file,
};
use vibest_state::markdown_files::{
    DocumentIndex, LinkFileState, Machine, Scope, find_text_paths, fit_image, reads_as_path,
};
use vibest_state::pulls::PullState;

use super::{
    HOOKS, Hooks, TABLE_MARKER, TableSlot, cached_index, decode_table_slot, edits_transform, indexed_key,
    picture_button,
};
use crate::link_tiles::{self, TileSpec};
use crate::style::{BORDER_LINE, SIZE_ICON_SM, SIZE_TILE_SM, SPACING_1, TEXT_SM_MEDIUM};
use crate::theme::Palette;
use crate::{apps, still, things};

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
enum PendingFetch {
    Favicon(String),
    Pull(String, u64),
    GitHubIssue(String, u64),
}

pub(super) struct TableLayout {
    pub max_w: f32,
    pub max_h: f32,
    pub image_key: String,
}

type LinkPressHandler = Box<dyn Fn(&mut App, &str, &mut Tx)>;

/// Whether `words` contains any link that Attention draws (reusing `INDEX_CACHE` without re-parsing).
pub fn has_drawn_link(app: &App, words: &str, is_known_session: impl Fn(&str) -> bool) -> bool {
    let (_, indexed) = cached_index(app, words);
    indexed.has_drawn_link(is_known_session)
}

/// Canonical icon tile decision shared by inline Markdown links and hover still footers.
pub fn resolve_tile(
    url: &str,
    sessions: &HashMap<String, String>,
    file_state: LinkFileState,
    pull_state: impl Fn(&str, u64) -> Option<PullState>,
    github_issue_state: impl Fn(&str, u64) -> Option<GitHubIssueState>,
    favicon: impl Fn(&str) -> Option<FaviconImage>,
) -> Option<TileSpec> {
    let parsed = attention_link(url)?;
    match parsed.kind {
        AttentionLinkKind::Agent => {
            let harness = sessions.get(&parsed.target)?;
            Some(TileSpec::Thing(apps::row_of(harness)))
        }
        AttentionLinkKind::Issue => Some(TileSpec::Thing(&things::ISSUE)),
        AttentionLinkKind::Pull => {
            let repo = parsed.repository.as_deref()?;
            let number = parsed.number?;
            let state = pull_state(repo, number).unwrap_or(PullState::Open);
            Some(TileSpec::Thing(match state {
                PullState::Open => &things::PULL_REQUEST_OPEN,
                PullState::Draft => &things::PULL_REQUEST_DRAFT,
                PullState::Merged => &things::PULL_REQUEST_MERGED,
                PullState::Closed => &things::PULL_REQUEST_CLOSED,
            }))
        }
        AttentionLinkKind::Web => {
            if let Some(gh) = github_issue(&parsed.target) {
                let state = github_issue_state(&gh.repository, gh.number).unwrap_or(GitHubIssueState::Open);
                return Some(TileSpec::Thing(match state {
                    GitHubIssueState::Open => &things::GITHUB_ISSUE_OPEN,
                    GitHubIssueState::Closed => &things::GITHUB_ISSUE_CLOSED,
                }));
            }
            if let Some(origin) = web_origin(&parsed.target)
                && let Some(img) = favicon(&origin)
            {
                return Some(TileSpec::Favicon(img));
            }
            Some(TileSpec::Globe)
        }
        AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document => {
            if file_state == LinkFileState::Missing {
                return Some(TileSpec::GoneFile);
            }
            if file_state == LinkFileState::Folder || url.trim().ends_with('/') {
                return Some(TileSpec::Thing(&things::FOLDER));
            }
            Some(TileSpec::Thing(things::for_file(&parsed.name)))
        }
    }
}

/// Resolves the icon tile for `url` from the live app caches (used by hover still footers).
pub fn link_tile_spec(app: &App, scope: &Scope, url: &str, override_state: Option<LinkFileState>) -> Option<TileSpec> {
    let hooks = app[&HOOKS];
    let sessions = if url.contains("ses_") {
        hooks.map(|h| (h.known_sessions)(app, scope)).unwrap_or_default()
    } else {
        HashMap::new()
    };
    let file_state = override_state
        .or_else(|| hooks.map(|h| (h.cached_link_file)(app, scope, url)))
        .unwrap_or(LinkFileState::Unknown);
    resolve_tile(
        url,
        &sessions,
        file_state,
        |repo, num| hooks.and_then(|h| (h.pull_state)(app, repo, num)),
        |repo, num| hooks.and_then(|h| (h.github_issue_state)(app, repo, num)),
        |origin| hooks.and_then(|h| (h.favicon)(app, origin)),
    )
}

/// Attaches the shared link icons, styling, bare-file detection, gone-file handling, hover still, and visibility-gated
/// fetches for Attention Markdown (preserving Attention's in-place press handler and `MissingImage::AltText`).
#[allow(clippy::too_many_arguments)]
pub fn attach_attention(
    app: &App,
    drawn: Markdown,
    words: &str,
    caption: bool,
    still_key: impl Hash,
    scope: Scope,
    resolve_scope: impl Fn(&App) -> Scope + 'static,
    fallback_sessions: impl FnOnce() -> HashMap<String, String>,
    on_link: impl Fn(&mut App, &str, &mut Tx) + 'static,
    k: &Kit,
) -> Markdown {
    let (_, indexed) = cached_index(app, words);
    let (drawn, _, _) = attach_unified(
        app,
        drawn,
        words,
        Some(&indexed),
        Vec::new(),
        Vec::new(),
        None,
        scope,
        caption,
        still_key,
        resolve_scope,
        Some(fallback_sessions),
        Some(Box::new(on_link)),
        k,
    );
    drawn
}

#[allow(clippy::too_many_arguments)]
pub(super) fn attach_unified(
    app: &App,
    mut drawn: Markdown,
    words: &str,
    indexed: Option<&DocumentIndex>,
    image_edits: Vec<InputEdit>,
    table_slots: Vec<TableSlot>,
    table_layout: Option<TableLayout>,
    scope: Scope,
    caption: bool,
    still_key: impl Hash,
    resolve_still_scope: impl Fn(&App) -> Scope + 'static,
    fallback_sessions: Option<impl FnOnce() -> HashMap<String, String>>,
    custom_on_link: Option<LinkPressHandler>,
    k: &Kit,
) -> (Markdown, Vec<InputEdit>, HashSet<String>) {
    let hooks = app[&HOOKS];
    let p = k.ext::<Palette>();
    let tile_size = if caption { SIZE_ICON_SM } else { SIZE_TILE_SM };
    let sessions: Rc<HashMap<String, String>> = Rc::new(if words.contains("ses_") {
        match hooks {
            Some(h) => (h.known_sessions)(app, &scope),
            None => fallback_sessions.map_or_else(HashMap::new, |f| f()),
        }
    } else {
        HashMap::new()
    });

    let mut file_states: HashMap<String, LinkFileState> = HashMap::new();
    let mut gone: HashSet<String> = HashSet::new();
    let mut pull_states: HashMap<(String, u64), PullState> = HashMap::new();
    let mut issue_states: HashMap<(String, u64), GitHubIssueState> = HashMap::new();
    let mut favicons: HashMap<String, FaviconImage> = HashMap::new();
    let mut pending_fetches: HashMap<String, PendingFetch> = HashMap::new();
    let mut combined_edits = image_edits;
    let had_image_edits = !combined_edits.is_empty();

    if let Some(indexed) = indexed {
        if let Some(h) = hooks {
            drawn = attach_file_paths(app, drawn, &indexed.code_paths, &indexed.text_paths, &scope, h, &p);

            let mut file_urls = Vec::new();
            let mut seen_file_urls = HashSet::new();
            for link in &indexed.links {
                if let Some(parsed) = attention_link(&link.url)
                    && matches!(
                        parsed.kind,
                        AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document
                    )
                    && seen_file_urls.insert(link.url.as_str())
                {
                    file_urls.push(link.url.clone());
                }
            }
            if !file_urls.is_empty() {
                file_states = (h.link_files)(app, &scope, &file_urls);
                for (url, state) in &file_states {
                    if *state == LinkFileState::Missing {
                        gone.insert(url.clone());
                    }
                }
            }

            for link in &indexed.links {
                let Some(parsed) = attention_link(&link.url) else {
                    continue;
                };
                match parsed.kind {
                    AttentionLinkKind::Pull => {
                        if let (Some(repo), Some(num)) = (&parsed.repository, parsed.number) {
                            let repo_lower = repo.to_ascii_lowercase();
                            if let Some(state) = (h.pull_state)(app, &repo_lower, num) {
                                pull_states.insert((repo_lower, num), state);
                            } else if !(h.is_pull_requested)(app, &repo_lower, num) {
                                pending_fetches
                                    .entry(link.url.clone())
                                    .or_insert_with(|| PendingFetch::Pull(repo_lower, num));
                            }
                        }
                    }
                    AttentionLinkKind::Web => {
                        if let Some(gh) = github_issue(&parsed.target) {
                            if let Some(state) = (h.github_issue_state)(app, &gh.repository, gh.number) {
                                issue_states.insert((gh.repository, gh.number), state);
                            } else if !(h.is_issue_requested)(app, &gh.repository, gh.number) {
                                pending_fetches
                                    .entry(link.url.clone())
                                    .or_insert_with(|| PendingFetch::GitHubIssue(gh.repository, gh.number));
                            }
                        } else if let Some(origin) = web_origin(&parsed.target) {
                            if let Some(img) = (h.favicon)(app, &origin) {
                                favicons.insert(origin, img);
                            } else if !(h.is_favicon_requested)(app, &origin) {
                                pending_fetches
                                    .entry(link.url.clone())
                                    .or_insert_with(|| PendingFetch::Favicon(origin));
                            }
                        }
                    }
                    _ => {}
                }
            }
        }

        let mut link_edits = Vec::new();
        for link in &indexed.links {
            if link.label_range.is_empty()
                || combined_edits
                    .iter()
                    .any(|e| e.range.start < link.label_range.end && link.label_range.start < e.range.end)
            {
                continue;
            }
            let is_file = attention_link(&link.url).is_some_and(|p| {
                matches!(
                    p.kind,
                    AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document
                )
            });
            let is_gone = gone.contains(&link.url);
            let truncated = (is_file && link.plain_label && reads_as_path(link.label.trim()))
                .then(|| middle_truncate_file(link.label.trim(), MAX_FILE_LABEL_CHARS))
                .flatten();
            if is_gone && !link.struck {
                let inner = truncated
                    .as_deref()
                    .or_else(|| words.get(link.label_range.clone()))
                    .unwrap_or(link.label.as_str());
                link_edits.push(InputEdit::new(link.label_range.clone(), format!("~~{inner}~~")));
            } else if let Some(short) = truncated {
                link_edits.push(InputEdit::new(link.label_range.clone(), short));
            }
        }
        let had_link_edits = !link_edits.is_empty();
        combined_edits.extend(link_edits);
        if had_image_edits || had_link_edits {
            let existing_len = combined_edits.len();
            for html in &indexed.html_edits {
                if !combined_edits[..existing_len]
                    .iter()
                    .any(|e| html.range.start < e.range.end && e.range.start < html.range.end)
                {
                    combined_edits.push(InputEdit::new(html.range.clone(), html.replacement.clone()));
                }
            }
            combined_edits.sort_by_key(|e| (e.range.start, e.range.end));
            drawn = drawn.input_transform(edits_transform(words.len(), combined_edits.clone()));
        }
    }

    let links_version = hooks.map_or(0, |h| (h.links_version)(app));
    let mut state_sig: Vec<(&str, LinkFileState)> = file_states.iter().map(|(k, v)| (k.as_str(), *v)).collect();
    state_sig.sort_by_key(|(k, _)| *k);
    let mark_key = digest(&(
        k.dark,
        caption,
        links_version,
        sessions.len(),
        &state_sig,
        pull_states.len(),
        issue_states.len(),
        favicons.len(),
    ));

    let renderer = link_tiles::renderer(app);
    let dark = k.dark;
    let muted_fg = p.muted_foreground;
    let fg = p.foreground;
    let sessions_for_mark = sessions.clone();
    let gone_for_style = gone.clone();
    drawn = drawn
        .link_mark_key(mark_key)
        .link_mark(move |url| {
            let fstate = file_states.get(url).copied().unwrap_or(LinkFileState::Unknown);
            let spec = resolve_tile(
                url,
                &sessions_for_mark,
                fstate,
                |repo, num| pull_states.get(&(repo.to_ascii_lowercase(), num)).copied(),
                |repo, num| issue_states.get(&(repo.to_ascii_lowercase(), num)).copied(),
                |origin| favicons.get(origin).cloned(),
            )?;
            renderer.inline_icon(&spec, tile_size, dark, muted_fg)
        })
        .link_style(move |url| {
            if gone_for_style.contains(url) {
                let resting = Span::new(0, 0).weight(TEXT_SM_MEDIUM.weight).color(muted_fg);
                Some((resting, LinkPaint::new()))
            } else {
                let resting = Span::new(0, 0).weight(TEXT_SM_MEDIUM.weight).color(fg);
                let hover = LinkPaint::new()
                    .underline(muted_fg)
                    .underline_thickness(BORDER_LINE)
                    .underline_offset(SPACING_1);
                Some((resting, hover))
            }
        });

    if !table_slots.is_empty() || !pending_fetches.is_empty() {
        let pending_sig = {
            let mut pending_keys: Vec<&str> = pending_fetches.keys().map(String::as_str).collect();
            pending_keys.sort_unstable();
            digest(&pending_keys)
        };
        let table_key = table_layout.as_ref().map(|tl| {
            let ids: Vec<u64> = table_slots.iter().map(|slot| slot.id).collect();
            (ids, tl.max_w.to_bits(), tl.max_h.to_bits(), tl.image_key.clone())
        });
        let inline_key = (table_key, pending_sig);
        let scope_for_inline = scope.clone();
        drawn = drawn
            .on_inline_text_key(inline_key)
            .on_inline_text(move |ctx, content| {
                let mut out = InlineDecorations::new();
                if let Some(tl) = &table_layout {
                    for run in ctx.plain_runs() {
                        let slice = &content[run.clone()];
                        let mut pos = 0usize;
                        while let Some(rel) = slice[pos..].find(TABLE_MARKER) {
                            let start = pos + rel;
                            let after = start + TABLE_MARKER.len();
                            let Some((slot_idx, len)) = decode_table_slot(&slice[after..]) else {
                                pos = after;
                                continue;
                            };
                            let end = after + len;
                            if let Some(pic) = table_slots.get(slot_idx) {
                                let intrinsic = pic.image.intrinsic_size().unwrap_or_default();
                                let [w, h] = fit_image(intrinsic, tl.max_w, tl.max_h);
                                if w > 0.0 && h > 0.0 {
                                    let button = picture_button(
                                        el().size(w, h)
                                            .radius(4.0)
                                            .pixels_fit(pic.image.pixels(), SurfaceFit::Fit),
                                        indexed_key(&tl.image_key, &pic.src, pic.nth),
                                        &pic.name,
                                        Some(pic.path.clone()),
                                        scope_for_inline.clone(),
                                    );
                                    let slot = InlineBox::new(w, h).align(InlineAlign::TextCenter);
                                    out.push_inline_box(
                                        InlineBoxItem::replace(run.start + start..run.start + end, slot, button)
                                            .copy_replaced(false)
                                            .a11y_exclude_replaced(true),
                                    );
                                }
                            }
                            pos = end;
                        }
                    }
                }
                if !pending_fetches.is_empty() {
                    let mut seen_block = HashSet::new();
                    for &(_, end, ref url) in ctx.links() {
                        let Some(fetch) = pending_fetches.get(url) else {
                            continue;
                        };
                        if !seen_block.insert(fetch) {
                            continue;
                        }
                        let fetch = fetch.clone();
                        let scope = scope_for_inline.clone();
                        let sentinel = el().size(0.0, 0.0).a11y_hidden().on_intersection(
                            IntersectionSpec::new(),
                            move |app: &mut App, entry, tx| {
                                if !entry.is_intersecting {
                                    tx.live_only();
                                    return;
                                }
                                if !request_pending(app, &scope, &fetch) {
                                    tx.live_only();
                                }
                            },
                        );
                        let slot = InlineBox::new(0.0, 0.0).keep_with_prev(true);
                        out.push_inline_box(InlineBoxItem::at(end, slot, sentinel));
                    }
                }
                out
            });
    }

    drawn = still::watch(
        words,
        drawn,
        still_key,
        resolve_still_scope,
        words.contains("ses_").then_some(sessions),
    );

    if let Some(on_link) = custom_on_link {
        let mut gone_sorted: Vec<&str> = gone.iter().map(String::as_str).collect();
        gone_sorted.sort_unstable();
        let gone_for_press = gone.clone();
        drawn = drawn.on_link_key((scope, digest(&gone_sorted))).on_link_tx(
            move |app: &mut App, url: &str, tx: &mut Tx| {
                if gone_for_press.contains(url) {
                    return;
                }
                still::close(app);
                on_link(app, url, tx);
            },
        );
    }

    (drawn, combined_edits, gone)
}

fn request_pending(app: &mut App, scope: &Scope, fetch: &PendingFetch) -> bool {
    let Some(h) = app[&HOOKS] else {
        return false;
    };
    match fetch {
        PendingFetch::Favicon(origin) => (h.request_favicon)(app, origin),
        PendingFetch::Pull(repo, num) => (h.request_pull_state)(app, scope, repo, *num),
        PendingFetch::GitHubIssue(repo, num) => (h.request_github_issue)(app, scope, repo, *num),
    }
}

fn attach_file_paths(
    app: &App,
    mut drawn: Markdown,
    code_candidates: &[String],
    text_candidates: &[String],
    scope: &Scope,
    hooks: Hooks,
    p: &Palette,
) -> Markdown {
    if scope.machine == Machine::Unavailable || (code_candidates.is_empty() && text_candidates.is_empty()) {
        return drawn;
    }
    let mut all_candidates = Vec::with_capacity(code_candidates.len() + text_candidates.len());
    let mut seen = HashSet::new();
    for candidate in code_candidates.iter().chain(text_candidates) {
        if seen.insert(candidate.as_str()) {
            all_candidates.push(candidate.clone());
        }
    }
    let existing = (hooks.code_paths)(app, scope, &all_candidates);
    if existing.is_empty() {
        return drawn;
    }
    if code_candidates.iter().any(|candidate| existing.contains(candidate)) {
        let code_existing: HashSet<String> = code_candidates
            .iter()
            .filter(|candidate| existing.contains(*candidate))
            .cloned()
            .collect();
        drawn = drawn.code_link(p.foreground, move |code| {
            let trimmed = code.trim();
            code_existing.contains(trimmed).then(|| trimmed.to_owned())
        });
    }
    let mut text_existing: Vec<String> = text_candidates
        .iter()
        .filter(|candidate| existing.contains(*candidate))
        .cloned()
        .collect();
    if !text_existing.is_empty() {
        text_existing.sort();
        let text_set: HashSet<String> = text_existing.iter().cloned().collect();
        drawn = drawn.text_links(text_existing, move |run| {
            find_text_paths(run)
                .into_iter()
                .filter(|(_, path)| text_set.contains(path))
                .map(
                    |(range, path)| match middle_truncate_file(&path, MAX_FILE_LABEL_CHARS) {
                        Some(short) => TextLink::new(range, path).text(short),
                        None => TextLink::new(range, path),
                    },
                )
                .collect()
        });
    }
    drawn
}
