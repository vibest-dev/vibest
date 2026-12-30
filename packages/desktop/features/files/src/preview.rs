//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/preview.rs at c1ba40413; changed: the code
//! view and the Markdown of Rune's kit; what reads the file is in crates/client.
//!
//! The open file of the Files page: code, formatted Markdown or a picture, or why it cannot be shown.

use std::cell::Ref;
use std::collections::HashMap;
use std::ops::{Range, RangeInclusive};

use rune::text::advance;
use rune::{Color, Cx, El, Image, LineFill, ScrollSpec, SelectionChange, TextEdit, TextStyle, Tx, col, el, text};
use rune_kit::Kit;
use rune_kit::code_editor::{CodeEditor, CodeLayoutHandle, FoldRange, toggle_fold};
use rune_kit::markdown::{Highlight, Rendered};
use vibest_client::content_search::Search;
use vibest_client::files_page::FilesPage;
use vibest_client::preview::{Content, Preview};
use vibest_client::prose_files::scope_document;
use vibest_client::settings::files::FILES;
use vibest_client::store::{STORE, doc_review_key};
use vibest_kernel::App;
use vibest_state::comments::Place;
use vibest_state::content_search::Matches;
use vibest_state::model::Session;
use vibest_state::panel_tabs::{FileMark, PanelFile, file_name};
use vibest_ui::changed::code_font;
use vibest_ui::comments::CommentBox;
use vibest_ui::comments::code::{LineIndex, line_at_scroll_y, scroll_y_for_line};
use vibest_ui::comments::markdown::{doc_highlights, insert_doc_notes};
use vibest_ui::markdown_files::{self, Layout};
use vibest_ui::motion::{at_once, until_turned};
use vibest_ui::parts::unread_tone;
use vibest_ui::picture;
use vibest_ui::prose::{collect_math, markdown, selectable};
use vibest_ui::style::{EDGE, SIZE_ICON_SM, SPACING_1, SPACING_2, SPACING_4, TEXT_SM};
use vibest_ui::theme::Palette;
use vibest_ui::tile::picture_page;

use crate::comments;
use crate::find::{self, Find};
use crate::{PAGE, PageId, standalone};

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Target {
    Page(PageId),
    Slot,
}

impl Target {
    /// The name of a part that each place of a file has.
    pub(crate) fn key(self, name: &str) -> String {
        match self {
            Self::Page(id) => id.key(name),
            Self::Slot => format!("{name}-s0"),
        }
    }

    fn room_key(self) -> String {
        match self {
            Self::Page(id) => id.key(ROOM),
            Self::Slot => "hub-file-room".into(),
        }
    }

    pub(crate) fn exists(self, app: &App) -> bool {
        match self {
            Self::Page(id) => app[&PAGE].contains(id),
            Self::Slot => app[&standalone::SLOT].is_open(),
        }
    }

    pub(crate) fn preview(self, app: &App) -> &Preview {
        match self {
            Self::Page(id) => app[&PAGE][id].page.preview(),
            Self::Slot => &app[&standalone::SLOT].preview,
        }
    }

    pub(crate) fn file(self, app: &App) -> Option<&PanelFile> {
        self.preview(app).file()
    }

    pub(crate) fn review_key(self, app: &App) -> Option<String> {
        self.file(app).map(doc_review_key)
    }

    pub(crate) fn agent(self, app: &App) -> Option<&Session> {
        let file = self.file(app)?;
        app[&STORE].document_comment_agent(&doc_review_key(file), file)
    }

    pub(crate) fn comments(self, app: &App) -> &CommentBox {
        match self {
            Self::Page(id) => &app[&PAGE][id].comments,
            Self::Slot => &app[&standalone::SLOT].comments,
        }
    }

    pub(crate) fn comments_mut(self, app: &mut App) -> &mut CommentBox {
        match self {
            Self::Page(id) => &mut app[&PAGE][id].comments,
            Self::Slot => &mut app[&standalone::SLOT].comments,
        }
    }

    pub(crate) fn places(self, app: &App) -> &HashMap<u64, Place> {
        match self {
            Self::Page(id) => &app[&PAGE][id].places,
            Self::Slot => &app[&standalone::SLOT].places,
        }
    }

