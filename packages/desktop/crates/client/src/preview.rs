//! From apps/vibest-desktop/crates/app/src/ui/panel/files/preview.rs at c1ba40413; changed: only what reads the file, as a
//! job that `poll` takes.
//!
//! The open file of the Files page: its text or its picture, or why it cannot be shown.

use std::sync::Arc;

use vibest_state::file_meta::markdown_document;
use vibest_state::panel_tabs::{PanelFile, file_name};

use crate::exec::{Command, Exec, Output};
use crate::prose_files::next_revision;
use crate::store::Store;
use crate::work::{Job, Patience};

/// The characters of a file that are shown.
const MAX_CHARS: usize = 400_000;
const MISSING: i32 = 3;
const READ: &str = r#"[ -e "$1" ] || exit 3; cat "$1""#;
/// Reads what is shown of a text: a character has at most four bytes.
const READ_START: &str = r#"[ -e "$1" ] || exit 3; head -c 1600004 "$1""#;

/// What a file holds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Content {
    /// What is said instead of it.
    Message(String),
    /// Why it could not be read.
    Unread(String),
    Text {
        text: String,
        /// The document without its properties, for a Markdown file.
        document: Option<String>,
    },
    Image(Arc<[u8]>),
}

impl Default for Content {
    fn default() -> Self {
        Content::Message(String::new())
    }
}

/// What was read of a file on its way to the screen.
enum Next {
    Reading(Job<Content>),
    /// A picture, which cannot be drawn before it is decoded.
    Undecoded(Arc<[u8]>),
    Ready(Content),
}

/// The file on screen stays until the one that was opened after it can be drawn, which then takes its place in one step.
#[derive(Default)]
pub struct Preview {
    /// The file on screen, and what it holds.
    file: Option<PanelFile>,
    content: Content,
    /// Whether that was read, and does not say that it is on its way.
    is_read: bool,
    version: u64,
    /// Process-wide monotonic revision for embedded Markdown pictures; survives page recreation.
    pictures: u64,
    /// Renew `pictures` when the in-flight read finishes even if the file's text did not change.
    reload_pictures: bool,
    /// The file that was opened last.
    wanted: Option<PanelFile>,
    next: Option<Next>,
    patience: Patience,
}

impl Preview {
    pub fn content(&self) -> &Content {
        &self.content
    }

    /// The file that holds it.
    pub fn file(&self) -> Option<&PanelFile> {
        self.file.as_ref()
    }

    /// The file on screen; None while nothing was read.
    pub(crate) fn file_read(&self) -> Option<&PanelFile> {
        self.file.as_ref().filter(|_| self.is_read)
    }

    /// Another one each time there is something else to show.
    pub fn version(&self) -> u64 {
        self.version
    }

    /// Monotonic revision for pictures named inside a shown Markdown document.
    pub fn pictures_version(&self) -> u64 {
        self.pictures
    }

    #[cfg(test)]
    pub(crate) fn is_reading(&self) -> bool {
        matches!(self.next, Some(Next::Reading(_)))
    }

    /// Whether another file is on its way to the screen.
    pub fn is_turning(&self) -> bool {
        self.file != self.wanted
    }

    /// Whether that takes long.
    pub fn is_late(&self) -> bool {
        self.is_turning() && self.patience.is_over()
    }

    /// The picture that waits to be decoded.
    pub fn undecoded(&self) -> Option<&Arc<[u8]>> {
        match &self.next {
            Some(Next::Undecoded(bytes)) => Some(bytes),
            _ => None,
        }
    }

    pub fn decoded(&mut self) {
        self.next = match self.next.take() {
            Some(Next::Undecoded(bytes)) => Some(Next::Ready(Content::Image(bytes))),
            next => next,
        };
    }

    pub fn has_news(&self) -> bool {
        matches!(&self.next, Some(Next::Reading(job)) if job.is_ready()) || self.patience.has_news()
    }

    /// Takes what was read. It is on screen after `turn`.
    pub fn poll(&mut self) {
        self.patience.poll();
        let Some(Next::Reading(job)) = &mut self.next else {
            return;
        };
        if let Some(content) = job.take() {
            self.next = match content {
                content if !self.is_turning() && content == self.content => {
                    if std::mem::take(&mut self.reload_pictures) {
                        self.pictures = next_revision();
                    }
                    None
                }
                Content::Image(bytes) => Some(Next::Undecoded(bytes)),
                content => Some(Next::Ready(content)),
            };
        }
    }

    /// Reads the file, unless it is the one asked for last.
    pub fn show(&mut self, store: &Store, file: Option<&PanelFile>) {
        if self.wanted.as_ref() == file {
            return;
        }
        self.wanted = file.cloned();
        if file.is_some() {
            self.reload_pictures = true;
            self.patience = Patience::new(store.work());
            self.read(store);
        } else {
            self.reload_pictures = false;
            self.next = Some(Next::Ready(Content::default()));
        }
    }

    /// Reads the file again, which may have changed.
    pub fn refresh(&mut self, store: &Store) {
        if self.next.is_none() {
            self.read(store);
        }
    }

    /// Reads the file again and renews its Markdown picture cache key even when the Markdown text is unchanged.
    pub(crate) fn refresh_pictures(&mut self, store: &Store) {
        if self.wanted.is_some() {
            self.reload_pictures = true;
            self.refresh(store);
        }
    }

