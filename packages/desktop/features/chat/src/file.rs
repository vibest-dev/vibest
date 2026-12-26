//! The pictures and other files of the conversation.

use rune::{El, SurfaceFit, Tx, col, el, icon, row, text};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_ui::style::{BODY, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, ROW_HEIGHT};
use vibest_ui::{icons, picture};

use crate::conversation::open_all;
use crate::line::{Drawing, INSIDE};
use crate::turns::File;

/// The room of a picture, which it has before it is read: nothing moves when it is there.
const PICTURE: [f32; 2] = [240.0, 160.0];
/// The room of one that is folded into a line, under that line.
const SMALL: [f32; 2] = [72.0, 48.0];

/// So many small pictures stand side by side in a column of this width.
pub fn small_in(column: f32) -> usize {
    let room = column - CONTROL_INSET_X - INSIDE;
    ((room + INLINE_GAP_TIGHT) / (SMALL[0] + INLINE_GAP_TIGHT)) as usize
}

impl Drawing<'_> {
    /// Files side by side, as far as there is room; None when there are none.
    pub fn files(&self, files: &[File]) -> Option<El> {
        let drawn = files.iter().map(|file| match file.is_picture {
            true => self.picture(file, false),
            false => self.named(file),
        });
        (!files.is_empty()).then(|| row().gap(INLINE_GAP_TIGHT).flex_wrap().children(drawn))
    }

    /// The pictures of what is folded into a line, as many as there is room for. The last place says how many more there
    /// are, and opens the line with its groups: each then stands under its step.
    pub fn small_pictures(&self, fold: &str, groups: &[String], files: &[File]) -> El {
        let room = small_in(self.width);
        let shown = match files.len() > room {
            true => room.saturating_sub(1),
            false => files.len(),
        };
        let pictures = files[..shown].iter().map(|file| self.picture(file, true));
        let more = (shown < files.len()).then(|| {
            let (pane, of, groups) = (self.pane.to_owned(), fold.to_owned(), groups.to_vec());
            self.frame(format!("chat-more-{fold}"), SMALL)
                .label(format!("Show all {} pictures", files.len()))
                .role("button")
                .focusable(true)
                .hover_fill(self.p.hover)
                .on_press(move |app: &mut App, tx: &mut Tx| open_all(app, &pane, &of, &groups, tx))
                .child(text(format!("+{}", files.len() - shown)).font(META).color(self.p.muted))
        });
        self.below(row().gap(INLINE_GAP_TIGHT).children(pictures).children(more))
    }

    fn frame(&self, key: String, [wide, high]: [f32; 2]) -> El {
        let p = self.p;
        col()
            .key(key)
            .size(wide, high)
            .center()
            .radius(RADIUS)
            .border(1.0, p.border)
            .fill(p.canvas)
            .clip_rounded(RADIUS)
    }

    /// A picture in a frame, which opens it over the window.
    fn picture(&self, file: &File, is_small: bool) -> El {
        let (name, room) = match is_small {
            true => ("chat-small", SMALL),
            false => ("chat-picture", PICTURE),
        };
        let frame = self.frame(format!("{name}-{}", file.part), room);
        let Some(Some(image)) = self.page.pictures.get(&file.part) else {
            return frame;
        };
        if image.error().is_some() {
            // Words have no room in a small one.
            return frame.child(match is_small {
                true => icon(&icons::IMAGE, INLINE_ICON).color(self.p.dim),
                false => text("Unable to load the picture").font(META).color(self.p.dim),
            });
        }
        // As large as it is, unless there is less room.
        let [wide, high] = image.intrinsic_size().unwrap_or_default();
        let (large, fit) = (image.clone(), SurfaceFit::Fit);
        let small = el().w_full().h_full().max_w(wide).max_h(high);
        frame
            .label(format!("Open {}", file.name))
            .role("button")
            .focusable(true)
            .on_press(move |app: &mut App| picture::open(app, large.clone()))
            .child(small.pixels_fit(image.pixels(), fit))
    }

    /// Another file by its name, which opens it in the panel, or in its own program when the panel cannot show it.
    fn named(&self, file: &File) -> El {
        let p = self.p;
        let (pane, part, name) = (self.pane.to_owned(), file.part.clone(), file.name.clone());
        row()
            .key(format!("chat-file-{}", file.part))
            .h(ROW_HEIGHT)
            .px(CONTROL_INSET_X)
            .gap(INLINE_GAP)
            .center_y()
            .radius(RADIUS)
            .border(1.0, p.border)
            .hover_fill(p.hover)
            .label(format!("Open {}", file.name))
            .role("button")
            .focusable(true)
            .on_press(move |app: &mut App| app[&STORE].open_chat_file(&pane, &part, &name))
            .child(icon(&icons::FILE_TEXT, INLINE_ICON).color(p.muted))
            .child(text(file.name.as_str()).font(BODY).color(p.foreground).truncate())
    }
}
