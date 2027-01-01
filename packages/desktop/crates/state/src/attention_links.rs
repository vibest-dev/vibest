//! attention-links.ts: turns a Markdown link address in Attention into what it opens.

use std::collections::HashSet;

use rune_markdown::{Event, LinkType, Options, Parser, Tag, TagEnd};
use serde::{Deserialize, Serialize};

use crate::file_links::decoded;
use crate::file_meta::is_image_file;
use crate::markdown_files::has_url_scheme;
use crate::panel_tabs::file_name;
use crate::pulls::github_pull;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttentionLinkKind {
    Page,
    Picture,
    Document,
    Pull,
    Issue,
    Web,
    Agent,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct AttentionLink {
    pub kind: AttentionLinkKind,
    pub target: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number: Option<u64>,
}

const OPTIONS: Options = Options::ENABLE_STRIKETHROUGH
    .union(Options::ENABLE_TABLES)
    .union(Options::ENABLE_TASKLISTS);

pub fn attention_link(href: &str) -> Option<AttentionLink> {
    let raw = href.trim();
    if raw.is_empty() || raw.starts_with('#') {
        return None;
    }

    if let Some(pull) = github_pull(raw) {
        return Some(AttentionLink {
            kind: AttentionLinkKind::Pull,
            target: raw.to_owned(),
            name: format!("#{}", pull.number),
            repository: Some(pull.repository),
            number: Some(pull.number),
        });
    }

    if let Some(after_scheme) = strip_http_scheme(raw) {
        let display = after_scheme
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .trim_end_matches('/');
        let host = display.split('/').next().unwrap_or("");
        if host.is_empty() || host.chars().any(char::is_whitespace) {
            return None;
        }
        return Some(AttentionLink {
            kind: AttentionLinkKind::Web,
            target: raw.to_owned(),
            name: display.to_owned(),
            repository: None,
            number: None,
        });
    }

    if let Some(rest) = strip_ascii_prefix(raw, "issue:") {
        return parse_issue_ref(rest, true);
    }
    if let Some(issue) = parse_issue_ref(raw, false) {
        return Some(issue);
    }
    if let Some(agent) = parse_agent_ref(raw) {
        return Some(agent);
    }

    let file_part = strip_file_prefix(raw)?;
    if file_part == raw && has_url_scheme(raw) {
        return None;
    }

    let (raw_path, fragment) = match file_part.split_once('#') {
        Some((before, frag)) => (before, Some(frag)),
        None => (file_part, None),
    };
    let path = strip_dot_slash(&decoded(raw_path));

    let (bare, target) = match fragment {
        Some(frag) if is_line_anchor(frag) => {
            let target = if path.is_empty() {
                String::new()
            } else {
                format!("{path}#{frag}")
            };
            (path, target)
        }
        Some(_) => (path.clone(), path),
        None => (strip_colon_lines(&path).to_owned(), path),
    };

    if bare.is_empty() || bare == "/" {
        return None;
    }

    let name = file_name(&bare).to_owned();
    let kind = if is_page_file(&name) {
        AttentionLinkKind::Page
    } else if is_image_file(&bare) {
        AttentionLinkKind::Picture
    } else {
        AttentionLinkKind::Document
    };

    Some(AttentionLink {
        kind,
        target,
        name,
        repository: None,
        number: None,
    })
}

pub fn attention_link_key(link: &AttentionLink) -> String {
    if link.kind == AttentionLinkKind::Pull
        && let (Some(repository), Some(number)) = (&link.repository, link.number)
    {
        return format!("pull:{repository}#{number}");
    }
    let kind = match link.kind {
        AttentionLinkKind::Page => "page",
        AttentionLinkKind::Picture => "picture",
        AttentionLinkKind::Document => "document",
        AttentionLinkKind::Pull => "pull",
        AttentionLinkKind::Issue => "issue",
        AttentionLinkKind::Web => "web",
        AttentionLinkKind::Agent => "agent",
    };
    format!("{kind}:{}", link.target)
}

pub fn same_attention_link(a: &AttentionLink, b: &AttentionLink) -> bool {
    attention_link_key(a) == attention_link_key(b)
}

/// What pressing a link inside an Attention question should do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AttentionLinkAction {
    /// Open in place in Attention's stage (local file/page/picture, pull request, project issue, or web address).
    InPlace(AttentionLink),
    /// Open the linked agent's conversation.
    OpenSession(String),
    /// Open in the system browser or OS handler (Command-held web address, or mailto/tel/sms).
    Browser(String),
    /// Ignore (empty, fragment-only, or unsupported/unsafe scheme).
    Ignore,
}

