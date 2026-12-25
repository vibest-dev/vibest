//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/preview.rs at c1ba40413; changed: the code
//! view and the Markdown of Rune's kit; what reads the file is in crates/client.
//!
//! The open file of the Files page: code, formatted Markdown or a picture, or why it cannot be shown.

use std::ops::{Range, RangeInclusive};

use rune::{Cx, El, Image, LineFill, ScrollSpec, SurfaceFit, TextEdit, TextHighlight, Tx, col, el, row, text};
use rune_kit::code_editor::{CodeEditor, CodeLayoutHandle, FoldRange, SourceAnchor, toggle_fold};
use rune_kit::{Kit, Markdown};
use vibest_client::files_page::FilesPage;
use vibest_client::preview::Content;
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::changed::code_font;
use vibest_ui::style::{BODY, INLINE_GAP, markdown_look};
use vibest_ui::theme::Palette;

use crate::find::{self, Find};
use crate::{PAGE, PageId, picture};

const CODE: &str = "file-code";
/// The code scrolls inside what has the scroll bar.
fn code_scroll(id: PageId) -> String {
    format!("{}/{CODE}/scroll-scroll-area/scroll", id.key(ROOM))
}
const ROOM: &str = "file-room";
/// How far from the top a line stands that the page goes to: the lines before it say where it is.
const ABOVE: f32 = 120.0;

/// The open file as it is drawn.
#[derive(Default)]
pub struct Shown {
    /// The content that was taken over from the page.
    version: u64,
    file: Option<PanelFile>,
    pub(crate) code: TextEdit,
    folds: Vec<FoldRange>,
    layout: CodeLayoutHandle,
    pub(crate) image: Option<Image>,
    is_unwrapped: bool,
    /// The lines it was opened at, by their numbers from 1.
    marked: Option<RangeInclusive<usize>>,
    /// The line to go to as soon as the text is drawn.
    place: Option<usize>,
    pub(crate) find: Find,
}

impl Shown {
    pub fn is_behind(&self, page: &FilesPage) -> bool {
        self.version != page.preview().version()
    }

    /// Takes over what the page has read. A text that changed on the disk stays where it is scrolled to.
    pub fn follow(&mut self, page: &FilesPage, image: Option<Image>) {
        if !self.is_behind(page) {
            return;
        }
        if self.file.as_ref() != page.file() {
            *self = Shown {
                file: page.file().cloned(),
                is_unwrapped: self.is_unwrapped,
                ..Shown::default()
            };
        }
        self.version = page.preview().version();
        self.image = image;
        if let Content::Text { text, .. } = page.preview().content() {
            let mut folds = folds(text);
            for fold in &mut folds {
                fold.collapsed = self
                    .folds
                    .iter()
                    .any(|was| was.collapsed && was.start_line == fold.start_line);
            }
            self.folds = folds;
            self.code = TextEdit::new(text.as_str());
            self.find.look(text);
        }
    }

    /// Marks these lines and goes to them.
    pub fn mark(&mut self, lines: RangeInclusive<usize>) {
        self.go_to(lines.start().saturating_sub(1));
        self.marked = Some(lines);
    }

    /// Goes to this line, counted from 0.
    pub(crate) fn go_to(&mut self, line: usize) {
        self.place = Some(line);
    }

    pub fn wraps(&self) -> bool {
        !self.is_unwrapped
    }

    pub fn toggle_wrap(&mut self) {
        self.is_unwrapped = !self.is_unwrapped;
    }
}

/// Whether the panel shows a file as code, in which words can be found.
pub fn shows_code(app: &App) -> bool {
    crate::focused(app).is_some_and(|id| is_code(app, id))
}

/// Whether the file is shown as code.
fn is_code(app: &App, id: PageId) -> bool {
    match app[&PAGE][id].page.preview().content() {
        Content::Text { document, .. } => document.is_none() || app[&PAGE].place(&app[&STORE], id).md_source,
        _ => false,
    }
}

/// Goes to the line that waits for the text, once that was drawn. Whether one waits.
pub fn poll(app: &mut App, id: PageId, tx: &mut Tx) -> bool {
    let Some(line) = app[&PAGE][id].preview.place.filter(|_| is_code(app, id)) else {
        return false;
    };
    let shown = &mut app[&PAGE][id].preview;
    for fold in shown.folds.iter_mut().filter(|fold| fold.contains_body_line(line)) {
        fold.collapsed = false;
    }
    let place = SourceAnchor::at_line_col(line, 0, ABOVE);
    if shown.layout.scroll_to_anchor(tx, code_scroll(id), place).is_some() {
        shown.place = None;
    }
    true
}

/// A link in a document leads to a file, from the folder of the document, or to a page of the web.
fn follow(app: &mut App, id: PageId, link: &str, tx: &mut Tx) {
    if link.starts_with("mailto:") || (link.contains("://") && !link.starts_with("file:")) {
        return drop(tx.open_url(link));
    }
    // A file opens at its lines, `#L5`, but not at a heading.
    let is_line = |part: &str| part.starts_with('L') && part[1..].starts_with(|digit: char| digit.is_ascii_digit());
    let link = match link.split_once('#') {
        Some((path, part)) if !is_line(part) => path,
        _ => link,
    };
    let Some(file) = app[&PAGE][id].page.file().filter(|_| !link.is_empty()) else {
        return;
    };
    // An address writes a space as `%20`.
    let link = match link.contains('%') && !link.starts_with("file:") {
        true => format!("file:{link}"),
        false => link.into(),
    };
    let folder = file.path.rsplit_once('/').map(|(folder, _)| folder.to_owned());
    app[&STORE].open_link(file.on.clone(), folder, link);
}

