//! Shared Markdown wiring for local pictures (including inside tables), clickable file paths (backtick and plain text),
//! right-click link menu, same-document `#heading` jumps, confined local/external links, and rendered-text search.

mod link_menu;

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::sync::Arc;

use rune::memo::digest;
use rune::{Cursor, Image, InlineAlign, InlineBox, PointerPress, SurfaceFit, Tx, el};
use rune_kit::markdown::{Case, InlineBoxItem, InlineDecorations, InputEdit, InputTransform, Rendered, TextLink};
use rune_kit::search::Fold;
use rune_kit::{Kit, Markdown};
use vibest_kernel::{App, Slot};
use vibest_state::markdown_files::{
    DocumentIndex, ImageRef, Machine, Scope, find_text_paths, fit_image, heading_slug, index, is_external_url,
    is_line_anchor, resolve_in, same_document_heading, scan_images,
};
use vibest_state::panel_tabs::file_name;

use crate::theme::Palette;
use crate::{messages, prose, tile};

pub use vibest_state::markdown_files::ImageFile;

pub(crate) use link_menu::{LINK_MENU, draw as draw_link_menu};

const DECODED_CAP: usize = 64;
const INDEX_CAP: usize = 64;
/// Private-use marker prefix plus dense slot index (`U+E001 + slot`) for ready table pictures.
const SENTINEL_PREFIX: &str = "\u{E000}\u{2063}";
const SENTINEL_BASE: u32 = 0xE001;
const SENTINEL_CAP: usize = 6000;

/// Client-backed hooks plugged in once when the desktop window starts.
#[derive(Clone, Copy)]
pub struct Hooks {
    pub effective_scope: fn(&App, &Scope) -> Option<Scope>,
    pub image: fn(&App, &Scope, &str, &str) -> ImageFile,
    pub code_paths: fn(&App, &Scope, &[String]) -> HashSet<String>,
    pub open_picture: fn(&mut App, &Scope, &str),
    pub open_file_link: fn(&mut App, &Scope, &str),
    pub open_pull: fn(&mut App, &str) -> bool,
}

pub(crate) static HOOKS: Slot<Option<Hooks>> = Slot::new();
pub(crate) static DECODED: Slot<Decoded> = Slot::new();
pub(crate) static INDEX_CACHE: Slot<IndexCache> = Slot::new();

#[derive(Default)]
pub(crate) struct Decoded {
    images: RefCell<HashMap<u64, Image>>,
}

struct CachedIndex {
    words: Arc<str>,
    index: Arc<DocumentIndex>,
    seen: u64,
}

#[derive(Default)]
struct IndexCacheState {
    tick: u64,
    entries: HashMap<((u64, u64), usize), CachedIndex>,
}

#[derive(Default)]
pub(crate) struct IndexCache {
    state: RefCell<IndexCacheState>,
}

/// Registers the client hooks that resolve and open Markdown pictures and links.
pub fn join(app: &mut App, hooks: Hooks) {
    app[&HOOKS] = Some(hooks);
}

/// Sizing and behavior hints for a Markdown surface.
#[derive(Clone, Debug)]
pub struct Layout {
    /// Available text width in points; pictures are never wider than this.
    pub text_width: f32,
    /// Visible pane height in points; pictures are at most half of this.
    pub pane_height: f32,
    /// Key prefix for shown picture buttons (e.g. `chat-named-{id}`).
    pub image_key: String,
    /// Cache revision (reply id or document version) shared across redraws, not across new replies or reloads.
    pub revision: String,
    /// True while text is actively streaming; skips indexing, picture lookup, and file checks until settled.
    pub is_live: bool,
}

/// Prepared rendered-text search index for a drawn Markdown document, built once via [`Markdown::rendered`] and reused
/// until the document text or resolved picture state changes.
#[derive(Clone, Debug, Default)]
pub struct DocumentSearch {
    signature: (u64, u64),
    rendered: Rendered,
    drawn_images: Vec<Range<usize>>,
}

impl DocumentSearch {
    /// Signature of the document text and picture state this index was prepared from.
    pub fn signature(&self) -> (u64, u64) {
        self.signature
    }

