//! Platform boundary for the macOS menu bar status item and its Rune panel overlay, with a plain
//! stand-in for Linux, headless runs and tests.

use rune::AppHandle;
use vibest_kernel::App;
use vibest_state::menu_bar::{MenuBarPanel, RowTarget};
use vibest_ui::look::Look;

#[cfg(target_os = "macos")]
mod mac;

#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HostEvent {
    ToggleIcon,
    Closed,
    Activate(RowTarget),
}

pub trait StatusBarHost {
    fn set_visible(&mut self, visible: bool);
    fn set_count(&mut self, count: usize);
    fn open_panel(&mut self, panel: MenuBarPanel, look: Look);
    fn update_panel(&mut self, panel: MenuBarPanel, look: Look);
    fn close_panel(&mut self);
    fn bring_to_front(&mut self);
    fn take_events(&mut self) -> Vec<HostEvent>;
}

pub fn create(window: Option<AppHandle<App>>) -> Box<dyn StatusBarHost> {
    #[cfg(target_os = "macos")]
    {
        if !rune::is_headless()
            && let Some(window) = window
        {
            return Box::new(mac::MacStatusBar::new(window));
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Box::new(StubStatusBar)
}

pub struct StubStatusBar;

impl StatusBarHost for StubStatusBar {
    fn set_visible(&mut self, _: bool) {}
    fn set_count(&mut self, _: usize) {}
    fn open_panel(&mut self, _: MenuBarPanel, _: Look) {}
    fn update_panel(&mut self, _: MenuBarPanel, _: Look) {}
    fn close_panel(&mut self) {}
    fn bring_to_front(&mut self) {}
    fn take_events(&mut self) -> Vec<HostEvent> {
        vec![]
    }
}
