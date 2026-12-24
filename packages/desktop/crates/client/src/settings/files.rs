//! From apps/vibest-desktop/crates/app/src/settings/files.rs; changed: plain data that is polled; the window says which entries of keys.json it cannot use.
//!
//! The person's folder, `${VIBEST_HOME:-~/.vibest}/desktop`: settings.json, keys.json and themes/<name>.json. A file with
//! a mistake is never written over: its mistake is kept for the window to show, and what was read before stays.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{Value, json};
use vibest_kernel::Slot;
use vibest_kernel::keys::Keys;
use vibest_ui::theme::{self, BUNDLED, Palette};

use super::{DARK, LIGHT, Settings, ThemeName, first_zoom, next_zoom};
use crate::watch_files::Watch;
use crate::work::{Work, blocking};

const SETTINGS: &str = "settings.json";
const KEYS: &str = "keys.json";
const THEMES: &str = "themes";

/// Where the app keeps them: `app[&FILES]`. apps/desktop puts them there at the start.
pub static FILES: Slot<Files> = Slot::new();

pub struct Files {
    /// None writes nothing: a played fixture and the tests have no folder.
    folder: Option<PathBuf>,
    /// There was no settings.json when the app started.
    is_first: bool,
    settings: Settings,
    keys: Keys,
    /// The names of the person's own themes.
    themes: Vec<String>,
    light: Palette,
    dark: Palette,
    /// What is wrong, by the name of the file.
    mistakes: BTreeMap<&'static str, String>,
    /// The entries of keys.json that the window cannot use.
    wrong_keys: Vec<String>,
    /// Something in the folder is different since it was read.
    changed: Arc<AtomicBool>,
}

impl Files {
    /// Reads the folder, and watches it from now on.
    pub fn new(folder: Option<PathBuf>, work: &Work) -> Self {
        let mut files = Self {
            is_first: folder.as_ref().is_some_and(|folder| !folder.join(SETTINGS).exists()),
            folder,
            settings: Settings::default(),
            keys: Keys::new(),
            themes: vec![],
            light: theme::LIGHT.clone(),
            dark: theme::DARK.clone(),
            mistakes: BTreeMap::new(),
            wrong_keys: vec![],
            changed: Arc::default(),
        };
        files.read();
        let Some(folder) = files.folder.clone() else {
            return files;
        };
        if let Err(error) = std::fs::create_dir_all(folder.join(THEMES)) {
            files.mistake(SETTINGS, Some(error.to_string()));
            return files;
        }
        let changed = files.changed.clone();
        let mut known = texts(&folder);
        work.follow(|wake| {
            Box::pin(async move {
                let Some(watch) = Watch::new(&folder) else {
                    return;
                };
                loop {
                    let folder = folder.clone();
                    let now = blocking(move || texts(&folder)).await;
                    if now != known {
                        known = now;
                        changed.store(true, Ordering::Release);
                        wake();
                    }
                    watch.changed().await;
                }
            })
        });
        files
    }

    /// Whether the person's files changed since the last `poll`.
    pub fn has_news(&self) -> bool {
        self.changed.load(Ordering::Acquire)
    }

    pub fn poll(&mut self) {
        if self.changed.swap(false, Ordering::AcqRel) {
            self.read();
        }
    }

    pub fn settings(&self) -> &Settings {
        &self.settings
    }

    /// The changes to the usual keys, as keys.json has them.
    pub fn keys(&self) -> &Keys {
        &self.keys
    }

    /// The colours of the light mode, and those of the dark one.
    pub fn light(&self) -> &Palette {
        &self.light
    }

    pub fn dark(&self) -> &Palette {
        &self.dark
    }

    fn read(&mut self) {
        let folder = self.folder.as_deref();
        let settings = load(folder, SETTINGS, Settings::parse);
        let keys = load(folder, KEYS, |text| {
            serde_json::from_str(text).map_err(|error| error.to_string())
        });
        self.themes = theme_files(folder);
        self.mistake(SETTINGS, settings.as_ref().err().cloned());
        self.mistake(KEYS, keys.as_ref().err().cloned());
        // The last ones that could be read stay, at the start the usual ones.
        if let Ok(settings) = settings {
            self.settings = settings;
        }
        if let Ok(keys) = keys {
            self.keys = keys;
        }
        self.show();
    }

    /// Works out the colours of both modes. Those of a theme that cannot be read stay as they were.
    fn show(&mut self) {
        let palette = |name, mode| palette(self.folder.as_deref(), name, mode, &self.settings);
        let light = palette(self.settings.theme.light(), &theme::LIGHT);
        let dark = palette(self.settings.theme.dark(), &theme::DARK);
        let why = [&light, &dark].into_iter().find_map(|palette| palette.as_ref().err());
        self.mistake(THEMES, why.cloned());
        if let Ok(light) = light {
            self.light = light;
        }
        if let Ok(dark) = dark {
            self.dark = dark;
        }
    }