    pub(crate) fn places_mut(self, app: &mut App) -> &mut HashMap<u64, Place> {
        match self {
            Self::Page(id) => &mut app[&PAGE][id].places,
            Self::Slot => &mut app[&standalone::SLOT].places,
        }
    }

    pub(crate) fn data_version(self, app: &App) -> u64 {
        match self {
            Self::Page(id) => app[&PAGE][id].data_version,
            Self::Slot => app[&standalone::SLOT].data_version,
        }
    }

    fn shown(self, app: &App) -> &Shown {
        match self {
            Self::Page(id) => &app[&PAGE][id].preview,
            Self::Slot => &app[&standalone::SLOT].shown,
        }
    }

    fn shown_mut(self, app: &mut App) -> &mut Shown {
        match self {
            Self::Page(id) => &mut app[&PAGE][id].preview,
            Self::Slot => &mut app[&standalone::SLOT].shown,
        }
    }

    pub(crate) fn md_source(self, app: &App) -> bool {
        match self {
            Self::Page(id) => app[&PAGE].place(&app[&STORE], id).options.md_source,
            Self::Slot => app[&standalone::SLOT].md_source,
        }
    }

    fn sheet_key(self, shown: &Shown) -> String {
        match self {
            Self::Page(_) => shown.sheet(),
            Self::Slot => format!("{}-s0", shown.sheet()),
        }
    }

    fn code_scroll(self, shown: &Shown) -> String {
        format!("{}/{CODE}/scroll-scroll-area/scroll", self.sheet_key(shown))
    }

    fn is_code(self, app: &App) -> bool {
        match self.preview(app).content() {
            Content::Text { document, .. } => document.is_none() || self.md_source(app),
            _ => false,
        }
    }
}

const CODE: &str = "file-code";
/// Where every file of the page is drawn, whatever it holds.
const ROOM: &str = "file-room";
/// Key of the active search match highlight inside a drawn Markdown document.
pub(crate) const ACTIVE_MATCH: &str = "file-find-active";
/// How far from the top a line stands that the page goes to: the lines before it say where it is.
const ABOVE: f32 = 120.0;

/// The open file as it is drawn.
#[derive(Clone, Default)]
pub struct Shown {
    /// The content that was taken over from the page.
    version: u64,
    pub(crate) file: Option<PanelFile>,
    pub(crate) code: TextEdit,
    pub(crate) lines: LineIndex,
    folds: Vec<FoldRange>,
    layout: CodeLayoutHandle,
    pub(crate) image: Option<Image>,
    is_unwrapped: bool,
    marked: Option<FileMark>,
    /// The line to go to as soon as the text is drawn.
    place: Option<usize>,
    pub(crate) find: Find,
}

impl Shown {
    /// The name of the open file among the elements, for which it has no slash.
    fn sheet(&self) -> String {
        let (on, path) = self.file.as_ref().map_or(("", ""), |file| {
            (file.on.as_deref().unwrap_or_default(), file.path.as_str())
        });
        format!("file-sheet-{on}{}", path.replace('/', "-"))
    }

    /// The code scrolls inside what has the scroll bar.
    fn code_scroll(&self) -> String {
        format!("{}/{CODE}/scroll-scroll-area/scroll", self.sheet())
    }

    /// The drawn Markdown document scrolls inside what has the scroll bar.
    pub(crate) fn document_scroll(&self) -> String {
        format!("{}-scroll", self.sheet())
    }

    pub(crate) fn version(&self) -> u64 {
        self.version
    }

