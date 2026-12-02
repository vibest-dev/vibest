use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use flate2::read::GzDecoder;
use reqwest::header::{CONTENT_ENCODING, CONTENT_LENGTH};
use sha2::{Digest, Sha256};
use tar::{Archive, EntryType};
use tokio::io::AsyncWriteExt;

use crate::error::UpdateError;
use crate::release::DEFAULT_HTTP_TIMEOUT;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DownloadProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadedFile {
    pub path: PathBuf,
    pub bytes: u64,
    pub sha256: String,
}

pub fn build_http_client(timeout: Duration) -> Result<reqwest::Client, UpdateError> {
    reqwest::Client::builder()
        .connect_timeout(timeout)
        .read_timeout(timeout)
        .user_agent(format!("vibest-update/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|err| UpdateError::Http {
            url: String::new(),
            message: err.to_string(),
        })
}

pub(crate) async fn get_ok(
    client: &reqwest::Client,
    url: &str,
    timeout: Option<Duration>,
) -> Result<reqwest::Response, UpdateError> {
    let mut request = client.get(url);
    if let Some(limit) = timeout {
        request = request.timeout(limit);
    }
    let response = request.send().await.map_err(|err| UpdateError::Http {
        url: url.to_string(),
        message: err.to_string(),
    })?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(UpdateError::Http {
            url: url.to_string(),
            message: "no vibest release is published there yet".to_string(),
        });
    }
    if !response.status().is_success() {
        return Err(UpdateError::Http {
            url: url.to_string(),
            message: format!("HTTP {}", response.status()),
        });
    }
    Ok(response)
}

pub fn format_megabytes(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / 1_000_000.0)
}

pub fn sha256_bytes(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    encode_lower_hex(&digest)
}

pub fn sha256_file(path: &Path) -> Result<String, UpdateError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 32 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(encode_lower_hex(&hasher.finalize()))
}

pub fn parse_checksums(content: &str) -> Result<Vec<(String, Option<String>)>, UpdateError> {
    let mut entries = Vec::new();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.splitn(2, char::is_whitespace);
        let hash = parts.next().unwrap_or("");
        if !is_sha256_hex(hash) {
            return Err(UpdateError::InvalidChecksumFormat(line.to_string()));
        }
        let name = parts
            .next()
            .map(str::trim)
            .map(|value| value.strip_prefix('*').unwrap_or(value))
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        entries.push((hash.to_ascii_lowercase(), name));
    }
    if entries.is_empty() {
        return Err(UpdateError::InvalidChecksumFormat(
            "empty checksum file".to_string(),
        ));
    }
    Ok(entries)
}

pub fn find_expected_checksum(
    content: &str,
    asset_name: &str,
    url: &str,
) -> Result<String, UpdateError> {
    let entries = parse_checksums(content)?;
    if entries.len() == 1 && entries[0].1.is_none() {
        return Ok(entries[0].0.clone());
    }
    for (hash, name) in &entries {
        if let Some(listed) = name {
            let basename = Path::new(listed)
                .file_name()
                .and_then(|value| value.to_str());
            if listed == asset_name || basename == Some(asset_name) {
                return Ok(hash.clone());
            }
        }
    }
    Err(UpdateError::ChecksumMissing {
        asset: asset_name.to_string(),
        url: url.to_string(),
    })
}

pub fn verify_sha256(
    actual_hex: &str,
    expected_hex: &str,
    asset_name: &str,
) -> Result<(), UpdateError> {
    let actual = actual_hex.trim().to_ascii_lowercase();
    let expected = expected_hex.trim().to_ascii_lowercase();
    if !is_sha256_hex(&expected) {
        return Err(UpdateError::InvalidChecksumFormat(expected));
    }
    if actual != expected {
        return Err(UpdateError::ChecksumMismatch {
            asset: asset_name.to_string(),
            expected,
            actual,
        });
    }
    Ok(())
}

pub async fn fetch_expected_checksum(
    client: &reqwest::Client,
    checksum_url: &str,
    asset_name: &str,
) -> Result<String, UpdateError> {
    let response = get_ok(client, checksum_url, Some(DEFAULT_HTTP_TIMEOUT)).await?;
    let body = response.text().await.map_err(|err| UpdateError::Http {
        url: checksum_url.to_string(),
        message: err.to_string(),
    })?;
    find_expected_checksum(&body, asset_name, checksum_url)
}