    /// Changes the settings and their file.
    pub fn change(&mut self, edit: impl FnOnce(&mut Settings)) {
        edit(&mut self.settings);
        self.show();
        self.save(SETTINGS, self.settings.text());
    }

    /// The next zoom in steps of a tenth; no steps lead back to 1.
    pub fn zoom_by(&mut self, steps: i32) {
        self.change(|settings| settings.zoom = next_zoom(settings.zoom, steps));
    }

    /// Chooses the zoom at the very first start, by the width of the main screen.
    pub fn choose_first_zoom(&mut self, screen_width: f32) {
        let zoom = first_zoom(screen_width);
        if std::mem::take(&mut self.is_first) && zoom != self.settings.zoom {
            self.change(|settings| settings.zoom = zoom);
        }
    }

    /// Uses a theme in the mode that is shown, and leaves the other mode its own.
    pub fn use_theme(&mut self, name: String, is_dark: bool) {
        self.change(|settings| {
            let (mut light, mut dark) = (settings.theme.light().to_string(), settings.theme.dark().to_string());
            *if is_dark { &mut dark } else { &mut light } = name;
            settings.theme = ThemeName::ByMode { light, dark };
        });
    }

    /// Changes the person's keys and their file.
    pub fn change_keys(&mut self, keys: Keys) {
        let text = format!("{:#}\n", json!(keys));
        self.keys = keys;
        self.save(KEYS, text);
    }

    /// Takes back every change to the usual keys, also from a file that cannot be read, and answers what to say about it.
    /// The file is kept under another name; when that fails, nothing changes.
    pub fn reset_keys(&mut self) -> Result<String, String> {
        let kept = self.folder.as_deref().map_or(Ok(None), set_keys_aside)?;
        self.keys = Keys::new();
        self.wrong_keys = vec![];
        self.mistake(KEYS, None);
        Ok(match kept {
            Some(name) => format!("The usual keys are back. Yours are in {name}."),
            None => "The usual keys are back".into(),
        })
    }

    /// Keeps what the window says is wrong with entries of keys.json.
    pub fn set_wrong_keys(&mut self, wrong: Vec<String>) {
        self.wrong_keys = wrong;
    }

    /// Writes a file in one step, unless it has a mistake.
    fn save(&mut self, file: &'static str, text: String) {
        let is_wrong = self.mistakes.contains_key(file) || (file == KEYS && !self.wrong_keys.is_empty());
        let Some(folder) = self.folder.as_ref().filter(|_| !is_wrong) else {
            return;
        };
        let path = folder.join(file);
        // A link to a file kept elsewhere stays one.
        let path = path.canonicalize().unwrap_or(path);
        let new = path.with_extension("new");
        let written = std::fs::write(&new, text).and_then(|()| std::fs::rename(&new, &path));
        if let Err(error) = written {
            self.mistake(file, Some(error.to_string()));
        }
    }

    /// Keeps or takes back what is wrong with a file.
    fn mistake(&mut self, file: &'static str, why: Option<String>) {
        match why {
            Some(why) => self.mistakes.insert(file, why),
            None => self.mistakes.remove(file),
        };
    }

    /// What the window says about the files that cannot be used.
    pub fn mistakes(&self) -> Vec<String> {
        let files = self.mistakes.iter().map(|(file, why)| format!("{file}: {why}"));
        let wrong_keys = Some(self.wrong_keys.join("; ")).filter(|wrong| !wrong.is_empty());
        files
            .chain(wrong_keys.map(|wrong| format!("{KEYS}: {wrong}")))
            .collect()
    }

    /// The names a theme can have: those that come with the app, then the files.
    pub fn themes(&self) -> Vec<String> {
        let mut themes = vec![LIGHT.to_string(), DARK.into()];
        themes.extend(BUNDLED.map(|(name, _)| name.into()));
        let files = self.themes.iter().filter(|name| !themes.contains(name));
        let files: Vec<String> = files.cloned().collect();
        themes.extend(files);
        themes
    }

