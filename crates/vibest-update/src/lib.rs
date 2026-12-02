pub mod download;
pub mod error;
pub mod method;
pub mod release;
pub mod replace;
pub mod shadow;
pub mod target;

pub use download::{
    DownloadProgress, DownloadedFile, build_http_client, download_and_verify, download_file,
    extract_tar_gz, fetch_expected_checksum, find_expected_checksum, format_megabytes,
    parse_checksums, sha256_bytes, sha256_file, verify_sha256,
};
pub use error::UpdateError;
pub use method::{
    InstallMethod, PackageManager, detect_install_method, owner_of, probe_binary_version,
    remove_command, run_import_check, shell_quote, stage_command, upgrade_command,
};
pub use release::{
    Channel, DEFAULT_GITHUB_RELEASES_URL, DEFAULT_HTTP_TIMEOUT, DEFAULT_NPM_REGISTRY_URL,
    ReleaseConfig, ReleaseInfo, ResolvedRelease, channel_of, compare_versions,
    extract_first_semver, extract_version_from_output, is_outdated, is_semver, is_stable_semver,
    newest_in, parse_atom_tags, resolve_curl_release, resolve_latest, resolve_npm_latest,
    update_notice_from_env, update_notice_message,
};
pub use replace::{
    InstalledLayout, SwapOutcome, atomic_swap_layout, atomic_swap_layout_with_check,
    install_versioned_layout,
};
pub use shadow::{
    Finding, FindingMark, PathVibest, extra_vibests, extra_vibests_in_path, find_vibests_on_path,
};
pub use target::{
    PLATFORM_TARGETS, PlatformCpu, PlatformLibc, PlatformOs, PlatformTarget, archive_name,
    detect_platform_target, find_target, resolve_platform_target,
};