pub async fn download_file<F>(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    mut on_progress: F,
) -> Result<DownloadedFile, UpdateError>
where
    F: FnMut(DownloadProgress),
{
    let mut response = get_ok(client, url, None).await?;

    let encoded = response
        .headers()
        .get(CONTENT_ENCODING)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| !value.eq_ignore_ascii_case("identity"));
    let total_bytes = if encoded {
        None
    } else {
        response
            .headers()
            .get(CONTENT_LENGTH)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            .filter(|value| *value > 0)
    };

    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    let result =
        stream_response_to_file(&mut response, url, dest, total_bytes, &mut on_progress).await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(dest).await;
    }
    result
}

async fn stream_response_to_file<F>(
    response: &mut reqwest::Response,
    url: &str,
    dest: &Path,
    total_bytes: Option<u64>,
    on_progress: &mut F,
) -> Result<DownloadedFile, UpdateError>
where
    F: FnMut(DownloadProgress),
{
    let mut file = tokio::fs::File::create(dest).await?;
    let mut hasher = Sha256::new();
    let mut downloaded_bytes: u64 = 0;

    on_progress(DownloadProgress {
        downloaded_bytes: 0,
        total_bytes,
    });

    while let Some(chunk) = response.chunk().await.map_err(|err| UpdateError::Http {
        url: url.to_string(),
        message: err.to_string(),
    })? {
        file.write_all(&chunk).await?;
        hasher.update(&chunk);
        downloaded_bytes += chunk.len() as u64;
        on_progress(DownloadProgress {
            downloaded_bytes,
            total_bytes,
        });
    }

    file.flush().await?;
    Ok(DownloadedFile {
        path: dest.to_path_buf(),
        bytes: downloaded_bytes,
        sha256: encode_lower_hex(&hasher.finalize()),
    })
}

pub async fn fetch_optional_checksum(
    client: &reqwest::Client,
    checksum_url: &str,
    asset_name: &str,
) -> Result<Option<String>, UpdateError> {
    let response = client
        .get(checksum_url)
        .timeout(DEFAULT_HTTP_TIMEOUT)
        .send()
        .await
        .map_err(|err| UpdateError::Http {
            url: checksum_url.to_string(),
            message: err.to_string(),
        })?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(UpdateError::Http {
            url: checksum_url.to_string(),
            message: format!("HTTP {}", response.status()),
        });
    }
    let body = response.text().await.map_err(|err| UpdateError::Http {
        url: checksum_url.to_string(),
        message: err.to_string(),
    })?;
    find_expected_checksum(&body, asset_name, checksum_url).map(Some)
}

pub async fn download_and_verify<F>(
    client: &reqwest::Client,
    archive_url: &str,
    checksum_url: &str,
    asset_name: &str,
    dest: &Path,
    on_progress: F,
) -> Result<DownloadedFile, UpdateError>
where
    F: FnMut(DownloadProgress),
{
    let expected = fetch_expected_checksum(client, checksum_url, asset_name).await?;
    let downloaded = download_file(client, archive_url, dest, on_progress).await?;
    if let Err(err) = verify_sha256(&downloaded.sha256, &expected, asset_name) {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(err);
    }
    Ok(downloaded)
}

pub async fn download_with_optional_checksum<F>(
    client: &reqwest::Client,
    archive_url: &str,
    checksum_url: &str,
    asset_name: &str,
    dest: &Path,
    on_progress: F,
) -> Result<DownloadedFile, UpdateError>
where
    F: FnMut(DownloadProgress),
{
    let expected = fetch_optional_checksum(client, checksum_url, asset_name).await?;
    let downloaded = download_file(client, archive_url, dest, on_progress).await?;
    if let Some(expected_hash) = expected
        && let Err(err) = verify_sha256(&downloaded.sha256, &expected_hash, asset_name)
    {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(err);
    }
    Ok(downloaded)
}

