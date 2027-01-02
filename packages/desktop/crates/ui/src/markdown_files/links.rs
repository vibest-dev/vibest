//! Shared link tiles (`InlineBox` at link start with `keep_with_next`), link styling, gone-file handling,
//! long-filename truncation, bare-file detection, and visibility-gated favicon/GitHub fetches across Attention,
//! conversations, pull requests, and Markdown documents.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::rc::Rc;

use rune::memo::digest;
use rune::{Cursor, Image, InlineAlign, InlineBox, IntersectionSpec, LinkPaint, Span, SurfaceFit, Tx, el, row};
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

use super::{
    HOOKS, Hooks, LinkMeta, LinkMetaKey, TABLE_MARKER, TableSlot, cached_index, decode_table_slot, edits_transform,
    indexed_key, picture_button,
};
use crate::link_tiles::{TileSpec, tile_el};
use crate::style::{BORDER_LINE, SIZE_TILE_SM, SIZE_TILE_XS, SPACING_1, TEXT_SM_MEDIUM};
use crate::theme::Palette;
use crate::{apps, parts, still, things, tile};

pub(super) type PressFn = Rc<dyn Fn(&mut App, &str, &mut Tx)>;
pub(super) type ScopeFn = Box<dyn Fn(&App) -> Scope>;

pub(super) struct TableData {
    pub slots: Vec<TableSlot>,
    pub max_w: f32,
    pub max_h: f32,
    pub image_key: String,
}

pub(super) struct AttachLinks<'a> {
    pub words: &'a str,
    pub indexed: Option<&'a DocumentIndex>,
    pub image_edits: Vec<InputEdit>,
    pub table: Option<TableData>,
    pub scope: Scope,
    pub revision: &'a str,
    pub caption: bool,
    pub still_key: (u64, u64),
    pub resolve_still_scope: ScopeFn,
    pub fallback_sessions: Option<HashMap<String, String>>,
    pub press_key: (u64, u64),
    pub on_press: PressFn,
}

#[derive(Clone)]
pub(super) struct LinkDecision {
    pub tile: TileSpec,
    pub request: Option<LinkMetaKey>,
    pub is_file: bool,
    pub is_gone: bool,
    pub sig: (u64, u64),
}

impl LinkDecision {
    fn of(tile: TileSpec, sig: (u64, u64)) -> Self {
        Self {
            tile,
            request: None,
            is_file: false,
            is_gone: false,
            sig,
        }
    }
}

/// Whether `words` contains any link that Attention draws (reusing `INDEX_CACHE` without re-parsing).
pub fn has_drawn_link(app: &App, words: &str, is_known_session: impl Fn(&str) -> bool) -> bool {
    cached_index(app, words).1.has_drawn_link(is_known_session)
}

