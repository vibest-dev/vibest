use std::cmp::Ordering;
use std::collections::HashMap;
use std::env;
use std::time::Duration;

use semver::Version;
use serde::{Deserialize, Serialize};

use crate::download::get_ok;
use crate::error::UpdateError;
use crate::method::InstallMethod;
use crate::target::PlatformTarget;

pub const DEFAULT_GITHUB_RELEASES_URL: &str = "https://github.com/vibest-dev/vibest/releases";
pub const DEFAULT_NPM_REGISTRY_URL: &str = "https://registry.npmjs.org";
pub const DEFAULT_HTTP_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    Stable,
    Beta,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseConfig {
    pub releases_url: String,
    pub download_url: Option<String>,
    pub npm_registry_url: String,
    pub timeout: Duration,
}

impl Default for ReleaseConfig {
    fn default() -> Self {
        Self {
            releases_url: DEFAULT_GITHUB_RELEASES_URL.to_string(),
            download_url: None,
            npm_registry_url: DEFAULT_NPM_REGISTRY_URL.to_string(),
            timeout: DEFAULT_HTTP_TIMEOUT,
        }
    }
}

impl ReleaseConfig {
    pub fn from_env() -> Self {
        let releases_url = env::var("VIBEST_RELEASES_URL")
            .ok()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| DEFAULT_GITHUB_RELEASES_URL.to_string());
        let download_url = env::var("VIBEST_DOWNLOAD_URL")
            .ok()
            .filter(|value| !value.is_empty());
        let npm_registry_url = env::var("npm_config_registry")
            .ok()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| DEFAULT_NPM_REGISTRY_URL.to_string());
        Self {
            releases_url,
            download_url,
            npm_registry_url,
            timeout: DEFAULT_HTTP_TIMEOUT,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReleaseInfo {
    pub version: String,
    pub tag: String,
    pub channel: Channel,
    pub releases_base_url: String,
    pub archive_name: String,
    pub archive_url: String,
    pub checksums_url: String,
    pub asset_checksum_url: String,
}

impl ReleaseInfo {
    pub fn new(
        version: String,
        channel: Channel,
        releases_base_url: String,
        target: &PlatformTarget,
    ) -> Self {
        let base = releases_base_url.trim_end_matches('/').to_string();
        let archive_name = target.archive_name();
        let archive_url = format!("{base}/{archive_name}");
        let checksums_url = format!("{base}/SHA256SUMS");
        let asset_checksum_url = format!("{archive_url}.sha256");
        let tag = format!("v{version}");
        Self {
            version,
            tag,
            channel,
            releases_base_url: base,
            archive_name,
            archive_url,
            checksums_url,
            asset_checksum_url,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResolvedRelease {
    Curl(ReleaseInfo),
    Npm { version: String },
}

impl ResolvedRelease {
    pub fn version(&self) -> &str {
        match self {
            Self::Curl(info) => &info.version,
            Self::Npm { version } => version,
        }
    }
}

pub fn channel_of(version: &str) -> Channel {
    if version.contains('-') {
        Channel::Beta
    } else {
        Channel::Stable
    }
}

pub fn is_semver(value: &str) -> bool {
    Version::parse(value).is_ok()
}

pub fn is_stable_semver(value: &str) -> bool {
    Version::parse(value).is_ok_and(|ver| ver.pre.is_empty())
}

pub fn extract_first_semver(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    for start in 0..bytes.len() {
        if !bytes[start].is_ascii_digit() {
            continue;
        }
        if start > 0 && bytes[start - 1].is_ascii_digit() {
            continue;
        }
        let rest = &input[start..];
        let end = rest
            .find(|ch: char| !(ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '+')))
            .unwrap_or(rest.len());
        let candidate = rest[..end].trim_end_matches('.');
        if Version::parse(candidate).is_ok() {
            return Some(candidate.to_string());
        }
    }
    None
}

pub fn extract_version_from_output(output: &str) -> Option<String> {
    let token = output.split_whitespace().last()?;
    let stripped = token.strip_prefix('v').unwrap_or(token);
    if Version::parse(stripped).is_ok() {
        Some(stripped.to_string())
    } else {
        None
    }
}

fn take_u64(input: &str) -> Option<(u64, &str)> {
    let len = input.bytes().take_while(u8::is_ascii_digit).count();
    if len == 0 {
        return None;
    }
    let value = input[..len].parse::<u64>().ok()?;
    Some((value, &input[len..]))
}

fn is_prerelease_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'-'
}

fn parse_semver(input: &str) -> Option<(u64, u64, u64, Option<&str>)> {
    for (idx, ch) in input.char_indices() {
        if !ch.is_ascii_digit() {
            continue;
        }
        let Some((major, rest)) = take_u64(&input[idx..]) else {
            continue;
        };
        let Some(rest) = rest.strip_prefix('.') else {
            continue;
        };
        let Some((minor, rest)) = take_u64(rest) else {
            continue;
        };
        let Some(rest) = rest.strip_prefix('.') else {
            continue;
        };
        let Some((patch, rest)) = take_u64(rest) else {
            continue;
        };
        let prerelease = rest.strip_prefix('-').and_then(|after_dash| {
            let len = after_dash
                .bytes()
                .take_while(|byte| is_prerelease_byte(*byte))
                .count();
            (len > 0).then_some(&after_dash[..len])
        });
        return Some((major, minor, patch, prerelease));
    }
    None
}

fn is_numeric_identifier(ident: &str) -> bool {
    !ident.is_empty() && ident.bytes().all(|byte| byte.is_ascii_digit())
}

fn compare_identifiers(left: &str, right: &str) -> Ordering {
    let left_numeric = is_numeric_identifier(left);
    let right_numeric = is_numeric_identifier(right);
    if left_numeric
        && right_numeric
        && let (Ok(a), Ok(b)) = (left.parse::<u128>(), right.parse::<u128>())
    {
        return a.cmp(&b);
    }
    if left_numeric != right_numeric {
        return if left_numeric {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }
    left.cmp(right)
}

fn compare_prerelease(left: Option<&str>, right: Option<&str>) -> Ordering {
    match (left, right) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(a), Some(b)) => {
            let mut left_parts = a.split('.');
            let mut right_parts = b.split('.');
            loop {
                match (left_parts.next(), right_parts.next()) {
                    (Some(l), Some(r)) => {
                        let order = compare_identifiers(l, r);
                        if order != Ordering::Equal {
                            return order;
                        }
                    }
                    (Some(_), None) => return Ordering::Greater,
                    (None, Some(_)) => return Ordering::Less,
                    (None, None) => return Ordering::Equal,
                }
            }
        }
    }
}

pub fn compare_versions(left: &str, right: &str) -> Ordering {
    let (Some(a), Some(b)) = (parse_semver(left), parse_semver(right)) else {
        return Ordering::Equal;
    };
    a.0.cmp(&b.0)
        .then_with(|| a.1.cmp(&b.1))
        .then_with(|| a.2.cmp(&b.2))
        .then_with(|| compare_prerelease(a.3, b.3))
}

pub fn is_outdated(installed: Option<&str>, latest: Option<&str>) -> bool {
    match (installed, latest) {
        (Some(cur), Some(new)) => compare_versions(cur, new) == Ordering::Less,
        _ => false,
    }
}

pub fn newest_in<'a>(
    channel: Channel,
    versions: impl IntoIterator<Item = &'a str>,
) -> Option<&'a str> {
    let mut best: Option<&'a str> = None;
    for candidate in versions {
        let valid = match channel {
            Channel::Stable => is_stable_semver(candidate),
            Channel::Beta => is_semver(candidate),
        };
        if !valid {
            continue;
        }
        if best.is_none_or(|current| compare_versions(candidate, current) == Ordering::Greater) {
            best = Some(candidate);
        }
    }
    best
}