/// Decides where pressing `href` inside an Attention question goes.
/// Web addresses open in place on an ordinary press and in the browser when Command is held;
/// pull requests and project issues always keep their own in-place views; agent links open their conversation.
pub fn attention_link_action(href: &str, cmd_held: bool) -> AttentionLinkAction {
    if let Some(link) = attention_link(href) {
        if link.kind == AttentionLinkKind::Agent {
            return AttentionLinkAction::OpenSession(link.target);
        }
        if link.kind == AttentionLinkKind::Web && cmd_held {
            return AttentionLinkAction::Browser(link.target);
        }
        return AttentionLinkAction::InPlace(link);
    }
    let raw = href.trim();
    if is_external_contact_url(raw) {
        return AttentionLinkAction::Browser(raw.to_owned());
    }
    AttentionLinkAction::Ignore
}

/// Whether `url` is an `http://` or `https://` address with a valid non-empty host.
pub fn is_web_url(url: &str) -> bool {
    parse_http_parts(url).is_some()
}

/// Canonical web address without its `#fragment`, with lowercased scheme and host, default port omitted, and `/` path
/// on bare origins so comments survive fragment navigation and match WebKit's normalized `URL`.
pub fn canonical_web_url(url: &str) -> String {
    let trimmed = url.trim();
    let without_frag = trimmed.split('#').next().unwrap_or(trimmed);
    let Some(parts) = parse_http_parts(without_frag) else {
        return without_frag.to_owned();
    };
    let mut out = String::with_capacity(without_frag.len() + 1);
    out.push_str(parts.scheme);
    out.push_str("://");
    if let Some(userinfo) = parts.userinfo {
        out.push_str(userinfo);
        out.push('@');
    }
    out.push_str(&parts.host_port);
    if parts.tail.is_empty() {
        out.push('/');
    } else if parts.tail.starts_with('?') {
        out.push('/');
        out.push_str(parts.tail);
    } else {
        out.push_str(parts.tail);
    }
    out
}

/// Display host (with any non-default port, without credentials) shown in Attention's head before `<title>` arrives.
pub fn web_host(url: &str) -> Option<String> {
    parse_http_parts(url).map(|parts| parts.host_port)
}

/// Canonical `scheme://host[:port]` origin (without userinfo, default port, path, query, or fragment).
pub fn web_origin(url: &str) -> Option<String> {
    let parts = parse_http_parts(url)?;
    Some(format!("{}://{}", parts.scheme, parts.host_port))
}

/// Whether `candidate` belongs to the same site as `site`: identical host, or one host is a subdomain of the other
/// (for example `linear.app` and `www.linear.app`).
pub fn same_site_url(site: &str, candidate: &str) -> bool {
    let (Some(a), Some(b)) = (parse_http_parts(site), parse_http_parts(candidate)) else {
        return false;
    };
    same_site_host(&a.host, &b.host)
}

fn same_site_host(a: &str, b: &str) -> bool {
    let (a, b) = (a.trim_end_matches('.'), b.trim_end_matches('.'));
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    let is_ip = |h: &str| h.starts_with('[') || h.bytes().all(|c| c.is_ascii_digit() || c == b'.');
    if is_ip(a) || is_ip(b) {
        return false;
    }
    let is_sub = |child: &str, parent: &str| {
        child.len() > parent.len()
            && child.ends_with(parent)
            && child.as_bytes()[child.len() - parent.len() - 1] == b'.'
    };
    is_sub(a, b) || is_sub(b, a)
}

