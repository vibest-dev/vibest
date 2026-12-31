//! Stands in for the page where there is no web view and developer tools are off.

use rune::{NativeView, Waker};

use crate::Event;

pub struct Page(());

impl Page {
    pub fn new(_: &NativeView, _: &str, _: Waker) -> Option<Self> {
        None
    }

    pub fn new_web(_: &NativeView, _: &str, _: Waker) -> Option<Self> {
        None
    }

    pub fn new_still(_: &NativeView, _: Waker, _: crate::Mode) -> Option<Self> {
        None
    }

    pub fn open(&self, _: &str) {}

    pub fn open_url(&self, _: &str) {}

    pub fn reload(&self) {}

    pub fn stop(&self) {}

    pub fn answer(&self, _: u64, _: Option<(&str, &[u8])>) {}

    pub fn has_events(&self) -> bool {
        false
    }

    pub fn take_events(&self) -> Vec<Event> {
        vec![]
    }

    pub fn run(&self, _: &str) {}

    pub fn picture(&self) {}

    pub fn wear(&self, _: bool, _: f32) {}
}