    /// Rendered projection of the drawn Markdown document, shared by inline comments and document find.
    pub(crate) fn rendered(&self) -> Ref<'_, Rendered> {
        self.find.rendered()
    }

    pub(crate) fn line_count(&self) -> usize {
        self.lines.line_count()
    }

    pub fn is_behind(&self, page: &FilesPage) -> bool {
        self.is_behind_preview(page.preview())
    }

    pub fn is_behind_preview(&self, preview: &Preview) -> bool {
        self.version != preview.version()
    }

    /// Takes over what the page has read. A text that changed on the disk stays where it is scrolled to.
    pub fn follow(&mut self, page: &FilesPage, image: Option<Image>) {
        let reloaded = self.follow_preview(page.preview(), image);
        if let Some(Ok(found)) = page.search.as_ref().and_then(Search::result) {
            self.follow_hit(found, reloaded);
        }
    }

    pub fn follow_preview(&mut self, preview: &Preview, image: Option<Image>) -> bool {
        let reloaded = self.is_behind_preview(preview);
        if reloaded {
            self.reload_preview(preview, image);
        }
        reloaded
    }

    fn reload_preview(&mut self, preview: &Preview, image: Option<Image>) {
        if self.file.as_ref() != preview.file() {
            *self = Shown {
                file: preview.file().cloned(),
                is_unwrapped: self.is_unwrapped,
                ..Shown::default()
            };
        }
        self.version = preview.version();
        self.image = image;
        if let Content::Text { text, .. } = preview.content() {
            let mut folds = folds(text);
            for fold in &mut folds {
                fold.collapsed = self
                    .folds
                    .iter()
                    .any(|was| was.collapsed && was.start_line == fold.start_line);
            }
            self.folds = folds;
            self.code = TextEdit::new(text.as_str());
            self.lines = LineIndex::new(text);
        }
    }

    fn follow_hit(&mut self, found: &Matches, reloaded: bool) {
        let Some(FileMark::Hit(hit)) = &mut self.marked else {
            return;
        };
        let next = found.line_of(hit);
        if !reloaded && next == Some(hit.line) {
            return;
        }
        let start = |line: usize| self.lines.line_start(line.saturating_sub(1));
        if reloaded || (self.code.anchor == self.code.focus && self.code.focus == start(hit.line)) {
            let byte = next.map_or(self.code.text.len(), start);
            self.code.set_caret(byte);
        }
        match next {
            Some(line) => hit.line = line,
            None => self.marked = None,
        }
    }

    /// Marks these lines and goes to them.
    pub fn mark(&mut self, mark: FileMark) {
        self.go_to(mark.lines().start().saturating_sub(1));
        self.marked = Some(mark);
    }

    fn editor_line(&self, visible: RangeInclusive<usize>) -> usize {
        let code = &self.code;
        let caret = (code.focus != code.text.len() || code.anchor != code.focus)
            .then(|| self.lines.byte_to_line(code.focus))
            .filter(|line| visible.contains(line));
        caret.unwrap_or(*visible.start()) + 1
    }

    /// Goes to this line, counted from 0.
    pub(crate) fn go_to(&mut self, line: usize) {
        self.place = Some(line);
    }

    pub fn wraps(&self) -> bool {
        !self.is_unwrapped
    }

    pub(crate) fn folds(&self) -> &[FoldRange] {
        &self.folds
    }

    /// Expands any collapsed fold that hides a line in 1-based inclusive `lines`.
    pub(crate) fn unfold_lines(&mut self, lines: &RangeInclusive<usize>) {
        let lo = lines.start().saturating_sub(1);
        let hi = lines.end().saturating_sub(1);
        for fold in &mut self.folds {
            if fold.collapsed && (fold.contains_body_line(lo) || fold.contains_body_line(hi)) {
                fold.collapsed = false;
            }
        }
    }

    pub fn toggle_wrap(&mut self) {
        self.is_unwrapped = !self.is_unwrapped;
    }
}

/// Whether the panel shows a text file (code or drawn Markdown), in which words can be found.
pub fn shows_text(app: &App) -> bool {
    crate::focused(app).is_some_and(|id| is_text(app, id))
}

fn is_text(app: &App, id: PageId) -> bool {
    matches!(app[&PAGE][id].page.preview().content(), Content::Text { .. })
        && !crate::web::is_shown(app, Target::Page(id))
}

/// Prefer the selected or matching line while it is in view, otherwise the first visible one.
pub fn editor_line(app: &App, cx: &Cx<App>, id: PageId) -> Option<usize> {
    if !is_code(app, id) {
        return None;
    }
    let shown = &app[&PAGE][id].preview;
    let snap = shown.layout.snapshot()?;
    let scroll_y = shown.layout.scroll_offset()[1];
    let height = cx.layout_size(&id.key(ROOM))?[1];
    let rooms = comments::visible_rooms(app, id);
    let top = line_at_scroll_y(&snap, scroll_y, &rooms);
    let bottom = line_at_scroll_y(&snap, scroll_y + height, &rooms);
    Some(shown.editor_line(top..=bottom))
}

