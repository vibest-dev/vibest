//! The Alerts page: sounds.

use std::path::Path;

use gpui_kit::component::setting::{SettingField, SettingItem, SettingPage};
use gpui_kit::{App, PathPromptOptions};

use super::{group, option, page as page_of, switch};
use crate::settings::{self, Settings};
use crate::sound;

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
        ],
    );
    let page = page_of("Alerts", [sounds]);
    page.description("When an agent needs you, and when one finishes while you look at something else.")
}

/// A sound of macOS or a file; choosing one plays it.
fn chosen(title: &'static str, get: fn(&Settings) -> &str, set: fn(&mut Settings, String)) -> SettingItem {
    let take = move |sound: String, cx: &mut App| {
        sound::play(&sound);
        settings::change(cx, |settings| set(settings, sound));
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
