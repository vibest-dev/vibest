//! The files and pictures that go with a message: added with a button, dropped on the conversation or pasted into its
//! field, and shown over its words until it is sent.

use std::path::PathBuf;
use vibest_state::identity::Field;

use rune::{ClipboardContent, El, FileDialogOptions, PointerEvent, SurfaceFit, Tx, col, el, icon, row};
use rune_kit::Kit;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::composer::Attached;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::parts::{file_tile, icon_button, inline_icon_button};
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP_TIGHT, RADIUS_MD, SIZE_ICON, SIZE_TILE_SM, SPACING_0_5, SPACING_1_5, TEXT_SM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, picture, tile};

use crate::field::{DRAFTS, choose, editor, mark_dirty, name};
use crate::file::{frame, frame_size};
use crate::line::single_line;

const CHIP: f32 = 32.0;
const NAME_MAX: f32 = 180.0;
/// The room of a picture in the field.
const PICTURE: [f32; 2] = [96.0, 48.0];
/// No side of one is shorter; only a very narrow picture is cut for it.
const PICTURE_MIN: f32 = 24.0;
const CROSS: f32 = 18.0;

/// Asks for files on this computer.
pub fn button(pane: &Field, k: &Kit) -> El {
    let to = pane.clone();
    let press = move |_: &mut App, tx: &mut Tx| {
        let to = to.clone();
        let options = FileDialogOptions {
            title: "Add files".into(),
            ..FileDialogOptions::default()
        };
        tx.open_files(options, move |app: &mut App, picked, tx: &mut Tx| {
            match picked {
                Ok(Some(files)) => add(app, &to, files),
                Ok(None) => {}
                Err(error) => messages::failed(app, "Couldn't choose files", error.to_string(), tx),
            }
            choose(&to, tx);
        });
    };
    icon_button(&icons::PLUS, "Add files", false)
        .on_press(press)
        .build(k)
        .key(name("add", pane))
}

/// Takes the files that are dropped on a conversation. One from the Files page is where the agent works, so that its path
/// is enough.
pub fn drops(page: El, pane: &Field) -> El {
    let [drops, over, takes] = std::array::from_fn(|_| pane.clone());
    page.on_drop_files(move |app: &mut App, files: &[PathBuf], tx: &mut Tx| {
        add(app, &drops, files.to_vec());
        choose(&drops, tx);
    })
    .on_drop_hover(move |app: &mut App, is_over, _: &mut Tx| app[&DRAFTS].of(&over).is_over = is_over)
    .on_payload_drop_as(move |app: &mut App, file: &PanelFile, _: PointerEvent, tx: &mut Tx| {
        let draft = editor(app, &takes);
        draft.edit.insert(&format!("{} ", file.path));
        draft.changed();
        mark_dirty(app, &takes);
        choose(&takes, tx);
    })
}

/// Takes files and a picture from the clipboard; false for words, which the field takes itself.
pub fn paste(app: &mut App, pane: &Field, content: &ClipboardContent, tx: &mut Tx) -> bool {
    if !content.files().is_empty() {
        add(app, pane, content.files().to_vec());
        return true;
    }
    let picture = content.image().filter(|_| content.text().is_empty());
    let Some(picture) = picture else { return false };
    editor(app, pane).adding.picture(picture.png().into());
    poll(app, tx);
    true
}

fn add(app: &mut App, pane: &Field, files: Vec<PathBuf>) {
    let work = app[&STORE].work().clone();
    editor(app, pane).adding.files(files, &work);
    mark_dirty(app, pane);
}

/// Puts what was added and is read with its message, and says what could not go there; false when there was nothing.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let ready: Vec<Field> = app[&DRAFTS]
        .by_pane
        .iter()
        .filter(|(_, draft)| draft.adding.is_ready())
        .map(|(pane, _)| pane.clone())
        .collect();
    if ready.is_empty() {
        return false;
    }
    let mut refusals = vec![];
    for pane in ready {
        if let Some(draft) = app[&DRAFTS].by_pane.get_mut(&pane) {
            refusals.extend(draft.adding.put(&mut draft.files));
        }
        mark_dirty(app, &pane);
    }
    if !refusals.is_empty() {
        messages::failed(app, "Couldn't add all files", refusals.join("\n"), tx);
    }
    true
}

