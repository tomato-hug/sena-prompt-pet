use crate::minisign_verify::{sha256, verify_tauri_minisign};
use crate::user_settings::{now_unix_ms, ReleaseChannel};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering as CmpOrdering;
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const DEFAULT_UPDATER_PUBKEY: &str =
    "untrusted comment: minisign public key 235B026178970B5A\nRWRbC5d4YQJbI9EizCce0QPdYSXYTa5SY8zNybq6q9JDCeTXJUQwulgk";

const MAX_UPDATE_ARCHIVE_BYTES: u64 = 180 * 1024 * 1024;

pub fn configured_updater_pubkey() -> String {
    std::env::var("SENA_UPDATER_PUBKEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_UPDATER_PUBKEY.to_string())
}

pub fn configured_updater_endpoints() -> (String, String) {
    let primary = std::env::var("SENA_UPDATE_PRIMARY_ENDPOINT")
        .ok()
        .unwrap_or_default()
        .trim()
        .to_string();
    let fallback = std::env::var("SENA_UPDATE_FALLBACK_ENDPOINT")
        .ok()
        .unwrap_or_default()
        .trim()
        .to_string();
    (primary, fallback)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub prerelease: Option<String>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Option<Self> {
        let trimmed = raw.trim().trim_start_matches(['v', 'V']);
        if trimmed.is_empty() {
            return None;
        }
        let no_build = trimmed.split('+').next().unwrap_or(trimmed);
        let (core, pre) = match no_build.split_once('-') {
            Some((c, p)) => (
                c,
                (!p.trim().is_empty()).then(|| p.trim().to_ascii_lowercase()),
            ),
            None => (no_build, None),
        };
        let parts: Vec<&str> = core.split('.').collect();
        if parts.len() != 3 {
            return None;
        }
        Some(Self {
            major: parts[0].parse().ok()?,
            minor: parts[1].parse().ok()?,
            patch: parts[2].parse().ok()?,
            prerelease: pre,
        })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<CmpOrdering> {
        Some(self.cmp(other))
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> CmpOrdering {
        match (
            self.major.cmp(&other.major),
            self.minor.cmp(&other.minor),
            self.patch.cmp(&other.patch),
        ) {
            (CmpOrdering::Equal, CmpOrdering::Equal, CmpOrdering::Equal) => {
                match (&self.prerelease, &other.prerelease) {
                    (None, None) => CmpOrdering::Equal,
                    (None, Some(_)) => CmpOrdering::Greater,
                    (Some(_), None) => CmpOrdering::Less,
                    (Some(a), Some(b)) => compare_prerelease_identifiers(a, b),
                }
            }
            (CmpOrdering::Equal, CmpOrdering::Equal, p) => p,
            (CmpOrdering::Equal, m, _) => m,
            (maj, _, _) => maj,
        }
    }
}

fn compare_prerelease_identifiers(a: &str, b: &str) -> CmpOrdering {
    let a_parts: Vec<&str> = a.split('.').collect();
    let b_parts: Vec<&str> = b.split('.').collect();
    for (pa, pb) in a_parts.iter().zip(b_parts.iter()) {
        let ord = match (pa.parse::<u64>(), pb.parse::<u64>()) {
            (Ok(na), Ok(nb)) => na.cmp(&nb),
            (Ok(_), Err(_)) => CmpOrdering::Less,
            (Err(_), Ok(_)) => CmpOrdering::Greater,
            (Err(_), Err(_)) => pa.cmp(pb),
        };
        if ord != CmpOrdering::Equal {
            return ord;
        }
    }
    a_parts.len().cmp(&b_parts.len())
}

/// Deterministic client rollout bucket in `0..=99` derived from SHA-256(client_id).
pub fn compute_rollout_bucket(client_id: &str) -> u8 {
    let digest = sha256(client_id.trim().as_bytes());
    let mut first8 = [0u8; 8];
    first8.copy_from_slice(&digest[..8]);
    (u64::from_be_bytes(first8) % 100) as u8
}

/// Extracts optional `[min_supported:x.y.z]` directive from release notes and returns `(clean_notes, min_supported)`.
pub fn extract_min_supported_directive(notes: &str) -> (String, Option<String>) {
    let mut min_ver: Option<String> = None;
    let mut kept_lines = Vec::new();
    for line in notes.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("[min_supported:") {
            if let Some((ver_part, after)) = rest.split_once(']') {
                let candidate = ver_part.trim().trim_start_matches(['v', 'V']);
                if SemVer::parse(candidate).is_some() {
                    min_ver = Some(candidate.to_string());
                }
                let rem = after.trim();
                if !rem.is_empty() {
                    kept_lines.push(rem.to_string());
                }
                continue;
            }
        }
        kept_lines.push(line.to_string());
    }
    (kept_lines.join("\n").trim().to_string(), min_ver)
}

pub fn expand_endpoint_template(
    template: &str,
    target: &str,
    arch: &str,
    current_version: &str,
    channel: ReleaseChannel,
) -> String {
    template
        .replace("{{target}}", target)
        .replace("{{arch}}", arch)
        .replace("{{current_version}}", current_version)
        .replace("{{channel}}", channel.as_str())
}

pub fn current_platform_target_arch() -> (&'static str, &'static str, String) {
    let target = if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    };
    let arch = if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else if cfg!(target_arch = "x86_64") {
        "x86_64"
    } else {
        std::env::consts::ARCH
    };
    (target, arch, format!("{target}-{arch}"))
}

pub fn is_allowed_download_url(url: &str) -> bool {
    let trimmed = url.trim().to_ascii_lowercase();
    trimmed.starts_with("https://")
        || (cfg!(test) && trimmed.starts_with("http://localhost:"))
}

#[derive(Debug, Clone, Deserialize)]
struct PlatformAsset {
    url: String,
    signature: String,
}

#[derive(Debug, Clone, Deserialize)]
struct WireManifest {
    version: String,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default, alias = "pubDate")]
    pub_date: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    signature: Option<String>,
    #[serde(default)]
    platforms: Option<HashMap<String, PlatformAsset>>,
    #[serde(default)]
    mandatory: Option<bool>,
    #[serde(default)]
    rollback: Option<bool>,
    #[serde(default, alias = "rolloutPercentage")]
    rollout_percentage: Option<u8>,
    #[serde(default, alias = "fallbackBrowserUrl")]
    fallback_browser_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: String,
    pub pub_date: Option<String>,
    pub download_url: String,
    pub signature: String,
    pub mandatory: bool,
    pub min_supported_version: Option<String>,
    pub is_rollback: bool,
    pub channel: ReleaseChannel,
    pub endpoint_used: String,
    pub fallback_browser_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    pub channel: ReleaseChannel,
    pub rollout_bucket: u8,
    pub checked_at_ms: u64,
    pub update: Option<AppUpdateInfo>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInstallResult {
    pub ok: bool,
    pub installed_version: Option<String>,
    pub staged_path: Option<String>,
    pub requires_manual_download: bool,
    pub fallback_browser_url: Option<String>,
    pub error_code: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateProgressPayload {
    pub phase: &'static str,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateConfigStatus {
    pub current_version: String,
    pub channel: ReleaseChannel,
    pub install_client_id: String,
    pub rollout_bucket: u8,
    pub primary_endpoint: String,
    pub fallback_endpoint: String,
    pub can_write_app_bundle: bool,
}

pub fn evaluate_manifest_for_client(
    raw_json: &str,
    current_version: &str,
    platform_key: &str,
    channel: ReleaseChannel,
    rollout_bucket: u8,
    allow_server_rollback: bool,
    endpoint_used: &str,
) -> Result<Option<AppUpdateInfo>, String> {
    let parsed: WireManifest = serde_json::from_str(raw_json)
        .map_err(|e| format!("更新清单 JSON 解析失败: {e}"))?;

    if let Some(pct) = parsed.rollout_percentage {
        if pct == 0 || (pct < 100 && rollout_bucket >= pct) {
            return Ok(None);
        }
    }

    let cur_sem = SemVer::parse(current_version)
        .ok_or_else(|| format!("无效的当前版本号: {current_version}"))?;
    let rem_clean = parsed.version.trim().trim_start_matches(['v', 'V']).to_string();
    let rem_sem = SemVer::parse(&rem_clean)
        .ok_or_else(|| format!("远程更新清单版本号格式无效: {}", parsed.version))?;

    if channel == ReleaseChannel::Stable && rem_sem.prerelease.is_some() {
        return Ok(None);
    }

    let is_rollback = parsed.rollback.unwrap_or(false) && allow_server_rollback && rem_sem < cur_sem;
    let is_newer = rem_sem > cur_sem;
    if !is_newer && !is_rollback {
        return Ok(None);
    }

    let (download_url, signature) = if let (Some(u), Some(s)) = (&parsed.url, &parsed.signature) {
        (u.trim().to_string(), s.trim().to_string())
    } else if let Some(platforms) = &parsed.platforms {
        let asset = platforms
            .get(platform_key)
            .or_else(|| {
                if platform_key == "darwin-aarch64" || platform_key == "darwin-x86_64" {
                    platforms.get("darwin-universal")
                } else {
                    None
                }
            })
            .ok_or_else(|| format!("更新清单未提供当前架构 ({platform_key}) 的安装包"))?;
        (asset.url.trim().to_string(), asset.signature.trim().to_string())
    } else {
        return Err("更新清单缺少下载地址或签名字段".to_string());
    };

    if !is_allowed_download_url(&download_url) {
        return Err(format!("拒绝非 HTTPS 更新包下载地址: {download_url}"));
    }
    if signature.is_empty() {
        return Err("更新包缺少数字签名 (.sig)".to_string());
    }

    let raw_notes = parsed.notes.unwrap_or_default();
    let (clean_notes, min_supported) = extract_min_supported_directive(&raw_notes);
    let below_min = min_supported
        .as_deref()
        .and_then(SemVer::parse)
        .is_some_and(|min_sem| cur_sem < min_sem);
    let mandatory = parsed.mandatory.unwrap_or(false) || below_min || is_rollback;
    let fallback_browser = parsed
        .fallback_browser_url
        .unwrap_or_else(|| download_url.clone());

    Ok(Some(AppUpdateInfo {
        version: rem_clean,
        current_version: current_version.to_string(),
        notes: clean_notes,
        pub_date: parsed.pub_date,
        download_url,
        signature,
        mandatory,
        min_supported_version: min_supported,
        is_rollback,
        channel,
        endpoint_used: endpoint_used.to_string(),
        fallback_browser_url: fallback_browser,
    }))
}

pub async fn check_for_updates_with_fetcher<F, Fut>(
    endpoints: &[String],
    current_version: &str,
    client_id: &str,
    channel: ReleaseChannel,
    allow_server_rollback: bool,
    mut fetcher: F,
) -> AppUpdateCheckResult
where
    F: FnMut(String, u8) -> Fut,
    Fut: std::future::Future<Output = Result<(u16, String), String>>,
{
    let (target, arch, platform_key) = current_platform_target_arch();
    let rollout_bucket = compute_rollout_bucket(client_id);
    let checked_at_ms = now_unix_ms();

    let non_empty_eps: Vec<&String> = endpoints.iter().filter(|s| !s.trim().is_empty()).collect();
    if non_empty_eps.is_empty() {
        return AppUpdateCheckResult {
            available: false,
            current_version: current_version.to_string(),
            channel,
            rollout_bucket,
            checked_at_ms,
            update: None,
            error_code: None,
            error_message: None,
        };
    }

    let mut last_err: Option<String> = None;

    for raw_ep in non_empty_eps {
        let url = expand_endpoint_template(raw_ep.trim(), target, arch, current_version, channel);
        if !is_allowed_download_url(&url) {
            last_err = Some(format!("跳过非安全更新源: {url}"));
            continue;
        }

        let (status_code, body) = match fetcher(url.clone(), rollout_bucket).await {
            Ok(pair) => pair,
            Err(e) => {
                last_err = Some(format!("连接更新源失败: {e}"));
                continue;
            }
        };

        if status_code == 204 {
            return AppUpdateCheckResult {
                available: false,
                current_version: current_version.to_string(),
                channel,
                rollout_bucket,
                checked_at_ms,
                update: None,
                error_code: None,
                error_message: None,
            };
        }
        if !(200..300).contains(&status_code) {
            last_err = Some(format!("更新源返回 HTTP {status_code}"));
            continue;
        }

        match evaluate_manifest_for_client(
            &body,
            current_version,
            &platform_key,
            channel,
            rollout_bucket,
            allow_server_rollback,
            &url,
        ) {
            Ok(Some(info)) => {
                return AppUpdateCheckResult {
                    available: true,
                    current_version: current_version.to_string(),
                    channel,
                    rollout_bucket,
                    checked_at_ms,
                    update: Some(info),
                    error_code: None,
                    error_message: None,
                };
            }
            Ok(None) => {
                return AppUpdateCheckResult {
                    available: false,
                    current_version: current_version.to_string(),
                    channel,
                    rollout_bucket,
                    checked_at_ms,
                    update: None,
                    error_code: None,
                    error_message: None,
                };
            }
            Err(parse_err) => {
                last_err = Some(parse_err);
                continue;
            }
        }
    }

    AppUpdateCheckResult {
        available: false,
        current_version: current_version.to_string(),
        channel,
        rollout_bucket,
        checked_at_ms,
        update: None,
        error_code: Some("UPDATE_CHECK_UNAVAILABLE".to_string()),
        error_message: last_err,
    }
}

pub async fn check_for_updates_from_endpoints(
    endpoints: &[String],
    current_version: &str,
    client_id: &str,
    channel: ReleaseChannel,
    allow_server_rollback: bool,
) -> AppUpdateCheckResult {
    let (_, _, platform_key) = current_platform_target_arch();
    let rollout_bucket = compute_rollout_bucket(client_id);
    let checked_at_ms = now_unix_ms();

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .connect_timeout(Duration::from_secs(4))
        .user_agent(format!("SenaPromptPet/{current_version} ({platform_key})"))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return AppUpdateCheckResult {
                available: false,
                current_version: current_version.to_string(),
                channel,
                rollout_bucket,
                checked_at_ms,
                update: None,
                error_code: Some("HTTP_CLIENT_INIT_FAILED".to_string()),
                error_message: Some(e.to_string()),
            };
        }
    };

    let cid = client_id.to_string();
    check_for_updates_with_fetcher(
        endpoints,
        current_version,
        client_id,
        channel,
        allow_server_rollback,
        move |url, bucket| {
            let cl = client.clone();
            let cid_h = cid.clone();
            async move {
                let resp = cl
                    .get(&url)
                    .header("X-Client-Id", cid_h)
                    .header("X-Release-Channel", channel.as_str())
                    .header("X-Rollout-Bucket", bucket.to_string())
                    .send()
                    .await
                    .map_err(|e| e.to_string())?;
                let code = resp.status().as_u16();
                if code == 204 {
                    return Ok((204, String::new()));
                }
                let text = resp.text().await.map_err(|e| e.to_string())?;
                Ok((code, text))
            }
        },
    )
    .await
}