    /// Those of them that are light or dark, as what is shown now.
    pub fn themes_like(&self, shown: &Palette) -> Vec<String> {
        // A grey halfway between black and white has this luminance.
        let is_dark = |palette: &Palette| palette.background.luminance() < 0.2;
        let mut themes = self.themes();
        themes.retain(|name| {
            let palette = palette(self.folder.as_deref(), name, shown, &self.settings);
            palette.is_ok_and(|palette| is_dark(&palette) == is_dark(shown))
        });
        themes
    }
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

/// The colours of a theme over those of the mode it is used in, and the person's single colours over both.
fn palette(folder: Option<&Path>, name: &str, mode: &Palette, settings: &Settings) -> Result<Palette, String> {
    let theme = match name {
        LIGHT => theme::LIGHT.clone(),
        DARK => theme::DARK.clone(),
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

#[cfg(test)]
mod tests {
    use rune::Color;

    use super::*;

    fn files(folder: &Path) -> Files {
        let runtime = tokio::runtime::Handle::current();
        Files::new(Some(folder.into()), &Work::new(runtime, Arc::new(|| {})))
    }

    /// An empty folder of the person's for one test.
    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("vibest-client-{name}-{}", std::process::id()));
        std::fs::create_dir_all(folder.join(THEMES)).unwrap();
        folder
    }

    #[tokio::test]
    async fn a_file_changed_by_an_editor_is_read_again() {
        let folder = folder("edited");
        let mut files = files(&folder);
        let read = async {
            while files.settings().zoom != 1.3 {
                std::fs::write(folder.join(SETTINGS), r#"{ "zoom": 1.3 }"#).unwrap();
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                if files.has_news() {
                    files.poll();
                }
            }
        };
        let read = tokio::time::timeout(std::time::Duration::from_secs(10), read).await;
        read.expect("nobody read the file again");
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[tokio::test]
    async fn a_theme_file_and_single_colours_change_the_palette() {
        let folder = folder("theme");
        let mine = r##"{ "background": "#101010", "colors": { "muted": "#80808080" } }"##;
        std::fs::write(folder.join(THEMES).join("mine.json"), mine).unwrap();
        let chosen = r##"{ "theme": "mine", "colors": { "border": "#ff0000" } }"##;
        std::fs::write(folder.join(SETTINGS), chosen).unwrap();
        let files = files(&folder);
        assert_eq!(files.mistakes(), [""; 0]);
        let p = files.dark();
        assert_eq!(
            (p.background, p.muted, p.border, p.foreground),
            (
                Color::srgb(0x101010),
                Color::srgba(0x80808080),
                Color::srgb(0xff0000),
                theme::DARK.foreground
            )
        );
        assert!(files.themes_like(p).contains(&"mine".to_string()));
        assert!(!files.themes_like(&theme::LIGHT).contains(&"mine".to_string()));
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[tokio::test]
    async fn a_file_with_a_mistake_is_kept_and_named() {
        let folder = folder("mistake");
        std::fs::write(folder.join(SETTINGS), r#"{ "zoom": 1.2 }"#).unwrap();
        std::fs::write(folder.join(KEYS), r#"{ "cmd-k": "tab.next" }"#).unwrap();
        let mut now = files(&folder);
        now.change_keys(Keys::from([("cmd-j".into(), "tab.next".into())]));
        now.zoom_by(1);
        let again = files(&folder);
        assert_eq!(again.settings().zoom, 1.3);
        assert_eq!(again.keys()["cmd-j"], "tab.next");

        std::fs::write(folder.join(SETTINGS), "{ zoom").unwrap();
        now.read();
        now.zoom_by(1);
        assert!(now.mistakes()[0].starts_with("settings.json: "));
        assert_eq!(std::fs::read_to_string(folder.join(SETTINGS)).unwrap(), "{ zoom");
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[tokio::test]
    async fn the_usual_keys_come_back_and_the_persons_are_kept_aside_each_time() {
        let folder = folder("reset");
        let own = r#"{ "cmd-e": "sidebar.toggle", "cmd-b" }"#;
        std::fs::write(folder.join(KEYS), own).unwrap();
        let mut files = files(&folder);
        assert!(!files.mistakes().is_empty());
        let said = files.reset_keys().unwrap();
        assert_eq!(said, "The usual keys are back. Yours are in keys.old.json.");
        assert_eq!(files.mistakes(), [""; 0]);
        assert!(!folder.join(KEYS).exists());
        // They try one key and go back again.
        files.change_keys(Keys::from([("cmd-e".into(), "sidebar.toggle".into())]));
        let said = files.reset_keys().unwrap();
        assert_eq!(said, "The usual keys are back. Yours are in keys.old-2.json.");
        assert!(files.keys().is_empty());
        let kept = |file: &str| std::fs::read_to_string(folder.join(file)).unwrap();
        assert_eq!(kept("keys.old.json"), own);
        assert!(kept("keys.old-2.json").contains("cmd-e"));
        std::fs::remove_dir_all(folder).unwrap();
    }
}
