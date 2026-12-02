mod common;

use std::collections::HashMap;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use common::TempDir;
use flate2::Compression;
use flate2::write::GzEncoder;
use tar::{Builder, EntryType, Header};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use vibest_update::{
    Channel, DownloadProgress, InstallMethod, PackageManager, ReleaseConfig, UpdateError,
    build_http_client, download_and_verify, download_file, download_with_optional_checksum,
    extract_tar_gz, find_target, install_versioned_layout, probe_binary_version,
    resolve_curl_release, resolve_latest, resolve_npm_latest, run_import_check, sha256_bytes,
};

async fn spawn_mock_server(routes: HashMap<String, (u16, String, Vec<u8>)>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let routes = Arc::new(routes);

    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            let routes = Arc::clone(&routes);
            tokio::spawn(async move {
                let mut buffer = [0u8; 4096];
                let Ok(read) = stream.read(&mut buffer).await else {
                    return;
                };
                if read == 0 {
                    return;
                }
                let request = String::from_utf8_lossy(&buffer[..read]);
                let path = request
                    .lines()
                    .next()
                    .and_then(|line| line.split_whitespace().nth(1))
                    .unwrap_or("/");

                let (status, content_type, body) = routes
                    .get(path)
                    .cloned()
                    .unwrap_or_else(|| (404, "text/plain".to_string(), b"not found".to_vec()));
                let reason = match status {
                    200 => "OK",
                    404 => "Not Found",
                    500 => "Internal Server Error",
                    _ => "Status",
                };
                let header = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(header.as_bytes()).await;
                let _ = stream.write_all(&body).await;
                let _ = stream.shutdown().await;
            });
        }
    });

    format!("http://{addr}")
}

async fn spawn_truncated_body_server() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();

    tokio::spawn(async move {
        if let Ok((mut stream, _)) = listener.accept().await {
            let mut buffer = [0u8; 1024];
            let _ = stream.read(&mut buffer).await;
            let header = "HTTP/1.1 200 OK\r\nContent-Length: 10000\r\nConnection: close\r\n\r\npartial-bytes";
            let _ = stream.write_all(header.as_bytes()).await;
            let _ = stream.shutdown().await;
        }
    });

    format!("http://{addr}")
}

fn build_release_tar_gz(version: &str, import_check_ok: bool) -> Vec<u8> {
    let import_body = if import_check_ok {
        "exit 0"
    } else {
        "echo 'SchemaMismatch: catalog too new' >&2; exit 1"
    };
    let vibest_script = format!(
        "#!/bin/sh\nif [ \"${{1:-}}\" = \"--version\" ]; then echo 'vibest v{version}'; exit 0; fi\nif [ \"${{1:-}}\" = \"daemon\" ] && [ \"${{2:-}}\" = \"import-check\" ]; then {import_body}; fi\necho 'ok'\n"
    );
    let libexec_cli = format!("#!/bin/sh\necho 'cli-{version}'\n");
    let libexec_daemon = format!("#!/bin/sh\necho 'daemon-{version}'\n");

    let encoder = GzEncoder::new(Vec::new(), Compression::default());
    let mut builder = Builder::new(encoder);

    append_file(&mut builder, "bin/vibest", vibest_script.as_bytes(), 0o755);
    append_file(
        &mut builder,
        "libexec/vibest-cli",
        libexec_cli.as_bytes(),
        0o755,
    );
    append_file(
        &mut builder,
        "libexec/vibestd",
        libexec_daemon.as_bytes(),
        0o755,
    );

    builder.into_inner().unwrap().finish().unwrap()
}

fn append_file<W: std::io::Write>(builder: &mut Builder<W>, path: &str, content: &[u8], mode: u32) {
    let mut header = Header::new_gnu();
    header.set_size(content.len() as u64);
    header.set_mode(mode);
    header.set_entry_type(EntryType::Regular);
    header.set_cksum();
    builder.append_data(&mut header, path, content).unwrap();
}