    /// Finds matches of `query` in the rendered text of `document`, leaving out hits inside block pictures drawn as
    /// pixels (whose alt text is not visible on screen).
    pub fn find(&self, document: &str, query: &str) -> Vec<Vec<Range<usize>>> {
        if query.is_empty() {
            return vec![];
        }
        self.rendered
            .find(document, query, Case::Folded(Fold::default()))
            .into_iter()
            .filter(|ranges| !ranges_inside_any(ranges, &self.drawn_images))
            .collect()
    }

    /// Builds a [`DocumentSearch`] directly from a configured [`Markdown`] builder and drawn block-image ranges.
    pub fn from_markdown(drawn: &Markdown, drawn_images: Vec<Range<usize>>) -> Self {
        Self {
            signature: (1, 0),
            rendered: drawn.rendered(),
            drawn_images,
        }
    }
}

#[derive(Clone)]
struct TransformPolicy {
    base: Option<String>,
    roots: Vec<String>,
    folder_ready: bool,
    missing_srcs: HashSet<String>,
    table_srcs: HashSet<String>,
}

#[derive(Clone)]
struct TableSlot {
    id: u64,
    src: String,
    name: String,
    path: String,
    nth: usize,
    image: Image,
}

#[derive(Default)]
struct ResolvedImages {
    effective: Option<Scope>,
    needs_link_rewrite: bool,
    block_images: HashMap<String, (Image, String)>,
    drawn_images: Vec<Range<usize>>,
    missing_srcs: HashSet<String>,
    table_srcs: HashSet<String>,
    table_slots: Vec<TableSlot>,
}

/// Attaches shared picture loading, table picture boxes, clickable file paths, right-click link menu, `#heading`
/// anchor scroll, and error-reporting links to `drawn`.
pub fn attach(
    app: &App,
    drawn: Markdown,
    md_key: &str,
    words: &str,
    scope: Scope,
    layout: Layout,
    k: &Kit,
) -> Markdown {
    attach_inner(app, drawn, md_key, words, scope, layout, k, None)
}

/// Like [`attach`], and keeps `search` updated from `drawn.rendered()` whenever the document text or resolved picture
/// state changes (reusing it untouched on redraws and keystrokes when nothing changed).
#[allow(clippy::too_many_arguments)]
pub fn attach_with_search(
    app: &App,
    drawn: Markdown,
    md_key: &str,
    words: &str,
    scope: Scope,
    layout: Layout,
    k: &Kit,
    search: &mut DocumentSearch,
) -> Markdown {
    attach_inner(app, drawn, md_key, words, scope, layout, k, Some(search))
}

#[allow(clippy::too_many_arguments)]
fn attach_inner(
    app: &App,
    mut drawn: Markdown,
    md_key: &str,
    words: &str,
    scope: Scope,
    layout: Layout,
    k: &Kit,
    search: Option<&mut DocumentSearch>,
) -> Markdown {
    let tag = digest(&md_key);
    let (heading_slugs, search_state) = if layout.is_live {
        (Vec::new(), None)
    } else {
        let indexed = cached_index(app, words);
        if !indexed.headings.is_empty() {
            drawn = drawn.block_keys(indexed.headings.iter().map(|(at, slug)| (*at, heading_key(tag, slug))));
        }
        let hooks = app[&HOOKS];
        let (next, state) = attach_images(app, drawn, words, &indexed.images, &scope, &layout, hooks);
        drawn = next;
        if let Some(hooks) = hooks {
            drawn = attach_file_paths(app, drawn, &indexed.code_paths, &indexed.text_paths, &scope, hooks, k);
        }
        let slugs = indexed.headings.iter().map(|(_, slug)| slug.clone()).collect();
        (slugs, Some(state))
    };

    let link_key = (scope.clone(), tag, heading_slugs.clone());
    let (scope_menu, slugs_menu) = (scope.clone(), heading_slugs.clone());
    drawn = drawn
        .on_link_key(link_key.clone())
        .on_link_tx(move |app: &mut App, link: &str, tx: &mut Tx| {
            handle_link(app, link, &scope, tag, &heading_slugs, tx);
        })
        .on_link_secondary_key(link_key)
        .on_link_secondary(move |app: &mut App, link: &str, press: PointerPress, _: &mut Tx| {
            link_menu::open(app, press, link.to_owned(), scope_menu.clone(), tag, slugs_menu.clone());
        });

    if let Some(search) = search {
        let (signature, drawn_images) =
            search_state.unwrap_or_else(|| (digest(&(digest(&words), words.len())), vec![]));
        if search.signature != signature {
            *search = DocumentSearch {
                signature,
                rendered: drawn.rendered(),
                drawn_images,
            };
        }
    }

    drawn
}