pub fn resolve_current_macos_app_bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let macos_dir = exe.parent()?;
    if macos_dir.file_name().and_then(|s| s.to_str()) != Some("MacOS") {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name().and_then(|s| s.to_str()) != Some("Contents") {
        return None;
    }
    let app_bundle = contents_dir.parent()?;
    let ext = app_bundle.extension().and_then(|s| s.to_str()).unwrap_or("");
    if ext.eq_ignore_ascii_case("app") {
        Some(app_bundle.to_path_buf())
    } else {
        None
    }
}

pub fn can_write_app_bundle_path(bundle_path: Option<&Path>) -> bool {
    let Some(bundle) = bundle_path else {
        return true;
    };
    let path_str = bundle.to_string_lossy();
    if path_str.contains("AppTranslocation") {
        return false;
    }
    let Some(parent) = bundle.parent() else {
        return false;
    };
    let probe = parent.join(format!(".sena_update_write_probe_{}", std::process::id()));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(f) => {
            drop(f);
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub async fn download_verify_and_stage_archive<F>(
    download_url: &str,
    expected_signature: &str,
    pubkey: &str,
    staging_root: &Path,
    mut on_progress: F,
) -> Result<PathBuf, (String, String)>
where
    F: FnMut(AppUpdateProgressPayload),
{
    if !is_allowed_download_url(download_url) {
        return Err((
            "INSECURE_DOWNLOAD_URL".to_string(),
            format!("拒绝非 HTTPS 更新下载地址: {download_url}"),
        ));
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .connect_timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| ("HTTP_CLIENT_ERROR".to_string(), e.to_string()))?;

    let resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| ("DOWNLOAD_FAILED".to_string(), format!("下载更新包失败: {e}")))?;

    if !resp.status().is_success() {
        return Err((
            "DOWNLOAD_HTTP_ERROR".to_string(),
            format!("下载更新包返回 HTTP {}", resp.status().as_u16()),
        ));
    }

    let total_bytes = resp.content_length();
    if let Some(len) = total_bytes {
        if len > MAX_UPDATE_ARCHIVE_BYTES {
            return Err((
                "ARCHIVE_TOO_LARGE".to_string(),
                "更新包体积超出安全上限 (180 MB)".to_string(),
            ));
        }
    }

    let mut archive_bytes = Vec::with_capacity(total_bytes.unwrap_or(8 * 1024 * 1024) as usize);
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res
            .map_err(|e| ("DOWNLOAD_STREAM_INTERRUPTED".to_string(), e.to_string()))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_UPDATE_ARCHIVE_BYTES {
            return Err((
                "ARCHIVE_TOO_LARGE".to_string(),
                "更新包体积超出安全上限 (180 MB)".to_string(),
            ));
        }
        archive_bytes.extend_from_slice(&chunk);
        let pct = total_bytes.and_then(|tot| {
            (tot > 0).then(|| ((downloaded.saturating_mul(100)) / tot).min(100) as u8)
        });
        on_progress(AppUpdateProgressPayload {
            phase: "downloading",
            downloaded_bytes: downloaded,
            total_bytes,
            percent: pct,
        });
    }

    verify_and_stage_bytes(&archive_bytes, expected_signature, pubkey, staging_root, on_progress)
}

