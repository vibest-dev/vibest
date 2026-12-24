use vibest_state::file_links::{Meaning, meanings};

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
