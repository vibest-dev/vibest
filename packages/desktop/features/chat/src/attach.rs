//! The files and pictures that go with a message: added with a button, dropped on the conversation or pasted into its
//! field, and shown over its words until it is sent.

use std::path::PathBuf;
use vibest_state::identity::Field;

use rune::{ClipboardContent, El, FileDialogOptions, PointerEvent, Tx, row};
use rune_kit::{IconButton, IconButtonVariant, Kit};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::composer::Attached;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::parts::file_glyph;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_SM_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_MD, TAB_CLOSE_SIZE, TEXT_SM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, tile};

use crate::field::{DRAFTS, choose, editor, mark_dirty, name};
use crate::file::{SMALL, place};
use crate::line::single_line;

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
            let files = &mut editor(app, &from).files;
            if at < files.len() {
                files.remove(at);
                mark_dirty(app, &from);
            }
            choose(&from, tx);
        });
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
        .child(mark)
        .child(name.max_w(NAME_MAX).shrink().min_w(0.0))
        .child(remove.build(k).key(format!("chat-remove-{pane}-{at}")))
}