#[tokio::test]
async fn end_to_end_download_verify_extract_import_check_and_install() {
    let target = find_target("darwin-arm64").unwrap();
    let archive_bytes = build_release_tar_gz("0.2.0", true);
    let archive_sha = sha256_bytes(&archive_bytes);
    let checksums = format!("{archive_sha}  github/{}\n", target.archive_name());

    let mut routes = HashMap::new();
    routes.insert(
        "/releases/latest/download/version".to_string(),
        (200, "text/plain".to_string(), b"0.2.0\n".to_vec()),
    );
    routes.insert(
        format!("/releases/download/v0.2.0/{}", target.archive_name()),
        (200, "application/gzip".to_string(), archive_bytes.clone()),
    );
    routes.insert(
        "/releases/download/v0.2.0/SHA256SUMS".to_string(),
        (200, "text/plain".to_string(), checksums.into_bytes()),
    );

    let base_url = spawn_mock_server(routes).await;
    let client = build_http_client(Duration::from_secs(10)).unwrap();
    let config = ReleaseConfig {
        releases_url: format!("{base_url}/releases"),
        ..ReleaseConfig::default()
    };

    let release = resolve_curl_release(&client, &config, Channel::Stable, target)
        .await
        .unwrap();
    assert_eq!(release.version, "0.2.0");
    assert_eq!(release.tag, "v0.2.0");

    let temp = TempDir::new("e2e");
    let archive_path = temp.path().join(&release.archive_name);
    let mut progress_events: Vec<DownloadProgress> = Vec::new();
    let downloaded = download_and_verify(
        &client,
        &release.archive_url,
        &release.checksums_url,
        &release.archive_name,
        &archive_path,
        |progress| progress_events.push(progress),
    )
    .await
    .unwrap();

    assert_eq!(downloaded.bytes, archive_bytes.len() as u64);
    assert_eq!(downloaded.sha256, archive_sha);
    assert!(progress_events.len() >= 2);
    assert_eq!(progress_events.first().unwrap().downloaded_bytes, 0);
    assert_eq!(
        progress_events.last().unwrap().downloaded_bytes,
        archive_bytes.len() as u64
    );

    let stage_dir = temp.path().join("stage");
    let extracted = extract_tar_gz(&archive_path, &stage_dir).unwrap();
    assert!(extracted.contains(&PathBuf::from("bin/vibest")));
    assert!(extracted.contains(&PathBuf::from("libexec/vibest-cli")));
    assert!(extracted.contains(&PathBuf::from("libexec/vibestd")));

    let staged_bin = vec![stage_dir.join("bin/vibest").to_string_lossy().into_owned()];
    assert_eq!(
        probe_binary_version(&staged_bin, Duration::from_secs(5))
            .await
            .unwrap(),
        "0.2.0"
    );
    run_import_check(
        &staged_bin,
        &temp.path().join("home"),
        "0.2.0",
        Duration::from_secs(5),
    )
    .await
    .unwrap();

    let share_dir = temp.path().join("share");
    let bin_dir = temp.path().join("bin");
    let installed = install_versioned_layout(&stage_dir, "0.2.0", &share_dir, &bin_dir, true)
        .await
        .unwrap();

    assert_eq!(installed.version, "0.2.0");
    assert_eq!(
        fs::read_to_string(share_dir.join("current"))
            .unwrap()
            .trim(),
        "0.2.0"
    );
    assert_eq!(
        fs::read_to_string(share_dir.join("bin")).unwrap().trim(),
        bin_dir.to_string_lossy()
    );
    assert!(installed.version_dir.join("libexec/vibest-cli").is_file());
    let mode = fs::metadata(installed.version_dir.join("libexec/vibest-cli"))
        .unwrap()
        .permissions()
        .mode();
    assert_ne!(mode & 0o111, 0);
}

#[tokio::test]
async fn rejects_corrupted_checksum_and_removes_partial_files_on_error() {
    let target = find_target("linux-x64").unwrap();
    let archive_bytes = build_release_tar_gz("0.3.0", true);
    let wrong_hash = "0".repeat(64);

    let mut routes = HashMap::new();
    routes.insert(
        format!("/v0.3.0/{}", target.archive_name()),
        (200, "application/gzip".to_string(), archive_bytes),
    );
    routes.insert(
        "/v0.3.0/SHA256SUMS".to_string(),
        (
            200,
            "text/plain".to_string(),
            format!("{wrong_hash}  {}\n", target.archive_name()).into_bytes(),
        ),
    );

    let base_url = spawn_mock_server(routes).await;
    let client = build_http_client(Duration::from_secs(10)).unwrap();
    let temp = TempDir::new("bad-sha");
    let dest = temp.path().join(target.archive_name());

    let err = download_and_verify(
        &client,
        &format!("{base_url}/v0.3.0/{}", target.archive_name()),
        &format!("{base_url}/v0.3.0/SHA256SUMS"),
        &target.archive_name(),
        &dest,
        |_| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(err, UpdateError::ChecksumMismatch { .. }));
    assert!(!dest.exists());

    let truncated_url = spawn_truncated_body_server().await;
    let partial_dest = temp.path().join("truncated.tar.gz");
    let stream_err = download_file(
        &client,
        &format!("{truncated_url}/archive"),
        &partial_dest,
        |_| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(stream_err, UpdateError::Http { .. }));
    assert!(!partial_dest.exists());
}

