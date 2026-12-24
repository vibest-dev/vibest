//! The person's folder, `${VIBEST_HOME:-~/.vibest}/desktop`: settings.json, keys.json and themes/<name>.json. A file with
//! a mistake is never written over: its mistake is kept for the window to show, and what was read before stays.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use gpui_kit::component::ThemeMode;
use gpui_kit::{App, Global};
use serde_json::{Value, json};

use super::{ColorMode, DARK, LIGHT, Settings, change, first_zoom, get, use_theme, zoom_by};
use crate::keys::{self, Keys, UseTheme, ZoomIn, ZoomOut, ZoomReset};
use crate::style::{self, Look};
use crate::theme::{self, Palette};
use crate::watch_files::Watch;

pub(super) const SETTINGS: &str = "settings.json";
const KEYS: &str = "keys.json";
const THEMES: &str = "themes";
/// The themes that come with the app beside its own two, written like a person's.
const BUNDLED: [(&str, &str); 3] = [
    ("ink", include_str!("../../assets/themes/ink.json")),
    ("moss", include_str!("../../assets/themes/moss.json")),
    ("atom-one-dark", include_str!("../../assets/themes/atom-one-dark.json")),
];

#[derive(Default)]
pub struct Files {
    /// None writes nothing: a played fixture and the tests have no folder.
    folder: Option<PathBuf>,
    keys: Keys,
    /// The names of the person's own themes.
    themes: Vec<String>,
    /// What is wrong, by the name of the file.
    mistakes: BTreeMap<&'static str, String>,
}

impl Global for Files {}

fn folder(cx: &App) -> Option<PathBuf> {
    cx.try_global::<Files>()?.folder.clone()
}

/// Reads the folder, now and whenever it changes, and draws the interface as it says. Kit and the terminal have bound
/// their keys before.
pub fn start(folder: Option<PathBuf>, cx: &mut App) {
    cx.on_action(|_: &ZoomIn, cx| zoom_by(1, cx));
    cx.on_action(|_: &ZoomOut, cx| zoom_by(-1, cx));
    cx.on_action(|_: &ZoomReset, cx| zoom_by(0, cx));
    cx.on_action(|theme: &UseTheme, cx| use_theme(theme.0.to_string(), cx));
    cx.set_global(Files {
        folder: folder.clone(),
        ..Files::default()
    });
    read(cx);
    let Some(folder) = folder else { return };
    let first = !folder.join(SETTINGS).exists();
    if let Err(error) = std::fs::create_dir_all(folder.join(THEMES)) {
        return mistake(SETTINGS, Some(error.to_string()), cx);
    }
    let screen = cx.primary_display().filter(|_| first);
    let zoom = screen.map(|screen| first_zoom(screen.bounds().size.width.into()));
    if let Some(zoom) = zoom.filter(|zoom| *zoom != get(cx).zoom) {
        change(cx, |settings| settings.zoom = zoom);
    }
    let mut known = texts(&folder);
    let follow = cx.spawn(async move |cx| {
        let Some(watch) = Watch::new(&folder) else { return };
        loop {
            let now = texts(&folder);
            if now != known {
                known = now;
                cx.update(read);
            }
            watch.changed().await;
        }
    });
    follow.detach();
}

/// What stands in the person's files. state.json is in the same folder and changes far more often.
fn texts(folder: &Path) -> Vec<(PathBuf, Option<String>)> {
    let themes = std::fs::read_dir(folder.join(THEMES)).into_iter().flatten().flatten();
    let files = [SETTINGS, KEYS].map(|file| folder.join(file)).into_iter();
    let files = files.chain(themes.map(|theme| theme.path()));
    files
        .map(|file| (file.clone(), std::fs::read_to_string(file).ok()))
        .collect()
}

