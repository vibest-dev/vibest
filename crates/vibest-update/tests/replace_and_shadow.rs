use std::ffi::OsString;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use flate2::Compression;
use flate2::write::GzEncoder;
use tar::{Builder, EntryType, Header};
use vibest_testkit::{TempDir, write_executable};
use vibest_update::{
    FindingMark, UpdateError, extra_vibests_in_path, extract_tar_gz, install_versioned_layout,
    probe_binary_version, update_notice_from_env,
};

struct EnvGuard {
    saved: Vec<(&'static str, Option<OsString>)>,
}

impl EnvGuard {
    fn set(vars: &[(&'static str, &str)]) -> Self {
        let saved = vars
            .iter()
            .map(|(key, _)| (*key, std::env::var_os(key)))
            .collect();
        for (key, value) in vars {
            unsafe {
                std::env::set_var(key, value);
            }
        }
        Self { saved }
    }
}

impl Drop for EnvGuard {
    fn drop(&mut self) {
        for (key, value) in &self.saved {
            unsafe {
                match value {
                    Some(prev) => std::env::set_var(key, prev),
                    None => std::env::remove_var(key),
                }
            }
        }
    }
}

#[test]
fn extract_tar_gz_accepts_dot_root_dir_and_rejects_symlinks_hardlinks_and_traversal() {
    let temp = TempDir::new_in(&std::env::temp_dir(), "archive-security");

    let dot_root_archive = temp.path().join("dot-root.tar.gz");
    {
        let file = fs::File::create(&dot_root_archive).unwrap();
        let encoder = GzEncoder::new(file, Compression::default());
        let mut builder = Builder::new(encoder);

        let mut dir_header = Header::new_gnu();
        dir_header.set_size(0);
        dir_header.set_mode(0o755);
        dir_header.set_entry_type(EntryType::Directory);
        dir_header.set_cksum();
        builder.append_data(&mut dir_header, ".", &[][..]).unwrap();

        let mut file_header = Header::new_gnu();
        file_header.set_size(5);
        file_header.set_mode(0o755);
        file_header.set_entry_type(EntryType::Regular);
        file_header.set_cksum();
        builder
            .append_data(&mut file_header, "./bin/vibest", &b"hello"[..])
            .unwrap();

        builder.into_inner().unwrap().finish().unwrap();
    }
    let dot_dest = temp.path().join("dot-out");
    let extracted = extract_tar_gz(&dot_root_archive, &dot_dest).unwrap();
    assert_eq!(extracted, vec![PathBuf::from("bin/vibest")]);
    assert_eq!(fs::read(dot_dest.join("bin/vibest")).unwrap(), b"hello");

    let traversal_archive = temp.path().join("traversal.tar.gz");
    {
        let file = fs::File::create(&traversal_archive).unwrap();
        let encoder = GzEncoder::new(file, Compression::default());
        let mut builder = Builder::new(encoder);
        let mut header = Header::new_gnu();
        header.set_size(4);
        header.set_mode(0o644);
        header.set_entry_type(EntryType::Regular);
        let raw_name = b"../escaped.txt";
        header.as_gnu_mut().unwrap().name[..raw_name.len()].copy_from_slice(raw_name);
        header.set_cksum();
        builder.append(&header, &b"evil"[..]).unwrap();
        builder.into_inner().unwrap().finish().unwrap();
    }
    let err = extract_tar_gz(&traversal_archive, &temp.path().join("out-traversal")).unwrap_err();
    assert!(matches!(err, UpdateError::UnsafeArchivePath(_)));
    assert!(!temp.path().join("escaped.txt").exists());

    let chained_symlink_archive = temp.path().join("chained-symlink.tar.gz");
    {
        let file = fs::File::create(&chained_symlink_archive).unwrap();
        let encoder = GzEncoder::new(file, Compression::default());
        let mut builder = Builder::new(encoder);

        let mut link1 = Header::new_gnu();
        link1.set_size(0);
        link1.set_entry_type(EntryType::Symlink);
        link1.set_cksum();
        builder.append_link(&mut link1, "a/link", "..").unwrap();

        let mut link2 = Header::new_gnu();
        link2.set_size(0);
        link2.set_entry_type(EntryType::Symlink);
        link2.set_cksum();
        builder
            .append_link(&mut link2, "b/escape", "../a/link/..")
            .unwrap();

        builder.into_inner().unwrap().finish().unwrap();
    }
    let err =
        extract_tar_gz(&chained_symlink_archive, &temp.path().join("out-symlink")).unwrap_err();
    assert!(matches!(err, UpdateError::UnsafeArchivePath(_)));

    let hardlink_archive = temp.path().join("hardlink.tar.gz");
    {
        let file = fs::File::create(&hardlink_archive).unwrap();
        let encoder = GzEncoder::new(file, Compression::default());
        let mut builder = Builder::new(encoder);
        let mut link = Header::new_gnu();
        link.set_size(0);
        link.set_entry_type(EntryType::Link);
        link.set_cksum();
        builder
            .append_link(&mut link, "bin/alias", "bin/vibest")
            .unwrap();
        builder.into_inner().unwrap().finish().unwrap();
    }
    let err = extract_tar_gz(&hardlink_archive, &temp.path().join("out-hardlink")).unwrap_err();
    assert!(matches!(err, UpdateError::UnsafeArchivePath(_)));
}

#[tokio::test]
async fn versioned_install_probes_before_move_and_rolls_back_non_symlink_bin_and_metadata() {
    let temp = TempDir::new_in(&std::env::temp_dir(), "versioned-rollback");
    let share_dir = temp.path().join("share");
    let bin_dir = temp.path().join("bin");
    fs::create_dir_all(&share_dir).unwrap();
    fs::create_dir_all(&bin_dir).unwrap();

    let existing_regular_bin = bin_dir.join("vibest");
    write_executable(&existing_regular_bin, "#!/bin/sh\necho 'vibest v0.1.0'\n");
    fs::write(share_dir.join("current"), "0.1.0\n").unwrap();
    fs::write(share_dir.join("bin"), "/previous/bin\n").unwrap();

    let stage_bad_pre = temp.path().join("stage-bad-pre");
    write_executable(
        &stage_bad_pre.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v9.9.9'\n",
    );
    let pre_err = install_versioned_layout(&stage_bad_pre, "0.2.0", &share_dir, &bin_dir, true)
        .await
        .unwrap_err();
    assert!(matches!(pre_err, UpdateError::VerificationFailed { .. }));
    assert!(!share_dir.join("versions/0.2.0").exists());
    assert_eq!(
        fs::read_to_string(share_dir.join("current")).unwrap(),
        "0.1.0\n"
    );
    assert_eq!(
        fs::read_to_string(share_dir.join("bin")).unwrap(),
        "/previous/bin\n"
    );

    let stage_bad_post = temp.path().join("stage-bad-post");
    write_executable(
        &stage_bad_post.join("bin/vibest"),
        "#!/bin/sh\nif [ -L \"$0\" ]; then echo 'vibest v9.9.9'; else echo 'vibest v0.2.0'; fi\n",
    );
    let post_err = install_versioned_layout(&stage_bad_post, "0.2.0", &share_dir, &bin_dir, true)
        .await
        .unwrap_err();
    assert!(matches!(
        post_err,
        UpdateError::ReplaceFailed {
            rolled_back: true,
            ..
        }
    ));
    assert!(!share_dir.join("versions/0.2.0").exists());
    assert!(
        !fs::symlink_metadata(&existing_regular_bin)
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert!(
        fs::read_to_string(&existing_regular_bin)
            .unwrap()
            .contains("0.1.0")
    );
    assert_eq!(
        fs::read_to_string(share_dir.join("current")).unwrap(),
        "0.1.0\n"
    );
    assert_eq!(
        fs::read_to_string(share_dir.join("bin")).unwrap(),
        "/previous/bin\n"
    );

    let stage_v1 = temp.path().join("stage-v1");
    write_executable(
        &stage_v1.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v0.1.0'\n",
    );
    install_versioned_layout(&stage_v1, "0.1.0", &share_dir, &bin_dir, true)
        .await
        .unwrap();

    fs::write(share_dir.join("versions/0.1.0/tsconfig.json"), "{}").unwrap();
    let stage_v1_again = temp.path().join("stage-v1-again");
    write_executable(
        &stage_v1_again.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v0.1.0'\n",
    );
    install_versioned_layout(&stage_v1_again, "0.1.0", &share_dir, &bin_dir, true)
        .await
        .unwrap();

    let stage_v1_different = temp.path().join("stage-v1-different");
    write_executable(
        &stage_v1_different.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v0.1.0-rebuilt'\n",
    );
    install_versioned_layout(&stage_v1_different, "0.1.0", &share_dir, &bin_dir, false)
        .await
        .unwrap();
    assert!(
        fs::read_to_string(share_dir.join("versions/0.1.0/bin/vibest"))
            .unwrap()
            .contains("0.1.0-rebuilt")
    );
    assert!(!share_dir.join("versions/0.1.0/tsconfig.json").exists());
    assert_eq!(
        fs::read_dir(share_dir.join("versions")).unwrap().count(),
        1,
        "the replaced copy of 0.1.0 is left behind"
    );
}

#[tokio::test]
async fn probe_binary_version_rejects_nonzero_exit_even_with_semver_stdout() {
    let temp = TempDir::new_in(&std::env::temp_dir(), "probe-nonzero");
    let failing_bin = temp.path().join("vibest");
    write_executable(
        &failing_bin,
        "#!/bin/sh\necho 'vibest v0.2.0'\necho 'boom' >&2\nexit 1\n",
    );

    let err = probe_binary_version(
        &[failing_bin.to_string_lossy().into_owned()],
        Duration::from_secs(5),
    )
    .await
    .unwrap_err();
    assert!(matches!(err, UpdateError::ProbeFailed(ref msg) if msg == "boom"));
}

#[test]
fn update_notice_from_env_treats_empty_env_vars_as_unset() {
    let _empty = EnvGuard::set(&[("VIBEST_SESSION_ID", ""), ("VIBEST_NO_UPDATE_CHECK", "")]);
    assert_eq!(
        update_notice_from_env("0.1.0", Some("0.2.0")),
        Some("vibest 0.2.0 is available (current: 0.1.0); update with: vibest update".to_string())
    );

    let _session = EnvGuard::set(&[("VIBEST_SESSION_ID", "ses_123")]);
    assert_eq!(update_notice_from_env("0.1.0", Some("0.2.0")), None);

    drop(_session);
    let _disabled = EnvGuard::set(&[("VIBEST_NO_UPDATE_CHECK", "1")]);
    assert_eq!(update_notice_from_env("0.1.0", Some("0.2.0")), None);
}

#[tokio::test]
async fn detects_shadowed_and_unreadable_vibest_binaries_on_path() {
    let temp = TempDir::new_in(&std::env::temp_dir(), "shadow");
    let first_dir = temp.path().join("first");
    let alias_dir = temp.path().join("alias");
    let second_dir = temp.path().join("second");
    let unreadable_dir = temp.path().join("unreadable");

    write_executable(
        &first_dir.join("vibest"),
        "#!/bin/sh\necho 'vibest v0.2.0'\n",
    );
    fs::create_dir_all(&alias_dir).unwrap();
    std::os::unix::fs::symlink(first_dir.join("vibest"), alias_dir.join("vibest")).unwrap();
    write_executable(
        &second_dir.join("vibest"),
        "#!/bin/sh\necho 'vibest v0.1.0'\n",
    );
    write_executable(
        &unreadable_dir.join("vibest"),
        "#!/bin/sh\necho 'not-a-version'\n",
    );

    let dedup_path = format!("{}:{}", first_dir.display(), alias_dir.display());
    assert!(extra_vibests_in_path(&dedup_path).await.is_empty());

    let shadowed_path = format!(
        "{}:{}:{}:{}",
        first_dir.display(),
        alias_dir.display(),
        second_dir.display(),
        unreadable_dir.display()
    );
    let findings = extra_vibests_in_path(&shadowed_path).await;
    assert_eq!(findings.len(), 3);
    assert_eq!(findings[0].mark, FindingMark::Note);
    assert!(
        findings[0]
            .text
            .contains("0.2.0 runs as vibest; 2 more on PATH")
    );
    assert_eq!(findings[0].fix, None);

    assert_eq!(findings[1].mark, FindingMark::Problem);
    assert!(
        findings[1]
            .text
            .contains("0.1.0 is also on PATH, behind the first")
    );
    assert_eq!(
        findings[1].fix,
        Some(format!("rm {}", second_dir.join("vibest").display()))
    );

    assert_eq!(findings[2].mark, FindingMark::Problem);
    assert!(
        findings[2]
            .text
            .contains("unreadable (\"not-a-version\") is also on PATH, behind the first")
    );
    assert!(!findings[2].text.contains("the downloaded vibest reports"));
}