fn cached_index(app: &App, words: &str) -> Arc<DocumentIndex> {
    let key = (digest(&words), words.len());
    let mut cache = app[&INDEX_CACHE].state.borrow_mut();
    cache.tick += 1;
    let tick = cache.tick;
    if let Some(entry) = cache.entries.get_mut(&key)
        && entry.words.as_ref() == words
    {
        entry.seen = tick;
        return entry.index.clone();
    }
    if cache.entries.len() >= INDEX_CAP {
        let oldest = cache
            .entries
            .iter()
            .min_by_key(|(_, entry)| entry.seen)
            .map(|(k, _)| *k);
        if let Some(oldest) = oldest {
            cache.entries.remove(&oldest);
        }
    }
    let indexed = Arc::new(index(words));
    cache.entries.insert(
        key,
        CachedIndex {
            words: Arc::from(words),
            index: indexed.clone(),
            seen: tick,
        },
    );
    indexed
}

fn attach_file_paths(
    app: &App,
    mut drawn: Markdown,
    code_candidates: &[String],
    text_candidates: &[String],
    scope: &Scope,
    hooks: Hooks,
    k: &Kit,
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
        let color = k.ext::<Palette>().link;
        drawn = drawn.code_link(color, move |code| {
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
                .map(|(range, path)| TextLink::new(range, path))
                .collect()
        });
    }
    drawn
}

fn resolve_images(app: &App, refs: &[ImageRef], scope: &Scope, hooks: Option<Hooks>) -> ResolvedImages {
    if refs.is_empty() {
        return ResolvedImages::default();
    }
    let is_reachable = scope.machine != Machine::Unavailable;
    let effective = is_reachable
        .then(|| hooks.and_then(|hooks| (hooks.effective_scope)(app, scope)))
        .flatten();
    let mut resolved = ResolvedImages {
        effective,
        ..ResolvedImages::default()
    };
    let mut table_counts: HashMap<String, usize> = HashMap::new();

    for img in refs {
        if is_external_url(&img.src) {
            if !img.in_link {
                resolved.needs_link_rewrite = true;
            }
            continue;
        }
        if !is_reachable {
            if !img.in_link {
                resolved.missing_srcs.insert(img.src.clone());
            }
            continue;
        }
        let Some(effective) = &resolved.effective else {
            continue;
        };
        let roots = effective.root_refs();
        if resolve_in(effective.base.as_deref(), &roots, &img.src).is_empty() {
            if !img.in_link {
                resolved.needs_link_rewrite = true;
            }
            continue;
        }
        let Some(hooks) = hooks else {
            continue;
        };
        match (hooks.image)(app, scope, &layout.revision, &img.src) {
            ImageFile::Loading => {}
            ImageFile::Missing => {
                if !img.in_link {
                    resolved.missing_srcs.insert(img.src.clone());
                }
            }
            ImageFile::Ready { id, path, bytes } => match decode(app, id, bytes) {
                Some(image) if image.is_ready() && image.error().is_none() => {
                    if img.in_table && !img.in_link {
                        let count = table_counts.entry(img.src.clone()).or_insert(0);
                        let nth = *count;
                        *count += 1;
                        resolved.table_srcs.insert(img.src.clone());
                        resolved.table_slots.push(TableSlot {
                            id,
                            src: img.src.clone(),
                            name: picture_name(&img.alt, &img.src),
                            path,
                            nth,
                            image,
                        });
                    } else if img.is_block {
                        resolved.drawn_images.push(img.range.clone());
                        resolved.block_images.entry(img.src.clone()).or_insert((image, path));
                    }
                }
                Some(image) if image.error().is_some() => {
                    if !img.in_link {
                        resolved.missing_srcs.insert(img.src.clone());
                    }
                }
                _ => {}
            },
        }
    }

    resolved
}