/// Canonical per-URL decision (tile, optional visibility-gated fetch, file/gone flags, and memo signature) shared by
/// inline Markdown links, streaming fallbacks, and hover still footers.
pub(super) fn decide_link(
    url: &str,
    sessions: &HashMap<String, String>,
    file_state: LinkFileState,
    lookup: impl Fn(&LinkMetaKey) -> LinkMeta,
    rgba_image: impl Fn(&FaviconImage) -> Option<Image>,
) -> Option<LinkDecision> {
    let parsed = attention_link(url)?;
    Some(match parsed.kind {
        AttentionLinkKind::Agent => {
            let row = apps::row_of(sessions.get(&parsed.target)?);
            LinkDecision::of(TileSpec::Thing(row), digest(&(0u8, row.id)))
        }
        AttentionLinkKind::Issue => LinkDecision::of(TileSpec::Thing(&things::ISSUE), digest(&(1u8, "issue"))),
        AttentionLinkKind::Pull => {
            let key = LinkMetaKey::Pull(parsed.repository.as_deref()?.to_ascii_lowercase(), parsed.number?);
            match lookup(&key) {
                LinkMeta::Pull(state) => {
                    let row = parts::pull_thing(state);
                    LinkDecision::of(TileSpec::Thing(row), digest(&(2u8, row.id)))
                }
                LinkMeta::Unasked => LinkDecision {
                    request: Some(key),
                    ..LinkDecision::of(TileSpec::PullUnknown, digest(&(2u8, "unknown", true)))
                },
                _ => LinkDecision::of(TileSpec::PullUnknown, digest(&(2u8, "unknown", false))),
            }
        }
        AttentionLinkKind::Web => {
            if let Some(gh) = github_issue(&parsed.target) {
                let key = LinkMetaKey::GitHubIssue(gh.repository, gh.number);
                match lookup(&key) {
                    LinkMeta::GitHubIssue(state) => {
                        let row = match state {
                            GitHubIssueState::Open => &things::GITHUB_ISSUE_OPEN,
                            GitHubIssueState::Closed => &things::GITHUB_ISSUE_CLOSED,
                        };
                        LinkDecision::of(TileSpec::Thing(row), digest(&(3u8, row.id)))
                    }
                    LinkMeta::Unasked => LinkDecision {
                        request: Some(key),
                        ..LinkDecision::of(TileSpec::GitHubIssueUnknown, digest(&(3u8, "unknown", true)))
                    },
                    _ => LinkDecision::of(TileSpec::GitHubIssueUnknown, digest(&(3u8, "unknown", false))),
                }
            } else if let Some(origin) = web_origin(&parsed.target) {
                let key = LinkMetaKey::Favicon(origin);
                match lookup(&key) {
                    LinkMeta::Favicon(fav) => match rgba_image(&fav) {
                        Some(image) => {
                            let sig = digest(&(4u8, fav.id, fav.opaque, image.is_ready()));
                            LinkDecision::of(
                                TileSpec::Favicon {
                                    image,
                                    opaque: fav.opaque,
                                },
                                sig,
                            )
                        }
                        None => LinkDecision::of(TileSpec::Globe, digest(&(5u8, false))),
                    },
                    LinkMeta::Unasked => LinkDecision {
                        request: Some(key),
                        ..LinkDecision::of(TileSpec::Globe, digest(&(5u8, true)))
                    },
                    _ => LinkDecision::of(TileSpec::Globe, digest(&(5u8, false))),
                }
            } else {
                LinkDecision::of(TileSpec::Globe, digest(&(5u8, false)))
            }
        }
        AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document => {
            let (tile, is_gone, tag) = if file_state == LinkFileState::Missing {
                (TileSpec::GoneFile, true, "gone")
            } else if file_state == LinkFileState::Folder || url.trim().ends_with('/') {
                (TileSpec::Thing(&things::FOLDER), false, things::FOLDER.id)
            } else {
                let row = things::for_file(&parsed.name);
                (TileSpec::Thing(row), false, row.id)
            };
            LinkDecision {
                is_file: true,
                is_gone,
                ..LinkDecision::of(tile, digest(&(6u8, tag)))
            }
        }
    })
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
    let lookup = |key: &LinkMetaKey| hooks.map_or(LinkMeta::Pending, |h| (h.lookup_meta)(app, key));
    decide_link(url, &sessions, file_state, lookup, |fav| {
        tile::rgba_image(app, fav.id, fav.width, fav.height, fav.rgba.clone())
    })
    .map(|d| d.tile)
}

/// Attaches the shared link tiles, styling, bare-file detection, gone-file handling, hover still, and visibility-gated
/// fetches for Attention Markdown (preserving Attention's in-place press handler and `MissingImage::AltText`).
#[allow(clippy::too_many_arguments)]
pub fn attach_attention(
    app: &App,
    drawn: Markdown,
    words: &str,
    revision: &str,
    caption: bool,
    still_key: impl Hash,
    scope: Scope,
    resolve_scope: impl Fn(&App) -> Scope + 'static,
    fallback_sessions: HashMap<String, String>,
    press_key: impl Hash,
    on_link: impl Fn(&mut App, &str, &mut Tx) + 'static,
    k: &Kit,
) -> Markdown {
    let (_, indexed) = cached_index(app, words);
    attach_links(
        app,
        drawn,
        AttachLinks {
            words,
            indexed: Some(&indexed),
            image_edits: Vec::new(),
            table: None,
            scope,
            revision,
            caption,
            still_key: digest(&still_key),
            resolve_still_scope: Box::new(resolve_scope),
            fallback_sessions: Some(fallback_sessions),
            press_key: digest(&press_key),
            on_press: Rc::new(on_link),
        },
        k,
    )
    .0
}

