//! Shared Markdown wiring for local pictures (including inside tables), clickable file paths (backtick and plain text),
//! right-click link menu, same-document `#heading` jumps, confined local/external links, and rendered-text search.

mod link_menu;

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::sync::Arc;

use rune::memo::digest;
use rune::{Cursor, El, Image, InlineAlign, InlineBox, PointerPress, SurfaceFit, Tx, el};
use rune_kit::markdown::{Case, InlineBoxItem, InlineDecorations, InputEdit, InputTransform, Rendered, TextLink};
use rune_kit::search::Fold;
use rune_kit::{Kit, Markdown};
use vibest_kernel::{App, Slot};
use vibest_state::markdown_files::{
    DocumentIndex, HtmlEdit, ImageRef, Machine, Scope, find_text_paths, fit_image, format_destination,
    format_markdown_link, heading_slug, index, is_external_url, is_line_anchor, same_document_heading,
};
use vibest_state::panel_tabs::file_name;

use crate::theme::Palette;
use crate::{messages, prose, still, tile};

pub use vibest_state::markdown_files::ImageFile;

pub(crate) use link_menu::{LINK_MENU, draw as draw_link_menu};

const DECODED_CAP: usize = 64;
const INDEX_CAP: usize = 64;
const TABLE_MARKER: &str = "\u{E000}\u{2063}";
const TABLE_SLOT_BASE: u32 = 0xE001;
const TABLE_SLOT_LIMIT: usize = 0x18FE;

/// Client-backed hooks plugged in once when the desktop window starts.
#[derive(Clone, Copy)]
pub struct Hooks {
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

type WordsKey = ((u64, u64), usize);

#[derive(Default)]
struct IndexCacheState {
    tick: u64,
    entries: HashMap<WordsKey, CachedIndex>,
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