    fn read(&mut self, store: &Store) {
        let file = self.wanted.as_ref();
        let reading = file.map(|file| store.work().start(read_file(store.exec(), file)));
        self.next = reading.map(Next::Reading);
    }

    pub fn is_ready(&self) -> bool {
        matches!(self.next, Some(Next::Ready(_)))
    }

    /// Puts what was read on screen. Before it is there, the page says that it is on its way.
    pub fn turn(&mut self) {
        self.is_read = self.is_ready();
        let content = match self.next.take() {
            Some(Next::Ready(content)) => content,
            next => {
                self.next = next;
                Content::Message(loading(self.wanted.as_ref()).into())
            }
        };
        if self.is_turning() || self.content != content {
            self.file.clone_from(&self.wanted);
            self.content = content;
            self.version += 1;
            if self.is_read {
                self.pictures = next_revision();
                self.reload_pictures = false;
            }
        }
    }

    /// What is on screen, for the next time the file is opened: `show` then reads it again.
    pub(crate) fn sheet(&self) -> Preview {
        Preview {
            file: self.file.clone(),
            content: self.content.clone(),
            is_read: self.is_read,
            version: self.version,
            pictures: self.pictures,
            ..Preview::default()
        }
    }
}

fn loading(file: Option<&PanelFile>) -> &'static str {
    match file {
        None => "",
        Some(file) if !file.as_text && is_image(&file.path) => "Loading image…",
        Some(_) => "Loading file…",
    }
}

/// Reads what is shown of a file, on its machine.
pub(crate) fn read_file(exec: &Exec, file: &PanelFile) -> impl Future<Output = Content> + Send + 'static {
    let PanelFile { path, on, as_text, .. } = file.clone();
    let script = match !as_text && is_image(&path) {
        true => READ,
        false => READ_START,
    };
    let read = exec.run(Command::new(on.as_deref(), None, &["sh", "-c", script, "files", &path]));
    async move {
        match read.await {
            Ok(output) => content(&path, as_text, output),
            Err(why) => Content::Unread(why),
        }
    }
}

pub fn is_markdown(path: &str) -> bool {
    let extension = file_name(path)
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_lowercase());
    extension.is_some_and(|extension| ["md", "markdown", "mdx"].contains(&extension.as_str()))
}

/// Whether the file is an HTML page.
pub fn is_html(path: &str) -> bool {
    let extension = file_name(path).rsplit_once('.').map(|(_, extension)| extension);
    extension.is_some_and(|extension| extension.eq_ignore_ascii_case("html") || extension.eq_ignore_ascii_case("htm"))
}

pub fn is_image(path: &str) -> bool {
    let extension = file_name(path)
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_lowercase());
    extension.is_some_and(|extension| ["png", "jpg", "jpeg", "gif", "webp", "svg"].contains(&extension.as_str()))
}

fn content(path: &str, as_text: bool, output: Output) -> Content {
    match (output.code, !as_text && is_image(path)) {
        (Some(0), true) if !output.truncated => Content::Image(output.stdout.into()),
        (Some(0), true) => Content::Message("This image is too large to preview (8 MB or more)".into()),
        (Some(0), false) if output.stdout.contains(&0) => Content::Message("Binary file · no text preview".into()),
        (Some(0), false) => {
            let text = cut(output.text());
            let document = is_markdown(path).then(|| markdown_document(&text).body.to_string());
            Content::Text { text, document }
        }
        (Some(MISSING), _) => Content::Unread("This file is no longer available".into()),
        (_, true) => Content::Unread("Unable to load image preview".into()),
        (_, false) => Content::Unread("Cannot preview this file (it cannot be read)".into()),
    }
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
    fn a_file_is_shown_by_what_it_holds() {
        let text = |text: &str, document: Option<&str>| Content::Text {
            text: text.into(),
            document: document.map(String::from),
        };
        assert_eq!(content("/a/main.rs", false, read(0, b"fn")), text("fn", None));
        assert_eq!(
            content("/a/plan.md", false, read(0, b"# Plan")),
            text("# Plan", Some("# Plan"))
        );
        assert_eq!(
            content("/a/README.MD", false, read(0, b"# Readme")),
            text("# Readme", Some("# Readme"))
        );
        assert_eq!(
            content("/a/notes.Markdown", false, read(0, b"Body")),
            text("Body", Some("Body"))
        );
        assert_eq!(
            content("/a/doc.MDX", false, read(0, b"Body")),
            text("Body", Some("Body"))
        );
        let huge = "a".repeat(MAX_CHARS + 32);
        let Content::Text {
            text: shown,
            document: Some(doc),
        } = content("/a/BIG.MD", false, read(0, huge.as_bytes()))
        else {
            panic!("expected truncated Markdown document");
        };
        assert_eq!(shown, doc);
        assert!(doc.ends_with("\n… (file truncated)"));
        assert_eq!(
            content("/a/logo.PNG", false, read(0, b"\0")),
            Content::Image([0].into())
        );
        assert_eq!(content("/a/logo.svg", true, read(0, b"<svg/>")), text("<svg/>", None));
        let binary = Content::Message("Binary file · no text preview".into());
        assert_eq!(content("/a/vibest", false, read(0, b"a\0b")), binary);
        let gone = Content::Unread("This file is no longer available".into());
        assert_eq!(content("/a/gone.md", false, read(MISSING, b"")), gone);
        assert!(is_html("/a/index.html") && is_html("/a/PAGE.HTM") && !is_html("/a/page.xhtml"));
    }
}