pub(super) fn attach_links(
    app: &App,
    mut drawn: Markdown,
    args: AttachLinks<'_>,
    k: &Kit,
) -> (Markdown, Vec<InputEdit>) {
    let hooks = app[&HOOKS];
    let p = k.ext::<Palette>();
    let tile_size = if args.caption { SIZE_TILE_XS } else { SIZE_TILE_SM };
    let sessions: Rc<HashMap<String, String>> = Rc::new(if args.words.contains("ses_") {
        match hooks {
            Some(h) => (h.known_sessions)(app, &args.scope),
            None => args.fallback_sessions.unwrap_or_default(),
        }
    } else {
        HashMap::new()
    });

    let (mut decisions, mut gone) = (HashMap::new(), HashSet::new());
    let mut edits = args.image_edits;
    let had_image_edits = !edits.is_empty();

    if let Some(indexed) = args.indexed {
        let mut file_states = HashMap::new();
        if let Some(h) = hooks {
            drawn = attach_file_paths(
                app,
                drawn,
                &indexed.code_paths,
                &indexed.text_paths,
                &args.scope,
                args.revision,
                h,
                &p,
            );
            let mut seen_urls = HashSet::new();
            let file_urls: Vec<String> = indexed
                .links
                .iter()
                .filter(|link| {
                    attention_link(&link.url).is_some_and(|p| {
                        matches!(
                            p.kind,
                            AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document
                        )
                    }) && seen_urls.insert(link.url.as_str())
                })
                .map(|link| link.url.clone())
                .collect();
            if !file_urls.is_empty() {
                file_states = (h.link_files)(app, &args.scope, args.revision, &file_urls);
            }
        }

        let lookup = |key: &LinkMetaKey| hooks.map_or(LinkMeta::Pending, |h| (h.lookup_meta)(app, key));
        let to_image = |fav: &FaviconImage| tile::rgba_image(app, fav.id, fav.width, fav.height, fav.rgba.clone());
        for link in &indexed.links {
            if decisions.contains_key(&link.url) {
                continue;
            }
            let fstate = file_states.get(&link.url).copied().unwrap_or(LinkFileState::Unknown);
            if let Some(decision) = decide_link(&link.url, &sessions, fstate, lookup, to_image) {
                if decision.is_gone {
                    gone.insert(link.url.clone());
                }
                decisions.insert(link.url.clone(), decision);
            }
        }

        let had_link_edits = collect_link_edits(args.words, indexed, &decisions, &mut edits);
        if had_image_edits || had_link_edits {
            let existing_len = edits.len();
            for html in &indexed.html_edits {
                if !edits[..existing_len]
                    .iter()
                    .any(|e| html.range.start < e.range.end && e.range.start < html.range.end)
                {
                    edits.push(InputEdit::new(html.range.clone(), html.replacement.clone()));
                }
            }
            edits.sort_by_key(|e| (e.range.start, e.range.end));
            drawn = drawn.input_transform(edits_transform(args.words.len(), edits.clone()));
        }
    }

    let mut gone_sorted: Vec<&str> = gone.iter().map(String::as_str).collect();
    gone_sorted.sort_unstable();
    let gone_sig = digest(&gone_sorted);
    let on_press = args.on_press;
    let shared_press: PressFn = Rc::new(move |app: &mut App, url: &str, tx: &mut Tx| {
        still::close(app);
        on_press(app, url, tx);
    });

    let (fg, muted_fg) = (p.foreground, p.muted_foreground);
    drawn = drawn.link_style(move |url| {
        let color = if gone.contains(url) { muted_fg } else { fg };
        let hover = LinkPaint::new()
            .underline(muted_fg)
            .underline_thickness(BORDER_LINE)
            .underline_offset(SPACING_1);
        Some((Span::new(0, 0).weight(TEXT_SM_MEDIUM.weight).color(color), hover))
    });

    let decision_sig = {
        let mut sigs: Vec<(&str, (u64, u64))> = decisions.iter().map(|(u, d)| (u.as_str(), d.sig)).collect();
        sigs.sort_unstable_by_key(|(u, _)| *u);
        digest(&sigs)
    };
    let table_sig = args.table.as_ref().map(|t| {
        let ids: Vec<u64> = t.slots.iter().map(|slot| slot.id).collect();
        (ids, t.max_w.to_bits(), t.max_h.to_bits(), t.image_key.clone())
    });
    let inline_key = (
        k.dark,
        tile_size.to_bits(),
        args.press_key,
        gone_sig,
        decision_sig,
        sessions.len(),
        table_sig,
    );
    let (kit_inline, scope_inline, sessions_inline, press_inline, table) = (
        k.clone(),
        args.scope,
        sessions.clone(),
        shared_press.clone(),
        args.table,
    );
    drawn = drawn
        .on_inline_text_key(inline_key)
        .on_inline_text(move |ctx, content| {
            let mut out = InlineDecorations::new();
            if let Some(table) = &table {
                push_table_boxes(&mut out, &ctx.plain_runs(), content, table, &scope_inline);
            }
            let mut seen_fetch = HashSet::new();
            for (start, end, url) in ctx.links() {
                if content.get(*start..*end).is_none_or(|t| t.trim().is_empty()) {
                    continue;
                }
                let Some(decision) = decisions.get(url).cloned().or_else(|| {
                    decide_link(
                        url,
                        &sessions_inline,
                        LinkFileState::Unknown,
                        |_| LinkMeta::Pending,
                        |_| None,
                    )
                }) else {
                    continue;
                };
                let (press, target) = (press_inline.clone(), url.clone());
                let mut tile_box = row()
                    .key(format!("link-tile-{start}"))
                    .w(tile_size + SPACING_1)
                    .h(tile::card_height(tile_size))
                    .pr(SPACING_1)
                    .center_y()
                    .a11y_hidden()
                    .cursor(Cursor::Pointer)
                    .on_press(move |app: &mut App, tx: &mut Tx| press(app, &target, tx))
                    .child(tile_el(&decision.tile, tile_size, &kit_inline));
                if let Some(fetch) = decision.request.filter(|f| seen_fetch.insert(f.clone())) {
                    let scope = scope_inline.clone();
                    tile_box = tile_box.on_intersection(IntersectionSpec::new(), move |app: &mut App, entry, tx| {
                        let hooks = app[&HOOKS];
                        if !entry.is_intersecting || hooks.is_none_or(|h| !(h.request_meta)(app, &scope, &fetch)) {
                            tx.live_only();
                        }
                    });
                }
                let slot = InlineBox::new(tile_size + SPACING_1, tile::card_height(tile_size))
                    .align(InlineAlign::TextCenter)
                    .keep_with_next(true);
                out.push_inline_box(InlineBoxItem::at(*start, slot, tile_box));
            }
            out
        });

    let resolve_still_scope = args.resolve_still_scope;
    drawn = still::watch(
        args.words,
        drawn,
        args.still_key,
        move |app| resolve_still_scope(app),
        args.words.contains("ses_").then_some(sessions),
    );
    drawn = drawn
        .on_link_key(args.press_key)
        .on_link_tx(move |app: &mut App, url: &str, tx: &mut Tx| shared_press(app, url, tx));

    (drawn, edits)
}

