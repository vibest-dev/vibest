//! The pictures and other files of the conversation.

use rune::{El, SurfaceFit, col, el, icon, row, text};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_ui::style::{BODY, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, ROW_HEIGHT};
use vibest_ui::{icons, picture};

use crate::line::Drawing;
use crate::turns::File;

/// The room of a picture, which it has before it is read: nothing moves when it is there.
const PICTURE: [f32; 2] = [240.0, 160.0];

impl Drawing<'_> {
    /// Files side by side, as far as there is room; None when there are none.
    pub fn files(&self, files: &[File]) -> Option<El> {
        let drawn = files.iter().map(|file| match file.is_picture {
            true => self.picture(file),
            false => self.named(file),
        });
        (!files.is_empty()).then(|| row().gap(INLINE_GAP_TIGHT).flex_wrap().children(drawn))
    }

    /// A picture in a frame, which opens it over the window.
    fn picture(&self, file: &File) -> El {
        let (p, [wide, high]) = (self.p, PICTURE);
        let frame = col()
            .key(format!("chat-picture-{}", file.part))
            .size(wide, high)
            .center()
            .radius(RADIUS)
            .border(1.0, p.border)
            .fill(p.canvas)
            .clip_rounded(RADIUS);
        let Some(Some(image)) = self.page.pictures.get(&file.part) else {
            return frame;
        };
        if image.error().is_some() {
            return frame.child(text("Unable to load the picture").font(META).color(p.dim));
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
