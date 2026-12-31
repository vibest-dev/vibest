use vibest_state::markdown_files::{
    Scope, find_text_paths, fit_image, has_url_scheme, heading_slug, index, is_external_url, reads_as_path,
    resolve_code_path, resolve_file_candidates, resolve_in, same_document_heading,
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
    let found = index(words).images;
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
        assert_eq!(&words[img.range.start..img.range.start + 2], "![");
        assert!(!img.in_link);
    }
}

#[test]
fn images_inside_links_and_reference_images_are_classified() {
    let words = concat!(
        "[![Badge](badge.svg)](https://example.com)\n\n",
        "*![In emphasis](em.png)*\n\n",
        "## ![In heading](head.png)\n\n",
        "![Missing **deck**](missing.png)\n\n",
        "![Ref pic][pic]\n\n",
        "[pic]: docs/ref.png\n",
    );
    let found = index(words).images;
    assert_eq!(found.len(), 5);
    assert_eq!(found[0].src, "badge.svg");
    assert!(found[0].in_link && !found[0].is_block);
    assert_eq!(found[1].src, "em.png");
    assert!(!found[1].is_block);
    assert_eq!(found[2].src, "head.png");
    assert!(!found[2].is_block);
    assert_eq!(found[3].src, "missing.png");
    assert!(found[3].is_block);
    assert_eq!(&words[found[3].alt_range.clone()], "Missing **deck**");
    assert_eq!(found[4].src, "docs/ref.png");
    assert!(!found[4].in_link && found[4].is_block);
    assert_eq!(&words[found[4].alt_range.clone()], "Ref pic");
}

#[test]
fn paths_resolve_relative_to_document_and_project_and_stay_within_roots() {
    let roots = ["/work", "/home/me/.vibest/projects/prj_1"];
    assert_eq!(
        resolve_in(Some("/work/docs"), &roots, "img.png"),
        [
            "/work/docs/img.png",
            "/work/img.png",
            "/home/me/.vibest/projects/prj_1/img.png",
        ]
    );
    assert_eq!(
        resolve_in(Some("/work/docs"), &roots, "../logo.svg"),
        ["/work/logo.svg"]
    );
    assert_eq!(
        resolve_in(Some("/work/docs"), &roots, "artifacts/shot.png"),
        [
            "/work/docs/artifacts/shot.png",
            "/work/artifacts/shot.png",
            "/home/me/.vibest/projects/prj_1/artifacts/shot.png",
        ]
    );
    assert_eq!(
        resolve_in(Some("/work/docs"), &roots, "file:///work/My%20pic.png"),
        ["/work/My pic.png"]
    );
    assert!(resolve_in(Some("/work/docs"), &roots, "../../etc/passwd").is_empty());
    assert!(resolve_in(Some("/work/docs"), &roots, "/etc/passwd").is_empty());
    assert!(resolve_in(Some("/work/docs"), &roots, "~/secret.png").is_empty());
    assert!(resolve_in(Some("/work/docs"), &roots, "$HOME/secret.png").is_empty());
    assert!(resolve_in(Some("/work/docs"), &roots, "https://example.com/a.png").is_empty());
}

#[test]
fn file_candidates_keep_line_marks_and_stay_confined_to_roots() {
    let roots = ["/work"];
    let found = resolve_file_candidates(Some("/work"), &roots, "src/main.rs:12:4");
    assert_eq!(
        found,
        [
            ("/work/src/main.rs".into(), Some(12..=12)),
            ("/work/src/main.rs:12:4".into(), None),
        ]
    );
    assert_eq!(
        resolve_file_candidates(Some("/work"), &roots, "src/main.rs#L5-L9"),
        [
            ("/work/src/main.rs".into(), Some(5..=9)),
            ("/work/src/main.rs#L5-L9".into(), None),
        ]
    );
    assert_eq!(
        resolve_file_candidates(Some("/work"), &roots, "README.md#setup"),
        [("/work/README.md".into(), None)]
    );
    assert!(resolve_code_path(Some("/work"), &roots, "#setup").is_empty());
    assert!(resolve_code_path(Some("/work"), &roots, "/etc/passwd").is_empty());
    assert!(resolve_code_path(Some("/work"), &roots, "~/secret.rs").is_empty());
    assert!(resolve_code_path(Some("/work"), &roots, "../../etc/passwd:1").is_empty());
}