fn collect_link_edits(
    words: &str,
    indexed: &DocumentIndex,
    decisions: &HashMap<String, LinkDecision>,
    edits: &mut Vec<InputEdit>,
) -> bool {
    let before = edits.len();
    for link in &indexed.links {
        if link.label_range.is_empty()
            || edits
                .iter()
                .any(|e| e.range.start < link.label_range.end && link.label_range.start < e.range.end)
        {
            continue;
        }
        let Some(raw_label) = words.get(link.label_range.clone()) else {
            continue;
        };
        let (is_file, is_gone) = decisions
            .get(&link.url)
            .map_or((false, false), |d| (d.is_file, d.is_gone));
        let truncated = if is_file && link.plain_label && reads_as_path(raw_label.trim()) {
            middle_truncate_file(raw_label.trim(), MAX_FILE_LABEL_CHARS)
        } else {
            None
        };
        if is_gone && !link.struck {
            let inner = truncated.as_deref().unwrap_or(raw_label);
            edits.push(InputEdit::new(link.label_range.clone(), format!("~~{inner}~~")));
        } else if let Some(short) = truncated {
            edits.push(InputEdit::new(link.label_range.clone(), short));
        }
    }
    edits.len() > before
}

fn push_table_boxes(
    out: &mut InlineDecorations,
    runs: &[std::ops::Range<usize>],
    content: &str,
    table: &TableData,
    scope: &Scope,
) {
    for run in runs {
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
            if let Some(pic) = table.slots.get(slot_idx) {
                let intrinsic = pic.image.intrinsic_size().unwrap_or_default();
                let [w, h] = fit_image(intrinsic, table.max_w, table.max_h);
                if w > 0.0 && h > 0.0 {
                    let button = picture_button(
                        el().size(w, h)
                            .radius(4.0)
                            .pixels_fit(pic.image.pixels(), SurfaceFit::Fit),
                        indexed_key(&table.image_key, &pic.src, pic.nth),
                        &pic.name,
                        Some(pic.path.clone()),
                        scope.clone(),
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

#[allow(clippy::too_many_arguments)]
fn attach_file_paths(
    app: &App,
    mut drawn: Markdown,
    code_candidates: &[String],
    text_candidates: &[String],
    scope: &Scope,
    revision: &str,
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
    let existing = (hooks.code_paths)(app, scope, revision, &all_candidates);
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
