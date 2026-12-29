use vibest_state::markdown_files::{
    Scope, favicon_host, find_text_paths, fit_image, has_url_scheme, heading_anchors, heading_slug, is_external_url,
    reads_as_path, resolve_code_path, resolve_in, same_document_heading, scan_code_paths, scan_favicon_hosts,
    scan_images, scan_text_paths,
};

#[test]
fn images_are_found_in_prose_quotes_lists_and_tables_never_in_code() {
    let words = concat!(
        "![Now](docs/now.png)\n\n",
        "- ![](a.png \"The first\")\n\n",
        "> ![b](<b c.png>)\n\n",
        "| Name | Preview |\n",
        "| --- | --- |\n",
        "| Logo | ![In table](docs/table.svg) |\n",
        "| Code | `![Not in table](docs/no.svg)` |\n\n",
        "Inline `![no](no.png)` and `` `![also no](no.png)` `` and \\![escaped](no.png).\n\n",
        "```markdown\n![In fence](docs/fence.png)\n```\n\n",
        "    ![Indented code](docs/indent.png)\n",
    );
    let found = scan_images(words);
    let summary: Vec<(&str, &str, bool)> = found
        .iter()
        .map(|img| (img.alt.as_str(), img.src.as_str(), img.in_table))
        .collect();
    assert_eq!(
        summary,
        [
            ("Now", "docs/now.png", false),
            ("", "a.png", false),
            ("b", "b c.png", false),
            ("In table", "docs/table.svg", true),
        ]
    );
    for img in &found {
        assert!(words[img.range.clone()].starts_with("!["));
    }
}

#[test]
fn same_url_in_prose_and_code_edits_only_prose() {
    let words = "See ![Site](https://a.b/x.png) and write `![Site](https://a.b/x.png)`.";
    let found = scan_images(words);
    assert_eq!(found.len(), 1);
    assert_eq!(&words[found[0].range.clone()], "![Site](https://a.b/x.png)");
    assert!(found[0].range.end < words.find('`').unwrap());
}

#[test]
fn reference_images_and_linked_images_are_handled() {
    let words = concat!(
        "![Diagram][diag] and [![Badge](https://a.b/b.svg)](https://a.b).\n\n",
        "[diag]: docs/diagram.svg\n",
    );
    let found = scan_images(words);
    assert_eq!(found.len(), 2);
    assert_eq!((found[0].src.as_str(), found[0].in_link), ("docs/diagram.svg", false));
    assert_eq!((found[1].src.as_str(), found[1].in_link), ("https://a.b/b.svg", true));
}

#[test]
fn images_resolve_relative_to_document_and_project_roots() {
    assert_eq!(
        resolve_in(Some("/work/docs"), &["/work"], "chart.svg"),
        ["/work/docs/chart.svg", "/work/chart.svg"]
    );
    assert_eq!(
        resolve_in(Some("/work/docs"), &["/work"], "../logo.svg"),
        ["/work/logo.svg"]
    );
    assert!(resolve_in(Some("/work/docs"), &["/work"], "../../outside.svg").is_empty());
    assert!(resolve_in(Some("/work"), &["/work"], "https://example.com/a.png").is_empty());
    assert_eq!(
        resolve_in(Some("/work"), &["/work", "/home/project"], "artifacts/shot.png"),
        ["/work/artifacts/shot.png", "/home/project/artifacts/shot.png"]
    );
    assert_eq!(
        resolve_in(Some("/work"), &["/work"], "file:///work/My%20pic.png"),
        ["/work/My pic.png"]
    );
}

#[test]
fn pictures_keep_proportions_and_respect_both_limits() {
    assert_eq!(fit_image([80.0, 60.0], 700.0, 350.0), [80.0, 60.0]);
    assert_eq!(fit_image([1400.0, 700.0], 700.0, 350.0), [700.0, 350.0]);
    assert_eq!(fit_image([600.0, 1200.0], 700.0, 350.0), [175.0, 350.0]);
    assert_eq!(fit_image([2000.0, 1000.0], 500.0, 350.0), [500.0, 250.0]);
}

