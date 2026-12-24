//! The Alerts page: sounds.

use std::path::Path;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::h_flex;
use gpui_kit::component::setting::{SettingField, SettingItem, SettingPage};
use gpui_kit::{App, ParentElement, PathPromptOptions, SharedString, StatefulInteractiveElement, Styled};

use super::{group, option, page as page_of, switch};
use crate::settings::{self, Settings};
use crate::sound;
use crate::style::{INLINE_GAP, scaled};
use crate::ui::parts::pill;

const FILE: &str = "Choose a file…";

pub fn page() -> SettingPage {
    let sounds = group(
        "Sounds",
        [
            switch("Play sounds", |s| s.sounds, |s, on| s.sounds = on),
            chosen(
                "An agent needs you",
                |s| &s.sound_needs_you,
                |s, sound| s.sound_needs_you = sound,
            ),
            chosen(
                "An agent finished",
                |s| &s.sound_finished,
                |s, sound| s.sound_finished = sound,
            ),
            listen(),
        ],
    );
    let page = page_of("Alerts", [sounds]);
    page.description("When an agent needs you, and when one finishes while you look at something else.")
}

/// Plays each of the two.
fn listen() -> SettingItem {
    let field = SettingField::<SharedString>::render(|_, _, cx| {
        let play = |name: &str, label: &'static str, get: fn(&Settings) -> &str| {
            pill(name, label, false, false, cx)
                .on_click(move |_, _, cx| sound::play(get, cx))
                .test_support()
        };
        h_flex()
            .gap(scaled(INLINE_GAP))
            .child(play("play-needs-you", "Needs you", |s| &s.sound_needs_you))
            .child(play("play-finished", "Finished", |s| &s.sound_finished))
    });
    SettingItem::new("Listen", field)
}

/// A sound of macOS or a file; choosing one plays it.
fn chosen(title: &'static str, get: fn(&Settings) -> &str, set: fn(&mut Settings, String)) -> SettingItem {
    let take = move |sound: String, cx: &mut App| {
        settings::change(cx, |settings| set(settings, sound));
        sound::play(get, cx);
    };
    let field = SettingField::scrollable_dropdown(
        sound::NAMES
            .iter()
            .map(String::as_str)
            .chain([FILE])
            .map(option)
            .collect(),
        move |cx| {
            let sound = get(settings::get(cx));
            let name = Path::new(sound).file_name().and_then(|name| name.to_str());
            name.unwrap_or(sound).to_string().into()
        },
        move |picked, cx| {
            if picked != FILE {
                return take(picked.to_string(), cx);
            }
            let paths = cx.prompt_for_paths(PathPromptOptions {
                files: true,
                directories: false,
                multiple: false,
                prompt: None,
            });
            cx.spawn(async move |cx| {
                let paths = paths.await.ok()?.ok()??;
                let sound = paths.first()?.to_str()?.to_string();
                cx.update(|cx| take(sound, cx));
                Some(())
            })
            .detach();
        },
    );
    let usual = get(&Settings::default()).to_string();
    SettingItem::new(title, field.default_value(usual))
}
