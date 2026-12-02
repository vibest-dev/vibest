use std::fs::{self, Permissions};
use std::future::Future;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use crate::error::UpdateError;

pub use crate::method::{
    InstallMethod, PackageManager, detect_install_method, owner_of, probe_binary_version,
    remove_command, run_import_check, shell_quote, stage_command, upgrade_command,
};
pub use crate::shadow::{
    Finding, FindingMark, PathVibest, extra_vibests, extra_vibests_in_path, find_vibests_on_path,
};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstalledLayout {
    pub version: String,
    pub version_dir: PathBuf,
    pub bin_link: PathBuf,
    pub previous_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SwapOutcome {
    pub replaced: Vec<PathBuf>,
    pub created: Vec<PathBuf>,
}

pub async fn install_versioned_layout(
    staged_dir: &Path,
    version: &str,
    share_dir: &Path,
    bin_dir: &Path,
    verify_version: bool,
) -> Result<InstalledLayout, UpdateError> {
    if version.is_empty() || version.contains('/') || version.starts_with('.') {
        return Err(UpdateError::InvalidVersion(format!(
            "invalid install version: {version:?}"
        )));
    }
    let staged_bin = staged_dir.join("bin/vibest");
    if !staged_bin.is_file() {
        return Err(UpdateError::Archive(format!(
            "staged archive is missing {}",
            staged_bin.display()
        )));
    }

    let versions_dir = share_dir.join("versions");
    fs::create_dir_all(&versions_dir)?;
    fs::create_dir_all(bin_dir)?;

    let version_dir = versions_dir.join(version);
    if version_dir.exists() {
        verify_existing_version_matches(staged_dir, &version_dir, version)?;
    } else {
        move_directory_atomic(staged_dir, &version_dir, &versions_dir)?;
    }

    let target_bin = version_dir.join("bin/vibest");
    let bin_link = bin_dir.join("vibest");
    let tmp_link = bin_dir.join(unique_temp_name(".vibest.new"));
    let _ = fs::remove_file(&tmp_link);
    create_symlink(&target_bin, &tmp_link)?;

    let current_file = share_dir.join("current");
    let bin_record_file = share_dir.join("bin");
    let previous_version = fs::read_to_string(&current_file)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let previous_link = fs::read_link(&bin_link).ok();

    if let Err(err) = write_text_atomic(&bin_record_file, &format!("{}\n", bin_dir.display()))
        .and_then(|()| write_text_atomic(&current_file, &format!("{version}\n")))
    {
        let _ = fs::remove_file(&tmp_link);
        restore_current_record(&current_file, previous_version.as_deref());
        return Err(UpdateError::ReplaceFailed {
            message: format!("could not update install metadata: {err}"),
            rolled_back: true,
        });
    }

    if let Err(err) = fs::rename(&tmp_link, &bin_link) {
        let _ = fs::remove_file(&tmp_link);
        restore_current_record(&current_file, previous_version.as_deref());
        return Err(UpdateError::ReplaceFailed {
            message: format!("could not replace {}: {err}", bin_link.display()),
            rolled_back: true,
        });
    }

    if verify_version {
        let argv = vec![bin_link.to_string_lossy().into_owned()];
        match probe_binary_version(&argv, Duration::from_secs(15)).await {
            Ok(reported) if reported == version => {}
            other => {
                restore_current_record(&current_file, previous_version.as_deref());
                restore_symlink(&bin_link, previous_link.as_deref());
                let actual = match other {
                    Ok(found) => found,
                    Err(err) => err.to_string(),
                };
                return Err(UpdateError::ReplaceFailed {
                    message: format!(
                        "{} reported {actual} instead of {version}",
                        bin_link.display()
                    ),
                    rolled_back: true,
                });
            }
        }
    }

    Ok(InstalledLayout {
        version: version.to_string(),
        version_dir,
        bin_link,
        previous_version,
    })
}

pub fn atomic_swap_layout(
    staged_dir: &Path,
    install_root: &Path,
) -> Result<SwapOutcome, UpdateError> {
    let entries = collect_layout_files(staged_dir)?;
    let mut staged_ops = stage_prepared_swaps(staged_dir, install_root, &entries)?;

    match commit_prepared_swaps(&mut staged_ops) {
        Ok(outcome) => {
            cleanup_backups(&staged_ops);
            Ok(outcome)
        }
        Err(err) => {
            rollback_prepared_swaps(&staged_ops);
            Err(UpdateError::ReplaceFailed {
                message: format!("failed swapping layout: {err}"),
                rolled_back: true,
            })
        }
    }
}

pub async fn atomic_swap_layout_with_check<F, Fut>(
    staged_dir: &Path,
    install_root: &Path,
    verify: F,
) -> Result<SwapOutcome, UpdateError>
where
    F: FnOnce(&Path) -> Fut,
    Fut: Future<Output = Result<(), UpdateError>>,
{
    let entries = collect_layout_files(staged_dir)?;
    let mut staged_ops = stage_prepared_swaps(staged_dir, install_root, &entries)?;

    let outcome = match commit_prepared_swaps(&mut staged_ops) {
        Ok(outcome) => outcome,
        Err(err) => {
            rollback_prepared_swaps(&staged_ops);
            return Err(UpdateError::ReplaceFailed {
                message: format!("failed swapping layout: {err}"),
                rolled_back: true,
            });
        }
    };

    if let Err(err) = verify(install_root).await {
        rollback_prepared_swaps(&staged_ops);
        return Err(UpdateError::ReplaceFailed {
            message: format!("post-swap verification failed: {err}"),
            rolled_back: true,
        });
    }

    cleanup_backups(&staged_ops);
    Ok(outcome)
}

struct PreparedFileSwap {
    relative: PathBuf,
    destination: PathBuf,
    staged_tmp: PathBuf,
    backup_tmp: PathBuf,
    had_existing: bool,
    swapped: bool,
}

fn stage_prepared_swaps(
    staged_dir: &Path,
    install_root: &Path,
    entries: &[PathBuf],
) -> Result<Vec<PreparedFileSwap>, UpdateError> {
    let mut staged_ops: Vec<PreparedFileSwap> = Vec::with_capacity(entries.len());
    for relative in entries {
        let source = staged_dir.join(relative);
        let destination = install_root.join(relative);
        let Some(parent) = destination.parent() else {
            continue;
        };
        if let Err(err) = fs::create_dir_all(parent) {
            cleanup_staged_temps(&staged_ops);
            return Err(UpdateError::ReplaceFailed {
                message: format!("failed preparing {}: {err}", parent.display()),
                rolled_back: true,
            });
        }
        let staged_tmp = parent.join(unique_temp_name(".vibest-new"));
        if let Err(err) = copy_with_permissions(&source, &staged_tmp) {
            cleanup_staged_temps(&staged_ops);
            return Err(UpdateError::ReplaceFailed {
                message: format!("failed staging {}: {err}", relative.display()),
                rolled_back: true,
            });
        }
        let backup_tmp = parent.join(unique_temp_name(".vibest-bak"));
        staged_ops.push(PreparedFileSwap {
            relative: relative.clone(),
            destination,
            staged_tmp,
            backup_tmp,
            had_existing: false,
            swapped: false,
        });
    }
    Ok(staged_ops)
}

fn commit_prepared_swaps(ops: &mut [PreparedFileSwap]) -> Result<SwapOutcome, std::io::Error> {
    let mut replaced = Vec::new();
    let mut created = Vec::new();
    for op in ops.iter_mut() {
        if op.destination.exists() {
            create_backup_file(&op.destination, &op.backup_tmp)?;
            op.had_existing = true;
        }
        fs::rename(&op.staged_tmp, &op.destination)?;
        op.swapped = true;
        if op.had_existing {
            replaced.push(op.relative.clone());
        } else {
            created.push(op.relative.clone());
        }
    }
    Ok(SwapOutcome { replaced, created })
}

fn rollback_prepared_swaps(ops: &[PreparedFileSwap]) {
    for op in ops.iter().rev() {
        let _ = fs::remove_file(&op.staged_tmp);
        if op.swapped {
            if op.had_existing {
                let _ = fs::rename(&op.backup_tmp, &op.destination);
            } else {
                let _ = fs::remove_file(&op.destination);
            }
        } else if op.had_existing {
            let _ = fs::remove_file(&op.backup_tmp);
        }
    }
}

fn cleanup_staged_temps(ops: &[PreparedFileSwap]) {
    for op in ops {
        let _ = fs::remove_file(&op.staged_tmp);
    }
}

fn cleanup_backups(ops: &[PreparedFileSwap]) {
    for op in ops {
        if op.had_existing {
            let _ = fs::remove_file(&op.backup_tmp);
        }
    }
}

fn collect_layout_files(staged_dir: &Path) -> Result<Vec<PathBuf>, UpdateError> {
    let mut files = Vec::new();
    for subdir in ["bin", "libexec"] {
        let dir = staged_dir.join(subdir);
        if dir.is_dir() {
            collect_files_recursive(staged_dir, &dir, &mut files)?;
        }
    }
    files.sort();
    if !files.iter().any(|path| path == Path::new("bin/vibest")) {
        return Err(UpdateError::Archive(format!(
            "staged directory {} is missing bin/vibest",
            staged_dir.display()
        )));
    }
    Ok(files)
}

fn collect_files_recursive(
    root: &Path,
    dir: &Path,
    out: &mut Vec<PathBuf>,
) -> Result<(), UpdateError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            collect_files_recursive(root, &path, out)?;
        } else if file_type.is_file() {
            let relative = path
                .strip_prefix(root)
                .map_err(|err| UpdateError::Archive(err.to_string()))?;
            out.push(relative.to_path_buf());
        }
    }
    Ok(())
}