/// Compact `host/path` label for multi-page comment lists (without scheme, query, fragment, or root slash).
pub fn web_display_name(url: &str) -> String {
    let Some(parts) = parse_http_parts(url) else {
        return url.trim().to_owned();
    };
    let path = parts
        .tail
        .split(['?', '#'])
        .next()
        .unwrap_or_default()
        .trim_end_matches('/');
    if path.is_empty() {
        parts.host_port
    } else {
        format!("{}{path}", parts.host_port)
    }
}

struct HttpParts<'a> {
    scheme: &'static str,
    userinfo: Option<&'a str>,
    host: String,
    host_port: String,
    tail: &'a str,
}

fn parse_http_parts(url: &str) -> Option<HttpParts<'_>> {
    let raw = url.trim();
    let (scheme, after) = if let Some(rest) = strip_ascii_prefix(raw, "https://") {
        ("https", rest)
    } else {
        ("http", strip_ascii_prefix(raw, "http://")?)
    };
    let tail_at = after.find(['/', '?', '#']).unwrap_or(after.len());
    let (authority, tail) = after.split_at(tail_at);
    if authority.is_empty() || authority.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let (userinfo, raw_host_port) = match authority.rsplit_once('@') {
        Some((user, hp)) => (Some(user), hp),
        None => (None, authority),
    };
    let (host, port) = if let Some(rest) = raw_host_port.strip_prefix('[') {
        let (ipv6, after_bracket) = rest.split_once(']')?;
        if ipv6.is_empty() {
            return None;
        }
        let port = match after_bracket {
            "" => None,
            p => Some(p.strip_prefix(':')?),
        };
        (format!("[{}]", ipv6.to_ascii_lowercase()), port)
    } else if let Some((h, p)) = raw_host_port.split_once(':') {
        if h.is_empty() || h.contains(['[', ']']) {
            return None;
        }
        (h.to_ascii_lowercase(), Some(p))
    } else {
        if raw_host_port.is_empty() || raw_host_port.contains(['[', ']']) {
            return None;
        }
        (raw_host_port.to_ascii_lowercase(), None)
    };
    let default_port = if scheme == "https" { "443" } else { "80" };
    let host_port = match port {
        Some("") | None => host.clone(),
        Some(p) if p == default_port => host.clone(),
        Some(p) if p.bytes().all(|b| b.is_ascii_digit()) => format!("{host}:{p}"),
        Some(_) => return None,
    };
    Some(HttpParts {
        scheme,
        userinfo,
        host,
        host_port,
        tail,
    })
}

fn is_external_contact_url(raw: &str) -> bool {
    if raw.is_empty() || raw.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    for prefix in ["mailto:", "tel:", "sms:"] {
        if let Some(rest) = strip_ascii_prefix(raw, prefix) {
            return !rest.is_empty() && !rest.starts_with("//");
        }
    }
    false
}

pub fn attention_links<'a>(texts: impl IntoIterator<Item = &'a str>) -> Vec<AttentionLink> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for source in texts {
        for event in Parser::new_ext(source, OPTIONS) {
            let Event::Start(Tag::Link {
                link_type, dest_url, ..
            }) = event
            else {
                continue;
            };
            if link_type == LinkType::Email {
                continue;
            }
            if let Some(link) = attention_link(&dest_url)
                && link.kind != AttentionLinkKind::Agent
                && seen.insert(attention_link_key(&link))
            {
                out.push(link);
            }
        }
    }
    out
}

/// Returns the first raw Markdown link URL in `texts` that resolves to `target`, preserving the exact key used by
/// Rune's rendered Markdown link element.
pub fn raw_link_href<'a>(texts: impl IntoIterator<Item = &'a str>, target: &AttentionLink) -> Option<String> {
    for source in texts {
        for event in Parser::new_ext(source, OPTIONS) {
            let Event::Start(Tag::Link {
                link_type, dest_url, ..
            }) = event
            else {
                continue;
            };
            if link_type == LinkType::Email {
                continue;
            }
            if attention_link(&dest_url).is_some_and(|link| same_attention_link(&link, target)) {
                return Some(dest_url.into_owned());
            }
        }
    }
    None
}