pub fn parse_atom_tags(atom_xml: &str) -> Vec<String> {
    const MARKER: &str = "/releases/tag/v";
    let mut tags = Vec::new();
    let mut remainder = atom_xml;
    while let Some(pos) = remainder.find(MARKER) {
        let after = &remainder[pos + MARKER.len()..];
        let end = after
            .find(|ch: char| ch == '"' || ch == '<' || ch.is_whitespace())
            .unwrap_or(after.len());
        let tag = &after[..end];
        if !tag.is_empty() {
            tags.push(tag.to_string());
        }
        remainder = &after[end..];
    }
    tags
}

pub fn update_notice_message(
    current_version: &str,
    latest_version: Option<&str>,
    suppressed: bool,
) -> Option<String> {
    if suppressed {
        return None;
    }
    let latest = latest_version?;
    if is_outdated(Some(current_version), Some(latest)) {
        Some(format!(
            "vibest {latest} is available (current: {current_version}); update with: vibest update"
        ))
    } else {
        None
    }
}

pub fn update_notice_from_env(
    current_version: &str,
    latest_version: Option<&str>,
) -> Option<String> {
    let suppressed =
        has_non_empty_env("VIBEST_SESSION_ID") || has_non_empty_env("VIBEST_NO_UPDATE_CHECK");
    update_notice_message(current_version, latest_version, suppressed)
}