fn verify_existing_version_matches(
    staged_dir: &Path,
    existing_dir: &Path,
    version: &str,
) -> Result<(), UpdateError> {
    let mut staged_files = Vec::new();
    collect_files_recursive(staged_dir, staged_dir, &mut staged_files)?;
    for relative in staged_files {
        let staged_file = staged_dir.join(&relative);
        let existing_file = existing_dir.join(&relative);
        if !existing_file.is_file() {
            return Err(UpdateError::ExistingVersionDiffers {
                dir: existing_dir.to_path_buf(),
                version: version.to_string(),
            });
        }
        let staged_bytes = fs::read(&staged_file)?;
        let existing_bytes = fs::read(&existing_file)?;
        if staged_bytes != existing_bytes {
            return Err(UpdateError::ExistingVersionDiffers {
                dir: existing_dir.to_path_buf(),
                version: version.to_string(),
            });
        }
    }
    Ok(())
}

fn move_directory_atomic(
    source: &Path,
    destination: &Path,
    parent_dir: &Path,
) -> Result<(), UpdateError> {
    match fs::rename(source, destination) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::CrossesDevices => {
            let sibling_tmp = parent_dir.join(unique_temp_name(".staging"));
            copy_dir_recursive(source, &sibling_tmp)?;
            if let Err(rename_err) = fs::rename(&sibling_tmp, destination) {
                let _ = fs::remove_dir_all(&sibling_tmp);
                return Err(rename_err.into());
            }
            let _ = fs::remove_dir_all(source);
            Ok(())
        }
        Err(err) => Err(err.into()),
    }
}