/// First plain words of a Markdown text, stripped of formatting and link addresses, normalized onto one line.
pub fn plain_words(markdown: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut count = 0usize;
    let mut pending_space = false;
    for event in Parser::new_ext(markdown, OPTIONS) {
        if count >= max_chars {
            break;
        }
        match event {
            Event::Text(text) | Event::Code(text) => {
                for ch in text.chars() {
                    if count >= max_chars {
                        break;
                    }
                    if ch.is_whitespace() {
                        pending_space = true;
                        continue;
                    }
                    if pending_space && !out.is_empty() {
                        if count + 1 >= max_chars {
                            break;
                        }
                        out.push(' ');
                        count += 1;
                    }
                    pending_space = false;
                    out.push(ch);
                    count += 1;
                }
            }
            Event::SoftBreak
            | Event::HardBreak
            | Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::BlockQuote(_)
                | TagEnd::CodeBlock
                | TagEnd::Item
                | TagEnd::FootnoteDefinition
                | TagEnd::TableCell
                | TagEnd::TableRow
                | TagEnd::TableHead,
            ) => {
                pending_space = true;
            }
            _ => {}
        }
    }
    out
}

fn strip_ascii_prefix<'a>(value: &'a str, prefix: &str) -> Option<&'a str> {
    value
        .get(..prefix.len())
        .filter(|head| head.eq_ignore_ascii_case(prefix))
        .map(|_| &value[prefix.len()..])
}

fn strip_http_scheme(value: &str) -> Option<&str> {
    strip_ascii_prefix(value, "https://").or_else(|| strip_ascii_prefix(value, "http://"))
}

fn strip_file_prefix(value: &str) -> Option<&str> {
    if let Some(rest) = strip_ascii_prefix(value, "file:") {
        if let Some(after_host) = rest.strip_prefix("//") {
            return after_host.find('/').map(|slash| &after_host[slash..]);
        }
        return Some(rest);
    }
    if let Some(rest) = strip_ascii_prefix(value, "doc:") {
        return Some(rest);
    }
    Some(value)
}

fn strip_dot_slash(mut path: &str) -> String {
    while let Some(rest) = path.strip_prefix("./") {
        path = rest;
    }
    path.to_owned()
}

fn parse_positive(text: &str) -> Option<u64> {
    if text.is_empty() || text.starts_with('0') || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn parse_issue_ref(value: &str, allow_bare_number: bool) -> Option<AttentionLink> {
    let digits = strip_ascii_prefix(value, "i-").or(allow_bare_number.then_some(value));
    if let Some(number) = digits.and_then(parse_positive) {
        let name = format!("I-{number}");
        return Some(AttentionLink {
            kind: AttentionLinkKind::Issue,
            target: name.clone(),
            name,
            repository: None,
            number: Some(number),
        });
    }
    if let Some(rest) = value.strip_prefix("iss_")
        && !rest.is_empty()
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Some(AttentionLink {
            kind: AttentionLinkKind::Issue,
            target: value.to_owned(),
            name: value.to_owned(),
            repository: None,
            number: None,
        });
    }
    None
}

fn parse_agent_ref(value: &str) -> Option<AttentionLink> {
    let rest = value.strip_prefix("ses_")?;
    if rest.is_empty()
        || !rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return None;
    }
    Some(AttentionLink {
        kind: AttentionLinkKind::Agent,
        target: value.to_owned(),
        name: value.to_owned(),
        repository: None,
        number: None,
    })
}

fn is_line_anchor(fragment: &str) -> bool {
    let Some(rest) = fragment.strip_prefix('L') else {
        return false;
    };
    let (first, second) = match rest.split_once('-') {
        Some((first, second)) => (first, Some(second.strip_prefix('L').unwrap_or(second))),
        None => (rest, None),
    };
    parse_positive(first).is_some() && second.is_none_or(|n| parse_positive(n).is_some())
}

fn is_positive_range(text: &str) -> bool {
    let (first, second) = match text.split_once('-') {
        Some((first, second)) => (first, Some(second)),
        None => (text, None),
    };
    parse_positive(first).is_some() && second.is_none_or(|n| parse_positive(n).is_some())
}

