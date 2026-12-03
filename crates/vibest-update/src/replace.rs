use std::fs::{self, Permissions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use crate::error::UpdateError;
use crate::method::probe_binary_version;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstalledLayout {
    pub version: String,
    pub version_dir: PathBuf,
    pub bin_link: PathBuf,
    pub previous_version: Option<String>,
}

enum PreviousBin {
    None,
    Symlink(PathBuf),
    File(PathBuf),
}

struct InstallRollback {
    bin_link: PathBuf,
    previous_bin: PreviousBin,
    current_file: PathBuf,
    previous_version: Option<String>,
    bin_record_file: PathBuf,
    previous_bin_record: Option<String>,
    created_version_dir: Option<PathBuf>,
}

impl InstallRollback {
    fn rollback(&self, bin_replaced: bool) {
        restore_record(&self.current_file, self.previous_version.as_deref());
        restore_record(&self.bin_record_file, self.previous_bin_record.as_deref());
        if bin_replaced {
            match &self.previous_bin {
                PreviousBin::None => {
                    let _ = fs::remove_file(&self.bin_link);
                }
                PreviousBin::Symlink(target) => {
                    let parent = self.bin_link.parent().unwrap_or_else(|| Path::new("."));
                    let tmp = parent.join(unique_temp_name(".vibest.restore"));
                    let _ = fs::remove_file(&tmp);
                    if create_symlink(target, &tmp).is_ok() {
                        let _ = fs::rename(&tmp, &self.bin_link);
                    }
                }
                PreviousBin::File(backup) => {
                    let _ = fs::rename(backup, &self.bin_link);
                }
            }
        } else if let PreviousBin::File(backup) = &self.previous_bin {
            let _ = fs::remove_file(backup);
        }
        if let Some(dir) = &self.created_version_dir {
            let _ = fs::remove_dir_all(dir);
        }
    }

    fn discard_backup(&self) {
        if let PreviousBin::File(backup) = &self.previous_bin {
            let _ = fs::remove_file(backup);
        }
    }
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

    if verify_version {
        verify_binary_reports_version(&staged_bin, version).await?;
    }

    let versions_dir = share_dir.join("versions");
    fs::create_dir_all(&versions_dir)?;
    fs::create_dir_all(bin_dir)?;

    let version_dir = versions_dir.join(version);
    let created_version_dir = if version_dir.exists() {
        verify_existing_version_matches(staged_dir, &version_dir, version)?;
        false
    } else {
        move_directory_atomic(staged_dir, &version_dir, &versions_dir)?;
        true
    };

    let target_bin = version_dir.join("bin/vibest");
    let bin_link = bin_dir.join("vibest");
    let current_file = share_dir.join("current");
    let bin_record_file = share_dir.join("bin");

    let previous_bin = match snapshot_existing_bin(&bin_link, bin_dir) {
        Ok(snapshot) => snapshot,
        Err(err) => {
            if created_version_dir {
                let _ = fs::remove_dir_all(&version_dir);
            }
            return Err(UpdateError::ReplaceFailed {
                message: format!("could not back up {}: {err}", bin_link.display()),
                rolled_back: true,
            });
        }
    };

    let state = InstallRollback {
        bin_link: bin_link.clone(),
        previous_bin,
        current_file: current_file.clone(),
        previous_version: read_trimmed_record(&current_file),
        bin_record_file: bin_record_file.clone(),
        previous_bin_record: read_trimmed_record(&bin_record_file),
        created_version_dir: created_version_dir.then(|| version_dir.clone()),
    };

    let tmp_link = bin_dir.join(unique_temp_name(".vibest.new"));
    let _ = fs::remove_file(&tmp_link);
    if let Err(err) = create_symlink(&target_bin, &tmp_link) {
        state.rollback(false);
        return Err(UpdateError::ReplaceFailed {
            message: format!("could not stage symlink {}: {err}", bin_link.display()),
            rolled_back: true,
        });
    }

    if let Err(err) = write_text_atomic(&bin_record_file, &format!("{}\n", bin_dir.display()))
        .and_then(|()| write_text_atomic(&current_file, &format!("{version}\n")))
    {
        let _ = fs::remove_file(&tmp_link);
        state.rollback(false);
        return Err(UpdateError::ReplaceFailed {
            message: format!("could not update install metadata: {err}"),
            rolled_back: true,
        });
    }

    if let Err(err) = fs::rename(&tmp_link, &bin_link) {
        let _ = fs::remove_file(&tmp_link);
        state.rollback(false);
        return Err(UpdateError::ReplaceFailed {
            message: format!("could not replace {}: {err}", bin_link.display()),
            rolled_back: true,
        });
    }

    if verify_version && let Err(err) = verify_binary_reports_version(&bin_link, version).await {
        state.rollback(true);
        return Err(UpdateError::ReplaceFailed {
            message: format!("{} verification failed: {err}", bin_link.display()),
            rolled_back: true,
        });
    }

    state.discard_backup();

    Ok(InstalledLayout {
        version: version.to_string(),
        version_dir,
        bin_link,
        previous_version: state.previous_version,
    })
}

pub fn link_version(
    share_dir: &Path,
    bin_dir: &Path,
    target_bin: &Path,
    version: &str,
) -> Result<(), UpdateError> {
    let bin_link = bin_dir.join("vibest");
    let tmp_link = bin_dir.join(unique_temp_name(".vibest.new"));
    create_symlink(target_bin, &tmp_link)?;
    if let Err(err) = fs::rename(&tmp_link, &bin_link) {
        let _ = fs::remove_file(&tmp_link);
        return Err(err.into());
    }
    write_text_atomic(&share_dir.join("current"), &format!("{version}\n"))?;
    Ok(())
}

async fn verify_binary_reports_version(bin: &Path, expected: &str) -> Result<(), UpdateError> {
    let argv = vec![bin.to_string_lossy().into_owned()];
    match probe_binary_version(&argv, Duration::from_secs(15)).await {
        Ok(reported) if reported == expected => Ok(()),
        Ok(reported) => Err(UpdateError::VerificationFailed {
            expected: expected.to_string(),
            actual: reported,
        }),
        Err(UpdateError::ProbeFailed(reason)) => Err(UpdateError::VerificationFailed {
            expected: expected.to_string(),
            actual: format!("unreadable ({reason})"),
        }),
        Err(err) => Err(err),
    }
}

fn snapshot_existing_bin(bin_link: &Path, bin_dir: &Path) -> Result<PreviousBin, std::io::Error> {
    let metadata = match fs::symlink_metadata(bin_link) {
        Ok(metadata) => metadata,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(PreviousBin::None),
        Err(err) => return Err(err),
    };
    if metadata.file_type().is_symlink() {
        return Ok(PreviousBin::Symlink(fs::read_link(bin_link)?));
    }
    let backup = bin_dir.join(unique_temp_name(".vibest.bak"));
    create_backup_file(bin_link, &backup)?;
    Ok(PreviousBin::File(backup))
}

fn read_trimmed_record(path: &Path) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn restore_record(path: &Path, previous: Option<&str>) {
    match previous {
        Some(prev) => {
            let _ = write_text_atomic(path, &format!("{prev}\n"));
        }
        None => {
            let _ = fs::remove_file(path);
        }
    }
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