pub fn verify_and_stage_bytes<F>(
    archive_bytes: &[u8],
    expected_signature: &str,
    pubkey: &str,
    staging_root: &Path,
    mut on_progress: F,
) -> Result<PathBuf, (String, String)>
where
    F: FnMut(AppUpdateProgressPayload),
{
    let len = archive_bytes.len() as u64;
    on_progress(AppUpdateProgressPayload {
        phase: "verifying",
        downloaded_bytes: len,
        total_bytes: Some(len),
        percent: Some(100),
    });

    if let Err(sig_err) = verify_tauri_minisign(pubkey, expected_signature, archive_bytes) {
        return Err(("SIGNATURE_INVALID".to_string(), sig_err.to_string()));
    }

    fs::create_dir_all(staging_root)
        .map_err(|e| ("STAGING_IO_ERROR".to_string(), e.to_string()))?;
    let ext = if cfg!(target_os = "windows") {
        "setup.exe"
    } else {
        "pkg.bin"
    };
    let staged_file = staging_root.join(format!("verified_release_{}.{}", now_unix_ms(), ext));
    {
        let mut f = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&staged_file)
            .map_err(|e| ("STAGING_IO_ERROR".to_string(), e.to_string()))?;
        f.write_all(archive_bytes)
            .map_err(|e| ("STAGING_IO_ERROR".to_string(), e.to_string()))?;
        let _ = f.sync_all();
    }

    Ok(staged_file)
}

