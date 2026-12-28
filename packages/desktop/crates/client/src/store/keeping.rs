//! What the window keeps over a restart, in state.json.

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use vibest_state::panel_state::PanelState;

use super::{MAIN_SHARE, Store};
use crate::saved::{self, Saved};

impl Store {
    /// Shows the window as it was when `saved` was written.
    pub fn restore(&mut self, mut saved: Saved) {
        fn read<T: DeserializeOwned>(saved: &mut Saved, name: &str, into: &mut T) {
            if let Some(value) = saved::take(saved, name) {
                *into = value;
            }
        }
        self.recovery = saved::Recovery::take(&mut saved);
        read(&mut saved, "page", &mut self.page);
        self.last_work = saved::take(&mut saved, "lastWork");
        read(&mut saved, "splits", &mut self.splits);
        read(&mut saved, "presenting", &mut self.presenting);
        self.panels = saved::by_project(&mut saved, "panels");
        self.panels.values_mut().for_each(PanelState::add_attention);
        self.colors = saved::by_project(&mut saved, "projectColors");
        read(&mut saved, "panelMode", &mut self.panel_mode);
        read(&mut saved, "mainShare", &mut self.main_share);
        // Where the edge stood at first in earlier versions, which wrote it down also when nobody had dragged it.
        if (self.main_share - 1. / 2.4).abs() < 1e-6 {
            self.main_share = MAIN_SHARE;
        }
        read(&mut saved, "sidebar", &mut self.sidebar);
        self.set_sidebar_width(self.sidebar.width);
        read(&mut saved, "terminalNumbers", &mut self.numbers);
        read(&mut saved, "chats", &mut self.views);
        read(&mut saved, "start", &mut self.chosen);
        read(&mut saved, "inventory", &mut self.inventory);
        saved.retain(|name, _| {
            !matches!(
                name.as_str(),
                "sidebarOpen" | "sidebarWidth" | "projectOrder" | "openProjectGroups" | "tabs" | "arrangements"
            ) && !name.starts_with("groupOrder-")
        });
        self.kept = saved;
        self.starts.clear();
        self.derive();
    }

    /// What `restore` needs to show the window as it is now.
    pub fn saved(&self) -> Saved {
        let mut saved = self.kept.clone();
        let own = json!({
            "page": self.page,
            "splits":self.splits,
            "presenting":self.presenting,
            "inventory": self.inventory,
            "terminalNumbers": self.numbers,
            "chats": self.views,
            "start": self.chosen,
            "panels": saved::records(&self.panels),
            "projectColors": saved::records(&self.colors),
            "panelMode": self.panel_mode,
            "mainShare": self.main_share,
            "sidebar": self.sidebar,
        });
        if let Some(page) = &self.last_work {
            saved.insert("lastWork".into(), json!(page));
        }
        if let Value::Object(own) = own {
            saved.extend(own);
        }
        saved
    }

    /// What a view kept under this name, also before the last restart.
    pub fn kept<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        T::deserialize(self.kept.get(name)?).ok()
    }

    /// Keeps a value of a view over a restart, under a name of its own.
    pub fn keep(&mut self, name: &str, value: impl Serialize) {
        let value = json!(value);
        if self.kept.get(name) != Some(&value) {
            self.kept.insert(name.into(), value);
        }
    }
}