/// The files over the words of a message, each with a way to leave it out. A click on a picture shows it over the window.
pub fn files(app: &App, pane: &Field, files: &[Attached], k: &Kit, p: &Palette) -> Option<El> {
    let chips = files.iter().enumerate().map(|(at, file)| match file.picture() {
        Some(_) => small(app, pane, at, file, k, p),
        None => chip(pane, at, file, k, p),
    });
    let row = row()
        .w_full()
        .flex_wrap()
        .items_start()
        .gap(SPACING_1_5)
        .key(name("files", pane));
    (!files.is_empty()).then(|| row.children(chips))
}

/// A picture is only itself, in its own proportions, with its cross on it while it has the pointer or the keyboard.
fn small(app: &App, pane: &Field, at: usize, file: &Attached, k: &Kit, p: &Palette) -> El {
    let key = format!("chat-attached-{pane}-{at}");
    let image = tile::picture(app, file.bytes.clone());
    let failed = image.as_ref().is_some_and(|image| image.error().is_some());
    let read = image
        .filter(|_| !failed)
        .and_then(|image| image.intrinsic_size().map(|size| (image, size)));
    let (size, picture) = match read {
        Some((image, intrinsic)) => {
            let size = frame_size(Some(intrinsic), PICTURE).map(|side| side.max(PICTURE_MIN));
            let large = image.clone();
            let shown = col()
                .key(key)
                .size(size[0], size[1])
                .radius(RADIUS_MD)
                .clip_rounded(RADIUS_MD)
                .label(format!("Open {}", file.name))
                .role("button")
                .focusable(true)
                .on_press(move |app: &mut App| picture::open(app, large.clone()))
                .child(el().w_full().h_full().pixels_fit(image.pixels(), SurfaceFit::Fill));
            (size, shown)
        }
        None => {
            let ink = if failed {
                p.destructive_foreground
            } else {
                p.muted_foreground
            };
            let size = [PICTURE[1]; 2];
            let waits = frame(key, size, p)
                .label(file.name.as_str())
                .child(icon(&icons::IMAGE, SIZE_ICON).color(ink));
            (size, waits)
        }
    };
    let cross = remove(pane, at, file, k)
        .size(CROSS, CROSS)
        .radius(CROSS / 2.0)
        .fill(p.raised);
    col()
        .key(format!("chat-chip-{pane}-{at}"))
        .size(size[0], size[1])
        .hover_group()
        .child(picture.help(file.name.as_str()))
        .child(
            row()
                .pin(None, Some(SPACING_0_5), Some(SPACING_0_5), None)
                .group_opacity(0.0, 1.0)
                .child(cross),
        )
}

/// Any other file by its name, since that is all one has of it.
fn chip(pane: &Field, at: usize, file: &Attached, k: &Kit, p: &Palette) -> El {
    let name = single_line(file.name.as_str()).font(TEXT_SM).color(p.foreground);
    row()
        .key(format!("chat-chip-{pane}-{at}"))
        .min_h(CHIP)
        .max_w_full()
        .padding(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(RADIUS_MD)
        .border(BORDER_LINE, p.border)
        .child(file_tile(&file.name, SIZE_TILE_SM, k))
        .child(name.max_w(NAME_MAX).shrink().min_w(0.0))
        .child(remove(pane, at, file, k))
}

/// The cross that takes a file out of the field.
fn remove(pane: &Field, at: usize, file: &Attached, k: &Kit) -> El {
    let from = pane.clone();
    let press = move |app: &mut App, tx: &mut Tx| {
        let files = &mut editor(app, &from).files;
        if at < files.len() {
            files.remove(at);
            mark_dirty(app, &from);
        }
        choose(&from, tx);
    };
    inline_icon_button(&icons::X, &format!("Remove {}", file.name), false)
        .on_press(press)
        .build(k)
        .key(format!("chat-remove-{pane}-{at}"))
}