fn attach_images(
    app: &App,
    mut drawn: Markdown,
    words: &str,
    refs: &[ImageRef],
    scope: &Scope,
    layout: &Layout,
    hooks: Option<Hooks>,
) -> (Markdown, ((u64, u64), Vec<Range<usize>>)) {
    let ResolvedImages {
        effective,
        needs_link_rewrite,
        block_images,
        drawn_images,
        missing_srcs,
        table_srcs,
        table_slots,
    } = resolve_images(app, refs, scope, hooks);

    let mut missing_key: Vec<String> = missing_srcs.iter().cloned().collect();
    missing_key.sort();
    let table_key: Vec<(String, u64)> = table_slots.iter().map(|slot| (slot.src.clone(), slot.id)).collect();
    let base = effective.as_ref().and_then(|s| s.base.clone());
    let roots = effective.as_ref().map_or_else(Vec::new, |s| s.roots.clone());
    let folder_ready = effective.is_some();
    let transform_key = (base.clone(), roots.clone(), folder_ready, missing_key, table_key);
    let signature = digest(&(digest(&words), words.len(), &transform_key, &drawn_images));

    if needs_link_rewrite || !missing_srcs.is_empty() || !table_srcs.is_empty() {
        let policy = TransformPolicy {
            base,
            roots,
            folder_ready,
            missing_srcs,
            table_srcs,
        };
        drawn =
            drawn.input_transform(InputTransform::new(move |slice| rewrite_images(slice, &policy)).key(transform_key));
    }

    if !block_images.is_empty() {
        let lookup_images = block_images.clone();
        drawn = drawn.images(move |src| lookup_images.get(src).map(|(img, _)| img.clone()));
        let max_w = layout.text_width;
        let max_h = layout.pane_height * 0.5;
        let image_key = layout.image_key.clone();
        let scope_for_press = scope.clone();
        drawn = drawn.image_frame(move |el, frame| {
            let intrinsic = frame.image.intrinsic_size().unwrap_or_default();
            let [fit_w, _] = fit_image(intrinsic, max_w, max_h);
            let name = picture_name(frame.alt, frame.src);
            let key = format!("{image_key}:{}", frame.src);
            let mut el = el
                .key(key)
                .role("button")
                .label(format!("Open {name}"))
                .focusable(true)
                .cursor(Cursor::Pointer);
            if fit_w > 0.0 {
                el = el.max_w(fit_w);
            }
            if let Some((_, path)) = block_images.get(frame.src) {
                let path = path.clone();
                let scope = scope_for_press.clone();
                el = el.on_press(move |app: &mut App| {
                    if let Some(hooks) = app[&HOOKS] {
                        (hooks.open_picture)(app, &scope, &path);
                    }
                });
            }
            el
        });
    }

    if !table_slots.is_empty() {
        let ids: Vec<u64> = table_slots.iter().map(|slot| slot.id).collect();
        let max_w = (layout.text_width * 0.6).min((layout.text_width - 24.0).max(48.0));
        let max_h = layout.pane_height * 0.5;
        let image_key = format!("{}:table", layout.image_key);
        let scope_for_press = scope.clone();
        let key = (ids, max_w.to_bits(), max_h.to_bits(), image_key.clone());
        drawn = drawn.on_inline_text_key(key).on_inline_text(move |ctx, content| {
            let mut out = InlineDecorations::new();
            for run in ctx.plain_runs() {
                let slice = &content[run.clone()];
                let mut pos = 0usize;
                while let Some(rel) = slice[pos..].find(SENTINEL_PREFIX) {
                    let start = pos + rel;
                    let after = start + SENTINEL_PREFIX.len();
                    let Some((slot, len)) = decode_table_slot(&slice[after..]) else {
                        pos = after;
                        continue;
                    };
                    let end = after + len;
                    if let Some(pic) = table_slots.get(slot) {
                        let intrinsic = pic.image.intrinsic_size().unwrap_or_default();
                        let [w, h] = fit_image(intrinsic, max_w, max_h);
                        if w > 0.0 && h > 0.0 {
                            let key = indexed_key(&image_key, &pic.src, pic.nth);
                            let path = pic.path.clone();
                            let scope = scope_for_press.clone();
                            let button = el()
                                .key(key)
                                .role("button")
                                .label(format!("Open {}", pic.name))
                                .focusable(true)
                                .cursor(Cursor::Pointer)
                                .size(w, h)
                                .radius(4.0)
                                .pixels_fit(pic.image.pixels(), SurfaceFit::Fit)
                                .on_press(move |app: &mut App| {
                                    if let Some(hooks) = app[&HOOKS] {
                                        (hooks.open_picture)(app, &scope, &path);
                                    }
                                });
                            let slot = InlineBox::new(w, h).align(InlineAlign::TextCenter);
                            let range = run.start + start..run.start + end;
                            out.push_inline_box(
                                InlineBoxItem::replace(range, slot, button)
                                    .copy_replaced(false)
                                    .a11y_exclude_replaced(true),
                            );
                        }
                    }
                    pos = end;
                }
            }
            out
        });
    }

    (drawn, (signature, drawn_images))
}

