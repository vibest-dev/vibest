//! What the Changes page decides that the TypeScript code does not have.

use vibest_state::changes::{
    BranchOption, RepositoryBranches, changed_files, file_groups, files_to_commit, repository_options, terminal_branch,
};
use vibest_state::worktrees::{OwnerSession, Place, Worktree, repositories_of};

#[test]
fn a_worktree_is_named_after_a_conversation_only_when_it_has_one() {
    let worktree = |path: &str, branch: &str| Worktree {
        path: path.into(),
        branch: Some(branch.into()),
        head: "1111111aaaa".into(),
    };
    let owner = |session_id: &str, directory: &str, title: &str| OwnerSession {
        session_id: session_id.into(),
        directory: directory.into(),
        title: title.into(),
    };
    let list = RepositoryBranches {
        path: "/repo".into(),
        label: None,
        worktrees: vec![worktree("/repo", "master"), worktree("/trees/ab12", "latch")],
        branches: vec![],
    };
    let owners = [
        owner("ses_a", "/repo", "Vibest/repo"),
        owner("ses_b", "/repo", "Vibest/repo"),
        owner("ses_c", "/trees/ab12", "Fix the latch"),
        owner("ses_c", "/trees/ab12", "Fix the latch"),
    ];
    let titles: Vec<_> = repository_options(&list, &owners)
        .into_iter()
        .map(|option| option.title)
        .collect();
    assert_eq!(titles, [None, Some("Fix the latch".into())]);
}

#[test]
fn a_commit_takes_what_is_staged_or_everything() {
    let staged = || changed_files("A\0src/cart.rs\0", "2\t0\tsrc/cart.rs\0", &[]);
    let unstaged = || changed_files("M\0a.rs\0M\0b.rs\0", "1\t1\ta.rs\0", &[]);
    let count = |staged, unstaged| files_to_commit(&file_groups(staged, unstaged, None));
    assert_eq!(count(staged(), unstaged()), Some((1, true)));
    assert_eq!(count(vec![], unstaged()), Some((2, false)));
    assert_eq!(count(vec![], vec![]), None);
}

#[test]
fn a_terminal_shows_the_repository_it_is_in() {
    let options = |paths: &[&str]| -> Vec<BranchOption> {
        let list = |path: &&str| RepositoryBranches {
            path: path.to_string(),
            label: None,
            worktrees: vec![Worktree {
                path: path.to_string(),
                branch: Some("main".into()),
                head: "aaa".into(),
            }],
            branches: vec!["main".into(), "next".into()],
        };
        paths
            .iter()
            .flat_map(|path| repository_options(&list(path), &[]))
            .collect()
    };
    let shown = |repositories: &[&str], listed: &[&str], folder: &str, worktree, picked| {
        let place = Place {
            project_id: "p".into(),
            environment_id: "e".into(),
            project: "p".into(),
            key: "p".into(),
            repositories: repositories_of(repositories.iter().copied()),
            on: None,
            wanted: folder.into(),
            owners: vec![],
        };
        terminal_branch(&options(listed), &place, worktree, picked).map(|option| option.key.clone())
    };
    let key = |key: &str| Some(key.to_string());
    // The project has /work/shop; /work/docs is another repository, and /work none.
    let (shop, both) = (["/work/shop"], ["/work/shop", "/work/docs"]);
    assert_eq!(
        shown(&shop, &both, "/work/docs/a", Some("/work/docs"), None),
        key("/work/docs")
    );
    assert_eq!(shown(&shop, &shop, "/work", None, None), None);
    let picked = Some("/work/shop#next");
    assert_eq!(
        shown(&shop, &both, "/work/docs", Some("/work/docs"), picked),
        picked.map(String::from)
    );
    // The project has both.
    assert_eq!(shown(&both, &both, "/work", None, None), key("/work/shop"));
    assert_eq!(shown(&both, &both, "/tmp", None, None), None);
}