#[test]
fn inline_code_paths_are_detected_without_touching_code_blocks_or_expressions() {
    assert!(reads_as_path("src/main.rs"));
    assert!(reads_as_path("src/main.rs:42"));
    assert!(reads_as_path("docs/plan.md#L5-L12"));
    assert!(reads_as_path("README.md"));
    assert!(reads_as_path("Makefile"));
    assert!(reads_as_path(".gitignore"));
    assert!(!reads_as_path("console.log"));
    assert!(!reads_as_path("foo.bar()"));
    assert!(!reads_as_path("std::fmt"));
    assert!(!reads_as_path("https://example.com/a.rs"));
    assert!(!reads_as_path("git status"));

    let words = concat!(
        "Open `src/main.rs:12` or `README.md`, not `foo.bar()` or [`src/linked.rs`](src/linked.rs).\n\n",
        "```rust\n`src/in_fence.rs`\n```\n",
    );
    assert_eq!(scan_code_paths(words), ["src/main.rs:12", "README.md"]);
    assert_eq!(
        resolve_code_path(Some("/work/docs"), &["/work"], "src/main.rs:12"),
        [
            "/work/docs/src/main.rs",
            "/work/src/main.rs",
            "/work/docs/src/main.rs:12",
            "/work/src/main.rs:12",
        ]
    );
}

#[test]
fn headings_are_indexed_and_disambiguated_ignoring_code() {
    let words = concat!(
        "# Title\n\n",
        "```sh\n# not a heading\n```\n\n",
        "## **Usage** & `API`\n\n",
        "## Usage & API\n\n",
        "## 中文 标题\n\n",
        "Setext Heading\n---\n",
    );
    let anchors = heading_anchors(words);
    let slugs: Vec<&str> = anchors.iter().map(|(_, slug)| slug.as_str()).collect();
    assert_eq!(
        slugs,
        ["title", "usage--api", "usage--api-1", "中文-标题", "setext-heading"]
    );
    for (offset, _) in &anchors {
        assert!(*offset == 0 || words.as_bytes()[*offset - 1] == b'\n');
    }
    assert_eq!(heading_slug("The End!"), "the-end");
}

#[test]
fn urls_and_same_document_headings_are_recognized() {
    assert!(has_url_scheme("https://example.com"));
    assert!(has_url_scheme("javascript:alert(1)"));
    assert!(is_external_url("mailto:a@b.c"));
    assert!(!is_external_url("file:///work/a.md"));
    assert!(!has_url_scheme("src/main.rs:12"));

    let scope = Scope {
        base: Some("/work/docs".into()),
        open_file: Some("/work/docs/guide.md".into()),
        ..Scope::default()
    };
    assert_eq!(same_document_heading(&scope, "#the-end").as_deref(), Some("the-end"));
    assert_eq!(same_document_heading(&scope, "#L12"), None);
    assert_eq!(
        same_document_heading(&scope, "guide.md#the-end").as_deref(),
        Some("the-end")
    );
    assert_eq!(same_document_heading(&scope, "other.md#the-end"), None);
}

#[test]
fn plain_text_path_scanner_skips_code_links_and_urls() {
    let md = "\
See src/main.rs:4, (docs/plan.md) and （README.md）.
Skip `src/in_code.rs`, [link](docs/linked.md), ![img](docs/pic.png), and https://example.com/docs/a.rs.

```rust
let p = \"src/in_fence.rs\";
```
";
    assert_eq!(scan_text_paths(md), ["src/main.rs:4", "docs/plan.md", "README.md"]);
    let run = "Open src/main.rs:12. Or (docs/plan.md)!";
    let spans = find_text_paths(run);
    assert_eq!(spans.len(), 2);
    assert_eq!(&run[spans[0].0.clone()], "src/main.rs:12");
    assert_eq!(&run[spans[1].0.clone()], "docs/plan.md");
}

#[test]
fn favicon_hosts_skip_github_local_and_code_blocks() {
    assert_eq!(
        favicon_host("https://Example.COM:8443/docs").as_deref(),
        Some("example.com")
    );
    assert_eq!(favicon_host("http://user@docs.rs/rune").as_deref(), Some("docs.rs"));
    assert_eq!(favicon_host("https://github.com/vibest-dev/vibest"), None);
    assert_eq!(favicon_host("http://localhost:3000/app"), None);
    assert_eq!(favicon_host("http://127.0.0.1:8080/a"), None);
    assert_eq!(favicon_host("mailto:hi@example.com"), None);

    let md = "\
Read [Docs](https://example.com/docs) and [Repo](https://github.com/vibest-dev/vibest).
Ignore `https://in-code.example.org/x`.

```
https://in-fence.example.org/y
```
";
    assert_eq!(scan_favicon_hosts(md), ["example.com"]);
}