fn read(cx: &mut App) {
    let folder = folder(cx);
    let themes = theme_files(folder.as_deref());
    if themes != cx.global::<Files>().themes {
        cx.default_global::<Files>().themes = themes;
    }
    let settings = load(folder.as_deref(), SETTINGS, Settings::parse);
    let keys = load(folder.as_deref(), KEYS, |text| {
        serde_json::from_str(text).map_err(|error| error.to_string())
    });
    mistake(SETTINGS, settings.as_ref().err().cloned(), cx);
    if let Ok(settings) = settings
        && settings != *get(cx)
    {
        cx.set_global(settings);
    }
    // The last keys that could be read stay, at the start the usual ones.
    let (keys, why) = match keys {
        Ok(keys) => (keys, None),
        Err(why) => (person(cx), Some(why)),
    };
    let unreadable = bind(keys, cx);
    mistake(KEYS, why.or(unreadable), cx);
    show(cx);
}

/// Reads a file, which need not be there.
fn load<T: Default>(
    folder: Option<&Path>,
    file: &str,
    parse: impl FnOnce(&str) -> Result<T, String>,
) -> Result<T, String> {
    let Some(folder) = folder else {
        return Ok(T::default());
    };
    match std::fs::read_to_string(folder.join(file)) {
        Ok(text) => parse(&text),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(T::default()),
        Err(error) => Err(error.to_string()),
    }
}

/// Writes a file in one step, unless it has a mistake.
pub(super) fn save(file: &'static str, text: String, cx: &mut App) {
    let wrong = |files: &Files| files.mistakes.contains_key(file);
    let Some(folder) = folder(cx).filter(|_| !cx.try_global().is_some_and(wrong)) else {
        return;
    };
    let path = folder.join(file);
    // A link to a file kept elsewhere stays one.
    let path = path.canonicalize().unwrap_or(path);
    let new = path.with_extension("new");
    let written = std::fs::write(&new, text).and_then(|()| std::fs::rename(&new, &path));
    if let Err(error) = written {
        mistake(file, Some(error.to_string()), cx);
    }
}

/// Keeps or takes back what is wrong with a file; whoever shows it hears only of a change.
fn mistake(file: &'static str, why: Option<String>, cx: &mut App) {
    let known = cx.try_global::<Files>().and_then(|files| files.mistakes.get(file));
    if known == why.as_ref() {
        return;
    }
    let mistakes = &mut cx.default_global::<Files>().mistakes;
    match why {
        Some(why) => mistakes.insert(file, why),
        None => mistakes.remove(file),
    };
}

/// What the window says about the files that cannot be used.
pub fn mistakes(cx: &App) -> Vec<String> {
    let files = cx.try_global::<Files>();
    let mistakes = files.into_iter().flat_map(|files| &files.mistakes);
    mistakes.map(|(file, why)| format!("{file}: {why}")).collect()
}

/// The changes to the usual keys, as keys.json has them.
fn person(cx: &App) -> Keys {
    cx.try_global::<Files>()
        .map(|files| files.keys.clone())
        .unwrap_or_default()
}

/// Gives a key, as GPUI writes it, to a command, or with [`keys::TERMINAL`] back to the program in the terminal.
pub fn give_key(key: &str, command: &str, cx: &mut App) {
    let is_it = |other: &String| keys::written(other, cx).as_deref() == Some(key);
    let mut person = person(cx);
    person.retain(|other, _| !is_it(other));
    let commands = keys::commands();
    let usual = commands.iter().find(|command| command.keys.iter().any(is_it));
    if usual.map_or(keys::TERMINAL, |command| &command.name) != command {
        person.insert(key.into(), command.into());
    }
    let text = format!("{:#}\n", json!(person));
    bind(person, cx);
    save(KEYS, text, cx);
}

/// Takes back every change to the usual keys, also from a file that cannot be read, and answers what to say about it. The
/// file is kept under another name; when that fails, nothing changes.
pub fn reset_keys(cx: &mut App) -> Result<String, String> {
    let kept = folder(cx).map_or(Ok(None), |folder| set_keys_aside(&folder))?;
    bind(Keys::new(), cx);
    mistake(KEYS, None, cx);
    Ok(match kept {
        Some(name) => format!("The usual keys are back. Yours are in {name}."),
        None => "The usual keys are back".into(),
    })
}

