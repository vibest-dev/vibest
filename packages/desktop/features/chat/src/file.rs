//! The pictures and other files of the conversation.

use rune::{El, Image, SurfaceFit, Tx, col, el, icon, row, text};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_SM_HEIGHT, BUTTON_SM_PADDING, BUTTON_SM_ROUNDED, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_MD,
    SIZE_ICON, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, picture};

use crate::conversation::open_all;
use crate::line::{Drawing, INSIDE};
use crate::turns::File;

/// The room of a picture.
const PICTURE: [f32; 2] = [240.0, 160.0];
/// The room of one that is folded into a line, under that line.
const SMALL: [f32; 2] = [72.0, 48.0];

/// So many of the small pictures under a line are shown in a column of this width. Where there is no room for all, the
/// last place says how many more there are.
pub fn shown_in(column: f32, many: usize) -> usize {
    let wide = column - INSIDE;
    let room = ((wide + INLINE_GAP_TIGHT) / (SMALL[0] + INLINE_GAP_TIGHT)) as usize;
    if many > room { room.saturating_sub(1) } else { many }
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

    /// The pictures of what is folded into a line, as many as there is room for. The place after them opens the line
    /// with its groups: each then stands under its step.
    pub fn small_pictures(&self, fold: &str, groups: &[String], files: &[File]) -> El {
        let shown = shown_in(self.width, files.len());
        let pictures = files[..shown].iter().map(|file| self.picture(file, true));
        let more = (shown < files.len()).then(|| {
            let (pane, of, groups) = (self.pane.to_owned(), fold.to_owned(), groups.to_vec());
            frame(format!("chat-more-{fold}"), SMALL, self.p)
                .label(format!("Show all {} pictures", files.len()))
                .role("button")
                .focusable(true)
                .hover_fill(self.p.accent)
                .on_press(move |app: &mut App, tx: &mut Tx| open_all(app, &pane, &of, &groups, tx))
                .child(
                    text(format!("+{}", files.len() - shown))
                        .font(TEXT_XS)
                        .color(self.p.muted_foreground),
                )
        });
        self.below(row().gap(INLINE_GAP_TIGHT).children(pictures).children(more))
    }

    fn picture(&self, file: &File, is_small: bool) -> El {
        let (name, room) = match is_small {
            true => ("chat-small", SMALL),
            false => ("chat-picture", PICTURE),
        };
        let image = self.page.pictures.get(&file.part).and_then(Option::as_ref);
        place(format!("{name}-{}", file.part), &file.name, image, room, self.p)
    }

    /// Another file by its name, which opens it in the panel, or in its own program when the panel cannot show it.
    fn named(&self, file: &File) -> El {
        let p = self.p;
        let (pane, part, name) = (self.pane.to_owned(), file.part.clone(), file.name.clone());
        row()
            .key(format!("chat-file-{}", file.part))
            .h(BUTTON_SM_HEIGHT)
            .px(BUTTON_SM_PADDING)
            .gap(INLINE_GAP)
            .center_y()
            .radius(BUTTON_SM_ROUNDED)
            .border(BORDER_LINE, p.input)
            .fill(p.card)
            .hover(p.accent)
            .label(format!("Open {}", file.name))
            .role("button")
            .focusable(true)
            .on_press(move |app: &mut App| app[&STORE].open_chat_file(&pane, &part, &name))
            .child(icon(&icons::FILE_TEXT, SIZE_ICON).color(p.muted_foreground))
            .child(text(file.name.as_str()).font(TEXT_SM).color(p.foreground).truncate())
    }
}

fn frame(key: String, [wide, high]: [f32; 2], p: &Palette) -> El {
    col()
        .key(key)
        .size(wide, high)
        .center()
        .radius(RADIUS_MD)
        .border(BORDER_LINE, p.border)
        .fill(p.canvas)
        .clip_rounded(RADIUS_MD)
}

/// The place of a picture, which it has before it is read: nothing moves when it is there. From then on a click opens
/// it over the window.
pub fn place(key: String, name: &str, image: Option<&Image>, room: [f32; 2], p: &Palette) -> El {
    let empty = frame(key, room, p);
    let Some(image) = image else { return empty };
    if image.error().is_some() {
        // Words have no room in a small one.
        return empty.child(match room[0] < PICTURE[0] {
            true => icon(&icons::IMAGE, SIZE_ICON).color(p.muted_foreground),
            false => text("Unable to load the picture")
                .font(TEXT_XS)
                .color(p.muted_foreground),
        });
    }
    // As large as it is, unless there is less room.
    let [wide, high] = image.intrinsic_size().unwrap_or_default();
    let (large, fit) = (image.clone(), SurfaceFit::Fit);
    let shown = el().w_full().h_full().max_w(wide).max_h(high);
    empty
        .label(format!("Open {name}"))
        .role("button")
        .focusable(true)
        .on_press(move |app: &mut App| picture::open(app, large.clone()))
        .child(shown.pixels_fit(image.pixels(), fit))
}