pub async fn resolve_curl_release(
    client: &reqwest::Client,
    config: &ReleaseConfig,
    channel: Channel,
    target: &PlatformTarget,
) -> Result<ReleaseInfo, UpdateError> {
    if let Some(pinned) = config
        .download_url
        .as_deref()
        .filter(|value| !value.is_empty())
    {
        let base = pinned.trim_end_matches('/');
        let url = format!("{base}/version");
        let text = fetch_text(client, &url, config.timeout).await?;
        let version = text.trim().to_string();
        if !is_semver(&version) {
            return Err(UpdateError::InvalidVersion(format!(
                "{url} is not a semver version: {version:?}"
            )));
        }
        let detected_channel = channel_of(&version);
        return Ok(ReleaseInfo::new(
            version,
            detected_channel,
            base.to_string(),
            target,
        ));
    }

    let root = config.releases_url.trim_end_matches('/');
    let (url, versions) = match channel {
        Channel::Stable => {
            let url = format!("{root}/latest/download/version");
            let text = fetch_text(client, &url, config.timeout).await?;
            let trimmed = text.trim().to_string();
            let list = if trimmed.is_empty() {
                Vec::new()
            } else {
                vec![trimmed]
            };
            (url, list)
        }
        Channel::Beta => {
            let url = format!("{root}.atom");
            let text = fetch_text(client, &url, config.timeout).await?;
            (url, parse_atom_tags(&text))
        }
    };

    let version = select_newest_or_fail(channel, &url, &versions)?;
    let releases_base_url = format!("{root}/download/v{version}");
    Ok(ReleaseInfo::new(
        version,
        channel,
        releases_base_url,
        target,
    ))
}

pub async fn resolve_npm_latest(
    client: &reqwest::Client,
    registry_url: &str,
    channel: Channel,
    timeout: Duration,
) -> Result<String, UpdateError> {
    let base = registry_url.trim_end_matches('/');
    let url = format!("{base}/-/package/@vibest/cli/dist-tags");
    let text = fetch_text(client, &url, timeout).await?;
    let tags: HashMap<String, String> =
        serde_json::from_str(&text).map_err(|err| UpdateError::Http {
            url: url.clone(),
            message: err.to_string(),
        })?;
    let mut named = Vec::new();
    if let Some(latest) = tags.get("latest") {
        named.push(latest.clone());
    }
    if channel == Channel::Beta
        && let Some(beta) = tags.get("beta")
    {
        named.push(beta.clone());
    }
    select_newest_or_fail(channel, &url, &named)
}

pub async fn resolve_latest(
    client: &reqwest::Client,
    method: &InstallMethod,
    channel: Channel,
    config: &ReleaseConfig,
    target: &PlatformTarget,
) -> Result<ResolvedRelease, UpdateError> {
    match method {
        InstallMethod::Npm(_) => {
            let version =
                resolve_npm_latest(client, &config.npm_registry_url, channel, config.timeout)
                    .await?;
            Ok(ResolvedRelease::Npm { version })
        }
        InstallMethod::Curl { .. } => {
            let info = resolve_curl_release(client, config, channel, target).await?;
            Ok(ResolvedRelease::Curl(info))
        }
        InstallMethod::DevCheckout => Err(UpdateError::UnsupportedInstallMethod),
    }
}

fn has_non_empty_env(name: &str) -> bool {
    env::var_os(name).is_some_and(|value| !value.is_empty())
}

fn select_newest_or_fail(
    channel: Channel,
    url: &str,
    versions: &[String],
) -> Result<String, UpdateError> {
    newest_in(channel, versions.iter().map(String::as_str))
        .map(str::to_string)
        .ok_or_else(|| UpdateError::NoRelease {
            channel,
            url: url.to_string(),
            found: versions.to_vec(),
        })
}

