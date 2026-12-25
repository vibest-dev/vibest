//! The phones and browsers that are signed in to this computer, as the Phones page of the settings says them, and what
//! helps when none can be added.

use vibest_api::types::{DeviceInfo, DeviceVia};

use crate::automations::ago;
use crate::model::millis;

const DAY: i64 = 24 * 60 * 60 * 1000;

/// "Paired 3d ago · Used today". vibestd keeps only the day of the last use.
pub fn about(device: &DeviceInfo, now: i64) -> String {
    let paired = format!("Paired {}", ago(millis(&device.created_at) as i64, now));
    let used = match (now - millis(&device.used_at) as i64) / DAY {
        ..1 => "Used today".into(),
        1 => "Used yesterday".into(),
        days => format!("Used {days} days ago"),
    };
    let here = (device.via == DeviceVia::Local).then(|| "On this computer".into());
    let facts: Vec<String> = here.into_iter().chain([paired, used]).collect();
    facts.join(" · ")
}

/// What the advice of vibestd leads to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Help {
    /// A page of the web.
    Page(String),
    /// A line for the terminal.
    Command(String),
}

pub fn help(advice: &str) -> Option<Help> {
    let page = advice.split_whitespace().find(|word| word.starts_with("https://"));
    let page = page.map(|page| Help::Page(page.trim_end_matches(['.', ',', ')']).into()));
    page.or_else(|| Some(Help::Command(advice.split('`').nth(1)?.into())))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_device_says_when_it_was_paired_and_used() {
        let now = 1_800_000_000_000;
        let device = |via: &str, paired: i64, used: i64| {
            let device = json!({ "deviceId": "dev_2ab7c0315001Qm4RtY8uIoPaSd", "name": "iPhone", "via": via,
                "createdAt": now - paired * DAY, "usedAt": now - used * DAY });
            about(&serde_json::from_value(device).unwrap(), now)
        };
        assert_eq!(device("tailscale", 3, 0), "Paired 3d ago · Used today");
        assert_eq!(device("tailscale", 3, 1), "Paired 3d ago · Used yesterday");
        assert_eq!(
            device("local", 9, 4),
            "On this computer · Paired 9d ago · Used 4 days ago"
        );
    }

    #[test]
    fn the_advice_of_vibestd_leads_to_a_page_or_a_command() {
        let install = "Install it from https://tailscale.com/download and sign in.";
        assert_eq!(help(install), Some(Help::Page("https://tailscale.com/download".into())));
        let allow = "Run `sudo tailscale set --operator=$USER` once.";
        assert_eq!(
            help(allow),
            Some(Help::Command("sudo tailscale set --operator=$USER".into()))
        );
        assert_eq!(help("Open Tailscale, sign in and connect."), None);
    }
}