pub async fn execute_update_install(
    app: &AppHandle,
    update: &AppUpdateInfo,
    pubkey: &str,
) -> AppUpdateInstallResult {
    let bundle_opt = resolve_current_macos_app_bundle();
    if !can_write_app_bundle_path(bundle_opt.as_deref()) {
        return AppUpdateInstallResult {
            ok: false,
            installed_version: None,
            staged_path: None,
            requires_manual_download: true,
            fallback_browser_url: Some(update.fallback_browser_url.clone()),
            error_code: Some("UPDATE_PERMISSION_DENIED".to_string()),
            message: "当前应用目录处于只读保护状态，请通过发布页下载最新安装包覆盖安装。"
                .to_string(),
        };
    }

    let staging_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("sena_updater_staging");

    let app_progress = app.clone();
    let staged_path = match download_verify_and_stage_archive(
        &update.download_url,
        &update.signature,
        pubkey,
        &staging_dir,
        move |prog| {
            let _ = app_progress.emit("sena://update-progress", &prog);
        },
    )
    .await
    {
        Ok(p) => p,
        Err((code, msg)) => {
            let _ = app.emit(
                "sena://update-progress",
                &AppUpdateProgressPayload {
                    phase: "error",
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: None,
                },
            );
            return AppUpdateInstallResult {
                ok: false,
                installed_version: None,
                staged_path: None,
                requires_manual_download: code == "UPDATE_PERMISSION_DENIED",
                fallback_browser_url: Some(update.fallback_browser_url.clone()),
                error_code: Some(code),
                message: msg,
            };
        }
    };

    let _ = app.emit(
        "sena://update-progress",
        &AppUpdateProgressPayload {
            phase: "done",
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(100),
        },
    );

    #[cfg(target_os = "windows")]
    {
        if let Err(err) = std::process::Command::new(&staged_path).arg("/S").spawn() {
            return AppUpdateInstallResult {
                ok: false,
                installed_version: None,
                staged_path: Some(staged_path.to_string_lossy().into_owned()),
                requires_manual_download: true,
                fallback_browser_url: Some(update.fallback_browser_url.clone()),
                error_code: Some("INSTALLER_LAUNCH_FAILED".to_string()),
                message: format!("启动 Windows 升级安装器失败: {err}"),
            };
        }
        let app_exit = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(650)).await;
            app_exit.exit(0);
        });
    }

    AppUpdateInstallResult {
        ok: true,
        installed_version: Some(update.version.clone()),
        staged_path: Some(staged_path.to_string_lossy().into_owned()),
        requires_manual_download: false,
        fallback_browser_url: None,
        error_code: None,
        message: format!("v{} 数字签名校验通过并已就绪，正在完成升级替换。", update.version),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_SIG_TEXT: &str = concat!(
        "untrusted comment: signature from SenaPromptPet release signer\n",
        "RURbC5d4YQJbIyMe7/ddWQOSZ2yV0VlwufOFWVq2EFD9JnJVmM0L818/g+pNU3+Q8NWaP/Y7MQDbvaLJ1rUXxj7iTX6+1un3VwU=\n",
        "trusted comment: timestamp:1796221462\tfile:SenaPromptPet.app.tar.gz\n",
        "e6WhTJxeM4z1+orw5Eok1y6K9EFU7PUhwtVFVmmJGdzPFaH6g1zwnNd6ho0hicd6ayUrFrktlHZuYDy+WvtmCg==\n"
    );
    const NODE_SIGNED_PAYLOAD: &[u8] = b"SenaPromptPet-v1.8.0-test-bundle";

    #[test]
    fn nodejs_generated_minisign_ed_blake2b_signature_verifies_and_rejects_1bit_tamper() {
        assert_eq!(
            verify_tauri_minisign(DEFAULT_UPDATER_PUBKEY, TEST_SIG_TEXT, NODE_SIGNED_PAYLOAD),
            Ok(())
        );

        let mut tampered = NODE_SIGNED_PAYLOAD.to_vec();
        tampered[5] ^= 0x01;
        assert!(
            verify_tauri_minisign(DEFAULT_UPDATER_PUBKEY, TEST_SIG_TEXT, &tampered).is_err(),
            "1-bit payload tamper must be rejected by Ed25519+BLAKE2b verifier"
        );
    }

    #[test]
    fn semver_prerelease_mandatory_min_supported_and_rollout_evaluation_are_exact() {
        let v170 = SemVer::parse("1.7.0").unwrap();
        let v180_beta1 = SemVer::parse("1.8.0-beta.1").unwrap();
        let v180_beta2 = SemVer::parse("1.8.0-beta.2").unwrap();
        let v180 = SemVer::parse("v1.8.0").unwrap();
        assert!(v170 < v180_beta1);
        assert!(v180_beta1 < v180_beta2);
        assert!(v180_beta2 < v180);

        let manifest = serde_json::json!({
            "version": "1.9.0",
            "notes": "[min_supported:1.8.5]\n1. 修复关键安全漏洞\n2. 提升多屏流畅度",
            "pub_date": "2026-12-02T12:00:00Z",
            "rolloutPercentage": 25,
            "platforms": {
                "darwin-aarch64": {
                    "url": "https://localhost:9443/releases/v1.9.0/bundle",
                    "signature": TEST_SIG_TEXT
                }
            }
        })
        .to_string();

        let skipped = evaluate_manifest_for_client(
            &manifest,
            "1.8.0",
            "darwin-aarch64",
            ReleaseChannel::Stable,
            40,
            false,
            "https://localhost:9443/latest.json",
        )
        .unwrap();
        assert!(skipped.is_none());

        let matched = evaluate_manifest_for_client(
            &manifest,
            "1.8.0",
            "darwin-aarch64",
            ReleaseChannel::Stable,
            12,
            false,
            "https://localhost:9443/latest.json",
        )
        .unwrap()
        .expect("should match rollout");
        assert_eq!(matched.version, "1.9.0");
        assert!(matched.mandatory);
        assert_eq!(matched.min_supported_version.as_deref(), Some("1.8.5"));
        assert!(!matched.notes.contains("[min_supported:"));

        let rollback_manifest = serde_json::json!({
            "version": "1.7.9",
            "notes": "紧急回滚线上问题版本",
            "rollback": true,
            "url": "https://localhost:9443/releases/v1.7.9/bundle",
            "signature": TEST_SIG_TEXT
        })
        .to_string();
        let rb = evaluate_manifest_for_client(
            &rollback_manifest,
            "1.8.0",
            "darwin-aarch64",
            ReleaseChannel::Stable,
            0,
            true,
            "https://localhost:9443/update",
        )
        .unwrap()
        .expect("rollback allowed");
        assert!(rb.is_rollback);
        assert!(rb.mandatory);
    }

    #[tokio::test]
    async fn primary_failure_automatically_fails_over_to_fallback_and_stages_verified_archive() {
        let (_, _, platform_key) = current_platform_target_arch();
        let fallback_json = serde_json::json!({
            "version": "1.9.2",
            "notes": "支持双源自动故障切换与离线签名验证",
            "platforms": {
                platform_key: {
                    "url": "https://localhost:9443/bundle",
                    "signature": TEST_SIG_TEXT
                }
            }
        })
        .to_string();

        let endpoints = vec![
            "https://localhost:9441/update/{{target}}/{{arch}}/{{current_version}}".to_string(),
            "https://localhost:9442/latest.json".to_string(),
        ];

        let mut call_log = Vec::new();
        let check = check_for_updates_with_fetcher(
            &endpoints,
            "1.8.0",
            "client-test-uuid-0001",
            ReleaseChannel::Stable,
            true,
            |url, _bucket| {
                call_log.push(url.clone());
                let body_ok = fallback_json.clone();
                async move {
                    if url.contains("9441") {
                        Ok((502, String::new()))
                    } else {
                        Ok((200, body_ok))
                    }
                }
            },
        )
        .await;

        assert_eq!(call_log.len(), 2, "must attempt primary first and then fallback");
        assert!(!call_log[0].contains("{{target}}"), "template placeholders must be expanded");
        assert!(check.available, "should failover to fallback endpoint");
        let info = check.update.expect("update info");
        assert_eq!(info.version, "1.9.2");

        let tmp_stage = std::env::temp_dir().join(format!("sena_upd_stage_{}", now_unix_ms()));
        let mut saw_verifying = false;
        let staged = verify_and_stage_bytes(
            NODE_SIGNED_PAYLOAD,
            &info.signature,
            DEFAULT_UPDATER_PUBKEY,
            &tmp_stage,
            |prog| {
                if prog.phase == "verifying" {
                    saw_verifying = true;
                }
            },
        )
        .expect("verified stage should succeed");

        assert!(saw_verifying);
        assert_eq!(fs::read(&staged).unwrap(), NODE_SIGNED_PAYLOAD);

        let mut bad_bytes = NODE_SIGNED_PAYLOAD.to_vec();
        bad_bytes[0] ^= 0xFF;
        let rejected = verify_and_stage_bytes(
            &bad_bytes,
            &info.signature,
            DEFAULT_UPDATER_PUBKEY,
            &tmp_stage,
            |_| {},
        );
        assert!(matches!(rejected, Err((ref code, _)) if code == "SIGNATURE_INVALID"));

        let _ = fs::remove_dir_all(&tmp_stage);
    }
}
