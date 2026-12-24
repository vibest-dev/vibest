//! The open file of the Files page: code, formatted Markdown or an image, or why it cannot be shown.

use std::ops::{Range, RangeInclusive};
use std::sync::Arc;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::input::{
    Editor, EditorState, RangeDecoration, RangeDecorationCollection, RangeDecorationStyle,
};
use gpui_kit::component::text::TextView;
use gpui_kit::{
    AppContext as _, Context, Entity, Image, ImageFormat, InteractiveElement as _, IntoElement, ObjectFit,
    ParentElement as _, Render, SharedString, StatefulInteractiveElement as _, Styled as _, StyledImage as _, Task,
    Window, div, img, px,
};
use vibest_state::file_meta::markdown_document;
use vibest_state::panel_tabs::{PanelFile, file_name};

use crate::exec::{Command, Exec, Output};
use crate::style::{BODY, TERMINAL, color, palette, scaled};
use crate::terminal::look;
use crate::ui::overlay::image;
use crate::ui::parts::id;

/// The characters of a file that are shown.
const MAX_CHARS: usize = 400_000;
const MISSING: i32 = 3;
const READ: &str = r#"[ -e "$1" ] || exit 3; cat "$1""#;
/// Reads what is shown of a text: a character has at most four bytes.
const READ_START: &str = r#"[ -e "$1" ] || exit 3; head -c 1600004 "$1""#;

enum Shown {
    Message(SharedString),
    Text {
        code: Entity<EditorState>,
        /// The document without its properties, for a Markdown file.
        markdown: Option<SharedString>,
    },
    Image(Arc<Image>),
}

/// What a file holds.
#[derive(Debug, PartialEq, Eq)]
enum Content {
    Text(String),
    Image(ImageFormat, Vec<u8>),
}

pub struct Preview {
    exec: Exec,
    file: Option<PanelFile>,
    shown: Shown,
    /// Markdown as it is written.
    source: bool,
    wrap: bool,
    /// The lines to go to as soon as the text is there.
    lines: Option<RangeInclusive<usize>>,
    mark: Option<RangeDecorationCollection>,
    reading: Option<Task<()>>,
}

impl Preview {
    pub fn new(exec: Exec) -> Preview {
        Preview {
            exec,
            file: None,
            shown: Shown::Message("".into()),
            source: false,
            wrap: true,
            lines: None,
            mark: None,
            reading: None,
        }
    }

    /// Reads the file, unless it is the one shown.
    pub fn show(&mut self, file: Option<&PanelFile>, window: &mut Window, cx: &mut Context<Self>) {
        if self.file.as_ref() == file {
            return;
        }
        self.file = file.cloned();
        self.lines = None;
        self.reading = None;
        cx.notify();
        let Some(file) = file else {
            self.shown = Shown::Message("".into());
            return;
        };
        let loading = match image_format(&file.path) {
            Some(_) => "Loading image…",
            None => "Loading file…",
        };
        self.shown = Shown::Message(loading.into());
        self.read(window, cx);
    }

    /// Marks these lines of the file and scrolls to them.
    pub fn go_to(&mut self, lines: RangeInclusive<usize>, cx: &mut Context<Self>) {
        self.lines = Some(lines);
        cx.notify();
    }

    fn mark_lines(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (Shown::Text { code, .. }, Some(lines), true) = (&self.shown, &self.lines, self.is_code()) else {
            return;
        };
        // Where a line is, is known once the text was drawn.
        let Some(height) = code.read(cx).line_height() else {
            return window.request_animation_frame();
        };
        if let Some(mark) = self.mark.take() {
            mark.dispose(cx);
        }
        let marked = color(palette(cx).selection);
        self.mark = Some(code.update(cx, |code, cx| {
            let text = code.value();
            let range = range_of(&text, lines);
            code.set_selected_range(range.start..range.start, cx);
            let first = (lines.start() - 1).min(text.matches('\n').count());
            let rows = code.display_map().buffer_line_to_display_row_range(first);
            let above = height * rows.map_or(0, |rows| rows.start) as f32;
            // The lines before the first one say where it is.
            code.set_scroll_y_f64((code.input_bounds().size.height / 3. - above).into(), cx);
            // A selection is seen only where the keyboard is, and that stays in the terminal.
            let mark = RangeDecoration::new(range).with_style(RangeDecorationStyle::Fill);
            code.create_range_decorations_collection(vec![mark.with_color(marked)], cx)
        }));
        self.lines = None;
    }

