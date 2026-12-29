//! Shared Markdown wiring for local pictures (including inside tables), clickable file paths (backtick and plain text),
//! right-click link menu, same-document `#heading` jumps, and confined local/external link handling.

mod link_menu;

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use rune::memo::digest;
use rune::{Cursor, Image, InlineAlign, InlineBox, PointerPress, SurfaceFit, Tx, el};
use rune_kit::markdown::{InlineBoxItem, InlineDecorations, InputEdit, InputTransform, TextLink};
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
const SENTINEL_START: &str = "\u{E000}\u{2063}";
const SENTINEL_END: char = '\u{E001}';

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

#[derive(Clone)]
struct TransformPolicy {
    base: Option<String>,
    roots: Vec<String>,
    folder_ready: bool,
    table_ids: HashMap<String, u64>,
}

#[derive(Clone)]
struct TablePicture {
    src: String,
    name: String,
    path: String,
    image: Image,
}

/// Attaches shared picture loading, table picture boxes, clickable file paths, right-click link menu, `#heading`
/// anchor scroll, and error-reporting links to `drawn`.
pub fn attach(
    app: &App,
    mut drawn: Markdown,
    md_key: &str,
    words: &str,
    scope: Scope,
    layout: Layout,
    k: &Kit,
) -> Markdown {
    let tag = digest(&md_key);
    let heading_slugs = if layout.is_live {
        Vec::new()
    } else {
        let indexed = cached_index(app, words);
        if !indexed.headings.is_empty() {
            drawn = drawn.block_keys(indexed.headings.iter().map(|(at, slug)| (*at, heading_key(tag, slug))));
        }
        let hooks = app[&HOOKS];
        drawn = attach_images(app, drawn, &indexed.images, &scope, &layout, hooks);
        if let Some(hooks) = hooks {
            drawn = attach_file_paths(app, drawn, &indexed.code_paths, &indexed.text_paths, &scope, hooks, k);
        }
        indexed.headings.iter().map(|(_, slug)| slug.clone()).collect()
    };

    let link_key = (scope.clone(), tag, heading_slugs.clone());
    let (scope_menu, slugs_menu) = (scope.clone(), heading_slugs.clone());
    drawn
        .on_link_key(link_key.clone())
        .on_link_tx(move |app: &mut App, link: &str, tx: &mut Tx| {
            handle_link(app, link, &scope, tag, &heading_slugs, tx);
        })
        .on_link_secondary_key(link_key)
        .on_link_secondary(move |app: &mut App, link: &str, press: PointerPress, _: &mut Tx| {
            link_menu::open(app, press, link.to_owned(), scope_menu.clone(), tag, slugs_menu.clone());
        })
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

fn attach_images(
    app: &App,
    mut drawn: Markdown,
    refs: &[ImageRef],
    scope: &Scope,
    layout: &Layout,
    hooks: Option<Hooks>,
) -> Markdown {
    if refs.is_empty() {
        return drawn;
    }
    let is_reachable = scope.machine != Machine::Unavailable;
    let effective = is_reachable
        .then(|| hooks.and_then(|hooks| (hooks.effective_scope)(app, scope)))
        .flatten();
    let mut needs_link_rewrite = false;
    let mut block_images: HashMap<String, (Image, String)> = HashMap::new();
    let mut table_ids: HashMap<String, u64> = HashMap::new();
    let mut table_pictures: HashMap<u64, TablePicture> = HashMap::new();

    for img in refs {
        if is_external_url(&img.src) {
            if !img.in_link {
                needs_link_rewrite = true;
            }
            continue;
        }
        let Some(effective) = &effective else {
            continue;
        };
        let roots = effective.root_refs();
        if resolve_in(effective.base.as_deref(), &roots, &img.src).is_empty() {
            if !img.in_link {
                needs_link_rewrite = true;
            }
            continue;
        }
        let Some(hooks) = hooks else {
            continue;
        };
        if let ImageFile::Ready { id, path, bytes } = (hooks.image)(app, scope, &layout.revision, &img.src)
            && let Some(image) = decode(app, id, bytes)
            && image.is_ready()
            && image.error().is_none()
        {
            if img.in_table && !img.in_link {
                let name = picture_name(&img.alt, &img.src);
                table_ids.entry(img.src.clone()).or_insert(id);
                table_pictures.entry(id).or_insert(TablePicture {
                    src: img.src.clone(),
                    name,
                    path,
                    image,
                });
            } else if !img.in_table {
                block_images.entry(img.src.clone()).or_insert((image, path));
            }
        }
    }

    if needs_link_rewrite || !table_ids.is_empty() {
        let mut table_key: Vec<(String, u64)> = table_ids.iter().map(|(k, v)| (k.clone(), *v)).collect();
        table_key.sort();
        let policy = TransformPolicy {
            base: effective.as_ref().and_then(|s| s.base.clone()),
            roots: effective.as_ref().map_or_else(Vec::new, |s| s.roots.clone()),
            folder_ready: effective.is_some(),
            table_ids,
        };
        let key = (
            policy.base.clone(),
            policy.roots.clone(),
            policy.folder_ready,
            table_key,
        );
        drawn = drawn.input_transform(InputTransform::new(move |slice| rewrite_images(slice, &policy)).key(key));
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

    if !table_pictures.is_empty() {
        let mut ids: Vec<u64> = table_pictures.keys().copied().collect();
        ids.sort_unstable();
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
                while let Some(rel) = slice[pos..].find(SENTINEL_START) {
                    let start = pos + rel;
                    let after = start + SENTINEL_START.len();
                    let Some(end_rel) = slice[after..].find(SENTINEL_END) else {
                        break;
                    };
                    let end = after + end_rel + SENTINEL_END.len_utf8();
                    let token = &slice[after..after + end_rel];
                    if let Some((id_str, nth_str)) = token.split_once(':')
                        && let (Ok(id), Ok(nth)) = (id_str.parse::<u64>(), nth_str.parse::<usize>())
                        && let Some(pic) = table_pictures.get(&id)
                    {
                        let intrinsic = pic.image.intrinsic_size().unwrap_or_default();
                        let [w, h] = fit_image(intrinsic, max_w, max_h);
                        if w > 0.0 && h > 0.0 {
                            let key = indexed_key(&image_key, &pic.src, nth);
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

    drawn
}

fn rewrite_images(slice: &str, policy: &TransformPolicy) -> Vec<InputEdit> {
    let root_refs: Vec<&str> = policy.roots.iter().map(String::as_str).collect();
    let mut counts: HashMap<String, usize> = HashMap::new();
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
        } else if img.in_table
            && let Some(&id) = policy.table_ids.get(&img.src)
        {
            let count = counts.entry(img.src).or_insert(0);
            let nth = *count;
            *count += 1;
            edits.push(InputEdit::new(
                img.range,
                format!("{SENTINEL_START}{id}:{nth}{SENTINEL_END}"),
            ));
        }
    }
    edits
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
