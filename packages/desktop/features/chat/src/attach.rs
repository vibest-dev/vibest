//! The files and pictures that go with a message: added with a button, dropped on the conversation or pasted into its
//! field, and shown over its words until it is sent.

use std::path::PathBuf;
use vibest_state::identity::Field;

use rune::{ClipboardContent, El, FileDialogOptions, PointerEvent, Tx, row, text};
use rune_kit::{IconButton, IconButtonVariant, Kit};
use vibest_client::attached::read;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::composer::{Attached, attach};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::parts::file_glyph;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_SM_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_MD, TAB_CLOSE_SIZE, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, tile};

use crate::field::{DRAFTS, choose, name};
use crate::file::{SMALL, place};

const CHIP: f32 = 32.0;
const NAME_MAX: f32 = 180.0;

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
    let button = IconButton::new(&icons::PLUS)
        .variant(IconButtonVariant::GhostMuted)
        .help("Add files")
        .side(BUTTON_SM_HEIGHT)
        .on_press(press);
    let button = button.build(k).radius(RADIUS_MD);
    button.key(name("add", pane))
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
        app[&DRAFTS].of(&takes).edit.insert(&format!("{} ", file.path));
        choose(&takes, tx);
    })
}

/// Takes files and a picture from the clipboard; false for words, which the field takes itself.
pub fn paste(app: &mut App, pane: &Field, content: &ClipboardContent) -> bool {
    if !content.files().is_empty() {
        add(app, pane, content.files().to_vec());
        return true;
    }
    let picture = content.image().filter(|_| content.text().is_empty());
    let Some(picture) = picture else { return false };
    let files = &mut app[&DRAFTS].of(pane).files;
    let picture = Attached {
        name: format!("picture-{}.png", files.len() + 1),
        bytes: picture.png().into(),
    };
    if let Err(why) = attach(files, picture) {
        app[&DRAFTS].refusals.push(why);
    }
    true
}

fn add(app: &mut App, pane: &Field, files: Vec<PathBuf>) {
    let job = read(&app[&STORE], files);
    app[&DRAFTS].of(pane).reading.push(job);
}

/// Puts the files that were read with their messages, and says which could not go there; false when there was nothing.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let drafts = &app[&DRAFTS];
    let is_read = drafts
        .by_pane
        .values()
        .any(|draft| draft.reading.iter().any(|job| job.is_ready()));
    if !is_read && drafts.refusals.is_empty() {
        return false;
    }
    let drafts = &mut app[&DRAFTS];
    let mut refusals = std::mem::take(&mut drafts.refusals);
    for draft in drafts.by_pane.values_mut() {
        for mut job in std::mem::take(&mut draft.reading) {
            let Some(read) = job.take() else {
                draft.reading.push(job);
                continue;
            };
            let added = read.into_iter().map(|file| attach(&mut draft.files, file?));
            refusals.extend(added.filter_map(Result::err));
        }
    }
    if !refusals.is_empty() {
        messages::failed(app, "Couldn't add all files", refusals.join("\n"), tx);
    }
    true
}

/// The files over the words of a message, each with a way to leave it out. A click on a picture shows it over the window.
pub fn files(app: &App, pane: &Field, files: &[Attached], k: &Kit, p: &Palette) -> Option<El> {
    let chips = files
        .iter()
        .enumerate()
        .map(|(at, file)| chip(app, pane, at, file, k, p));
    let row = row().w_full().flex_wrap().gap(INLINE_GAP).key(name("files", pane));
    (!files.is_empty()).then(|| row.children(chips))
}

fn chip(app: &App, pane: &Field, at: usize, file: &Attached, k: &Kit, p: &Palette) -> El {
    let picture = file.picture().and_then(|_| tile::picture(app, file.bytes.clone()));
    let mark = match picture {
        Some(picture) => {
            let key = format!("chat-attached-{pane}-{at}");
            place(key, &file.name, Some(&picture), SMALL, p)
        }
        None => file_glyph(&file.name, p),
    };
    let from = pane.clone();
    let remove = IconButton::new(&icons::X)
        .variant(IconButtonVariant::GhostMuted)
        .side(TAB_CLOSE_SIZE)
        .help(format!("Remove {}", file.name))
        .on_press(move |app: &mut App, tx: &mut Tx| {
            let files = &mut app[&DRAFTS].of(&from).files;
            if at < files.len() {
                files.remove(at);
            }
            choose(&from, tx);
        });
    let name = text(file.name.as_str()).font(TEXT_XS).color(p.foreground).truncate();
    row()
        .key(format!("chat-chip-{pane}-{at}"))
        .min_h(CHIP)
        .max_w_full()
        .padding(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(RADIUS_MD)
        .border(BORDER_LINE, p.border)
        .child(mark)
        .child(name.max_w(NAME_MAX).shrink().min_w(0.0))
        .child(remove.build(k).key(format!("chat-remove-{pane}-{at}")))
}