/// Whether the file is shown as code.
pub(crate) fn is_code(app: &App, id: PageId) -> bool {
    match app[&PAGE][id].page.preview().content() {
        Content::Text { document, .. } => document.is_none() || app[&PAGE].place(&app[&STORE], id).options.md_source,
        _ => false,
    }
}

/// Goes to the line that waits for the text, once that was drawn. Whether one waits.
pub fn poll(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    let Some(line) = app[&PAGE][id].preview.place.filter(|_| is_code(app, id)) else {
        return false;
    };
    let mut unfolded = false;
    for fold in app[&PAGE][id]
        .preview
        .folds
        .iter_mut()
        .filter(|fold| fold.collapsed && fold.contains_body_line(line))
    {
        fold.collapsed = false;
        unfolded = true;
    }
    if unfolded {
        return true;
    }
    let rooms = comments::visible_rooms(app, id);
    let shown = &mut app[&PAGE][id].preview;
    let Some(snap) = shown.layout.snapshot() else {
        return true;
    };
    if snap.folds().is_line_hidden(line) {
        return true;
    }
    let x = shown.layout.scroll_offset()[0];
    let y = scroll_y_for_line(&snap, line, ABOVE, &rooms);
    tx.scroll_to_instant(shown.code_scroll(), x, y);
    shown.layout.set_scroll_offset([x, y]);
    shown.code.set_caret(shown.lines.line_start(line));
    shown.place = None;
    true
}

/// What is around the file stays when another one takes its place: only the sheet is another.
pub fn view(app: &App, id: PageId, round_bottom_right: bool, cx: &mut Cx<App>, k: &Kit, p: &Palette) -> El {
    view_target(app, Target::Page(id), round_bottom_right, cx, 0.0, k, p)
}

pub(crate) fn view_target(
    app: &App,
    target: Target,
    round_bottom_right: bool,
    cx: &mut Cx<App>,
    bottom_inset: f32,
    k: &Kit,
    p: &Palette,
) -> El {
    let shown = target.shown(app);
    let preview = target.preview(app);
    let part = || col().w_full().grow(1.0).shrink().min_h(0.0);
    let sheet = part().key(target.sheet_key(shown)).child(at_once(content(
        app,
        target,
        round_bottom_right,
        cx,
        bottom_inset,
        k,
        p,
    )));
    let sheet = until_turned(at_once(sheet), preview.is_late());
    let bar = match target {
        Target::Page(id) if shown.find.is_open && is_text(app, id) => {
            Some(find::view(id, &shown.find, is_code(app, id), k, p))
        }
        _ => None,
    };
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .children(bar)
        .child(part().key(target.room_key()).child(sheet))
}

