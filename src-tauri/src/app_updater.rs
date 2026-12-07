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
    "untrusted comment: minisign public key 7F73D092BADE46D8\nRWTYRt66ktBzf1sJ+n1zQlLiBUHwPEknAfp4RyQVmwe9ezHd+JCCzm2N";

pub const DEFAULT_REPO_RELEASES_LATEST: &str =
    "https://github.com/tomato-hug/sena-prompt-pet/releases/latest";

pub const DEFAULT_PAGES_BASE_URL: &str =
    "https://tomato-hug.github.io/sena-prompt-pet";

pub const PUBLIC_GITHUB_MIRROR_PREFIXES: &[&str] = &[
    "https://ghfast.top/",
    "https://gh-proxy.com/",
];

const MAX_UPDATE_ARCHIVE_BYTES: u64 = 180 * 1024 * 1024;

pub fn default_github_channel_endpoints(channel: ReleaseChannel) -> (String, String) {
    let releases_base = DEFAULT_REPO_RELEASES_LATEST.trim_end_matches("/latest");
    let stable_ep = format!("{releases_base}/latest/download/latest-stable.json");
    match channel {
        ReleaseChannel::Beta => (
            format!("{releases_base}/download/channel-beta/latest-beta.json"),
            stable_ep,
        ),
        ReleaseChannel::Stable => (
            stable_ep,
            format!("{releases_base}/latest/download/latest.json"),
        ),
    }
}

pub fn default_builtin_channel_endpoints(channel: ReleaseChannel) -> Vec<String> {
    let pages_base = DEFAULT_PAGES_BASE_URL.trim_end_matches('/');
    let (gh_first, gh_second) = default_github_channel_endpoints(channel);
    let mut out = Vec::with_capacity(7);
    match channel {
        ReleaseChannel::Stable => {
            out.push(format!("{pages_base}/updates/latest-stable.json"));
            for prefix in PUBLIC_GITHUB_MIRROR_PREFIXES {
                out.push(format!("{prefix}{gh_first}"));
            }
            out.push(gh_first);
            out.push(gh_second);
        }
        ReleaseChannel::Beta => {
            out.push(format!("{pages_base}/updates/latest-beta.json"));
            for prefix in PUBLIC_GITHUB_MIRROR_PREFIXES {
                out.push(format!("{prefix}{gh_first}"));
            }
            out.push(gh_first);
            out.push(format!("{pages_base}/updates/latest-stable.json"));
            out.push(gh_second);
        }
    }
    out
}

pub fn configured_updater_pubkey() -> String {
    std::env::var("SENA_UPDATER_PUBKEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            option_env!("SENA_BUILD_UPDATER_PUBKEY")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
        .unwrap_or_else(|| DEFAULT_UPDATER_PUBKEY.to_string())
}

pub fn normalize_mirror_endpoint(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() || !is_allowed_download_url(trimmed) {
        return None;
    }
    let without_query = trimmed.split('?').next().unwrap_or(trimmed);
    if without_query.to_ascii_lowercase().ends_with(".json") || trimmed.contains("{{") {
        Some(trimmed.to_string())
    } else {
        Some(format!("{trimmed}/updates/latest-{{{{channel}}}}.json"))
    }
}

fn push_unique_endpoint(out: &mut Vec<String>, candidate: Option<String>) {
    if let Some(ep) = candidate {
        if !ep.is_empty() && !out.contains(&ep) {
            out.push(ep);
        }
    }
}

pub fn resolve_effective_updater_endpoints(
    channel: ReleaseChannel,
    custom_mirror: &str,
) -> Vec<String> {
    let mut out = Vec::with_capacity(5);
    push_unique_endpoint(&mut out, normalize_mirror_endpoint(custom_mirror));

    let env_primary = std::env::var("SENA_UPDATE_PRIMARY_ENDPOINT")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            option_env!("SENA_BUILD_PRIMARY_UPDATE_ENDPOINT")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        });
    push_unique_endpoint(
        &mut out,
        env_primary.as_deref().and_then(normalize_mirror_endpoint),
    );

    let env_fallback = std::env::var("SENA_UPDATE_FALLBACK_ENDPOINT")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            option_env!("SENA_BUILD_FALLBACK_UPDATE_ENDPOINT")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        });
    push_unique_endpoint(
        &mut out,
        env_fallback.as_deref().and_then(normalize_mirror_endpoint),
    );

    for builtin_ep in default_builtin_channel_endpoints(channel) {
        push_unique_endpoint(&mut out, Some(builtin_ep));
    }
    out
}