/// Gives the person's keys a name that no file has yet, and answers it; None when there are none.
fn set_keys_aside(folder: &Path) -> Result<Option<String>, String> {
    let mut name = "keys.old.json".to_string();
    let mut number = 1;
    while folder.join(&name).exists() {
        number += 1;
        name = format!("keys.old-{number}.json");
    }
    match std::fs::rename(folder.join(KEYS), folder.join(&name)) {
        Ok(()) => Ok(Some(name)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

/// Says what is wrong with the entries that cannot be used.
fn bind(person: Keys, cx: &mut App) -> Option<String> {
    let unreadable = keys::install(&person, cx);
    if person != self::person(cx) {
        cx.default_global::<Files>().keys = person;
    }
    (!unreadable.is_empty()).then(|| unreadable.join("; "))
}

/// The names a theme can have: those that come with the app, then the files.
pub fn themes(cx: &App) -> Vec<String> {
    let mut themes = vec![LIGHT.to_string(), DARK.into()];
    themes.extend(BUNDLED.map(|(name, _)| name.into()));
    let files = cx.try_global::<Files>().map(|files| files.themes.clone());
    let mut files = files.unwrap_or_default();
    files.retain(|name| !themes.contains(name));
    themes.append(&mut files);
    themes
}

/// Those of them that are light or dark, as what is shown now.
pub fn themes_like_this(cx: &App) -> Vec<String> {
    let (folder, settings, shown) = (folder(cx), get(cx), style::palette(cx));
    let is_dark = |palette: &Palette| {
        let [red, green, blue, _] = palette.background.0.to_be_bytes().map(u32::from);
        red + green + blue < 3 * 128
    };
    let mut themes = themes(cx);
    themes.retain(|name| {
        let palette = palette(folder.as_deref(), name, shown, settings);
        palette.is_ok_and(|palette| is_dark(&palette) == is_dark(shown))
    });
    themes
}

fn theme_files(folder: Option<&Path>) -> Vec<String> {
    let files = folder.and_then(|folder| std::fs::read_dir(folder.join(THEMES)).ok());
    let mut names: Vec<String> = files
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|file| Some(file.file_name().to_str()?.strip_suffix(".json")?.to_string()))
        .collect();
    names.sort();
    names
}

/// Draws the interface with the settings.
pub(super) fn show(cx: &mut App) {
    let settings = get(cx).clone();
    let now = style::look(cx);
    let folder = folder(cx);
    let palette = |name, mode| palette(folder.as_deref(), name, mode, &settings);
    let light = palette(settings.theme.light(), &theme::LIGHT);
    let dark = palette(settings.theme.dark(), &theme::DARK);
    let why = [&light, &dark].into_iter().find_map(|palette| palette.as_ref().err());
    mistake(THEMES, why.cloned(), cx);
    let look = Look {
        mode: match settings.color_mode {
            ColorMode::System => None,
            ColorMode::Light => Some(ThemeMode::Light),
            ColorMode::Dark => Some(ThemeMode::Dark),
        },
        zoom: settings.zoom as f32,
        sans: settings.interface_font.into(),
        mono: settings.terminal_font.into(),
        light: kept(light, now.light),
        dark: kept(dark, now.dark),
    };
    style::set(look, cx);
}

/// The colours of a theme over those of the mode it is used in, and the person's single colours over both.
fn palette(folder: Option<&Path>, name: &str, mode: &Palette, settings: &Settings) -> Result<Palette, String> {
    let theme = match name {
        LIGHT => theme::LIGHT,
        DARK => theme::DARK,
        name => {
            let text = match BUNDLED.iter().find(|(bundled, _)| *bundled == name) {
                Some((_, text)) => Ok(text.to_string()),
                None => {
                    let file = format!("{THEMES}/{name}.json");
                    std::fs::read_to_string(folder.unwrap_or(Path::new("")).join(file))
                }
            };
            let theme = text.map_err(|error| error.to_string()).and_then(|text| {
                let theme: Value = serde_json::from_str(&text).map_err(|error| error.to_string())?;
                mode.with(&theme)
            });
            theme.map_err(|error| format!("{name}.json: {error}"))?
        }
    };
    theme.with(&json!({ "colors": settings.colors }))
}

/// The views hold a palette for good, so a new one is kept for as long as the app runs.
fn kept(new: Result<Palette, String>, now: &'static Palette) -> &'static Palette {
    match new {
        Ok(new) if new != *now => Box::leak(Box::new(new)),
        _ => now,
    }
}
