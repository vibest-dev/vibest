//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/links.rs), Apache-2.0.
//! Changed by vibest: WSL, Windows, the rules of herdr-app's mods and opening are gone, and a match says the line it names.
//!
//! Links in terminal text: Ghostty's URL and file path pattern, and what a match points to.

use fancy_regex::Regex;
use std::num::NonZeroU32;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// Ghostty's default link pattern (`src/config/url.zig`), plus the editor
/// remote schemes (`cursor://vscode-remote/...`, `vscode://vscode-remote/...`).
#[expect(clippy::expect_used, reason = "the pattern is a constant, and the tests use it")]
static PATTERN: LazyLock<Regex> = LazyLock::new(|| {
    let schemes = r"https?://|mailto:|ftp://|file:|ssh:|git://|ssh://|tel:|magnet:|ipfs://|ipns://|gemini://|gopher://|news:|cursor://|vscode://";
    let ipv6 = r"(?:\[[:0-9a-fA-F]+(?:[:0-9a-fA-F]*)+\](?::[0-9]+)?)";
    let scheme_chars = r"[\w\-.~:/?#@!$&*+,;=%]";
    let path_chars = r"[\w\-.~:\/?#@!$&*+;=%]";
    let bracketed = r"(?:[\(\[]\w*[\)\]])?";
    let no_trailing_punctuation = r"(?<![,.])";
    let no_trailing_colon = r"(?<!:)";
    let dotted = r"(?=[\w\-.~:\/?#@!$&*+;=%]*\.)";
    let undotted = r"(?![\w\-.~:\/?#@!$&*+;=%]*\.)";
    let dotted_spaces = r"(?:(?<!:) (?!\w+:\/\/)(?!\.{0,2}\/)(?!~\/)[\w\-.~:\/?#@!$&*+;=%]*[\/.])*";
    let any_spaces = r"(?:(?<!:) (?!\w+:\/\/)(?!\.{0,2}\/)(?!~\/)[\w\-.~:\/?#@!$&*+;=%]+)*";
    let rooted =
        r"(?:\.\.\/|\.\/|(?<!\w)~\/|(?:[\w][\w\-.]*\/)*(?<!\w)\$[A-Za-z_]\w*\/|\.[\w][\w\-.]*\/|(?<![\w~\/])\/(?!\/))";
    let scheme_url = format!("(?:{schemes})(?:{ipv6}|{scheme_chars}+{bracketed})+{no_trailing_punctuation}");
    let rooted_path = format!(
        "{rooted}(?:{dotted}{path_chars}+{dotted_spaces}{no_trailing_colon}|{undotted}{path_chars}+{any_spaces}{no_trailing_colon})"
    );
    let bare_path = format!(r"{dotted}(?<!\$\d*)(?<!\w)[\w][\w\-.]*\/{path_chars}+{no_trailing_colon}");
    Regex::new(&format!("{scheme_url}|{rooted_path}|{bare_path}")).expect("link pattern")
});

/// The link in `text` that covers byte `at`.
pub fn find(text: &str, at: usize) -> Option<Range<usize>> {
    for m in PATTERN.find_iter(text) {
        let m = m.ok()?;
        if m.start() > at {
            return None;
        }
        if at < m.end() {
            return Some(m.range());
        }
    }
    None
}

/// The address-shaped word under the pointer, excluding surrounding punctuation.
pub fn word(text: &str, at: usize) -> Option<Range<usize>> {
    let allowed = |c: char| c.is_alphanumeric() || matches!(c, '-' | '_' | '/' | '.');
    if !text.get(at..)?.chars().next().is_some_and(allowed) {
        return None;
    }
    let start = text[..at]
        .char_indices()
        .rev()
        .find(|(_, c)| !allowed(*c))
        .map_or(0, |(i, c)| i + c.len_utf8());
    let end = text[at..]
        .char_indices()
        .find(|(_, c)| !allowed(*c))
        .map_or(text.len(), |(i, _)| at + i);
    let trimmed = text[start..end].trim_matches('.');
    let start = start + text[start..end].len() - text[start..end].trim_start_matches('.').len();
    let end = start + trimmed.len();
    (start <= at && at < end).then_some(start..end)
}