fn rewrite_images(slice: &str, policy: &TransformPolicy) -> Vec<InputEdit> {
    let root_refs: Vec<&str> = policy.roots.iter().map(String::as_str).collect();
    let mut table_slot = 0usize;
    let mut edits = Vec::new();
    for img in scan_images(slice) {
        if img.in_link {
            continue;
        }
        let is_web_or_outside = is_external_url(&img.src)
            || (policy.folder_ready && resolve_in(policy.base.as_deref(), &root_refs, &img.src).is_empty());
        if is_web_or_outside {
            if slice.get(img.range.start..img.range.start + 2) == Some("![") {
                edits.push(InputEdit::new(
                    img.range.start..img.range.start + 2,
                    link_open(&img.alt, &img.src),
                ));
            }
        } else if img.in_table && policy.table_srcs.contains(&img.src) {
            if let Some(token) = table_token(table_slot) {
                edits.push(InputEdit::new(img.range, token));
                table_slot += 1;
            }
        } else if policy.missing_srcs.contains(&img.src) {
            if !img.alt.is_empty() && !img.alt_range.is_empty() {
                edits.push(InputEdit::delete(img.range.start..img.alt_range.start));
                edits.push(InputEdit::delete(img.alt_range.end..img.range.end));
            } else {
                edits.push(InputEdit::delete(img.range));
            }
        }
    }
    edits
}

fn table_token(slot: usize) -> Option<String> {
    let ch = (slot < SENTINEL_CAP)
        .then(|| char::from_u32(SENTINEL_BASE + slot as u32))
        .flatten()?;
    let mut out = String::with_capacity(SENTINEL_PREFIX.len() + ch.len_utf8());
    out.push_str(SENTINEL_PREFIX);
    out.push(ch);
    Some(out)
}

fn decode_table_slot(rest: &str) -> Option<(usize, usize)> {
    let ch = rest.chars().next()?;
    let slot = usize::try_from(u32::from(ch).checked_sub(SENTINEL_BASE)?).ok()?;
    (slot < SENTINEL_CAP).then_some((slot, ch.len_utf8()))
}

fn ranges_inside_any(ranges: &[Range<usize>], excluded: &[Range<usize>]) -> bool {
    !excluded.is_empty()
        && !ranges.is_empty()
        && ranges
            .iter()
            .all(|range| excluded.iter().any(|ex| range.start >= ex.start && range.end <= ex.end))
}

fn link_open(alt: &str, src: &str) -> String {
    if !alt.is_empty() {
        return "[".into();
    }
    let name = picture_name(alt, src).replace(']', "\\]");
    format!("[{name}")
}

fn picture_name(alt: &str, src: &str) -> String {
    if !alt.is_empty() {
        return alt.to_owned();
    }
    let name = file_name(src);
    if !name.is_empty() {
        return name.to_owned();
    }
    src.to_owned()
}

fn indexed_key(prefix: &str, src: &str, nth: usize) -> String {
    if nth == 0 {
        format!("{prefix}:{src}")
    } else {
        format!("{prefix}:{src}#{nth}")
    }
}

fn decode(app: &App, id: u64, bytes: Arc<[u8]>) -> Option<Image> {
    if let Some(image) = app[&DECODED].images.borrow().get(&id) {
        return Some(image.clone());
    }
    let image = tile::picture(app, bytes)?;
    let mut cache = app[&DECODED].images.borrow_mut();
    if cache.len() >= DECODED_CAP {
        cache.clear();
    }
    cache.insert(id, image.clone());
    Some(image)
}

fn heading_key(tag: (u64, u64), slug: &str) -> String {
    format!("mdh-{:x}-{:x}-{slug}", tag.0, tag.1)
}

fn match_heading<'a>(slugs: &'a [String], fragment: &str) -> Option<&'a str> {
    let lower = fragment.trim().to_lowercase();
    if let Some(found) = slugs.iter().find(|slug| **slug == lower) {
        return Some(found.as_str());
    }
    let normalized = heading_slug(fragment);
    slugs.iter().find(|slug| **slug == normalized).map(String::as_str)
}

