//! state.json: the window as it was when the app was closed. It holds one value for each name, so that a value nobody can
//! read any more takes nothing else with it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use gpui_kit::{App, AppContext as _, Bounds, Context, DisplayId, Entity, Task, Window, WindowBounds, point, px, size};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::store::Store;

/// The values of state.json by name.
pub type Saved = Map<String, Value>;

const WINDOW: &str = "window";
/// The window of the first start.
const FIRST: (f32, f32) = (1200., 760.);
/// How long a change waits for more of them.
const SETTLE: Duration = Duration::from_millis(400);

/// The client's own files: `desktop` in the vibest home.
pub fn folder() -> Option<PathBuf> {
    Some(vibest_api::home()?.join("desktop"))
}

/// Nothing when there is no file yet.
pub fn read(file: &Path) -> Saved {
    let text = std::fs::read(file).unwrap_or_default();
    serde_json::from_slice(&text).unwrap_or_default()
}

fn write(file: &Path, saved: &Saved) -> std::io::Result<()> {
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }
    // Renamed into place, so that the file is never half written.
    let new = file.with_extension("json.new");
    std::fs::write(&new, serde_json::to_vec_pretty(saved)?)?;
    std::fs::rename(new, file)
}

/// Takes the value of this name out; None when it is not there, or is not what the name stands for.
pub fn take<T: DeserializeOwned>(saved: &mut Saved, name: &str) -> Option<T> {
    serde_json::from_value(saved.remove(name)?).ok()
}

/// Where the window was. In full screen, where it goes when it leaves that.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Place {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    full_screen: bool,
    display: Option<String>,
}

impl Place {
    fn of(window: &Window, cx: &App) -> Self {
        let (full_screen, bounds) = match window.window_bounds() {
            WindowBounds::Fullscreen(bounds) => (true, bounds),
            WindowBounds::Windowed(bounds) | WindowBounds::Maximized(bounds) => (false, bounds),
        };
        let display = window.display(cx).and_then(|display| display.uuid().ok());
        Self {
            x: bounds.origin.x.into(),
            y: bounds.origin.y.into(),
            width: bounds.size.width.into(),
            height: bounds.size.height.into(),
            full_screen,
            display: display.map(|id| id.to_string()),
        }
    }
}

/// Where to open the window: where it was, in the middle when that display is gone.
pub fn window_bounds(saved: &mut Saved, cx: &App) -> (WindowBounds, Option<DisplayId>) {
    let Some(place) = take::<Place>(saved, WINDOW) else {
        let bounds = Bounds::centered(None, size(px(FIRST.0), px(FIRST.1)), cx);
        return (WindowBounds::Windowed(bounds), None);
    };
    let display = cx
        .displays()
        .into_iter()
        .find(|display| display.uuid().ok().map(|id| id.to_string()) == place.display);
    let (at, size) = (point(px(place.x), px(place.y)), size(px(place.width), px(place.height)));
    let bounds = match &display {
        Some(display) if display.bounds().contains(&at) => Bounds::new(at, size),
        _ => Bounds::centered(display.as_ref().map(|display| display.id()), size, cx),
    };
    let bounds = match place.full_screen {
        true => WindowBounds::Fullscreen(bounds),
        false => WindowBounds::Windowed(bounds),
    };
    (bounds, display.map(|display| display.id()))
}

/// Writes the view and the window's place to the file, a moment after a change and when the app quits.
struct Keeper {
    file: PathBuf,
    store: Entity<Store>,
    place: Place,
    written: Saved,
    waiting: Option<Task<()>>,
}

/// Keeps the file up to date from now on.
pub fn keep(store: &Entity<Store>, file: PathBuf, window: &mut Window, cx: &mut App) {
    let keeper = cx.new(|cx| {
        cx.observe(store, |this: &mut Keeper, _, cx| this.soon(cx)).detach();
        cx.observe_window_bounds(window, |this, window, cx| {
            this.place = Place::of(window, cx);
            this.soon(cx);
        })
        .detach();
        Keeper {
            file,
            store: store.clone(),
            place: Place::of(window, cx),
            written: Saved::new(),
            waiting: None,
        }
    });
    cx.on_app_quit(move |cx| {
        keeper.update(cx, |this, cx| this.write(cx));
        async {}
    })
    .detach();
}

impl Keeper {
    fn soon(&mut self, cx: &mut Context<Self>) {
        if self.waiting.is_some() {
            return;
        }
        self.waiting = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SETTLE).await;
            let _ = this.update(cx, |this, cx| this.write(cx));
        }));
    }

    fn write(&mut self, cx: &App) {
        self.waiting = None;
        let mut saved = self.store.read(cx).saved();
        saved.insert(WINDOW.into(), json!(self.place));
        // The next change tries again when it fails.
        if saved != self.written && write(&self.file, &saved).is_ok() {
            self.written = saved;
        }
    }
}