/// Bare addresses refer to the hovered terminal's machine, never its names.
pub fn terminal_address<'a>(word: &str, source: &str, live: impl IntoIterator<Item = &'a str>) -> Option<String> {
    let address = if word.contains('/') {
        word.to_owned()
    } else {
        source
            .split_once('/')
            .map_or_else(|| word.to_owned(), |(machine, _)| format!("{machine}/{word}"))
    };
    live.into_iter().any(|a| a == address).then_some(address)
}

#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    Url(String),
    File(PathBuf),
}

fn has_scheme(link: &str) -> bool {
    link.split_once(':').is_some_and(|(s, _)| {
        s.len() > 1
            && s.starts_with(|c: char| c.is_ascii_alphabetic())
            && s.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
    })
}

/// A spelling selected by the native detector or supplied by OSC 8.
#[derive(Clone, Debug, PartialEq)]
pub struct Resolved {
    pub native: Option<Target>,
    /// The line, and the column, that the text names after the file.
    pub place: Option<(u32, Option<u32>)>,
}

/// What a link opens. File paths count only when they exist here; relative
/// ones need the terminal's folder.
pub fn resolve(link: &str, cwd: Option<&Path>, remote: bool) -> Resolved {
    let (native, spelling) = if has_scheme(link) {
        let native = existing_file_url(link, remote).map_or_else(|| Target::Url(link.to_owned()), Target::File);
        (Some(native), link)
    } else if let Some((path, spelling)) = local_file(link, cwd, remote) {
        (Some(Target::File(path)), spelling)
    } else {
        (None, without_suffix(link, true))
    };
    let place = matches!(native, Some(Target::File(_)))
        .then(|| place(link, spelling))
        .flatten();
    Resolved { native, place }
}

fn local_file<'a>(link: &'a str, cwd: Option<&Path>, remote: bool) -> Option<(PathBuf, &'a str)> {
    let full = expand_file(link, cwd)?;
    if full.exists() {
        return Some((full, link));
    }
    let full = full.to_str()?;
    let bare = without_suffix(full, !remote);
    if bare == full {
        return None;
    }
    let path = PathBuf::from(bare);
    path.exists().then(|| (path, without_suffix(link, !remote)))
}

fn expand_file(link: &str, cwd: Option<&Path>) -> Option<PathBuf> {
    let home = std::env::home_dir();
    let expanded = if let Some(rest) = link.strip_prefix("~/") {
        home?.join(rest)
    } else if let Some(var) = link.strip_prefix('$') {
        let (name, rest) = var.split_once('/').unwrap_or((var, ""));
        link_variable(name, cwd, home.as_deref())?.join(rest)
    } else {
        PathBuf::from(link)
    };
    Some(if expanded.is_absolute() {
        expanded
    } else {
        cwd?.join(expanded)
    })
}

// Plain paths may end in a period, diagnostic coordinates or a line range.
fn without_suffix(path: &str, ranges: bool) -> &str {
    let bare = path.strip_suffix('.').unwrap_or(path);
    if ranges {
        if let Some((head, lines)) = bare.rsplit_once("#L")
            && line_range(lines).is_some()
        {
            return head;
        }
        return without_colon_suffix(bare);
    }
    without_coordinates(bare)
}

fn without_colon_suffix(path: &str) -> &str {
    if let Some((head, lines)) = path.rsplit_once(':')
        && lines.contains('-')
        && line_range(lines).is_some()
    {
        return head;
    }
    without_coordinates(path)
}

fn without_coordinates(mut bare: &str) -> &str {
    for _ in 0..2 {
        match bare.rsplit_once(':') {
            Some((head, n)) if is_number(n) => bare = head,
            _ => break,
        }
    }
    bare
}

/// `5`, `5-12` or `5-L12`: the first line of a range.
fn line_range(text: &str) -> Option<u32> {
    let (start, end) = text.split_once('-').unwrap_or((text, "1"));
    let end = end.strip_prefix('L').unwrap_or(end);
    is_number(end).then_some(())?;
    start.parse::<NonZeroU32>().ok().map(NonZeroU32::get)
}