fn handle_link(app: &mut App, link: &str, scope: &Scope, tag: (u64, u64), heading_slugs: &[String], tx: &mut Tx) {
    let trimmed = link.trim();
    if let Some(frag) = same_document_heading(scope, trimmed) {
        if let Some(slug) = match_heading(heading_slugs, &frag) {
            tx.scroll_key_to(heading_key(tag, slug), 16.0);
        } else {
            messages::failed(
                app,
                "Couldn't open the link",
                format!("There is no heading #{frag}"),
                tx,
            );
        }
        return;
    }
    let hooks = app[&HOOKS];
    if scope.prefer_pull && hooks.is_some_and(|hooks| (hooks.open_pull)(app, trimmed)) {
        return;
    }
    if is_external_url(trimmed) {
        prose::open_url(app, trimmed, tx);
        return;
    }
    let target = match trimmed.split_once('#') {
        Some((path, frag)) if !is_line_anchor(frag) => path,
        _ => trimmed,
    };
    if target.is_empty() {
        messages::failed(app, "Couldn't open the link", format!("Cannot open {trimmed}"), tx);
        return;
    }
    if let Some(hooks) = hooks {
        (hooks.open_file_link)(app, scope, target);
    } else {
        prose::open_url(app, trimmed, tx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn table_image_token_uses_no_searchable_ascii() {
        for slot in [0, 1, 42, 5999] {
            let Some(token) = table_token(slot) else {
                panic!("expected token for slot {slot}");
            };
            assert!(token.chars().all(|ch| !ch.is_ascii()));
            let rest = token.strip_prefix(SENTINEL_PREFIX);
            assert_eq!(rest.and_then(decode_table_slot).map(|(s, _)| s), Some(slot));
        }
        assert!(table_token(SENTINEL_CAP).is_none());
    }

    #[test]
    fn search_skips_drawn_pictures_keeps_missing_and_tracks_table_picture_load() {
        let doc = concat!(
            "![Deck art](deck.svg)\n\n",
            "Missing: ![Missing deck](missing.png)\n\n",
            "A **deck** of cards.\n\n",
            "| Item | Preview |\n",
            "| --- | --- |\n",
            "| Logo | ![Deck badge](badge.svg) |\n",
        );
        let refs = scan_images(doc);
        let drawn_block = vec![refs[0].range.clone()];

        // Before badge.svg loads: deck.svg is drawn (skipped), missing.png is rewritten to plain alt text (matched),
        // visible "deck" matches, and unloaded badge.svg alt text matches.
        let before_policy = TransformPolicy {
            base: Some("/work".into()),
            roots: vec!["/work".into()],
            folder_ready: true,
            missing_srcs: HashSet::from(["missing.png".into()]),
            table_srcs: HashSet::new(),
        };
        let before_md = Markdown::new(doc)
            .input_transform(InputTransform::new(move |slice| rewrite_images(slice, &before_policy)).key(1u64));
        let before_search = DocumentSearch::from_markdown(&before_md, drawn_block.clone());
        let before_hits = before_search.find(doc, "deck");
        let before_texts: Vec<String> = before_hits
            .iter()
            .map(|ranges| ranges.iter().map(|r| &doc[r.clone()]).collect())
            .collect();
        assert_eq!(before_texts, ["deck", "deck", "Deck"]);
        assert!(before_hits[0][0].start >= refs[1].alt_range.start && before_hits[0][0].end <= refs[1].alt_range.end);

        // Once badge.svg loads: replaced by PUA token, so its alt text disappears from hits.
        let after_policy = TransformPolicy {
            base: Some("/work".into()),
            roots: vec!["/work".into()],
            folder_ready: true,
            missing_srcs: HashSet::from(["missing.png".into()]),
            table_srcs: HashSet::from(["badge.svg".into()]),
        };
        let after_md = Markdown::new(doc)
            .input_transform(InputTransform::new(move |slice| rewrite_images(slice, &after_policy)).key(2u64));
        let after_search = DocumentSearch::from_markdown(&after_md, drawn_block);
        let after_hits = after_search.find(doc, "deck");
        let after_texts: Vec<String> = after_hits
            .iter()
            .map(|ranges| ranges.iter().map(|r| &doc[r.clone()]).collect())
            .collect();
        assert_eq!(after_texts, ["deck", "deck"]);
    }
}
