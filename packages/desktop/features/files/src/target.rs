//! Preview target identity (`Page(PageId)` for Files/Library tabs, `Slot` for Attention's in-place viewer) and
//! uniform access to each target's preview, comments, places, and review key.

use std::collections::HashMap;
use std::ops::Range;

use rune_kit::line_selection::LineSelection;
use vibest_client::preview::{Content, Preview};
use vibest_client::store::{STORE, attention_web_review_key, doc_review_key};
use vibest_kernel::App;
use vibest_state::comments::Place;
use vibest_state::model::Session;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::comments::CommentBox;
use vibest_ui::comments::code::RoomKey;

use crate::comments::SavedSelection;
use crate::preview::{CODE, ROOM, Shown};
use crate::{PAGE, PageId, standalone};

/// Selection, hover, and measured room-height state for inline Markdown and code comments in one viewer.
#[derive(Default)]
pub(crate) struct DocCommentUi {
    pub selection: Option<SavedSelection>,
    pub suppressed_selection: Option<(String, Range<usize>)>,
    pub hovered_line: Option<usize>,
    pub line_selection: LineSelection<u32>,
    pub room_heights: HashMap<RoomKey, f32>,
}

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

    pub(crate) fn room_key(self) -> String {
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

    pub(crate) fn review_key_for(self, app: &App, file: &PanelFile) -> String {
        match self {
            Self::Page(_) => doc_review_key(file),
            Self::Slot => standalone::review_key(app, file),
        }
    }

    pub(crate) fn review_key(self, app: &App) -> Option<String> {
        if self == Self::Slot
            && let Some((ask, url)) = standalone::web_target(app)
        {
            return Some(attention_web_review_key(&ask, &url));
        }
        self.file(app).map(|file| self.review_key_for(app, file))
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

    pub(crate) fn doc(self, app: &App) -> &DocCommentUi {
        match self {
            Self::Page(id) => &app[&PAGE][id].doc,
            Self::Slot => &app[&standalone::SLOT].doc,
        }
    }

    pub(crate) fn doc_mut(self, app: &mut App) -> &mut DocCommentUi {
        match self {
            Self::Page(id) => &mut app[&PAGE][id].doc,
            Self::Slot => &mut app[&standalone::SLOT].doc,
        }
    }

    pub(crate) fn data_version(self, app: &App) -> u64 {
        match self {
            Self::Page(id) => app[&PAGE][id].data_version,
            Self::Slot => app[&standalone::SLOT].data_version,
        }
    }

    pub(crate) fn shown(self, app: &App) -> &Shown {
        match self {
            Self::Page(id) => &app[&PAGE][id].preview,
            Self::Slot => &app[&standalone::SLOT].shown,
        }
    }

    pub(crate) fn shown_mut(self, app: &mut App) -> &mut Shown {
        match self {
            Self::Page(id) => &mut app[&PAGE][id].preview,
            Self::Slot => &mut app[&standalone::SLOT].shown,
        }
    }

    pub(crate) fn md_source(self, app: &App) -> bool {
        match self {
            Self::Page(id) => app[&PAGE][id].preview.md_source,
            Self::Slot => app[&standalone::SLOT].shown.md_source,
        }
    }

    pub(crate) fn set_md_source(self, app: &mut App, is_source: bool) {
        if is_source {
            crate::web::on_switch_to_source(app, self);
        }
        match self {
            Self::Page(id) => app[&PAGE][id].preview.md_source = is_source,
            Self::Slot => app[&standalone::SLOT].shown.md_source = is_source,
        }
    }

    pub(crate) fn sheet_key(self, shown: &Shown) -> String {
        match self {
            Self::Page(_) => shown.sheet(),
            Self::Slot => format!("{}-s0", shown.sheet()),
        }
    }

    pub(crate) fn code_scroll(self, shown: &Shown) -> String {
        format!("{}/{CODE}/scroll-scroll-area/scroll", self.sheet_key(shown))
    }

    pub(crate) fn is_code(self, app: &App) -> bool {
        match self.preview(app).content() {
            Content::Text { document, .. } => document.is_none() || self.md_source(app),
            _ => false,
        }
    }
}
