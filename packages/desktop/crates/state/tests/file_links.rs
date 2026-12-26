use vibest_state::file_links::{Meaning, meanings, path_in};

#[test]
fn a_link_names_a_path_and_its_lines() {
    for (link, path, lines) in [
        ("src/a.rs:12", "src/a.rs", Some(12..=12)),
        ("src/a.rs:12:5", "src/a.rs", Some(12..=12)),
        ("src/a.rs:5-12", "src/a.rs", Some(5..=12)),
        ("src/a.rs#L5-L12", "src/a.rs", Some(5..=12)),
        ("src/a.rs#L5.", "src/a.rs", Some(5..=5)),
        ("src/a.rs.", "src/a.rs", None),
        ("file://mini/srv/a%20b.rs#L4", "/srv/a b.rs", Some(4..=4)),
    ] {
        let path = path.to_string();
        assert_eq!(meanings(link).pop(), Some(Meaning { path, lines }), "{link}");
    }
    let written = |link: &str| meanings(link).swap_remove(0).path;
    assert_eq!(written("src/a.rs:12"), "src/a.rs:12");
    assert_eq!(written("file:///srv/a%20b.rs"), "/srv/a b.rs");
    assert_eq!(meanings("src/a.rs").len(), 1);
}

#[test]
fn an_address_leads_to_a_file_of_the_folder_or_nowhere() {
    let inside = [
        ("docs/page.png", "/work/shop/docs/page.png"),
        ("./docs/../My%20page.png", "/work/shop/My page.png"),
        ("/work/shop/page.png", "/work/shop/page.png"),
        ("file:///work/shop/page.png", "/work/shop/page.png"),
    ];
    for (address, path) in inside {
        assert_eq!(path_in("/work/shop", address).as_deref(), Some(path), "{address}");
    }
    let elsewhere = [
        "../page.png",
        "docs/../../page.png",
        "/work/shop-2/page.png",
        "/work/shop",
        "https://example.com/page.png",
    ];
    for address in elsewhere {
        assert_eq!(path_in("/work/shop", address), None, "{address}");
    }
}
