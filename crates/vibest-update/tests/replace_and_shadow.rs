use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use flate2::Compression;
use flate2::write::GzEncoder;
use tar::{Builder, EntryType, Header};
use vibest_update::{
    FindingMark, UpdateError, atomic_swap_layout, atomic_swap_layout_with_check,
    extra_vibests_in_path, extract_tar_gz, install_versioned_layout, probe_binary_version,
    run_import_check,
};

static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(prefix: &str) -> Self {
        let seq = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "vibest-update-replace-{prefix}-{}-{seq}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        Self { path }
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn write_executable(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, content).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn extract_tar_gz_blocks_parent_traversal_and_escaping_symlinks() {
    let temp = TempDir::new("traversal");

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

    let dest = temp.path().join("out");
    let err = extract_tar_gz(&traversal_archive, &dest).unwrap_err();
    assert!(matches!(err, UpdateError::UnsafeArchivePath(_)));
    assert!(!temp.path().join("escaped.txt").exists());

    let symlink_archive = temp.path().join("symlink.tar.gz");
    {
        let file = fs::File::create(&symlink_archive).unwrap();
        let encoder = GzEncoder::new(file, Compression::default());
        let mut builder = Builder::new(encoder);
        let mut header = Header::new_gnu();
        header.set_size(0);
        header.set_entry_type(EntryType::Symlink);
        header.set_cksum();
        builder
            .append_link(&mut header, "bin/evil", "../../etc/passwd")
            .unwrap();
        builder.into_inner().unwrap().finish().unwrap();
    }

    let dest2 = temp.path().join("out2");
    let err2 = extract_tar_gz(&symlink_archive, &dest2).unwrap_err();
    assert!(matches!(err2, UpdateError::UnsafeArchivePath(_)));
}

#[tokio::test]
async fn atomic_swap_replaces_binaries_and_rolls_back_on_failed_verification() {
    let temp = TempDir::new("atomic-swap");
    let install_root = temp.path().join("install");
    write_executable(
        &install_root.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v0.1.0'\n",
    );
    write_executable(
        &install_root.join("libexec/vibest-cli"),
        "#!/bin/sh\necho 'old-cli'\n",
    );

    let bad_stage = temp.path().join("bad-stage");
    write_executable(
        &bad_stage.join("bin/vibest"),
        "#!/bin/sh\nif [ \"${1:-}\" = \"daemon\" ]; then echo 'SchemaMismatch' >&2; exit 1; fi\necho 'vibest v0.2.0'\n",
    );
    write_executable(
        &bad_stage.join("libexec/vibest-cli"),
        "#!/bin/sh\necho 'new-cli'\n",
    );
    write_executable(
        &bad_stage.join("libexec/vibestd"),
        "#!/bin/sh\necho 'new-daemon'\n",
    );

    let vibest_home = temp.path().join("home");
    let swap_err = atomic_swap_layout_with_check(&bad_stage, &install_root, |root| {
        let bin = vec![root.join("bin/vibest").to_string_lossy().into_owned()];
        let home = vibest_home.clone();
        async move { run_import_check(&bin, &home, "0.2.0", Duration::from_secs(5)).await }
    })
    .await
    .unwrap_err();

    assert!(matches!(
        swap_err,
        UpdateError::ReplaceFailed {
            rolled_back: true,
            ..
        }
    ));
    assert!(
        fs::read_to_string(install_root.join("bin/vibest"))
            .unwrap()
            .contains("0.1.0")
    );
    assert!(
        fs::read_to_string(install_root.join("libexec/vibest-cli"))
            .unwrap()
            .contains("old-cli")
    );
    assert!(!install_root.join("libexec/vibestd").exists());

    let good_stage = temp.path().join("good-stage");
    write_executable(
        &good_stage.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v0.2.0'\n",
    );
    write_executable(
        &good_stage.join("libexec/vibest-cli"),
        "#!/bin/sh\necho 'new-cli'\n",
    );
    write_executable(
        &good_stage.join("libexec/vibestd"),
        "#!/bin/sh\necho 'new-daemon'\n",
    );

    let outcome = atomic_swap_layout(&good_stage, &install_root).unwrap();
    assert_eq!(
        outcome.replaced,
        vec![
            PathBuf::from("bin/vibest"),
            PathBuf::from("libexec/vibest-cli")
        ]
    );
    assert_eq!(outcome.created, vec![PathBuf::from("libexec/vibestd")]);
    assert!(
        fs::read_to_string(install_root.join("bin/vibest"))
            .unwrap()
            .contains("0.2.0")
    );
    assert!(install_root.join("libexec/vibestd").is_file());
}

#[tokio::test]
async fn versioned_install_rolls_back_on_bad_version_and_checks_existing_dirs() {
    let temp = TempDir::new("versioned-rollback");
    let share_dir = temp.path().join("share");
    let bin_dir = temp.path().join("bin");

    let stage_v1 = temp.path().join("stage-v1");
    write_executable(
        &stage_v1.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v0.1.0'\n",
    );
    install_versioned_layout(&stage_v1, "0.1.0", &share_dir, &bin_dir, true)
        .await
        .unwrap();

    let stage_mismatched = temp.path().join("stage-mismatched");
    write_executable(
        &stage_mismatched.join("bin/vibest"),
        "#!/bin/sh\necho 'vibest v9.9.9'\n",
    );
    let err = install_versioned_layout(&stage_mismatched, "0.2.0", &share_dir, &bin_dir, true)
        .await
        .unwrap_err();
    assert!(matches!(
        err,
        UpdateError::ReplaceFailed {
            rolled_back: true,
            ..
        }
    ));
    assert_eq!(
        fs::read_to_string(share_dir.join("current"))
            .unwrap()
            .trim(),
        "0.1.0"
    );
    assert_eq!(
        probe_binary_version(
            &[bin_dir.join("vibest").to_string_lossy().into_owned()],
            Duration::from_secs(5)
        )
        .await
        .unwrap(),
        "0.1.0"
    );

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
        "#!/bin/sh\necho 'vibest v0.1.0-tampered'\n",
    );
    let diff_err =
        install_versioned_layout(&stage_v1_different, "0.1.0", &share_dir, &bin_dir, false)
            .await
            .unwrap_err();
    assert!(matches!(
        diff_err,
        UpdateError::ExistingVersionDiffers { .. }
    ));
}

#[tokio::test]
async fn detects_shadowed_vibest_binaries_on_path() {
    let temp = TempDir::new("shadow");
    let first_dir = temp.path().join("first");
    let alias_dir = temp.path().join("alias");
    let second_dir = temp.path().join("second");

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

    let dedup_path = format!("{}:{}", first_dir.display(), alias_dir.display());
    assert!(extra_vibests_in_path(&dedup_path).await.is_empty());

    let shadowed_path = format!(
        "{}:{}:{}",
        first_dir.display(),
        alias_dir.display(),
        second_dir.display()
    );
    let findings = extra_vibests_in_path(&shadowed_path).await;
    assert_eq!(findings.len(), 2);
    assert_eq!(findings[0].mark, FindingMark::Note);
    assert!(
        findings[0]
            .text
            .contains("0.2.0 runs as vibest; 1 more on PATH")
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
}