pub fn extract_tar_gz(archive_path: &Path, dest_dir: &Path) -> Result<Vec<PathBuf>, UpdateError> {
    fs::create_dir_all(dest_dir)?;
    let file = File::open(archive_path)?;
    let decoder = GzDecoder::new(file);
    let mut archive = Archive::new(decoder);
    let mut extracted = Vec::new();

    for entry_result in archive
        .entries()
        .map_err(|err| UpdateError::Archive(err.to_string()))?
    {
        let mut entry = entry_result.map_err(|err| UpdateError::Archive(err.to_string()))?;
        let entry_path = entry
            .path()
            .map_err(|err| UpdateError::Archive(err.to_string()))?
            .into_owned();
        let entry_type = entry.header().entry_type();

        if !matches!(entry_type, EntryType::Regular | EntryType::Directory) {
            return Err(UpdateError::UnsafeArchivePath(entry_path));
        }

        let Some(clean_relative) = validate_relative_entry_path(&entry_path, entry_type)? else {
            continue;
        };

        let unpacked = entry
            .unpack_in(dest_dir)
            .map_err(|err| UpdateError::Archive(err.to_string()))?;
        if !unpacked {
            return Err(UpdateError::UnsafeArchivePath(entry_path));
        }
        extracted.push(clean_relative);
    }

    Ok(extracted)
}

fn validate_relative_entry_path(
    path: &Path,
    entry_type: EntryType,
) -> Result<Option<PathBuf>, UpdateError> {
    let mut normalized = PathBuf::new();
    let mut saw_cur_dir = false;
    for component in path.components() {
        match component {
            Component::CurDir => saw_cur_dir = true,
            Component::Normal(segment) => normalized.push(segment),
            Component::RootDir | Component::Prefix(_) | Component::ParentDir => {
                return Err(UpdateError::UnsafeArchivePath(path.to_path_buf()));
            }
        }
    }
    if normalized.as_os_str().is_empty() {
        if saw_cur_dir && entry_type == EntryType::Directory {
            return Ok(None);
        }
        return Err(UpdateError::UnsafeArchivePath(path.to_path_buf()));
    }
    Ok(Some(normalized))
}

fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn encode_lower_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gnu_and_bare_checksum_files() {
        let digest = sha256_bytes(b"hello vibest");
        let multi = format!(
            "{digest}  github/vibest-darwin-arm64.tar.gz\n{digest} *vibest-linux-x64.tar.gz\n"
        );
        assert_eq!(
            find_expected_checksum(&multi, "vibest-darwin-arm64.tar.gz", "SHA256SUMS").unwrap(),
            digest
        );
        assert_eq!(
            find_expected_checksum(&multi, "vibest-linux-x64.tar.gz", "SHA256SUMS").unwrap(),
            digest
        );
        assert_eq!(
            find_expected_checksum(&format!("{digest}\n"), "anything.tar.gz", "file.sha256")
                .unwrap(),
            digest
        );
        assert!(find_expected_checksum(&multi, "missing.tar.gz", "SHA256SUMS").is_err());
    }

    #[test]
    fn validates_archive_paths_allows_root_dot_dir_and_rejects_traversal() {
        assert_eq!(
            validate_relative_entry_path(Path::new("."), EntryType::Directory).unwrap(),
            None
        );
        assert_eq!(
            validate_relative_entry_path(Path::new("./"), EntryType::Directory).unwrap(),
            None
        );
        assert!(validate_relative_entry_path(Path::new("."), EntryType::Regular).is_err());
        assert_eq!(
            validate_relative_entry_path(Path::new("./bin/vibest"), EntryType::Regular).unwrap(),
            Some(PathBuf::from("bin/vibest"))
        );
        assert!(validate_relative_entry_path(Path::new("../escape"), EntryType::Regular).is_err());
        assert!(
            validate_relative_entry_path(Path::new("/etc/passwd"), EntryType::Regular).is_err()
        );
        assert!(
            validate_relative_entry_path(Path::new("bin/../../escape"), EntryType::Regular)
                .is_err()
        );
    }

    #[test]
    fn formats_megabytes_like_ts_helper() {
        assert_eq!(format_megabytes(12_340_000), "12.3 MB");
        assert_eq!(format_megabytes(0), "0.0 MB");
    }
}