fn content(
    app: &App,
    target: Target,
    round_bottom_right: bool,
    cx: &mut Cx<App>,
    bottom_inset: f32,
    k: &Kit,
    p: &Palette,
) -> El {
    let shown = target.shown(app);
    let preview = target.preview(app);
    let message = |words: &str, tone| {
        let words = selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full());
        col().key("file-message").w_full().padding(EDGE).child(words)
    };
    if let Some(page) = crate::web::view(app, target, round_bottom_right, cx, k, p) {
        return page;
    }
    match preview.content() {
        Content::Message(words) => message(words, p.muted_foreground),
        Content::Unread(why) => {
            let on = preview.file().and_then(|file| file.on.as_deref());
            message(why, unread_tone(app[&STORE].is_away(on), p))
        }
        Content::Image(_) => {
            let img = image(shown, p);
            match bottom_inset > 0.0 {
                true => col()
                    .w_full()
                    .h_full()
                    .child(img.grow(1.0).shrink().min_h(0.0))
                    .child(el().h(bottom_inset)),
                false => img,
            }
        }
        Content::Text {
            document: Some(document),
            ..
        } if !target.is_code(app) => {
            let path = preview.file().map_or("", |file| file.path.as_str());
            let [room_w, room_h] = cx.layout_size(&target.room_key()).unwrap_or([760.0, 640.0]);
            let scope = preview
                .file()
                .map(|file| scope_document(&app[&STORE], file))
                .unwrap_or_default();
            let layout = Layout {
                text_width: (room_w - 2.0 * SPACING_4).max(160.0),
                pane_height: room_h,
                image_key: format!("file-img-{path}"),
                revision: format!("file:{path}#{}", preview.pictures_version()),
                is_live: false,
            };
            let (doc_el, scroll) = match target {
                Target::Page(id) => {
                    let files = &app[&PAGE][id];
                    let md_key = id.key(&format!("md-{}", files.preview.sheet()));
                    // Keep the document reader unwindowed: inline comments splice cards directly beneath top-level
                    // blocks and list items (`insert_doc_notes`), Find centers highlights by key, and
                    // `on_selection_change` needs untruncated cross-block selections for comments and copying; Rune's
                    // windowed Markdown wraps >32 blocks in an opaque virtual list with no per-block hook.
                    let drawn = markdown(app, &md_key, document, k).windowed(false);
                    let mut words = files.preview.find.prepare_markdown(document, |search| {
                        markdown_files::attach_with_search(app, drawn, &md_key, document, scope, layout, k, search)
                    });
                    let review = files.page.review_key().and_then(|key| app[&STORE].review(&key));
                    let mut highlights: Vec<(Vec<Range<usize>>, Highlight)> = doc_highlights(review, &files.places, p)
                        .into_iter()
                        .map(|(range, look)| (vec![range], look))
                        .collect();
                    if files.preview.find.is_open {
                        highlights.extend(files.preview.find.markdown_highlights(p));
                    }
                    if !highlights.is_empty() {
                        words = words.highlights(highlights);
                    }
                    let mut built = collect_math(&md_key, document, || words.build(k));
                    let (notes, _) = comments::notes(app, id, document, k);
                    insert_doc_notes(&mut built, notes);
                    let md_key_sel = md_key.clone();
                    let doc_el = selectable(built).on_selection_change(
                        move |app: &mut App, change: &SelectionChange, tx: &mut Tx| {
                            comments::on_selection(app, id, &md_key_sel, change, tx);
                        },
                    );
                    (doc_el, files.preview.document_scroll())
                }
                Target::Slot => {
                    let sheet_key = target.sheet_key(shown);
                    let md_key = format!("md-{sheet_key}");
                    let drawn = markdown(app, &md_key, document, k);
                    let built = collect_math(&md_key, document, || {
                        markdown_files::attach(app, drawn, &md_key, document, scope, layout, k).build(k)
                    });
                    (selectable(built), format!("{sheet_key}-scroll"))
                }
            };
            let page = col()
                .w_full()
                .h_full()
                .padding(SPACING_4)
                .scroll(ScrollSpec { stick_bottom: false })
                .child(doc_el)
                .children((bottom_inset > 0.0).then(|| el().h(bottom_inset)));
            k.scroll_bar(vibest_ui::reading::remember(page, "files", &scroll))
                .key("file-document")
        }
        Content::Text { .. } => code(app, target, cx, k, p),
    }
}