async fn fetch_text(
    client: &reqwest::Client,
    url: &str,
    timeout: Duration,
) -> Result<String, UpdateError> {
    let response = get_ok(client, url, Some(timeout)).await?;
    response.text().await.map_err(|err| UpdateError::Http {
        url: url.to_string(),
        message: err.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channel_and_newest_selection_match_reference() {
        let released = [
            "0.1.0-beta.3",
            "0.1.0",
            "0.2.0-beta.1",
            "0.2.0-beta.10",
            "0.0.9",
            "junk",
        ];
        assert_eq!(newest_in(Channel::Stable, released), Some("0.1.0"));
        assert_eq!(newest_in(Channel::Beta, released), Some("0.2.0-beta.10"));
        assert_eq!(
            newest_in(Channel::Beta, ["0.1.0-beta.3", "0.1.0"]),
            Some("0.1.0")
        );
        assert_eq!(newest_in(Channel::Stable, ["0.0.1-beta.19"]), None);
        assert_eq!(channel_of("0.1.0"), Channel::Stable);
        assert_eq!(channel_of("0.1.0-beta.3"), Channel::Beta);
        assert_eq!(channel_of("0.0.2-dev"), Channel::Beta);
    }

    #[test]
    fn semver_ordering_handles_dev_and_prereleases() {
        assert_eq!(
            compare_versions("0.0.2-dev", "0.0.2-beta.99"),
            Ordering::Greater
        );
        assert_eq!(compare_versions("0.0.2", "0.0.2-dev"), Ordering::Greater);
        assert_eq!(compare_versions("0.0.0-dev", "0.0.2-dev"), Ordering::Less);
        assert_eq!(
            compare_versions("0.3.0-beta.10", "0.3.0-beta.2"),
            Ordering::Greater
        );
        assert_eq!(compare_versions("0.2.0-1", "0.2.0-alpha"), Ordering::Less);
        assert_eq!(compare_versions("v1.0.0", "v1.0.1"), Ordering::Less);
        assert_eq!(compare_versions("not-a-version", "1.0.0"), Ordering::Equal);
        assert!(is_outdated(Some("0.1.0-beta.3"), Some("0.1.0")));
        assert!(!is_outdated(Some("0.1.0"), Some("0.1.0")));
        assert!(!is_outdated(Some("0.2.0"), Some("0.1.0")));
        assert!(!is_outdated(None, Some("0.1.0")));
    }

    #[test]
    fn extracts_atom_tags_and_cli_version_output() {
        let xml = r#"
            <entry><link href="https://github.com/vibest-dev/vibest/releases/tag/v0.2.0-beta.1"/></entry>
            <entry><link href="https://github.com/vibest-dev/vibest/releases/tag/v0.2.0"/></entry>
        "#;
        assert_eq!(parse_atom_tags(xml), vec!["0.2.0-beta.1", "0.2.0"]);
        assert_eq!(
            extract_version_from_output("vibest v0.2.0-beta.10\n"),
            Some("0.2.0-beta.10".to_string())
        );
        assert_eq!(
            extract_version_from_output("0.1.0"),
            Some("0.1.0".to_string())
        );
        assert_eq!(extract_version_from_output("not a version"), None);
    }

    #[test]
    fn update_notice_respects_outdated_and_suppression() {
        assert_eq!(
            update_notice_message("0.1.0", Some("0.2.0"), false),
            Some(
                "vibest 0.2.0 is available (current: 0.1.0); update with: vibest update"
                    .to_string()
            )
        );
        assert_eq!(update_notice_message("0.2.0", Some("0.2.0"), false), None);
        assert_eq!(update_notice_message("0.1.0", Some("0.2.0"), true), None);
    }

    fn probe_versions() -> Vec<String> {
        let cores = ["0", "1", "01", "2", "10", "v1", "x"];
        let prereleases = [
            "", "-1", "-2", "-alpha", "-beta.1", "-beta.10", "-beta.2", "-dev", "-0", "-01",
            "-a.b", "-a..b", "+build", "-rc.1+b", "-", ".", " ",
        ];
        let mut versions: Vec<String> = [
            "",
            "not-a-version",
            "1.0",
            "1",
            " 1.0.0",
            "1.0.0 ",
            "vibest v1.2.3",
        ]
        .map(String::from)
        .to_vec();
        for major in cores {
            for minor in ["0", "2", "10"] {
                for patch in ["0", "1", "3"] {
                    for prerelease in prereleases {
                        versions.push(format!("{major}.{minor}.{patch}{prerelease}"));
                    }
                }
            }
        }
        versions
    }

    #[test]
    fn compare_versions_gives_the_recorded_half_result_for_every_probe_pair() {
        let versions = probe_versions();
        let mut digest: u64 = 0xcbf2_9ce4_8422_2325;
        let mut counts = [0usize; 3];
        for left in &versions {
            for right in &versions {
                let order = compare_versions(left, right);
                counts[(order as i8 + 1) as usize] += 1;
                digest = (digest ^ (order as i8 + 1) as u64).wrapping_mul(0x0100_0000_01b3);
            }
        }
        assert_eq!(versions.len() * versions.len(), 1_162_084);
        assert_eq!(counts, [421_967, 318_150, 421_967]);
        assert_eq!(digest, 0xb399_fe97_5e97_9cbd);
    }
}