pub fn configured_updater_endpoints() -> (String, String) {
    configured_updater_endpoints_for_channel(ReleaseChannel::Stable, "")
}

pub fn configured_updater_endpoints_for_channel(
    channel: ReleaseChannel,
    custom_mirror: &str,
) -> (String, String) {
    let resolved = resolve_effective_updater_endpoints(channel, custom_mirror);
    let primary = resolved.first().cloned().unwrap_or_default();
    let fallback = resolved.get(1).cloned().unwrap_or_default();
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

/// 官方发布页前缀：清单里的 `fallbackBrowserUrl` 会被直接用系统浏览器打开。
const TRUSTED_RELEASE_PAGE_PREFIXES: &[&str] = &[
    "https://github.com/tomato-hug/sena-prompt-pet/",
    "https://tomato-hug.github.io/sena-prompt-pet/",
    "https://sena.douqu.online/",
];

fn https_origin(url: &str) -> Option<String> {
    let lower = url.trim().to_ascii_lowercase();
    let rest = lower.strip_prefix("https://")?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.contains('@') {
        return None;
    }
    Some(format!("https://{host}/"))
}

/// 更新清单本身没有签名，且可能经第三方 GitHub 代理（`PUBLIC_GITHUB_MIRROR_PREFIXES`）获取，
/// 因此只信任官方发布页，或与「非公共代理、非 github.com」的自建镜像清单同源的页面，
/// 防止被篡改的清单把「手动下载」按钮指向钓鱼页。
pub fn is_trusted_release_page_url(url: &str, endpoint_used: &str) -> bool {
    if !is_allowed_download_url(url) {
        return false;
    }
    let lower = url.trim().to_ascii_lowercase();
    if TRUSTED_RELEASE_PAGE_PREFIXES.iter().any(|p| lower.starts_with(p)) {
        return true;
    }
    let ep = endpoint_used.trim().to_ascii_lowercase();
    if PUBLIC_GITHUB_MIRROR_PREFIXES.iter().any(|p| ep.starts_with(p))
        || ep.starts_with("https://github.com/")
    {
        return false;
    }
    matches!((https_origin(url), https_origin(endpoint_used)), (Some(a), Some(b)) if a == b)
}

#[derive(Debug, Clone, Deserialize)]
struct PlatformAsset {
    url: String,
    signature: String,
    #[serde(default, alias = "fallbackUrls")]
    fallback_urls: Vec<String>,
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
    #[serde(default, alias = "fallbackUrls")]
    fallback_urls: Vec<String>,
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
    #[serde(default)]
    pub fallback_urls: Vec<String>,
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
    pub custom_update_endpoint: String,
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

    let (download_url, raw_fallbacks, signature) =
        if let (Some(u), Some(s)) = (&parsed.url, &parsed.signature) {
            (
                u.trim().to_string(),
                parsed.fallback_urls.clone(),
                s.trim().to_string(),
            )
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
            (
                asset.url.trim().to_string(),
                asset.fallback_urls.clone(),
                asset.signature.trim().to_string(),
            )
        } else {
            return Err("更新清单缺少下载地址或签名字段".to_string());
        };

    if !is_allowed_download_url(&download_url) {
        return Err(format!("拒绝非 HTTPS 更新包下载地址: {download_url}"));
    }
    if signature.is_empty() {
        return Err("更新包缺少数字签名 (.sig)".to_string());
    }

    let mut fallback_urls = Vec::new();
    for fb in raw_fallbacks {
        let trimmed = fb.trim();
        if !trimmed.is_empty()
            && trimmed != download_url
            && is_allowed_download_url(trimmed)
            && !fallback_urls.iter().any(|existing: &String| existing == trimmed)
        {
            fallback_urls.push(trimmed.to_string());
        }
    }
    augment_github_release_fallbacks(&download_url, &mut fallback_urls);

    let raw_notes = parsed.notes.unwrap_or_default();
    let (clean_notes, min_supported) = extract_min_supported_directive(&raw_notes);
    let below_min = min_supported
        .as_deref()
        .and_then(SemVer::parse)
        .is_some_and(|min_sem| cur_sem < min_sem);
    let mandatory = parsed.mandatory.unwrap_or(false) || below_min || is_rollback;
    let fallback_browser = parsed
        .fallback_browser_url
        .filter(|u| is_trusted_release_page_url(u, endpoint_used))
        .unwrap_or_else(|| format!("{}/#download", DEFAULT_PAGES_BASE_URL.trim_end_matches('/')));

    Ok(Some(AppUpdateInfo {
        version: rem_clean,
        current_version: current_version.to_string(),
        notes: clean_notes,
        pub_date: parsed.pub_date,
        download_url,
        fallback_urls,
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
        if status_code == 404 {
            last_err = Some("NO_RELEASE_MANIFEST_YET".to_string());
            continue;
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
                if channel == ReleaseChannel::Stable {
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
            }
            Err(parse_err) => {
                last_err = Some(parse_err);
                continue;
            }
        }
    }

    if last_err.as_deref() == Some("NO_RELEASE_MANIFEST_YET") || last_err.is_none() {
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

pub fn augment_github_release_fallbacks(primary_url: &str, fallback_urls: &mut Vec<String>) {
    let mut gh_sources = Vec::new();
    if primary_url.starts_with("https://github.com/") {
        gh_sources.push(primary_url.to_string());
    }
    for fb in fallback_urls.iter() {
        if fb.starts_with("https://github.com/") && !gh_sources.contains(fb) {
            gh_sources.push(fb.clone());
        }
    }
    for gh in gh_sources {
        for prefix in PUBLIC_GITHUB_MIRROR_PREFIXES {
            let mirrored = format!("{prefix}{gh}");
            if mirrored != primary_url && !fallback_urls.contains(&mirrored) {
                fallback_urls.push(mirrored);
            }
        }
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
    let ua = format!("SenaPromptPet/{current_version} ({platform_key})");

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .connect_timeout(Duration::from_secs(5))
        .user_agent(ua.clone())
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

    let direct_client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(10))
        .connect_timeout(Duration::from_secs(5))
        .user_agent(ua)
        .build()
        .ok();

    let cid = client_id.to_string();
    check_for_updates_with_fetcher(
        endpoints,
        current_version,
        client_id,
        channel,
        allow_server_rollback,
        move |url, bucket| {
            let cl = client.clone();
            let direct_cl = direct_client.clone();
            let cid_h = cid.clone();
            async move {
                let send_once = |http: reqwest::Client, u: String, cid_val: String| async move {
                    http.get(&u)
                        .header("X-Client-Id", cid_val)
                        .header("X-Release-Channel", channel.as_str())
                        .header("X-Rollout-Bucket", bucket.to_string())
                        .send()
                        .await
                };
                let resp = match send_once(cl, url.clone(), cid_h.clone()).await {
                    Ok(r) => r,
                    Err(primary_err) => {
                        if let Some(dcl) = direct_cl {
                            send_once(dcl, url, cid_h)
                                .await
                                .map_err(|_| primary_err.to_string())?
                        } else {
                            return Err(primary_err.to_string());
                        }
                    }
                };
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

async fn download_raw_archive_from_single_url<F>(
    client: &reqwest::Client,
    download_url: &str,
    mut on_progress: F,
) -> Result<Vec<u8>, (String, String)>
where
    F: FnMut(AppUpdateProgressPayload),
{
    if !is_allowed_download_url(download_url) {
        return Err((
            "INSECURE_DOWNLOAD_URL".to_string(),
            format!("拒绝非 HTTPS 更新下载地址: {download_url}"),
        ));
    }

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

    Ok(archive_bytes)
}

pub async fn download_verify_and_stage_archive_with_fallbacks<F>(
    primary_url: &str,
    fallback_urls: &[String],
    expected_signature: &str,
    pubkey: &str,
    staging_root: &Path,
    mut on_progress: F,
) -> Result<PathBuf, (String, String)>
where
    F: FnMut(AppUpdateProgressPayload),
{
    let mut candidates = Vec::with_capacity(1 + fallback_urls.len());
    candidates.push(primary_url.trim().to_string());
    for fb in fallback_urls {
        let trimmed = fb.trim();
        if !trimmed.is_empty() && !candidates.iter().any(|c| c == trimmed) {
            candidates.push(trimmed.to_string());
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(240))
        .connect_timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| ("HTTP_CLIENT_ERROR".to_string(), e.to_string()))?;

    let direct_client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(240))
        .connect_timeout(Duration::from_secs(8))
        .build()
        .ok();

    let mut last_err: Option<(String, String)> = None;
    for candidate_url in &candidates {
        let mut dl_res =
            download_raw_archive_from_single_url(&client, candidate_url, &mut on_progress).await;
        if dl_res.is_err() {
            if let Some(ref dcl) = direct_client {
                dl_res = download_raw_archive_from_single_url(dcl, candidate_url, &mut on_progress)
                    .await;
            }
        }
        match dl_res {
            Ok(bytes) => {
                match verify_and_stage_bytes(
                    &bytes,
                    expected_signature,
                    pubkey,
                    staging_root,
                    &mut on_progress,
                ) {
                    Ok(staged) => return Ok(staged),
                    Err(sig_err) => {
                        last_err = Some(sig_err);
                    }
                }
            }
            Err(dl_err) => {
                last_err = Some(dl_err);
            }
        }
    }

    Err(last_err.unwrap_or_else(|| {
        (
            "DOWNLOAD_FAILED".to_string(),
            "未能从任何可用更新源下载安装包".to_string(),
        )
    }))
}

pub async fn download_verify_and_stage_archive<F>(
    download_url: &str,
    expected_signature: &str,
    pubkey: &str,
    staging_root: &Path,
    on_progress: F,
) -> Result<PathBuf, (String, String)>
where
    F: FnMut(AppUpdateProgressPayload),
{
    download_verify_and_stage_archive_with_fallbacks(
        download_url,
        &[],
        expected_signature,
        pubkey,
        staging_root,
        on_progress,
    )
    .await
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
    } else if cfg!(target_os = "macos") {
        "app.tar.gz"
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

#[cfg(any(target_os = "macos", test))]
pub fn extract_verified_macos_app_archive(
    archive_path: &Path,
    extract_dir: &Path,
) -> Result<PathBuf, (String, String)> {
    if extract_dir.exists() {
        let _ = fs::remove_dir_all(extract_dir);
    }
    fs::create_dir_all(extract_dir)
        .map_err(|e| ("EXTRACT_IO_ERROR".to_string(), e.to_string()))?;

    let status = std::process::Command::new("tar")
        .arg("-xzf")
        .arg(archive_path)
        .arg("-C")
        .arg(extract_dir)
        .status()
        .map_err(|e| ("EXTRACT_EXEC_ERROR".to_string(), format!("调用 tar 解压失败: {e}")))?;

    if !status.success() {
        return Err((
            "EXTRACT_ARCHIVE_FAILED".to_string(),
            "更新压缩包 (.app.tar.gz) 解压失败".to_string(),
        ));
    }

    let entries = fs::read_dir(extract_dir)
        .map_err(|e| ("EXTRACT_IO_ERROR".to_string(), e.to_string()))?;
    let mut found_app: Option<PathBuf> = None;
    for entry in entries.flatten() {
        let p = entry.path();
        let is_app = p
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("app"));
        if is_app && p.join("Contents").join("MacOS").is_dir() {
            found_app = Some(p);
            break;
        }
    }

    let app_bundle = found_app.ok_or_else(|| {
        (
            "INVALID_APP_ARCHIVE".to_string(),
            "更新包内未找到有效的 macOS .app 应用结构".to_string(),
        )
    })?;

    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("xattr")
            .args(["-dr", "com.apple.quarantine"])
            .arg(&app_bundle)
            .status();
    }

    Ok(app_bundle)
}

#[cfg(any(target_os = "macos", test))]
pub fn atomic_replace_macos_app_bundle(
    current_bundle: &Path,
    extracted_bundle: &Path,
) -> Result<(), (String, String)> {
    let parent = current_bundle.parent().ok_or_else(|| {
        (
            "BUNDLE_PARENT_MISSING".to_string(),
            "无法定位当前应用所在目录".to_string(),
        )
    })?;

    let stamp = now_unix_ms();
    let staged_sibling = parent.join(format!(".sena_staged_update_{stamp}.app"));
    let backup_sibling = parent.join(format!(".sena_prev_backup_{stamp}.app"));

    if staged_sibling.exists() {
        let _ = fs::remove_dir_all(&staged_sibling);
    }

    if fs::rename(extracted_bundle, &staged_sibling).is_err() {
        let cp_status = std::process::Command::new("ditto")
            .arg(extracted_bundle)
            .arg(&staged_sibling)
            .status()
            .map_err(|e| ("BUNDLE_STAGE_FAILED".to_string(), format!("复制新版本应用包失败: {e}")))?;
        if !cp_status.success() {
            let _ = fs::remove_dir_all(&staged_sibling);
            return Err((
                "BUNDLE_STAGE_FAILED".to_string(),
                "无法在目标应用目录暂存新版本 .app 包".to_string(),
            ));
        }
    }

    if let Err(e) = fs::rename(current_bundle, &backup_sibling) {
        let _ = fs::remove_dir_all(&staged_sibling);
        return Err((
            "UPDATE_PERMISSION_DENIED".to_string(),
            format!("无法替换当前应用目录 ({e})，请从发布页下载安装包手动覆盖。"),
        ));
    }

    if let Err(e) = fs::rename(&staged_sibling, current_bundle) {
        let _ = fs::rename(&backup_sibling, current_bundle);
        let _ = fs::remove_dir_all(&staged_sibling);
        return Err((
            "BUNDLE_SWAP_FAILED".to_string(),
            format!("原子切换新版本失败并已自动回滚原应用: {e}"),
        ));
    }

    let _ = fs::remove_dir_all(&backup_sibling);
    Ok(())
}

pub async fn execute_update_install(
    app: &AppHandle,
    update: &AppUpdateInfo,
    pubkey: &str,
) -> AppUpdateInstallResult {
    let bundle_opt = resolve_current_macos_app_bundle();
    // macOS 不在 .app 包内运行（开发构建 / 直接运行可执行文件）时没有可替换的 bundle：
    // 之前会跳过安装却落到末尾返回 ok:true「正在完成升级」。
    #[cfg(target_os = "macos")]
    if bundle_opt.is_none() {
        return AppUpdateInstallResult {
            ok: false,
            installed_version: None,
            staged_path: None,
            requires_manual_download: true,
            fallback_browser_url: Some(update.fallback_browser_url.clone()),
            error_code: Some("UPDATE_NOT_IN_APP_BUNDLE".to_string()),
            message: "当前不是从 .app 安装包运行，无法自动替换，请从发布页下载最新安装包。"
                .to_string(),
        };
    }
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
    let staged_path = match download_verify_and_stage_archive_with_fallbacks(
        &update.download_url,
        &update.fallback_urls,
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
                requires_manual_download: true,
                fallback_browser_url: Some(update.fallback_browser_url.clone()),
                error_code: Some(code),
                message: msg,
            };
        }
    };

    #[cfg(target_os = "macos")]
    {
        if let Some(current_bundle) = bundle_opt {
            let _ = app.emit(
                "sena://update-progress",
                &AppUpdateProgressPayload {
                    phase: "extracting",
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: Some(100),
                },
            );
            let extract_dir = staging_dir.join(format!("extract_{}", now_unix_ms()));
            let extracted_bundle =
                match extract_verified_macos_app_archive(&staged_path, &extract_dir) {
                    Ok(b) => b,
                    Err((code, msg)) => {
                        let _ = fs::remove_dir_all(&extract_dir);
                        return AppUpdateInstallResult {
                            ok: false,
                            installed_version: None,
                            staged_path: Some(staged_path.to_string_lossy().into_owned()),
                            requires_manual_download: true,
                            fallback_browser_url: Some(update.fallback_browser_url.clone()),
                            error_code: Some(code),
                            message: msg,
                        };
                    }
                };

            let _ = app.emit(
                "sena://update-progress",
                &AppUpdateProgressPayload {
                    phase: "installing",
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: Some(100),
                },
            );
            if let Err((code, msg)) =
                atomic_replace_macos_app_bundle(&current_bundle, &extracted_bundle)
            {
                let _ = fs::remove_dir_all(&extract_dir);
                return AppUpdateInstallResult {
                    ok: false,
                    installed_version: None,
                    staged_path: Some(staged_path.to_string_lossy().into_owned()),
                    requires_manual_download: true,
                    fallback_browser_url: Some(update.fallback_browser_url.clone()),
                    error_code: Some(code),
                    message: msg,
                };
            }
            let _ = fs::remove_dir_all(&extract_dir);
            let _ = fs::remove_file(&staged_path);

            let _ = app.emit(
                "sena://update-progress",
                &AppUpdateProgressPayload {
                    phase: "done",
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: Some(100),
                },
            );

            let relaunch_target = current_bundle.clone();
            let app_exit = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(650)).await;
                let _ = std::process::Command::new("open")
                    .arg("-n")
                    .arg(&relaunch_target)
                    .spawn();
                app_exit.exit(0);
            });

            return AppUpdateInstallResult {
                ok: true,
                installed_version: Some(update.version.clone()),
                staged_path: Some(current_bundle.to_string_lossy().into_owned()),
                requires_manual_download: false,
                fallback_browser_url: None,
                error_code: None,
                message: format!(
                    "v{} 数字签名校验与原子替换已完成，正在自动重启星奈…",
                    update.version
                ),
            };
        }
    }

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

    #[test]
    fn fallback_browser_url_only_trusts_official_pages_or_same_origin_private_mirror() {
        let gh = "https://github.com/tomato-hug/sena-prompt-pet/releases/latest/download/latest.json";
        let proxied = "https://ghfast.top/https://github.com/tomato-hug/sena-prompt-pet/releases/latest/download/latest-stable.json";
        assert!(is_trusted_release_page_url(
            "https://github.com/tomato-hug/sena-prompt-pet/releases/tag/v2.1.6",
            proxied
        ));
        assert!(is_trusted_release_page_url(
            "https://tomato-hug.github.io/sena-prompt-pet/#download",
            gh
        ));
        // 第三方代理或 github.com 上的其他仓库不能借清单塞入任意跳转页
        assert!(!is_trusted_release_page_url("https://ghfast.top/phish", proxied));
        assert!(!is_trusted_release_page_url("https://evil.example/download", proxied));
        assert!(!is_trusted_release_page_url("https://github.com/attacker/fake/releases", gh));
        assert!(!is_trusted_release_page_url(
            "https://github.com/tomato-hug/sena-prompt-pet.evil.example/x",
            gh
        ));
        // 自建镜像（非公共代理）允许同源发布页
        let cn = "https://cdn.example.cn/updates/latest-stable.json";
        assert!(is_trusted_release_page_url("https://cdn.example.cn/releases/v2.1.6/", cn));
        assert!(!is_trusted_release_page_url("https://other.example.cn/releases/", cn));
        assert!(!is_trusted_release_page_url("http://cdn.example.cn/releases/", cn));
    }

    const TEST_FIXTURE_PUBKEY: &str =
        "untrusted comment: minisign public key 235B026178970B5A\nRWRbC5d4YQJbI9EizCce0QPdYSXYTa5SY8zNybq6q9JDCeTXJUQwulgk";
    const TEST_SIG_TEXT: &str = concat!(
        "untrusted comment: signature from SenaPromptPet release signer\n",
        "RURbC5d4YQJbIyMe7/ddWQOSZ2yV0VlwufOFWVq2EFD9JnJVmM0L818/g+pNU3+Q8NWaP/Y7MQDbvaLJ1rUXxj7iTX6+1un3VwU=\n",
        "trusted comment: timestamp:1796221462\tfile:SenaPromptPet.app.tar.gz\n",
        "e6WhTJxeM4z1+orw5Eok1y6K9EFU7PUhwtVFVmmJGdzPFaH6g1zwnNd6ho0hicd6ayUrFrktlHZuYDy+WvtmCg==\n"
    );
    const NODE_SIGNED_PAYLOAD: &[u8] = b"SenaPromptPet-v1.8.0-test-bundle";
    const PROD_PUBKEY_SELFCHECK_SIG_B64: &str =
        "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIFNlbmFQcm9tcHRQZXQgcmVsZWFzZSBzaWduZXIKUlVUWVJ0NjZrdEJ6ZjBqSmw2L1dOQ0NPUnlNYmQydzNDdGovckkrcWt6a0xXYlFSWkpCYWxrb2M3dDM0UmtmK2NQM1hxTVYwZHd1bFpKNTRUREozMFA5dlYxZ0xyMnFZZlFzPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2MzU5NDU0CWZpbGU6U2VuYVByb21wdFBldC5hcHAudGFyLmd6CmhhMnh1eHo4bUJpaTl5OHpZUHJkYjVNKzNLazNyQWo0L2dpWm9kSzVXbk9UYW5ScXdwcUNTRGhBbVV2T08xNzJxSktEM1R2WFZFUUlNdDVrN0txaURBPT0K";
    const PROD_PUBKEY_SELFCHECK_PAYLOAD: &[u8] = b"SenaPromptPet-v2.1.5-prod-key-selfcheck";

    #[test]
    fn nodejs_generated_minisign_ed_blake2b_signature_verifies_and_rejects_1bit_tamper() {
        assert_eq!(
            verify_tauri_minisign(TEST_FIXTURE_PUBKEY, TEST_SIG_TEXT, NODE_SIGNED_PAYLOAD),
            Ok(())
        );
        assert_eq!(
            verify_tauri_minisign(
                DEFAULT_UPDATER_PUBKEY,
                PROD_PUBKEY_SELFCHECK_SIG_B64,
                PROD_PUBKEY_SELFCHECK_PAYLOAD
            ),
            Ok(())
        );

        let mut tampered = NODE_SIGNED_PAYLOAD.to_vec();
        tampered[5] ^= 0x01;
        assert!(
            verify_tauri_minisign(TEST_FIXTURE_PUBKEY, TEST_SIG_TEXT, &tampered).is_err(),
            "1-bit payload tamper must be rejected by Ed25519+BLAKE2b verifier"
        );
    }

    #[test]
    fn default_and_custom_mirror_endpoints_resolve_cleanly_for_stable_and_beta() {
        let stable_eps = resolve_effective_updater_endpoints(ReleaseChannel::Stable, "");
        assert_eq!(
            stable_eps[0],
            "https://tomato-hug.github.io/sena-prompt-pet/updates/latest-stable.json"
        );
        assert!(
            stable_eps.iter().any(|u| u.starts_with("https://ghfast.top/https://github.com/")),
            "Stable channel must include Mainland China direct mirror fallback"
        );
        assert!(
            stable_eps.iter().any(|u| u.ends_with("/latest-stable.json")),
            "Stable channel must never have empty endpoints out-of-the-box"
        );
        assert!(stable_eps.iter().any(|u| u.ends_with("/latest.json")));

        let mut fallbacks = Vec::new();
        augment_github_release_fallbacks(
            "https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.1.6/SenaPromptPet.app.tar.gz",
            &mut fallbacks,
        );
        assert_eq!(fallbacks.len(), 2);
        assert!(fallbacks[0].starts_with("https://ghfast.top/https://github.com/"));
        assert!(fallbacks[1].starts_with("https://gh-proxy.com/https://github.com/"));

        let beta_eps =
            resolve_effective_updater_endpoints(ReleaseChannel::Beta, "https://localhost:9443/pet");
        assert_eq!(
            beta_eps[0],
            "https://localhost:9443/pet/updates/latest-{{channel}}.json"
        );
        assert!(beta_eps.iter().any(|u| u.contains("channel-beta/latest-beta.json")));
        assert!(beta_eps.iter().any(|u| u.ends_with("/latest-stable.json")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_archive_extraction_and_atomic_bundle_swap_round_trip() {
        let work = std::env::temp_dir().join(format!("sena_mac_swap_{}", now_unix_ms()));
        let src_dir = work.join("src_pkg");
        let new_app = src_dir.join("SenaPromptPet.app");
        fs::create_dir_all(new_app.join("Contents/MacOS")).unwrap();
        fs::write(new_app.join("Contents/MacOS/sena-prompt-pet"), b"v2.2.0-bin").unwrap();

        let tar_path = work.join("SenaPromptPet.app.tar.gz");
        let tar_ok = std::process::Command::new("tar")
            .args(["-czf"])
            .arg(&tar_path)
            .arg("-C")
            .arg(&src_dir)
            .arg("SenaPromptPet.app")
            .status()
            .unwrap();
        assert!(tar_ok.success());

        let extract_dir = work.join("extracted");
        let unpacked_app = extract_verified_macos_app_archive(&tar_path, &extract_dir)
            .expect("should unpack valid .app.tar.gz");

        let apps_dir = work.join("mock_apps");
        let installed_app = apps_dir.join("星奈桌面版.app");
        fs::create_dir_all(installed_app.join("Contents/MacOS")).unwrap();
        fs::write(
            installed_app.join("Contents/MacOS/sena-prompt-pet"),
            b"v2.1.0-old",
        )
        .unwrap();

        atomic_replace_macos_app_bundle(&installed_app, &unpacked_app)
            .expect("atomic swap must succeed");
        let updated_bytes =
            fs::read(installed_app.join("Contents/MacOS/sena-prompt-pet")).unwrap();
        assert_eq!(updated_bytes, b"v2.2.0-bin");

        let _ = fs::remove_dir_all(&work);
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
                    "fallbackUrls": [
                        "https://localhost:9444/releases/v1.9.0/bundle"
                    ],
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
            TEST_FIXTURE_PUBKEY,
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
            TEST_FIXTURE_PUBKEY,
            &tmp_stage,
            |_| {},
        );
        assert!(matches!(rejected, Err((ref code, _)) if code == "SIGNATURE_INVALID"));

        let _ = fs::remove_dir_all(&tmp_stage);
    }

    #[test]
    fn trusted_release_page_allowlist_accepts_custom_domain_and_blocks_external_hosts() {
        let gh_ep = DEFAULT_REPO_RELEASES_LATEST;
        let mirror_ep = PUBLIC_GITHUB_MIRROR_PREFIXES[0];
        assert!(is_trusted_release_page_url(
            "https://sena.douqu.online/",
            gh_ep
        ));
        assert!(is_trusted_release_page_url(
            "https://sena.douqu.online/en/",
            mirror_ep
        ));
        assert!(!is_trusted_release_page_url(
            "https://external.example.org/page",
            mirror_ep
        ));
    }
}