/// The `:line[:column]`, `:start-end` or `#Lstart[-end]` that `raw` adds after
/// the path spelling `bare`. A range gives its first line.
fn place(raw: &str, bare: &str) -> Option<(u32, Option<u32>)> {
    let rest = raw.strip_prefix(bare)?;
    let rest = rest.strip_suffix('.').unwrap_or(rest);
    if let Some(lines) = rest.strip_prefix("#L") {
        return line_range(lines).map(|line| (line, None));
    }
    let rest = rest.strip_prefix(':')?;
    if rest.contains('-') {
        return line_range(rest).map(|line| (line, None));
    }
    let (line, column) = rest.split_once(':').unwrap_or((rest, ""));
    let line = line.parse::<NonZeroU32>().ok()?.get();
    let column = column.parse::<NonZeroU32>().ok().map(NonZeroU32::get);
    Some((line, column))
}

fn link_variable(name: &str, cwd: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    match name {
        "PWD" => cwd.map(Path::to_path_buf),
        "HOME" => home.map(Path::to_path_buf),
        _ => std::env::var_os(name).map(PathBuf::from),
    }
}

fn is_number(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())
}

fn existing_file_url(link: &str, remote: bool) -> Option<PathBuf> {
    let rest = link.strip_prefix("file://")?;
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    // Only an empty authority or localhost can name a file here.
    if !rest.starts_with('/') {
        return None;
    }
    let path = rest.split(['?', '#']).next()?;
    let exact = file_url_path(&decode_file_url_path(path)?);
    if exact.exists() {
        return Some(exact);
    }
    if remote {
        return None;
    }
    // Escaped suffix characters belong to the filename.
    let bare = without_colon_suffix(path);
    if bare == path {
        return None;
    }
    let file = file_url_path(&decode_file_url_path(bare)?);
    file.exists().then_some(file)
}

fn decode_file_url_path(path: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(path.len());
    let mut i = 0;
    while i < path.len() {
        if path.as_bytes()[i] == b'%' {
            bytes.push(u8::from_str_radix(path.get(i + 1..i + 3)?, 16).ok()?);
            i += 3;
        } else {
            bytes.push(path.as_bytes()[i]);
            i += 1;
        }
    }
    String::from_utf8(bytes).ok()
}