fn code(app: &App, target: Target, cx: &mut Cx<App>, k: &Kit, p: &Palette) -> El {
    let shown = target.shown(app);
    shown.find.sync_code(shown.version, &shown.code.text);
    let settings = app[&FILES].settings();
    let path = shown.file.as_ref().map_or("", |file| file.path.as_str());
    // The code scrolls by itself, for which it has to know how high it is.
    match cx.layout_size(&target.room_key()) {
        None => col(),
        Some([room_w, high]) => {
            let name = file_name(path);
            let label = match &shown.marked {
                Some(FileMark::Hit(hit)) => format!("{name}, line {}", hit.line),
                _ => name.into(),
            };
            let marked = shown.marked.as_ref().map(|mark| shown.lines.byte_range(&mark.lines()));
            let style = code_font(&settings.terminal_font, settings.terminal_font_size as f32);
            let gutter = gutter_width(line_digits(shown.lines.gutter_line_count()), style);
            let mut code = CodeEditor::new(&shown.code)
                .key(CODE)
                .label(label)
                .language(language(path))
                .style(style)
                .gutter_width(gutter)
                .padding(SPACING_2, SPACING_2)
                .read_only(true)
                .plain()
                .wrap(!shown.is_unwrapped)
                .height(high)
                .scroll_bar(true)
                .highlight_active_line(false)
                .layout_handle(&shown.layout)
                .line_fills(marked.map(|range| {
                    LineFill::new(range.start, range.end)
                        .bg(p.terminal_selection)
                        .radius(0.0)
                }))
                .text_highlights(shown.find.code_highlights(p))
                .folds(&shown.folds)
                .on_fold_toggle(move |app: &mut App, line, _| {
                    toggle_fold(&mut target.shown_mut(app).folds, line);
                })
                .on_edit(move |app: &mut App| &mut target.shown_mut(app).code);
            if let Target::Page(id) = target {
                code = comments::attach_code(app, id, code, room_w, gutter, k, p);
            }
            let (layout, scroll) = (shown.layout.clone(), target.code_scroll(shown));
            let mut built = code.build(k);
            narrow_gutter(
                &mut built,
                gutter,
                p.background.alpha(0.0),
                matches!(target, Target::Page(_)),
            );
            built.on_mount(move |_: &mut App, tx| {
                let [x, y] = layout.scroll_offset();
                if x != 0. || y != 0. {
                    tx.scroll_to_instant(scroll.as_str(), x, y);
                }
            })
        }
    }
}

fn image(shown: &Shown, p: &Palette) -> El {
    let page = picture_page(shown.image.as_ref(), p).key("file-image");
    let Some(image) = shown.image.clone().filter(|image| image.error().is_none()) else {
        return page;
    };
    page.label("Open image")
        .role("button")
        .focusable(true)
        .on_press(move |app: &mut App| picture::open(app, image.clone()))
}

/// The language of a file for the code view, by its name.
fn language(path: &str) -> &str {
    let name = file_name(path);
    let extension = name.rsplit_once('.').map_or(name, |(_, extension)| extension);
    match extension {
        "mts" | "cts" => "ts",
        "jsx" => "tsx",
        "mjs" | "cjs" => "js",
        "zsh" | "bash" => "bash",
        "md" | "markdown" | "mdx" => "markdown",
        "vue" | "htm" => "html",
        "h" => "c",
        "cc" | "hpp" => "cpp",
        "Makefile" => "make",
        extension => extension,
    }
}

/// A line folds the lines under it that stand further to the right.
fn folds(text: &str) -> Vec<FoldRange> {
    let (mut folds, mut open, mut last) = (vec![], Vec::<(usize, usize)>::new(), 0);
    for (at, line) in text.lines().enumerate() {
        let words = line.trim_start();
        if words.is_empty() {
            continue;
        }
        let indent = line.len() - words.len();
        while let Some((start, _)) = open.pop_if(|(_, over)| *over >= indent) {
            if last > start {
                folds.push(FoldRange::expanded(start, last));
            }
        }
        open.push((at, indent));
        last = at;
    }
    let left = open.into_iter().filter(|(start, _)| last > *start);
    folds.extend(left.map(|(start, _)| FoldRange::expanded(start, last)));
    folds
}

fn line_digits(lines: usize) -> usize {
    (lines.max(1).ilog10() as usize + 1).max(3)
}

fn gutter_width(digits: usize, style: TextStyle) -> f32 {
    const EIGHTS: &str = "88888888888888888888";
    let sample = &EIGHTS[..digits.clamp(1, EIGHTS.len())];
    SPACING_1 + advance(sample, style).ceil() + SIZE_ICON_SM
}