    /// Reads the file again, which may have changed.
    pub fn refresh(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.reading.is_none() {
            self.read(window, cx);
        }
    }

    fn read(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(PanelFile { path, on, .. }) = self.file.clone() else {
            return;
        };
        let script = match image_format(&path) {
            Some(_) => READ,
            None => READ_START,
        };
        let read = self
            .exec
            .run(Command::new(on.as_deref(), None, &["sh", "-c", script, "files", &path]));
        self.reading = Some(cx.spawn_in(window, async move |this, cx| {
            let content = read.await.and_then(|output| content(&path, output));
            let _ = this.update_in(cx, |this, window, cx| {
                this.fill(&path, content, window, cx);
                this.reading = None;
            });
        }));
    }

    fn fill(&mut self, path: &str, content: Result<Content, String>, window: &mut Window, cx: &mut Context<Self>) {
        self.shown = match (content, &self.shown) {
            (Err(message), _) => Shown::Message(message.into()),
            (Ok(Content::Image(format, bytes)), _) => Shown::Image(Arc::new(Image::from_bytes(format, bytes))),
            (Ok(Content::Text(text)), shown) => {
                let markdown = (language(path) == "markdown").then(|| markdown_document(&text).body.to_string().into());
                let text = cut(text);
                let code = match shown {
                    // It changed on the disk: the page stays where it is scrolled to.
                    Shown::Text { code, .. } => {
                        code.update(cx, |code, cx| {
                            if *code.value() != *text {
                                let at = code.scroll_offset();
                                code.set_value(text, window, cx);
                                code.set_scroll_offset(at, cx);
                            }
                        });
                        code.clone()
                    }
                    _ => cx.new(|cx| {
                        EditorState::new(window, cx)
                            .language(language(path))
                            .line_number(true)
                            .soft_wrap(self.wrap)
                            .default_value(text)
                    }),
                };
                Shown::Text { code, markdown }
            }
        };
        cx.notify();
    }

    pub fn is_markdown(&self) -> bool {
        matches!(&self.shown, Shown::Text { markdown: Some(_), .. })
    }

    /// The file is shown as code, which can be wrapped.
    pub fn is_code(&self) -> bool {
        match &self.shown {
            Shown::Text { markdown, .. } => markdown.is_none() || self.source,
            _ => false,
        }
    }

    pub fn is_source(&self) -> bool {
        self.source
    }

    pub fn show_source(&mut self, source: bool, cx: &mut Context<Self>) {
        if self.source != source {
            self.source = source;
            cx.notify();
        }
    }

    pub fn wraps(&self) -> bool {
        self.wrap
    }

    pub fn set_wrap(&mut self, wrap: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.wrap = wrap;
        if let Shown::Text { code, .. } = &self.shown {
            code.update(cx, |code, cx| code.set_soft_wrap(wrap, window, cx));
        }
        cx.notify();
    }
}