fn file_url_path(path: &str) -> PathBuf {
    PathBuf::from(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_come_from_the_suffix_after_the_path() {
        assert_eq!(place("src/a.rs:12:5", "src/a.rs"), Some((12, Some(5))));
        assert_eq!(place("src/a.rs:12", "src/a.rs"), Some((12, None)));
        assert_eq!(place("src/a.rs:12.", "src/a.rs"), Some((12, None)));
        assert_eq!(place("src/a.rs", "src/a.rs"), None);
        assert_eq!(place("src/a.rs:7", "src/a.rs:7"), None);
        assert_eq!(place("src/a.rs:x", "src/a.rs"), None);
        assert_eq!(place("src/a.rs:4294967296:5", "src/a.rs"), None);
        assert_eq!(place("src/a.rs:12:4294967296", "src/a.rs"), Some((12, None)));
        assert_eq!(place("file:///a.rs", "/a.rs"), None);
        assert_eq!(place("C:/src/a.rs:12:5", "C:/src/a.rs"), Some((12, Some(5))));
        assert_eq!(place(r"C:\src\a.rs:12:5", r"C:\src\a.rs"), Some((12, Some(5))));
        assert_eq!(place("C:/src/a.rs", "C:/src/a.rs"), None);
        assert_eq!(place("src/a.rs:5-12", "src/a.rs"), Some((5, None)));
        assert_eq!(place("src/a.rs#L42", "src/a.rs"), Some((42, None)));
        assert_eq!(place("src/a.rs#L5-L12", "src/a.rs"), Some((5, None)));
        assert_eq!(place("src/a.rs#L5-12.", "src/a.rs"), Some((5, None)));
        assert_eq!(place("src/a.rs:5-x", "src/a.rs"), None);
        assert_eq!(place("src/a.rs#Lx", "src/a.rs"), None);
    }

    #[test]
    fn line_ranges_and_anchors_after_a_path_are_not_part_of_it() {
        let dir = std::env::temp_dir().join(format!("herdr-link-ranges-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/main.rs"), "").unwrap();
        let file = Some(Target::File(dir.join("src/main.rs")));
        for link in [
            "src/main.rs:5-12",
            "src/main.rs#L42",
            "src/main.rs#L5-L12",
            "src/main.rs#L5-12",
            "src/main.rs#L5-12.",
        ] {
            assert_eq!(first(&format!("see {link} now")), Some(link), "{link}");
            assert_eq!(native_target(link, Some(&dir)), file, "{link}");
            assert_eq!(resolve(link, Some(&dir), true).native, None, "{link}");
        }
        for link in ["src/main.rs:5-x", "src/main.rs#Lx", "src/main.rs#5"] {
            assert_eq!(native_target(link, Some(&dir)), None, "{link}");
        }
        let slashed = dir.join("src/main.rs").to_string_lossy().replace('\\', "/");
        let root = if cfg!(windows) { "/" } else { "" };
        let anchored_uri = format!("file://{root}{slashed}#L5-L12");
        assert_eq!(native_target(&anchored_uri, None), file);
        assert_eq!(resolve(&anchored_uri, None, true).native, file);
        for suffix in [":5-12", ":42"] {
            let uri = format!("file://{root}{slashed}{suffix}");
            assert_eq!(native_target(&uri, None), file, "{suffix}");
            assert_eq!(
                resolve(&uri, None, true).native,
                Some(Target::Url(uri.clone())),
                "{suffix}"
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn native_target(link: &str, cwd: Option<&Path>) -> Option<Target> {
        resolve(link, cwd, false).native
    }

    fn first(text: &str) -> Option<&str> {
        PATTERN.find(text).unwrap().map(|m| m.as_str())
    }

    /// Ghostty's own cases (`src/config/url.zig`).
    #[test]
    fn matches_like_ghostty() {
        let cases = [
            ("hello https://example.com world", "https://example.com"),
            ("https://example.com/foo(bar) more", "https://example.com/foo(bar)"),
            (
                "https://example.com/foo(bar)baz more",
                "https://example.com/foo(bar)baz",
            ),
            ("Link inside (https://example.com) parens", "https://example.com"),
            ("Link period https://example.com. More text.", "https://example.com"),
            (
                "Link trailing comma https://example.com, more text.",
                "https://example.com",
            ),
            (
                "Link in double quotes \"https://example.com\" and more",
                "https://example.com",
            ),
            (
                "Link in single quotes 'https://example.com' and more",
                "https://example.com",
            ),
            (
                "some file with https://google.com https://duckduckgo.com links.",
                "https://google.com",
            ),
            (
                "and links in it. links https://yahoo.com mailto:test@example.com ssh://1.2.3.4",
                "https://yahoo.com",
            ),
            ("also match http://example.com non-secure links", "http://example.com"),
            ("match tel://+12123456789 phone numbers", "tel://+12123456789"),
            (
                "match with query url https://example.com?query=1&other=2 and more text.",
                "https://example.com?query=1&other=2",
            ),
            (
                "url with dashes [mode 2027](https://github.com/contour-terminal/terminal-unicode-core) for better unicode support",
                "https://github.com/contour-terminal/terminal-unicode-core",
            ),
            ("dot.http://example.com", "http://example.com"),
            (
                "weird characters https://example.com/~user/?query=1&other=2#hash and more",
                "https://example.com/~user/?query=1&other=2#hash",
            ),
            (
                "square brackets https://example.com/[foo] and more",
                "https://example.com/[foo]",
            ),
            (
                "[13]:TooManyStatements: TempFile#assign_temp_file_to_entity has approx 7 statements [https://example.com/docs/Too-Many-Statements.md]",
                "https://example.com/docs/Too-Many-Statements.md",
            ),
            ("match ftp://example.com ftp links", "ftp://example.com"),
            ("match file://example.com file links", "file://example.com"),
            ("match ssh://example.com ssh links", "ssh://example.com"),
            ("match git://example.com git links", "git://example.com"),
            ("/tmp/test.txt http://www.google.com", "/tmp/test.txt"),
            ("match tel:+18005551234 tel links", "tel:+18005551234"),
            (
                "match magnet:?xt=urn:btih:1234567890 magnet links",
                "magnet:?xt=urn:btih:1234567890",
            ),
            ("match ipfs://QmSomeHashValue ipfs links", "ipfs://QmSomeHashValue"),
            ("match ipns://QmSomeHashValue ipns links", "ipns://QmSomeHashValue"),
            ("match gemini://example.com gemini links", "gemini://example.com"),
            ("match gopher://example.com gopher links", "gopher://example.com"),
            (
                "match news:comp.infosystems.www.servers.unix news links",
                "news:comp.infosystems.www.servers.unix",
            ),
            (
                "/Users/ghostty.user/code/example.py",
                "/Users/ghostty.user/code/example.py",
            ),
            (
                "/Users/ghostty.user/code/../example.py",
                "/Users/ghostty.user/code/../example.py",
            ),
            (
                "/Users/ghostty.user/code/../example.py hello world",
                "/Users/ghostty.user/code/../example.py",
            ),
            ("../example.py", "../example.py"),
            ("../example.py ", "../example.py"),
            ("first time ../example.py contributor ", "../example.py"),
            (
                "[link](/home/user/ghostty.user/example)",
                "/home/user/ghostty.user/example",
            ),
            ("Serving HTTP on :: port 8000 (http://[::]:8000/)", "http://[::]:8000/"),
            (
                "IPv6 address https://[2001:db8::1]:8080/path",
                "https://[2001:db8::1]:8080/path",
            ),
            ("IPv6 localhost http://[::1]:3000", "http://[::1]:3000"),
            (
                "Complex IPv6 https://[2001:db8:85a3:8d3:1319:8a2e:370:7348]:443/",
                "https://[2001:db8:85a3:8d3:1319:8a2e:370:7348]:443/",
            ),
            (
                "IPv6 with path https://[2001:db8::1]/path/to/resource",
                "https://[2001:db8::1]/path/to/resource",
            ),
            (
                "IPv6 with query https://[2001:db8::1]:8080/api?param=value&other=123",
                "https://[2001:db8::1]:8080/api?param=value&other=123",
            ),
            ("IPv6 compressed http://[2001:db8::]:80/", "http://[2001:db8::]:80/"),
            (
                "IPv6 multiple zeros http://[2001:0:0:0:0:0:0:1]",
                "http://[2001:0:0:0:0:0:0:1]",
            ),
            (
                "IPv6 link-local https://[fe80::1234:5678:9abc]",
                "https://[fe80::1234:5678:9abc]",
            ),
            ("IPv6 multicast http://[ff02::1]/stream", "http://[ff02::1]/stream"),
            (
                "IPv6 in markdown [link](http://[2001:db8::1]/docs)",
                "http://[2001:db8::1]/docs",
            ),
            ("./spaces-end.   ", "./spaces-end."),
            ("./space middle", "./space middle"),
            ("../test folder/file.txt", "../test folder/file.txt"),
            ("/tmp/test folder/file.txt", "/tmp/test folder/file.txt"),
            ("/tmp/test  folder/file.txt", "/tmp/test"),
            (
                "diff --git a/src/font/shaper/harfbuzz.zig b/src/font/shaper/harfbuzz.zig",
                "a/src/font/shaper/harfbuzz.zig",
            ),
            ("/tmp/foo /tmp/bar", "/tmp/foo"),
            ("/tmp/foo.txt /tmp/bar.txt", "/tmp/foo.txt"),
            ("src/config/url.zig", "src/config/url.zig"),
            ("app/folder/file.rb:1", "app/folder/file.rb:1"),
            ("modified:   src/config/url.zig", "src/config/url.zig"),
            ("lib/ghostty/terminal.zig:42:10", "lib/ghostty/terminal.zig:42:10"),
            ("some-pkg/src/file.txt more text", "some-pkg/src/file.txt"),
            ("src/foo.c,baz.txt", "src/foo.c"),
            ("~/foo/bar.txt", "~/foo/bar.txt"),
            ("open ~/Documents/notes.md please", "~/Documents/notes.md"),
            ("~/.config/ghostty/config", "~/.config/ghostty/config"),
            ("directory: ~/src/ghostty-org/ghostty", "~/src/ghostty-org/ghostty"),
            ("$HOME/src/config/url.zig", "$HOME/src/config/url.zig"),
            ("space dir: $PWD/src/ghostty/main.zig", "$PWD/src/ghostty/main.zig"),
            ("foo/$BAR/baz", "foo/$BAR/baz"),
            (".foo/bar/$VAR", ".foo/bar/$VAR"),
            (".config/ghostty/config", ".config/ghostty/config"),
            (
                "loaded from .local/share/ghostty/state.db now",
                ".local/share/ghostty/state.db",
            ),
            ("../some/where", "../some/where"),
            (
                "  - shared/src/foo/SomeItem.m:12, shared/src/",
                "shared/src/foo/SomeItem.m:12",
            ),
            ("foo.local/share", "foo.local/share"),
            ("2024/report.txt", "2024/report.txt"),
            ("./foo bar,baz", "./foo bar"),
            ("/tmp/foo bar,baz", "/tmp/foo bar"),
            ("./.config/ghostty: Needs upstream (main)", "./.config/ghostty"),
            ("./Downloads: Operation not permitted", "./Downloads"),
        ];
        for (input, expect) in cases {
            assert_eq!(first(input), Some(expect), "{input:?}");
        }
        for input in [
            "input/output",
            "foo/bar",
            "$10/bar",
            "$10/$20",
            "$10/bar.txt",
            "foo/bar,baz.txt",
            "foo$BAR/baz.txt",
            "foo~/bar.txt",
            "// foo bar",
            "//foo",
        ] {
            assert_eq!(first(input), None, "{input:?}");
        }
    }

    #[test]
    fn query_links_keep_their_full_target() {
        for url in [
            "https://example.com/?a=1&b=2",
            "https://localhost:17480/login?t=abc%3D%3D",
            "file:///C:/Windows/System32/winver.exe",
        ] {
            let text = format!("Dashboard: {url}");
            let range = find(&text, text.find(url).unwrap()).unwrap();
            assert_eq!(&text[range.clone()], url);
            // winver.exe exists on Windows, where it opens as the file.
            let expected = match url.strip_prefix("file:///") {
                Some(path) if cfg!(windows) => Target::File(path.replace('/', "\\").into()),
                _ => Target::Url(url.into()),
            };
            assert_eq!(native_target(&text[range], None), Some(expected));
        }
    }

    #[test]
    fn editor_remote_links_keep_their_whole_uri() {
        for url in [
            "cursor://vscode-remote/ssh-remote+dev_host/data/1/user/my_project",
            "vscode://vscode-remote/ssh-remote+dev_host/data/1/user/my_project",
        ] {
            let text = format!("Open {url} to continue.");
            let at = text.find(url).unwrap();
            let range = find(&text, at).unwrap();
            assert_eq!(&text[range.clone()], url);
            assert_eq!(native_target(&text[range], None), Some(Target::Url(url.into())));
        }
    }

    #[test]
    fn finds_the_link_under_the_pointer() {
        let text = "see https://a.com and /tmp/x.txt.";
        assert_eq!(find(text, 0), None);
        assert_eq!(find(text, 4).map(|r| &text[r]), Some("https://a.com"));
        assert_eq!(find(text, 16).map(|r| &text[r]), Some("https://a.com"));
        assert_eq!(find(text, 17), None);
        assert_eq!(find(text, 25).map(|r| &text[r]), Some("/tmp/x.txt."));
    }

    #[test]
    fn extracts_address_words_at_the_pointer() {
        for (text, expected) in [
            ("<t1hg>", "t1hg"),
            ("[\"macbook/t2w\"]", "macbook/t2w"),
            ("terminal=t1hg,", "t1hg"),
            ("'my-machine_2/t2w'.", "my-machine_2/t2w"),
            ("before t1hg after", "t1hg"),
            ("é t1hg", "t1hg"),
            ("<build.box/t1>.", "build.box/t1"),
            ("1.2.3.4/t1", "1.2.3.4/t1"),
            ("...t1hg.", "t1hg"),
        ] {
            let at = text.find(expected).unwrap();
            for (i, _) in expected.char_indices() {
                assert_eq!(word(text, at + i).map(|r| &text[r]), Some(expected), "{text}");
            }
        }
        for (text, at) in [("<t1>", 0), ("t1 ", 2), ("", 0), ("t1", 2), ("é", 1)] {
            assert_eq!(word(text, at), None);
        }
    }

    #[test]
    fn matches_only_live_addresses_relative_to_the_source_machine() {
        let live = [
            "t1",
            "t2",
            "macbook/t1",
            "macbook/t2w",
            "my-machine_2/t3",
            "build.box/t1",
            "box/t1",
        ];
        for (word, source, expected) in [
            ("t1", "t2", Some("t1")),
            ("t1", "macbook/t2w", Some("macbook/t1")),
            ("t1", "build.box/t2", Some("build.box/t1")),
            ("t2", "macbook/t1", None),
            ("macbook/t2w", "t1", Some("macbook/t2w")),
            ("my-machine_2/t3", "macbook/t1", Some("my-machine_2/t3")),
            ("t99", "t1", None),
            ("Build", "t1", None),
            ("t", "t1", None),
            ("other/t1", "t1", None),
            ("macbook/t1/extra", "t1", None),
        ] {
            assert_eq!(
                terminal_address(word, source, live),
                expected.map(str::to_owned),
                "{word} in {source}"
            );
        }
    }

    #[test]
    fn dotted_machines_never_match_a_different_suffix_machine() {
        let text = "<build.box/t1>.";
        let range = word(text, text.find("t1").unwrap()).unwrap();
        assert_eq!(&text[range.clone()], "build.box/t1");
        assert_eq!(terminal_address(&text[range.clone()], "t2", ["box/t1"]), None);
        assert_eq!(
            terminal_address(&text[range], "t2", ["box/t1", "build.box/t1"]),
            Some("build.box/t1".into())
        );
    }

    #[test]
    fn files_resolve_only_when_they_exist() {
        let dir = std::env::temp_dir().join(format!("herdr-links-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/main.rs"), "").unwrap();
        let file = Target::File(dir.join("src/main.rs"));
        assert_eq!(native_target("src/main.rs", Some(&dir)), Some(file.clone()));
        assert_eq!(native_target("src/main.rs:42:7", Some(&dir)), Some(file.clone()));
        assert_eq!(native_target("src/main.rs.", Some(&dir)), Some(file.clone()));
        assert_eq!(
            native_target("src/.", Some(&dir)),
            Some(Target::File(dir.join("src/.")))
        );
        assert_eq!(
            native_target("src/..", Some(&dir)),
            Some(Target::File(dir.join("src/..")))
        );
        assert_eq!(native_target("$PWD/src/main.rs", Some(&dir)), Some(file.clone()));
        assert_eq!(
            native_target(dir.join("src/main.rs").to_str().unwrap(), None),
            Some(file)
        );
        assert_eq!(native_target("src/gone.rs", Some(&dir)), None);
        assert_eq!(native_target("src/main.rs", None), None);
        assert_eq!(
            native_target("https://a.com/x", None),
            Some(Target::Url("https://a.com/x".into()))
        );
        #[cfg(unix)]
        {
            let dotted = dir.join("src/main.rs.");
            std::fs::write(&dotted, "").unwrap();
            assert_eq!(native_target("src/main.rs.", Some(&dir)), Some(Target::File(dotted)));
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn file_urls_open_as_the_file_they_name() {
        let dir = std::env::temp_dir().join(format!("herdr-file-urls-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("测试 #1.txt");
        std::fs::write(&path, "").unwrap();
        // As programs write them: every byte outside the unreserved set encoded.
        let slashed = path.to_str().unwrap().replace('\\', "/");
        let encoded: String = slashed
            .bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() || b"/-._~:".contains(&b) {
                    (b as char).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect();
        let root = if cfg!(windows) { "/" } else { "" };
        let file = Some(Target::File(path.clone()));
        assert_eq!(native_target(&format!("file://{root}{encoded}"), None), file);
        assert_eq!(native_target(&format!("file://localhost{root}{encoded}"), None), file);
        assert_eq!(
            native_target(&format!("file://{root}{}", slashed.replace('#', "%23")), None),
            file
        );
        for url in [
            format!("file://{root}{encoded}.gone"),
            format!("file://{root}{encoded}%ZZ"),
            format!("file://{root}{encoded}%23L5"),
            format!("file://{root}{encoded}%3A5-12"),
            format!("file://{root}{encoded}:5%2D12"),
            format!("file://box{root}{encoded}"),
        ] {
            assert_eq!(native_target(&url, None), Some(Target::Url(url.clone())), "{url}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