#[test]
fn fit_image_keeps_proportions_and_never_upscales() {
    assert_eq!(fit_image([100.0, 50.0], 400.0, 300.0), [100.0, 50.0]);
    assert_eq!(fit_image([800.0, 400.0], 400.0, 300.0), [400.0, 200.0]);
    assert_eq!(fit_image([200.0, 800.0], 400.0, 200.0), [50.0, 200.0]);
    assert_eq!(fit_image([0.0, 100.0], 400.0, 300.0), [0.0, 0.0]);
}

#[test]
fn index_extracts_code_and_text_paths_from_parsed_events() {
    let md = concat!(
        "Check `src/main.rs:42`, `README.md`, `echo hi`, `foo::bar`, and [link](`docs/a.md`).\n",
        "Also plain src/lib.rs:4, (docs/plan.md), （Cargo.toml）, and https://example.com/docs/a.rs.\n\n",
        "```sh\ncat src/ignored.rs\n```\n",
    );
    let idx = index(md);
    assert_eq!(idx.code_paths, ["src/main.rs:42", "README.md"]);
    assert_eq!(idx.text_paths, ["src/lib.rs:4", "docs/plan.md", "Cargo.toml"]);
    assert!(reads_as_path("src/main.rs:42"));
    assert!(!reads_as_path("https://example.com/a.rs"));
    assert!(has_url_scheme("javascript:alert(1)"));
    assert!(!has_url_scheme("src/main.rs:42"));
    assert!(is_external_url("mailto:a@b.com"));
    assert!(!is_external_url("file:///work/a.md"));

    let run = "Open src/main.rs:12. Or (docs/plan.md)!";
    let spans = find_text_paths(run);
    assert_eq!(spans.len(), 2);
    assert_eq!(&run[spans[0].0.clone()], "src/main.rs:12");
    assert_eq!(&run[spans[1].0.clone()], "docs/plan.md");
}

#[test]
fn headings_use_parsed_text_keep_underscores_and_disambiguate_duplicates() {
    let md = concat!(
        "# Hello **World**\n\n",
        "## build_tools\n\n",
        "## Repeat\n\n",
        "```md\n# Not a heading\n```\n\n",
        "## Repeat\n\n",
        "Setext Title\n---\n",
    );
    let anchors = index(md).headings;
    let slugs: Vec<&str> = anchors.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(
        slugs,
        ["hello-world", "build_tools", "repeat", "repeat-1", "setext-title"]
    );
    assert_eq!(anchors[0].0, 0);
    assert_eq!(Some(anchors[1].0), md.find("## build_tools"));
    assert_eq!(Some(anchors[4].0), md.find("Setext Title"));
    assert_eq!(heading_slug("Hello, World!"), "hello-world");
    assert_eq!(heading_slug("build_tools"), "build_tools");

    let scope = Scope {
        base: Some("/work/docs".into()),
        open_file: Some("/work/docs/guide.md".into()),
        ..Scope::default()
    };
    assert_eq!(
        same_document_heading(&scope, "#build_tools").as_deref(),
        Some("build_tools")
    );
    assert_eq!(same_document_heading(&scope, "#L12"), None);
    assert_eq!(
        same_document_heading(&scope, "guide.md#the-end").as_deref(),
        Some("the-end")
    );
    assert_eq!(same_document_heading(&scope, "other.md#the-end"), None);
}

#[test]
fn index_handles_alerts_and_footnotes_with_shared_dialect_flags() {
    let md = concat!(
        "> [!NOTE]\n",
        "> ![Alert pic](docs/alert.png) and `src/main.rs`.\n\n",
        "Reference[^1].\n\n",
        "[^1]: ![Foot pic](docs/foot.png) and `Cargo.toml`.\n",
    );
    let idx = index(md);
    let srcs: Vec<&str> = idx.images.iter().map(|img| img.src.as_str()).collect();
    assert_eq!(srcs, ["docs/alert.png", "docs/foot.png"]);
    assert_eq!(idx.code_paths, ["src/main.rs", "Cargo.toml"]);
}