fn copy_dir_recursive(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    fs::create_dir_all(destination)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = destination.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            copy_with_permissions(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

fn copy_with_permissions(source: &Path, destination: &Path) -> Result<(), std::io::Error> {
    let permissions: Permissions = fs::metadata(source)?.permissions();
    fs::copy(source, destination)?;
    fs::set_permissions(destination, permissions)?;
    Ok(())
}

fn create_backup_file(source: &Path, backup: &Path) -> Result<(), std::io::Error> {
    let _ = fs::remove_file(backup);
    if fs::hard_link(source, backup).is_ok() {
        return Ok(());
    }
    copy_with_permissions(source, backup)
}

fn write_text_atomic(path: &Path, content: &str) -> Result<(), std::io::Error> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let tmp = parent.join(unique_temp_name(".vibest-meta"));
    fs::write(&tmp, content)?;
    if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(())
}

fn restore_current_record(current_file: &Path, previous_version: Option<&str>) {
    match previous_version {
        Some(prev) => {
            let _ = write_text_atomic(current_file, &format!("{prev}\n"));
        }
        None => {
            let _ = fs::remove_file(current_file);
        }
    }
}

fn restore_symlink(bin_link: &Path, previous_target: Option<&Path>) {
    match previous_target {
        Some(target) => {
            let parent = bin_link.parent().unwrap_or_else(|| Path::new("."));
            let tmp = parent.join(unique_temp_name(".vibest.restore"));
            let _ = fs::remove_file(&tmp);
            if create_symlink(target, &tmp).is_ok() {
                let _ = fs::rename(&tmp, bin_link);
            }
        }
        None => {
            let _ = fs::remove_file(bin_link);
        }
    }
}

#[cfg(unix)]
fn create_symlink(target: &Path, link: &Path) -> Result<(), std::io::Error> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(not(unix))]
fn create_symlink(target: &Path, link: &Path) -> Result<(), std::io::Error> {
    fs::copy(target, link).map(|_| ())
}

fn unique_temp_name(prefix: &str) -> String {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}.{}.{seq}", std::process::id())
}