impl Render for Preview {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.mark_lines(window, cx);
        let p = palette(cx);
        // Each kind scrolls by itself.
        let page = |kind: &str| div().id(id(format!("file-{kind}"))).size_full().min_h_0();
        let shown = match &self.shown {
            Shown::Message(message) => page("message")
                .px(scaled(12.))
                .py(scaled(8.))
                .text_size(scaled(BODY))
                .text_color(color(p.dim))
                .child(message.clone()),
            Shown::Image(image) => {
                let title = self.file.as_ref().map_or("", |file| file_name(&file.path)).to_string();
                let whole = image.clone();
                page("image")
                    .p(scaled(12.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .cursor_pointer()
                    .aria_label("Open image")
                    .on_click(move |_, window, cx| image::open(whole.clone(), title.clone(), window, cx))
                    .child(
                        img(image.clone())
                            .max_w_full()
                            .max_h_full()
                            .object_fit(ObjectFit::Contain),
                    )
            }
            Shown::Text {
                markdown: Some(markdown),
                ..
            } if !self.source => {
                let path = self.file.as_ref().map_or("", |file| file.path.as_str());
                page("document")
                    .overflow_y_scroll()
                    .px(scaled(20.))
                    .py(scaled(16.))
                    .text_size(scaled(TERMINAL))
                    .child(
                        TextView::markdown(SharedString::from(format!("file-{path}")), markdown.clone())
                            .selectable(true),
                    )
            }
            Shown::Text { code, .. } => page("code").child(
                Editor::new(code)
                    .readonly(true)
                    .appearance(false)
                    .bordered(false)
                    .font_family(look::terminal_font())
                    .text_size(px(look::font_size()))
                    .size_full(),
            ),
        };
        shown.test_support()
    }
}

/// The language of a file for the editor, by its name.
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

pub(super) fn image_format(path: &str) -> Option<ImageFormat> {
    let (_, extension) = file_name(path).rsplit_once('.')?;
    match extension.to_lowercase().as_str() {
        "png" => Some(ImageFormat::Png),
        "jpg" | "jpeg" => Some(ImageFormat::Jpeg),
        "gif" => Some(ImageFormat::Gif),
        "webp" => Some(ImageFormat::Webp),
        "svg" => Some(ImageFormat::Svg),
        _ => None,
    }
}

/// What the file holds, or why it is not shown.
fn content(path: &str, output: Output) -> Result<Content, String> {
    let format = image_format(path);
    match (output.code, format) {
        (Some(0), Some(format)) if !output.truncated => Ok(Content::Image(format, output.stdout)),
        (Some(0), Some(_)) => Err("This image is too large to preview (8 MB or more)".into()),
        (Some(0), None) if output.stdout.contains(&0) => Err("Binary file · no text preview".into()),
        (Some(0), None) => Ok(Content::Text(output.text())),
        (Some(MISSING), _) => Err("This file is no longer available".into()),
        (_, Some(_)) => Err("Unable to load image preview".into()),
        (_, None) => Err("Cannot preview this file (it cannot be read)".into()),
    }
}

/// Whole lines of a text, by their numbers from 1.
fn range_of(text: &str, lines: &RangeInclusive<usize>) -> Range<usize> {
    let end_of = |count: usize| text.split_inclusive('\n').take(count).map(str::len).sum();
    end_of(lines.start() - 1)..end_of(*lines.end())
}

fn cut(mut text: String) -> String {
    if let Some((end, _)) = text.char_indices().nth(MAX_CHARS) {
        text.truncate(end);
        text.push_str("\n… (file truncated)");
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(code: i32, stdout: &[u8]) -> Output {
        Output {
            code: Some(code),
            stdout: stdout.into(),
            ..Output::default()
        }
    }

    #[test]
    fn lines_are_marked_whole() {
        let text = "one\ntwo\nthree";
        assert_eq!(&text[range_of(text, &(2..=2))], "two\n");
        assert_eq!(&text[range_of(text, &(2..=9))], "two\nthree");
        assert_eq!(range_of(text, &(9..=9)), text.len()..text.len());
    }

    #[test]
    fn a_file_is_shown_by_what_it_holds() {
        assert_eq!(content("/a/main.rs", read(0, b"fn")), Ok(Content::Text("fn".into())));
        assert_eq!(
            content("/a/logo.PNG", read(0, b"\0")),
            Ok(Content::Image(ImageFormat::Png, vec![0]))
        );
        assert_eq!(
            content("/a/vibest", read(0, b"a\0b")),
            Err("Binary file · no text preview".into())
        );
        assert_eq!(
            content("/a/gone.md", read(MISSING, b"")),
            Err("This file is no longer available".into())
        );
    }
}