#[tokio::test]
async fn resolves_beta_atom_pinned_url_npm_dist_tags_and_rejects_dev_checkout() {
    let target = find_target("linux-arm64-musl").unwrap();
    let atom = r#"
        <feed>
            <entry><link href="https://github.com/vibest-dev/vibest/releases/tag/v0.3.0-beta.2"/></entry>
            <entry><link href="https://github.com/vibest-dev/vibest/releases/tag/v0.3.0-beta.10"/></entry>
            <entry><link href="https://github.com/vibest-dev/vibest/releases/tag/v0.2.0"/></entry>
        </feed>
    "#;
    let npm_tags = r#"{"latest":"0.2.0","beta":"0.3.0-beta.10"}"#;

    let mut routes = HashMap::new();
    routes.insert(
        "/releases.atom".to_string(),
        (
            200,
            "application/atom+xml".to_string(),
            atom.as_bytes().to_vec(),
        ),
    );
    routes.insert(
        "/pinned/version".to_string(),
        (200, "text/plain".to_string(), b"0.4.0-beta.1\n".to_vec()),
    );
    routes.insert(
        "/-/package/@vibest/cli/dist-tags".to_string(),
        (
            200,
            "application/json".to_string(),
            npm_tags.as_bytes().to_vec(),
        ),
    );

    let base_url = spawn_mock_server(routes).await;
    let client = build_http_client(Duration::from_secs(10)).unwrap();

    let beta_config = ReleaseConfig {
        releases_url: format!("{base_url}/releases"),
        npm_registry_url: base_url.clone(),
        ..ReleaseConfig::default()
    };
    let beta = resolve_curl_release(&client, &beta_config, Channel::Beta, target)
        .await
        .unwrap();
    assert_eq!(beta.version, "0.3.0-beta.10");

    let pinned_config = ReleaseConfig {
        download_url: Some(format!("{base_url}/pinned")),
        ..ReleaseConfig::default()
    };
    let pinned = resolve_curl_release(&client, &pinned_config, Channel::Stable, target)
        .await
        .unwrap();
    assert_eq!(pinned.version, "0.4.0-beta.1");
    assert_eq!(pinned.releases_base_url, format!("{base_url}/pinned"));

    assert_eq!(
        resolve_npm_latest(&client, &base_url, Channel::Stable, Duration::from_secs(5))
            .await
            .unwrap(),
        "0.2.0"
    );
    let npm_beta = resolve_latest(
        &client,
        &InstallMethod::Npm(PackageManager::NpmDefault),
        Channel::Beta,
        &beta_config,
        target,
    )
    .await
    .unwrap();
    assert_eq!(npm_beta.version(), "0.3.0-beta.10");

    let dev_err = resolve_latest(
        &client,
        &InstallMethod::DevCheckout,
        Channel::Stable,
        &beta_config,
        target,
    )
    .await
    .unwrap_err();
    assert!(matches!(dev_err, UpdateError::UnsupportedInstallMethod));
}

#[tokio::test]
async fn optional_checksum_downloads_on_404_and_fails_on_500_or_mismatch() {
    let target = find_target("darwin-arm64").unwrap();
    let archive_bytes = build_release_tar_gz("0.5.0", true);
    let archive_sha = sha256_bytes(&archive_bytes);

    let mut routes = HashMap::new();
    routes.insert(
        format!("/no-sha/{}", target.archive_name()),
        (200, "application/gzip".to_string(), archive_bytes.clone()),
    );
    routes.insert(
        format!("/err-sha/{}", target.archive_name()),
        (200, "application/gzip".to_string(), archive_bytes.clone()),
    );
    routes.insert(
        "/err-sha/SHA256SUMS".to_string(),
        (500, "text/plain".to_string(), b"server error".to_vec()),
    );
    routes.insert(
        format!("/bad-sha/{}", target.archive_name()),
        (200, "application/gzip".to_string(), archive_bytes),
    );
    routes.insert(
        "/bad-sha/SHA256SUMS".to_string(),
        (
            200,
            "text/plain".to_string(),
            format!("{}  {}\n", "f".repeat(64), target.archive_name()).into_bytes(),
        ),
    );

    let base_url = spawn_mock_server(routes).await;
    let client = build_http_client(Duration::from_secs(10)).unwrap();
    let temp = TempDir::new("opt-sha");

    let ok_dest = temp.path().join("no-sha.tar.gz");
    let downloaded = download_with_optional_checksum(
        &client,
        &format!("{base_url}/no-sha/{}", target.archive_name()),
        &format!("{base_url}/no-sha/SHA256SUMS"),
        &target.archive_name(),
        &ok_dest,
        |_| {},
    )
    .await
    .unwrap();
    assert_eq!(downloaded.sha256, archive_sha);

    let err_500 = download_with_optional_checksum(
        &client,
        &format!("{base_url}/err-sha/{}", target.archive_name()),
        &format!("{base_url}/err-sha/SHA256SUMS"),
        &target.archive_name(),
        &temp.path().join("err-sha.tar.gz"),
        |_| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(err_500, UpdateError::Http { .. }));

    let bad_dest = temp.path().join("bad-sha.tar.gz");
    let err_bad = download_with_optional_checksum(
        &client,
        &format!("{base_url}/bad-sha/{}", target.archive_name()),
        &format!("{base_url}/bad-sha/SHA256SUMS"),
        &target.archive_name(),
        &bad_dest,
        |_| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(err_bad, UpdateError::ChecksumMismatch { .. }));
    assert!(!bad_dest.exists());
}