    /// Prepared rendered projection of the document, including the active dialect, block keys, and image transforms.
    pub fn rendered(&self) -> &Rendered {
        &self.rendered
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

struct SearchState {
    signature: (u64, u64),
    drawn_images: Vec<Range<usize>>,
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
    let for_search = search.is_some();
    let (heading_slugs, search_state) = if layout.is_live {
        (Vec::new(), None)
    } else {
        let (words_key, indexed) = cached_index(app, words);
        if !indexed.headings.is_empty() {
            drawn = drawn.block_keys(indexed.headings.iter().map(|(at, slug)| (*at, heading_key(tag, slug))));
        }
        let hooks = app[&HOOKS];
        let (next, state) = attach_images(
            app,
            drawn,
            words,
            words_key,
            &indexed.images,
            &indexed.html_edits,
            &scope,
            &layout,
            hooks,
            for_search,
        );
        drawn = next;
        if let Some(hooks) = hooks {
            drawn = attach_file_paths(app, drawn, &indexed.code_paths, &indexed.text_paths, &scope, hooks, k);
        }
        let slugs = indexed.headings.iter().map(|(_, slug)| slug.clone()).collect();
        (slugs, state)
    };

    let link_key = (scope.clone(), tag, heading_slugs.clone());
    let (scope_menu, slugs_menu, of) = (scope.clone(), heading_slugs.clone(), scope.clone());
    drawn = still::watch(drawn, &of.clone(), move |_| of.clone())
        .on_link_key(link_key.clone())
        .on_link_tx(move |app: &mut App, link: &str, tx: &mut Tx| {
            still::close(app);
            handle_link(app, link, &scope, tag, &heading_slugs, tx);
        })
        .on_link_secondary_key(link_key)
        .on_link_secondary(move |app: &mut App, link: &str, press: PointerPress, _: &mut Tx| {
            still::close(app);
            link_menu::open(app, press, link.to_owned(), scope_menu.clone(), tag, slugs_menu.clone());
        });

    if let Some(search) = search {
        let SearchState {
            signature,
            drawn_images,
        } = search_state.unwrap_or_else(|| SearchState {
            signature: digest(&(digest(&words), words.len())),
            drawn_images: Vec::new(),
        });
        let math_version = prose::math_version(md_key, words);
        let signature = digest(&(tag, signature, math_version));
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

pub(crate) fn cached_index(app: &App, words: &str) -> (WordsKey, Arc<DocumentIndex>) {
    let key = (digest(&words), words.len());
    let mut cache = app[&INDEX_CACHE].state.borrow_mut();
    cache.tick += 1;
    let tick = cache.tick;
    if let Some(entry) = cache.entries.get_mut(&key)
        && entry.words.as_ref() == words
    {
        entry.seen = tick;
        return (key, entry.index.clone());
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
    (key, indexed)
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

#[allow(clippy::too_many_arguments)]
fn attach_images(
    app: &App,
    mut drawn: Markdown,
    words: &str,
    words_key: WordsKey,
    refs: &[ImageRef],
    html_edits: &[HtmlEdit],
    scope: &Scope,
    layout: &Layout,
    hooks: Option<Hooks>,
    for_search: bool,
) -> (Markdown, Option<SearchState>) {
    if refs.is_empty() {
        let state = for_search.then(|| SearchState {
            signature: digest(&(words_key, 0u8)),
            drawn_images: Vec::new(),
        });
        return (drawn, state);
    }
    let mut edits = Vec::new();
    let mut block_images: HashMap<String, (Image, String)> = HashMap::new();
    let mut drawn_images: Vec<Range<usize>> = Vec::new();
    let mut table_slots: Vec<TableSlot> = Vec::new();
    let mut table_counts: HashMap<&str, usize> = HashMap::new();

    for img in refs {
        if is_external_url(&img.src) {
            push_link_edit(&mut edits, words, img);
            continue;
        }
        if scope.machine == Machine::Unavailable {
            push_missing_edits(&mut edits, img);
            continue;
        }
        let Some(hooks) = hooks else {
            continue;
        };
        match (hooks.image)(app, scope, &layout.revision, &img.src) {
            ImageFile::Outside => push_link_edit(&mut edits, words, img),
            ImageFile::Loading => {}
            ImageFile::Missing => push_missing_edits(&mut edits, img),
            ImageFile::Ready { id, path, bytes } => match decode(app, id, bytes) {
                Some(image) if image.is_ready() && image.error().is_none() => {
                    if img.in_table && !img.in_link {
                        if let Some(token) = table_token(table_slots.len()) {
                            let count = table_counts.entry(img.src.as_str()).or_insert(0);
                            let nth = *count;
                            *count += 1;
                            edits.push(InputEdit::new(img.range.clone(), token));
                            table_slots.push(TableSlot {
                                id,
                                src: img.src.clone(),
                                name: picture_name(&img.alt, &img.src),
                                path,
                                nth,
                                image,
                            });
                        }
                    } else if img.is_block {
                        drawn_images.push(img.range.clone());
                        block_images.entry(img.src.clone()).or_insert((image, path));
                    }
                }
                Some(image) if image.error().is_some() => push_missing_edits(&mut edits, img),
                _ => {}
            },
        }
    }

    let state = for_search.then(|| SearchState {
        signature: digest(&(words_key, &edits, &drawn_images)),
        drawn_images,
    });

    if !edits.is_empty() {
        let image_edits = edits.len();
        for html in html_edits {
            if !edits[..image_edits]
                .iter()
                .any(|img| html.range.start < img.range.end && img.range.start < html.range.end)
            {
                edits.push(InputEdit::new(html.range.clone(), html.replacement.clone()));
            }
        }
        drawn = drawn.input_transform(edits_transform(words.len(), edits));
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
            let mut el = picture_button(
                el,
                format!("{image_key}:{}", frame.src),
                &name,
                block_images.get(frame.src).map(|(_, path)| path.clone()),
                scope_for_press.clone(),
            );
            if fit_w > 0.0 {
                el = el.max_w(fit_w);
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
                        let [w, h] = fit_image(intrinsic, max_w, max_h);
                        if w > 0.0 && h > 0.0 {
                            let button = picture_button(
                                el().size(w, h)
                                    .radius(4.0)
                                    .pixels_fit(pic.image.pixels(), SurfaceFit::Fit),
                                indexed_key(&image_key, &pic.src, pic.nth),
                                &pic.name,
                                Some(pic.path.clone()),
                                scope_for_press.clone(),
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
            out
        });
    }

    (drawn, state)
}

fn push_link_edit(edits: &mut Vec<InputEdit>, words: &str, img: &ImageRef) {
    if img.in_link {
        return;
    }
    if words.get(img.range.start..img.range.start + 2) == Some("![") {
        edits.push(InputEdit::new(
            img.range.start..img.range.start + 2,
            link_open(&img.alt, &img.src),
        ));
    } else if !img.alt.is_empty() && !img.alt_range.is_empty() {
        edits.push(InputEdit::new(img.range.start..img.alt_range.start, "["));
        edits.push(InputEdit::new(
            img.alt_range.end..img.range.end,
            format!("]({})", format_destination(&img.src)),
        ));
    } else {
        edits.push(InputEdit::new(
            img.range.clone(),
            format_markdown_link(&picture_name(&img.alt, &img.src), &img.src),
        ));
    }
}

fn push_missing_edits(edits: &mut Vec<InputEdit>, img: &ImageRef) {
    if img.in_link {
        return;
    }
    if !img.alt.is_empty() && !img.alt_range.is_empty() {
        edits.push(InputEdit::delete(img.range.start..img.alt_range.start));
        edits.push(InputEdit::delete(img.alt_range.end..img.range.end));
    } else if !img.alt.is_empty() {
        edits.push(InputEdit::new(img.range.clone(), img.alt.clone()));
    } else {
        edits.push(InputEdit::delete(img.range.clone()));
    }
}

pub(crate) fn edits_transform(words_len: usize, edits: Vec<InputEdit>) -> InputTransform {
    let key = edits.clone();
    InputTransform::new(move |slice| {
        let Some(base) = words_len.checked_sub(slice.len()) else {
            return Vec::new();
        };
        edits
            .iter()
            .filter(|e| e.range.start >= base && e.range.end <= words_len)
            .map(|e| InputEdit::new((e.range.start - base)..(e.range.end - base), e.replacement.clone()))
            .collect()
    })
    .key(key)
}

fn picture_button(el: El, key: String, name: &str, path: Option<String>, scope: Scope) -> El {
    let el = el
        .key(key)
        .role("button")
        .label(format!("Open {name}"))
        .focusable(true)
        .cursor(Cursor::Pointer);
    match path {
        Some(path) => el.on_press(move |app: &mut App| {
            if let Some(hooks) = app[&HOOKS] {
                (hooks.open_picture)(app, &scope, &path);
            }
        }),
        None => el,
    }
}

fn table_token(slot: usize) -> Option<String> {
    if slot >= TABLE_SLOT_LIMIT {
        return None;
    }
    let ch = char::from_u32(TABLE_SLOT_BASE + slot as u32)?;
    let mut token = String::with_capacity(TABLE_MARKER.len() + ch.len_utf8());
    token.push_str(TABLE_MARKER);
    token.push(ch);
    Some(token)
}

fn decode_table_slot(rest: &str) -> Option<(usize, usize)> {
    let ch = rest.chars().next()?;
    let slot = usize::try_from(u32::from(ch).checked_sub(TABLE_SLOT_BASE)?).ok()?;
    (slot < TABLE_SLOT_LIMIT).then_some((slot, ch.len_utf8()))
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
        for slot in [0, 1, 42, TABLE_SLOT_LIMIT - 1] {
            let Some(token) = table_token(slot) else {
                panic!("expected token for slot {slot}");
            };
            assert!(token.chars().all(|ch| !ch.is_ascii()));
            let rest = token.strip_prefix(TABLE_MARKER);
            assert_eq!(rest.and_then(decode_table_slot).map(|(s, _)| s), Some(slot));
        }
        assert!(table_token(TABLE_SLOT_LIMIT).is_none());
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
        let refs = index(doc).images;
        let drawn_block = vec![refs[0].range.clone()];

        // Before badge.svg loads: deck.svg is drawn (skipped), missing.png is rewritten to plain alt text (matched),
        // visible "deck" matches, and unloaded badge.svg alt text matches.
        let mut before_edits = Vec::new();
        push_missing_edits(&mut before_edits, &refs[1]);
        let before_md = Markdown::new(doc)
            .dialect(prose::markdown_dialect())
            .input_transform(edits_transform(doc.len(), before_edits));
        let before_search = DocumentSearch::from_markdown(&before_md, drawn_block.clone());
        let before_hits = before_search.find(doc, "deck");
        let before_texts: Vec<String> = before_hits
            .iter()
            .map(|ranges| ranges.iter().map(|r| &doc[r.clone()]).collect())
            .collect();
        assert_eq!(before_texts, ["deck", "deck", "Deck"]);
        assert!(before_hits[0][0].start >= refs[1].alt_range.start && before_hits[0][0].end <= refs[1].alt_range.end);

        // Once badge.svg loads: replaced by PUA token, so its alt text disappears from hits.
        let mut after_edits = Vec::new();
        push_missing_edits(&mut after_edits, &refs[1]);
        after_edits.push(InputEdit::new(
            refs[2].range.clone(),
            table_token(0).unwrap_or_default(),
        ));
        let after_md = Markdown::new(doc)
            .dialect(prose::markdown_dialect())
            .input_transform(edits_transform(doc.len(), after_edits));
        let after_search = DocumentSearch::from_markdown(&after_md, drawn_block);
        let after_hits = after_search.find(doc, "deck");
        let after_texts: Vec<String> = after_hits
            .iter()
            .map(|ranges| ranges.iter().map(|r| &doc[r.clone()]).collect())
            .collect();
        assert_eq!(after_texts, ["deck", "deck"]);
    }

    #[test]
    fn search_renews_when_math_fence_finishes_rendering_and_stays_stable_after() {
        let doc = "```math\n\\mathrm{uniqueformula} = x + 1\n```\n\nBody mentions uniqueformula once.\n";
        let app = vibest_kernel::App::new(&[crate::register]);
        let kit = Kit::neutral(false);
        let md_key = "test-math-search-doc";
        let layout = Layout {
            text_width: 600.0,
            pane_height: 400.0,
            image_key: "test-math-img".into(),
            revision: "test-math#1".into(),
            is_live: false,
        };
        let mut search = DocumentSearch::default();
        let attach = |search: &mut DocumentSearch| {
            let drawn = prose::markdown(&app, md_key, doc, &kit).windowed(false);
            attach_with_search(&app, drawn, md_key, doc, Scope::default(), layout.clone(), &kit, search)
        };

        let words = attach(&mut search);
        let sig_before = search.signature();
        assert_eq!(search.find(doc, "uniqueformula").len(), 2);
        let _ = prose::collect_math(md_key, doc, || words.build(&kit));

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while prose::math_version(md_key, doc) == 0 {
            let _ = app[&prose::MATH].changed();
            assert!(std::time::Instant::now() < deadline, "math render timed out");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }

        let words = attach(&mut search);
        let sig_after = search.signature();
        assert_ne!(sig_after, sig_before);
        assert_eq!(search.find(doc, "uniqueformula").len(), 1);
        let _ = prose::collect_math(md_key, doc, || words.build(&kit));

        let _ = attach(&mut search);
        assert_eq!(search.signature(), sig_after);
    }
}