fn strip_colon_lines(path: &str) -> &str {
    let Some((before, last)) = path.rsplit_once(':') else {
        return path;
    };
    if !is_positive_range(last) {
        return path;
    }
    if !last.contains('-')
        && let Some((head, line)) = before.rsplit_once(':')
        && is_positive_range(line)
    {
        return head;
    }
    before
}

fn is_page_file(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    !stem.is_empty() && (ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attention_link_action_routes_web_pr_issue_files_and_command_clicks() {
        // Plain click on web address opens in place.
        assert_eq!(
            attention_link_action("https://example.com/pricing", false),
            AttentionLinkAction::InPlace(AttentionLink {
                kind: AttentionLinkKind::Web,
                target: "https://example.com/pricing".into(),
                name: "example.com/pricing".into(),
                repository: None,
                number: None,
            })
        );
        assert_eq!(
            attention_link_action("http://100.64.0.10:8765/app", false),
            AttentionLinkAction::InPlace(AttentionLink {
                kind: AttentionLinkKind::Web,
                target: "http://100.64.0.10:8765/app".into(),
                name: "100.64.0.10:8765/app".into(),
                repository: None,
                number: None,
            })
        );

        // Command-held click on web address opens in the browser.
        assert_eq!(
            attention_link_action("https://example.com/pricing", true),
            AttentionLinkAction::Browser("https://example.com/pricing".into())
        );

        // GitHub PRs and project issues always keep their own in-place views.
        let pr = attention_link_action("https://github.com/org/repo/pull/42", false);
        assert!(matches!(
            pr,
            AttentionLinkAction::InPlace(AttentionLink {
                kind: AttentionLinkKind::Pull,
                number: Some(42),
                ..
            })
        ));
        let pr_cmd = attention_link_action("https://github.com/org/repo/pull/42", true);
        assert_eq!(pr_cmd, pr);

        let issue = attention_link_action("I-823", false);
        assert!(matches!(
            issue,
            AttentionLinkAction::InPlace(AttentionLink {
                kind: AttentionLinkKind::Issue,
                number: Some(823),
                ..
            })
        ));

        // Local project HTML page, image, and document keep their own views.
        assert!(matches!(
            attention_link_action("preview/index.html", false),
            AttentionLinkAction::InPlace(AttentionLink {
                kind: AttentionLinkKind::Page,
                ..
            })
        ));
        assert!(matches!(
            attention_link_action("shot.png", false),
            AttentionLinkAction::InPlace(AttentionLink {
                kind: AttentionLinkKind::Picture,
                ..
            })
        ));
        assert!(matches!(
            attention_link_action("src/main.rs#L10", false),
            AttentionLinkAction::InPlace(AttentionLink {
                kind: AttentionLinkKind::Document,
                ..
            })
        ));

        // External contact schemes go to the browser/OS handler; unsafe schemes are ignored.
        assert_eq!(
            attention_link_action("mailto:team@example.com", false),
            AttentionLinkAction::Browser("mailto:team@example.com".into())
        );
        assert_eq!(
            attention_link_action("javascript:alert(1)", false),
            AttentionLinkAction::Ignore
        );
        assert_eq!(attention_link_action("#section", false), AttentionLinkAction::Ignore);
    }

    #[test]
    fn canonical_web_url_drops_fragment_normalizes_origin_and_extracts_host() {
        assert_eq!(
            canonical_web_url("https://Example.COM:443/pricing#team"),
            "https://example.com/pricing"
        );
        assert_eq!(
            canonical_web_url("http://100.64.0.10:8765#top"),
            "http://100.64.0.10:8765/"
        );
        assert_eq!(
            canonical_web_url("http://100.64.0.10:80/?a=1#frag"),
            "http://100.64.0.10/?a=1"
        );
        assert_eq!(
            web_host("https://Example.COM:443/pricing").as_deref(),
            Some("example.com")
        );
        assert_eq!(
            web_host("http://100.64.0.10:8765/pricing").as_deref(),
            Some("100.64.0.10:8765")
        );
        assert_eq!(
            web_origin("https://Example.COM:443/pricing#team").as_deref(),
            Some("https://example.com")
        );
        assert_eq!(
            web_origin("http://100.64.0.10:8765/pricing").as_deref(),
            Some("http://100.64.0.10:8765")
        );
        assert_eq!(web_origin("file:///tmp/a.html"), None);
        assert_eq!(
            web_display_name("https://example.com/pricing?x=1#team"),
            "example.com/pricing"
        );
        assert_eq!(web_display_name("http://100.64.0.10:8765/"), "100.64.0.10:8765");
        assert!(is_web_url("http://100.64.0.10:8765/"));
        assert!(!is_web_url("file:///tmp/a.html"));
    }

    #[test]
    fn agent_links_parse_open_session_and_stay_out_of_in_place_links() {
        let id = "ses_00000000001fFixtureFixture";
        assert_eq!(
            attention_link(id),
            Some(AttentionLink {
                kind: AttentionLinkKind::Agent,
                target: id.into(),
                name: id.into(),
                repository: None,
                number: None,
            })
        );
        assert_eq!(
            attention_link_action(id, false),
            AttentionLinkAction::OpenSession(id.into())
        );
        assert_eq!(
            attention_link_action(id, true),
            AttentionLinkAction::OpenSession(id.into())
        );
        assert_eq!(
            attention_link("ses_notes.md").unwrap().kind,
            AttentionLinkKind::Document
        );
        assert_eq!(
            attention_link("ses_dir/file.rs").unwrap().kind,
            AttentionLinkKind::Document
        );

        let prose = format!(
            "Check [Landing page]({id}), <a href=\"ses_html\">Html</a>, `[code](ses_ignored)`, [again]({id}) and [plan](plan.md)."
        );
        let in_place = attention_links([prose.as_str()]);
        assert_eq!(in_place.len(), 1);
        assert_eq!(in_place[0].kind, AttentionLinkKind::Document);
        let indexed = crate::markdown_files::index(&prose);
        let mut agents: Vec<String> = Vec::new();
        for link in &indexed.links {
            if let Some(parsed) = attention_link(&link.url)
                && parsed.kind == AttentionLinkKind::Agent
                && !agents.contains(&parsed.target)
            {
                agents.push(parsed.target);
            }
        }
        assert_eq!(agents, vec![id.to_owned(), "ses_html".to_owned()]);

        let only_agent = format!("Ask [Finisher]({id})");
        assert!(attention_links([only_agent.as_str()]).is_empty());
        assert!(crate::markdown_files::index(&only_agent).has_drawn_link(|sid| sid == id));
        assert!(!crate::markdown_files::index(&only_agent).has_drawn_link(|_| false));
        assert!(
            crate::markdown_files::index(&format!("Ask <a href=\"{id}\">Finisher</a>")).has_drawn_link(|sid| sid == id)
        );
    }

    #[test]
    fn plain_words_keeps_inline_formatting_and_punctuation_together() {
        assert_eq!(plain_words("**Done**.", 100), "Done.");
        assert_eq!(plain_words("Check `pay.ts`.", 100), "Check pay.ts.");
        assert_eq!(
            plain_words("See [Finisher](ses_1), *ready* now.\n\nNext line.", 100),
            "See Finisher, ready now. Next line."
        );
        assert_eq!(plain_words("**Done**.", 4), "Done");
    }

    #[test]
    fn same_site_url_allows_only_same_host_or_subdomain() {
        assert!(same_site_url("https://linear.app", "https://linear.app/icon.svg"));
        assert!(same_site_url("https://linear.app", "https://www.linear.app/icon.svg"));
        assert!(same_site_url("https://www.linear.app", "https://linear.app/icon.svg"));
        assert!(!same_site_url("https://example.com", "https://cdn.example/icon.png"));
        assert!(!same_site_url("https://linear.app", "https://evil-linear.app/icon.svg"));
        assert!(!same_site_url("http://127.0.0.1:3000", "http://1.0.0.1/icon.ico"));
    }
}