pub fn view(app: &App, id: PageId, cx: &mut Cx<App>, k: &Kit, p: &Palette) -> El {
    let files = &app[&PAGE][id];
    match files.page.preview().content() {
        Content::Message(message) => col()
            .key("file-message")
            .w_full()
            .px(12.0)
            .py(INLINE_GAP)
            .child(text(message.as_str()).font(BODY).color(p.dim).wrap().w_full()),
        Content::Image(_) => image(id, &files.preview, p),
        Content::Text {
            document: Some(document),
            ..
        } if !is_code(app, id) => {
            let path = files.page.file().map_or("", |file| file.path.as_str());
            let words = Markdown::new(document.as_str())
                .key(format!("file-{path}"))
                .on_link_tx(move |app: &mut App, link: &str, tx: &mut Tx| follow(app, id, link, tx));
            let page = col()
                .w_full()
                .h_full()
                .px(20.0)
                .py(16.0)
                .scroll(ScrollSpec { stick_bottom: false })
                .child(words.render(&markdown_look(k)));
            k.scroll_bar(vibest_ui::reading::remember(
                page,
                "files",
                &id.key("file-document-scroll"),
            ))
            .key("file-document")
        }
        Content::Text { .. } => code(app, id, cx, k, p),
    }
}

fn code(app: &App, id: PageId, cx: &mut Cx<App>, k: &Kit, p: &Palette) -> El {
    let shown = &app[&PAGE][id].preview;
    let settings = app[&FILES].settings();
    let path = shown.file.as_ref().map_or("", |file| file.path.as_str());
    let room = col().key(id.key(ROOM)).w_full().grow(1.0).shrink().min_h(0.0);
    // The code scrolls by itself, for which it has to know how high it is.
    let room = match cx.layout_size(&id.key(ROOM)) {
        None => room,
        Some([_, high]) => {
            let marked = shown.marked.as_ref().map(|lines| range_of(&shown.code.text, lines));
            let code = CodeEditor::new(&shown.code)
                .key(CODE)
                .label(file_name(path))
                .language(language(path))
                .style(code_font(&settings.terminal_font, settings.terminal_font_size as f32))
                .read_only(true)
                .plain()
                .wrap(!shown.is_unwrapped)
                .height(high)
                .scroll_bar(true)
                .highlight_active_line(false)
                .layout_handle(&shown.layout)
                .line_fills(marked.map(|range| LineFill::new(range.start, range.end).bg(p.selection).radius(0.0)))
                .text_highlights(matches(&shown.find, p))
                .folds(&shown.folds)
                .on_fold_toggle(move |app: &mut App, line, _| {
                    toggle_fold(&mut app[&PAGE][id].preview.folds, line);
                })
                .on_edit(move |app: &mut App| &mut app[&PAGE][id].preview.code);
            let layout = shown.layout.clone();
            room.child(code.build(k).on_mount(move |_: &mut App, tx| {
                let [x, y] = layout.scroll_offset();
                if x != 0. || y != 0. {
                    tx.scroll_to_instant(code_scroll(id), x, y);
                }
            }))
        }
    };
    let bar = shown.find.is_open.then(|| find::view(id, &shown.find, k, p));
    col().w_full().h_full().min_h(0.0).children(bar).child(room)
}

fn matches(find: &Find, p: &Palette) -> impl Iterator<Item = TextHighlight> {
    let (this, other) = (p.accent.alpha(0.5), p.accent.alpha(0.2));
    let found = find.found().iter().enumerate();
    found.map(move |(at, range)| TextHighlight::new(range.clone(), if at == find.at() { this } else { other }))
}

fn image(id: PageId, shown: &Shown, p: &Palette) -> El {
    let page = row().key("file-image").w_full().h_full().padding(12.0).center();
    let Some(image) = &shown.image else { return page };
    if image.error().is_some() {
        return page.child(text("Unable to load image preview").font(BODY).color(p.dim));
    }
    // As large as it is, unless there is less room.
    let [wide, high] = image.intrinsic_size().unwrap_or_default();
    page.label("Open image")
        .role("button")
        .focusable(true)
        .on_press(move |app: &mut App| picture::open(app, id))
        .child(
            el().w_full()
                .h_full()
                .max_w(wide)
                .max_h(high)
                .pixels_fit(image.pixels(), SurfaceFit::Fit),
        )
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

/// Whole lines of a text, by their numbers from 1.
fn range_of(text: &str, lines: &RangeInclusive<usize>) -> Range<usize> {
    let end_of = |count: usize| text.split_inclusive('\n').take(count).map(str::len).sum();
    end_of(lines.start().saturating_sub(1))..end_of(*lines.end())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_marked_whole() {
        let text = "one\ntwo\nthree";
        assert_eq!(&text[range_of(text, &(2..=2))], "two\n");
        assert_eq!(&text[range_of(text, &(2..=9))], "two\nthree");
        assert_eq!(range_of(text, &(9..=9)), text.len()..text.len());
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
}