/// Makes up for two Rune faults: fixed gutter/pane padding and unwrapped line numbers that stay left-aligned.
/// When `drag_lines` is set, vertical drags starting on a line button inside the gutter hand off to the gutter's
/// line-selection drag handler while plain clicks still press the button.
fn narrow_gutter(part: &mut El, gutter: f32, clear: Color, drag_lines: bool) {
    match part.key_ref() {
        Some("gutter") => {
            part.set_fill(clear)
                .set_border(0.0, clear)
                .set_pl(SPACING_1)
                .set_pr(SIZE_ICON_SM);
            if drag_lines {
                *part = std::mem::replace(part, el()).claims_drag_axis(false);
            }
            for child in &mut part.children {
                match child.key_ref() {
                    Some("gutter-numbers") => {
                        if child.children.is_empty() {
                            child.set_wrap();
                        } else {
                            for seg in &mut child.children {
                                seg.set_wrap();
                            }
                        }
                    }
                    Some(key) if key.starts_with("fold-") => {
                        child.set_w(SIZE_ICON_SM);
                        child.set_right_frac(0.0);
                    }
                    Some(key) if key.starts_with("gutter-line-") => {
                        child.set_left_frac(SPACING_1 / gutter);
                        child.set_right_frac(SIZE_ICON_SM / gutter);
                    }
                    Some(key) if key.starts_with("line-button-") => {
                        child.set_right_frac(SIZE_ICON_SM / gutter);
                    }
                    _ => {}
                }
            }
        }
        Some("code-pane") => {
            part.set_pl(0.0);
            part.set_pr(SPACING_4);
        }
        _ => {
            for child in &mut part.children {
                narrow_gutter(child, gutter, clear, drag_lines);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refreshed_hit_moves_the_mark_and_editor_line_without_scrolling() {
        let before = Matches::read("notes\x002\0A deck", "deck", false);
        let after = Matches::read("notes\x003\0A deck", "deck", false);
        let mut shown = Shown {
            marked: Some(FileMark::Hit(before.hits[0].clone())),
            code: TextEdit::new("Inserted\nTitle\nA deck\n"),
            lines: LineIndex::new("Inserted\nTitle\nA deck\n"),
            ..Shown::default()
        };
        shown.follow_hit(&before, true);
        shown.follow_hit(&after, false);
        assert_eq!(shown.marked.as_ref().map(FileMark::lines), Some(3..=3));
        assert_eq!(shown.editor_line(0..=3), 3);
        assert_eq!(shown.editor_line(0..=1), 1);
        assert_eq!(shown.place, None);

        let longer = "Inserted\nTitle\nA deck\nMore\n";
        shown.code = TextEdit::new(longer);
        shown.lines = LineIndex::new(longer);
        shown.follow_hit(&after, true);
        assert_eq!(shown.editor_line(0..=4), 3);
        shown.code.set_caret(9);
        shown.follow_hit(&after, false);
        assert_eq!(shown.editor_line(0..=4), 2);
        shown.follow_hit(&Matches::default(), false);
        assert_eq!(shown.marked, None);
        assert_eq!(shown.editor_line(0..=4), 2);
    }

    #[test]
    fn lines_are_marked_whole() {
        let text = "one\ntwo\nthree";
        let index = LineIndex::new(text);
        assert_eq!(&text[index.byte_range(&(2..=2))], "two\n");
        assert_eq!(&text[index.byte_range(&(2..=9))], "two\nthree");
        assert_eq!(index.byte_range(&(9..=9)), text.len()..text.len());
    }

    #[test]
    fn a_line_folds_what_stands_further_right_under_it() {
        let text = "fn a() {\n    if b {\n        c\n\n    }\n}\nfn d() {\n    e\n}\n";
        let mut folds: Vec<_> = folds(text)
            .iter()
            .map(|fold| (fold.start_line, fold.end_line))
            .collect();
        folds.sort_unstable();
        assert_eq!(folds, [(0, 4), (1, 2), (6, 7)]);
    }

    #[test]
    fn line_digits_stays_at_three_through_999_and_grows_above() {
        assert_eq!(line_digits(LineIndex::new("").gutter_line_count()), 3);
        assert_eq!(line_digits(LineIndex::new("one\ntwo").gutter_line_count()), 3);
        assert_eq!(line_digits(LineIndex::new(&"\n".repeat(998)).gutter_line_count()), 3);
        assert_eq!(line_digits(LineIndex::new(&"\n".repeat(999)).gutter_line_count()), 4);
        assert_eq!(line_digits(LineIndex::new(&"\n".repeat(9999)).gutter_line_count()), 5);
    }
}
