use crate::audio_engine::AudioSettings;
use crate::credential_store::{self, ApiCredentials};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const PREFS_FILENAME: &str = "user_preferences.json";
const PREFS_V1_BACKUP_FILENAME: &str = "user_preferences.v1.bak";
const PREFS_CORRUPT_BACKUP_FILENAME: &str = "user_preferences.corrupt.bak";
const MAX_PREFS_BYTES: u64 = 256 * 1024;
const MAX_RIM_RATIO_APPS: usize = 64;

pub const CURRENT_PREFS_SCHEMA_VERSION: u32 = 2;
pub const DEFAULT_MAGIC_SHORTCUT: &str = "Alt+E";
pub const SENA_GITHUB_REPO_URL: &str = "https://github.com/tomato-hug/sena-prompt-pet";
pub const STAR_PROMPT_COUNT_THRESHOLD: i64 = 10;
pub const STAR_PROMPT_FALLBACK_MIN_COUNT: i64 = 3;
pub const STAR_PROMPT_SEVEN_DAYS_SECS: i64 = 7 * 24 * 60 * 60;
pub const STAR_PROMPT_MAX_SHOWS: i64 = 3;
static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn default_schema_version() -> u32 {
    CURRENT_PREFS_SCHEMA_VERSION
}

fn default_true() -> bool {
    true
}

fn default_idle_threshold_secs() -> u8 {
    10
}

fn default_magic_shortcut() -> String {
    DEFAULT_MAGIC_SHORTCUT.to_string()
}

fn default_auto_str() -> String {
    "auto".to_string()
}

pub fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn is_valid_install_client_id(raw: &str) -> bool {
    let trimmed = raw.trim();
    (16..=128).contains(&trimmed.len())
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn generate_install_client_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x5E4A_2026_1202_0001);
    let pid = std::process::id() as u64;
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
    // SplitMix64 x2 -> 128-bit pseudo-random client identifier (UUIDv4-shaped)
    let mix = |mut z: u64| -> u64 {
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    };
    let hi = mix(nanos ^ pid.rotate_left(17) ^ seq.wrapping_mul(0x9E37_79B9_7F4A_7C15));
    let lo = mix(hi ^ nanos.rotate_left(29) ^ 0xD1B5_4A32_D192_ED03);
    let p1 = (hi >> 32) as u32;
    let p2 = ((hi >> 16) & 0xFFFF) as u16;
    let p3 = ((hi & 0x0FFF) | 0x4000) as u16;
    let p4 = (((lo >> 48) & 0x3FFF) | 0x8000) as u16;
    let p5 = lo & 0x0000_FFFF_FFFF_FFFF;
    format!("{p1:08x}-{p2:04x}-{p3:04x}-{p4:04x}-{p5:012x}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnboardingStatus {
    Pending,
    Completed,
    Skipped,
}

impl Default for OnboardingStatus {
    fn default() -> Self {
        Self::Pending
    }
}

impl OnboardingStatus {
    pub fn from_name(raw: &str) -> Option<Self> {
        match raw.trim() {
            "pending" => Some(Self::Pending),
            "completed" => Some(Self::Completed),
            "skipped" => Some(Self::Skipped),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingState {
    #[serde(default)]
    pub status: OnboardingStatus,
    #[serde(default)]
    pub completed_version: Option<String>,
    #[serde(default)]
    pub updated_at_ms: u64,
    /// 首次测试连接通过的时间；0 表示尚未通过。
    #[serde(default)]
    pub key_verified_at_ms: u64,
    /// 首次在面板/引导里成功生成的时间；0 表示尚未成功。
    /// 首次 ⌥E 成功不单独记录，直接看 magic_optimize.stats。
    #[serde(default)]
    pub first_optimize_at_ms: u64,
    /// 最近一次被动提醒（启动时自动重新打开引导）的时间。
    #[serde(default)]
    pub last_reminder_at_ms: u64,
}

impl Default for OnboardingState {
    fn default() -> Self {
        Self {
            status: OnboardingStatus::Pending,
            completed_version: None,
            updated_at_ms: 0,
            key_verified_at_ms: 0,
            first_optimize_at_ms: 0,
            last_reminder_at_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OnboardingMilestone {
    KeyVerified,
    FirstOptimize,
    ReminderShown,
}

impl OnboardingMilestone {
    pub fn from_name(raw: &str) -> Option<Self> {
        match raw.trim() {
            "key_verified" => Some(Self::KeyVerified),
            "first_optimize" => Some(Self::FirstOptimize),
            "reminder_shown" => Some(Self::ReminderShown),
            _ => None,
        }
    }
}

impl OnboardingState {
    /// 里程碑只记第一次；提醒时间每次覆盖。
    pub fn record_milestone(&mut self, milestone: OnboardingMilestone, now_ms: u64) {
        match milestone {
            OnboardingMilestone::KeyVerified => {
                if self.key_verified_at_ms == 0 {
                    self.key_verified_at_ms = now_ms;
                }
            }
            OnboardingMilestone::FirstOptimize => {
                if self.first_optimize_at_ms == 0 {
                    self.first_optimize_at_ms = now_ms;
                }
            }
            OnboardingMilestone::ReminderShown => {
                self.last_reminder_at_ms = now_ms;
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReleaseChannel {
    Stable,
    Beta,
}

impl Default for ReleaseChannel {
    fn default() -> Self {
        Self::Stable
    }
}

impl ReleaseChannel {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Beta => "beta",
        }
    }

    pub fn from_name(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "stable" => Some(Self::Stable),
            "beta" => Some(Self::Beta),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MagicOptimizeStats {
    #[serde(default)]
    pub exposures: u64,
    #[serde(default)]
    pub triggered: u64,
    #[serde(default)]
    pub succeeded: u64,
    #[serde(default)]
    pub fallback_copied: u64,
    #[serde(default)]
    pub undone: u64,
    #[serde(default)]
    pub auto_muted: u64,
}

impl Default for MagicOptimizeStats {
    fn default() -> Self {
        Self {
            exposures: 0,
            triggered: 0,
            succeeded: 0,
            fallback_copied: 0,
            undone: 0,
            auto_muted: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MagicOptimizeSettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// D-06 首次隐私知情同意开关：默认 false，首次按下魔法快捷键或设置页显式开启后永久记录为 true
    #[serde(default)]
    pub consent_granted: bool,
    #[serde(default = "default_idle_threshold_secs")]
    pub idle_threshold_secs: u8,
    #[serde(default = "default_magic_shortcut")]
    pub shortcut: String,
    #[serde(default = "default_auto_str")]
    pub default_role: String,
    #[serde(default = "default_auto_str")]
    pub thinking_mode: String,
    #[serde(default = "default_auto_str")]
    pub triage_mode: String,
    #[serde(default)]
    pub stats: MagicOptimizeStats,
}

impl Default for MagicOptimizeSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            consent_granted: false,
            idle_threshold_secs: default_idle_threshold_secs(),
            shortcut: default_magic_shortcut(),
            default_role: default_auto_str(),
            thinking_mode: default_auto_str(),
            triage_mode: default_auto_str(),
            stats: MagicOptimizeStats::default(),
        }
    }
}

impl MagicOptimizeSettings {
    pub fn sanitized(mut self) -> Self {
        self.idle_threshold_secs = self.idle_threshold_secs.clamp(5, 30);
        let trimmed_sc = self.shortcut.trim();
        self.shortcut = if trimmed_sc.is_empty() {
            default_magic_shortcut()
        } else {
            trimmed_sc.to_string()
        };
        let role = self.default_role.trim();
        self.default_role = if role.is_empty() {
            default_auto_str()
        } else {
            role.to_string()
        };
        let tm = self.thinking_mode.trim();
        self.thinking_mode = match tm {
            "direct" | "deep" | "auto" => tm.to_string(),
            _ => default_auto_str(),
        };
        let tr = self.triage_mode.trim();
        self.triage_mode = match tr {
            "auto" | "on" | "off" => tr.to_string(),
            _ => default_auto_str(),
        };
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StarPromptStatus {
    Pending,
    Done,
    DismissedForever,
}

impl Default for StarPromptStatus {
    fn default() -> Self {
        Self::Pending
    }
}

impl StarPromptStatus {
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Done | Self::DismissedForever)
    }
}

/// 应用内零遥测本地 Star 引导状态（严格仅本机配置持久化，绝不上传任何计数）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StarPromptState {
    #[serde(default, alias = "optimizeCount")]
    pub optimize_count: i64,
    #[serde(default, alias = "firstLaunchAt")]
    pub first_launch_at: i64,
    #[serde(default)]
    pub state: StarPromptStatus,
    #[serde(default, alias = "shownCount")]
    pub shown_count: i64,
    #[serde(default, alias = "lastShownAt")]
    pub last_shown_at: i64,
}

impl Default for StarPromptState {
    fn default() -> Self {
        Self {
            optimize_count: 0,
            first_launch_at: 0,
            state: StarPromptStatus::Pending,
            shown_count: 0,
            last_shown_at: 0,
        }
    }
}

impl StarPromptState {
    pub fn sanitized(mut self) -> Self {
        self.optimize_count = self.optimize_count.max(0);
        self.first_launch_at = self.first_launch_at.max(0);
        self.shown_count = self.shown_count.clamp(0, STAR_PROMPT_MAX_SHOWS);
        self.last_shown_at = self.last_shown_at.max(0);
        if self.shown_count >= STAR_PROMPT_MAX_SHOWS && self.state == StarPromptStatus::Pending {
            self.state = StarPromptStatus::DismissedForever;
        }
        self
    }

    /// 单调收敛合并：防止多窗口保存偏好时回退累计优化次数或复活已关闭状态
    pub fn merge_monotonic(existing: &Self, incoming: &Self) -> Self {
        let first_launch_at = match (existing.first_launch_at > 0, incoming.first_launch_at > 0) {
            (true, true) => existing.first_launch_at.min(incoming.first_launch_at),
            (true, false) => existing.first_launch_at,
            (false, true) => incoming.first_launch_at,
            (false, false) => 0,
        };
        let state = if existing.state == StarPromptStatus::Done || incoming.state == StarPromptStatus::Done {
            StarPromptStatus::Done
        } else if existing.state == StarPromptStatus::DismissedForever
            || incoming.state == StarPromptStatus::DismissedForever
        {
            StarPromptStatus::DismissedForever
        } else {
            StarPromptStatus::Pending
        };
        Self {
            optimize_count: existing.optimize_count.max(incoming.optimize_count).max(0),
            first_launch_at,
            state,
            shown_count: existing
                .shown_count
                .max(incoming.shown_count)
                .clamp(0, STAR_PROMPT_MAX_SHOWS),
            last_shown_at: existing.last_shown_at.max(incoming.last_shown_at).max(0),
        }
        .sanitized()
    }

    pub fn ensure_first_launch_at(&mut self, now_secs: i64) -> bool {
        if self.first_launch_at <= 0 && now_secs > 0 {
            self.first_launch_at = now_secs;
            return true;
        }
        false
    }

    /// 判断是否满足开启新一轮 Star 引导展示的静态条件（不含运行时 3s 空闲与生成中门控）
    pub fn can_trigger(&self, now_secs: i64) -> bool {
        if self.state != StarPromptStatus::Pending || self.shown_count >= STAR_PROMPT_MAX_SHOWS {
            return false;
        }
        let count_met = self.optimize_count >= STAR_PROMPT_COUNT_THRESHOLD;
        let seven_day_fallback_met = self.first_launch_at > 0
            && now_secs.saturating_sub(self.first_launch_at) >= STAR_PROMPT_SEVEN_DAYS_SECS
            && self.optimize_count >= STAR_PROMPT_FALLBACK_MIN_COUNT;
        if !count_met && !seven_day_fallback_met {
            return false;
        }
        if self.shown_count > 0
            && self.last_shown_at > 0
            && now_secs.saturating_sub(self.last_shown_at) < STAR_PROMPT_SEVEN_DAYS_SECS
        {
            return false;
        }
        true
    }

    pub fn record_optimize_success(&mut self, now_secs: i64) {
        let _ = self.ensure_first_launch_at(now_secs);
        self.optimize_count = self.optimize_count.max(0).saturating_add(1);
    }

    pub fn record_shown(&mut self, now_secs: i64) {
        if self.state != StarPromptStatus::Pending {
            return;
        }
        let _ = self.ensure_first_launch_at(now_secs);
        self.shown_count = self.shown_count.max(0).saturating_add(1).min(STAR_PROMPT_MAX_SHOWS);
        self.last_shown_at = now_secs.max(self.last_shown_at);
    }

    pub fn apply_open_star(&mut self, now_secs: i64) {
        let _ = self.ensure_first_launch_at(now_secs);
        self.state = StarPromptStatus::Done;
    }

    pub fn apply_dismiss_forever(&mut self, now_secs: i64) {
        let _ = self.ensure_first_launch_at(now_secs);
        self.state = StarPromptStatus::DismissedForever;
    }

    pub fn apply_dismiss_later(&mut self, now_secs: i64, already_counted_in_session: bool) {
        let _ = self.ensure_first_launch_at(now_secs);
        if self.state.is_terminal() {
            return;
        }
        if !already_counted_in_session && self.shown_count < STAR_PROMPT_MAX_SHOWS {
            self.shown_count = self.shown_count.max(0).saturating_add(1);
        }
        self.last_shown_at = now_secs.max(self.last_shown_at);
        if self.shown_count >= STAR_PROMPT_MAX_SHOWS {
            self.state = StarPromptStatus::DismissedForever;
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredUserPreferences {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default = "default_true")]
    pub auto_clear_on_open: bool,
    #[serde(default = "default_true")]
    pub agent_bridge_enabled: bool,
    #[serde(default = "default_true")]
    pub auto_perch_enabled: bool,
    #[serde(default)]
    pub audio: AudioSettings,
    #[serde(default)]
    pub magic_optimize: MagicOptimizeSettings,
    #[serde(default)]
    pub onboarding: OnboardingState,
    #[serde(default, rename = "star_prompt", alias = "starPrompt")]
    pub star_prompt: StarPromptState,
    #[serde(default)]
    pub release_channel: ReleaseChannel,
    #[serde(default)]
    pub custom_update_endpoint: String,
    #[serde(default = "generate_install_client_id")]
    pub install_client_id: String,
    #[serde(default)]
    pub preferred_rim_ratios: BTreeMap<String, f64>,
    /// Mirrors frontend user assets (modelSettings with API keys redacted on disk, customPersonas, locale, thinkingDepthMap)
    /// inside ~/Library/Application Support/com.sena.promptpet/ so WebView cache resets never lose data.
    #[serde(default)]
    pub client_profile: serde_json::Value,
}

impl Default for StoredUserPreferences {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_PREFS_SCHEMA_VERSION,
            auto_clear_on_open: true,
            agent_bridge_enabled: true,
            auto_perch_enabled: true,
            audio: AudioSettings::default(),
            magic_optimize: MagicOptimizeSettings::default(),
            onboarding: OnboardingState::default(),
            star_prompt: StarPromptState::default(),
            release_channel: ReleaseChannel::Stable,
            custom_update_endpoint: String::new(),
            install_client_id: generate_install_client_id(),
            preferred_rim_ratios: BTreeMap::new(),
            client_profile: serde_json::Value::Null,
        }
    }
}

impl StoredUserPreferences {
    pub fn sanitized(mut self) -> Self {
        self.schema_version = CURRENT_PREFS_SCHEMA_VERSION;
        self.audio = self.audio.sanitized();
        self.magic_optimize = self.magic_optimize.sanitized();
        self.star_prompt = self.star_prompt.sanitized();
        let trimmed_ep = self.custom_update_endpoint.trim();
        if trimmed_ep.len() <= 512 && trimmed_ep.to_ascii_lowercase().starts_with("https://") {
            self.custom_update_endpoint = trimmed_ep.to_string();
        } else {
            self.custom_update_endpoint.clear();
        }
        let trimmed_cid = self.install_client_id.trim();
        if !is_valid_install_client_id(trimmed_cid) {
            self.install_client_id = generate_install_client_id();
        } else {
            self.install_client_id = trimmed_cid.to_string();
        }
        if let Some(ver) = self.onboarding.completed_version.as_mut() {
            let clean = ver.trim().to_string();
            if clean.is_empty() {
                self.onboarding.completed_version = None;
            } else {
                *ver = clean;
            }
        }
        let mut clean_ratios = BTreeMap::new();
        for (app, ratio) in self.preferred_rim_ratios.into_iter() {
            let trimmed = app.trim();
            if trimmed.is_empty() || !ratio.is_finite() {
                continue;
            }
            if clean_ratios.len() >= MAX_RIM_RATIO_APPS {
                break;
            }
            clean_ratios.insert(trimmed.to_string(), ratio.clamp(0.0, 1.0));
        }
        self.preferred_rim_ratios = clean_ratios;
        self
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedUserPreferences {
    pub exists_on_disk: bool,
    pub preferences: StoredUserPreferences,
}

pub fn preferences_path(dir: &Path) -> PathBuf {
    dir.join(PREFS_FILENAME)
}

fn extract_profile_credentials(profile: &serde_json::Value) -> ApiCredentials {
    let ms = &profile["modelSettings"];
    ApiCredentials {
        deepseek_api_key: ms["deepseekApiKey"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string(),
        custom_api_key: ms["customApiKey"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string(),
    }
}

fn redact_profile_credentials_for_disk(profile: &mut serde_json::Value) {
    if let Some(ms) = profile
        .as_object_mut()
        .and_then(|o| o.get_mut("modelSettings"))
        .and_then(|v| v.as_object_mut())
    {
        if ms.contains_key("deepseekApiKey") {
            ms.insert(
                "deepseekApiKey".to_string(),
                serde_json::Value::String(String::new()),
            );
        }
        if ms.contains_key("customApiKey") {
            ms.insert(
                "customApiKey".to_string(),
                serde_json::Value::String(String::new()),
            );
        }
    }
}

fn hydrate_profile_credentials_in_memory(profile: &mut serde_json::Value, creds: &ApiCredentials) {
    if !creds.has_any_key() {
        return;
    }
    if profile.is_null() {
        *profile = serde_json::json!({
            "modelSettings": {
                "providerMode": if !creds.deepseek_api_key.is_empty() { "deepseek" } else { "custom" },
                "deepseekApiKey": creds.deepseek_api_key,
                "customBaseUrl": "",
                "customModelName": "",
                "customApiKey": creds.custom_api_key
            }
        });
        return;
    }
    if let Some(root) = profile.as_object_mut() {
        let entry = root
            .entry("modelSettings".to_string())
            .or_insert_with(|| serde_json::json!({}));
        if let Some(ms) = entry.as_object_mut() {
            if !creds.deepseek_api_key.is_empty() {
                ms.insert(
                    "deepseekApiKey".to_string(),
                    serde_json::Value::String(creds.deepseek_api_key.clone()),
                );
            }
            if !creds.custom_api_key.is_empty() {
                ms.insert(
                    "customApiKey".to_string(),
                    serde_json::Value::String(creds.custom_api_key.clone()),
                );
            }
        }
    }
}

fn os_keychain_write_enabled() -> bool {
    cfg!(target_os = "macos")
        && std::env::var("SENA_USE_OS_KEYCHAIN").ok().as_deref() == Some("1")
}

pub fn load_preferences(dir: &Path) -> LoadedUserPreferences {
    load_preferences_internal(dir, os_keychain_write_enabled())
}

pub fn load_preferences_with_device_anchor(dir: &Path) -> LoadedUserPreferences {
    let mut loaded = load_preferences(dir);
    let existing_disk_cid = loaded
        .exists_on_disk
        .then(|| loaded.preferences.install_client_id.clone());
    let anchor = crate::device_anchor::ensure_runtime_device_anchor(
        Some(dir),
        existing_disk_cid.as_deref(),
    );
    if loaded.preferences.install_client_id != anchor.anchor_id {
        loaded.preferences.install_client_id = anchor.anchor_id;
        if loaded.exists_on_disk {
            if let Ok(saved) = save_preferences_internal(
                dir,
                loaded.preferences.clone(),
                os_keychain_write_enabled(),
            ) {
                loaded.preferences = saved;
            }
        }
    }
    loaded
}

pub fn load_preferences_internal(dir: &Path, use_os_keychain: bool) -> LoadedUserPreferences {
    let path = preferences_path(dir);
    let Ok(file) = OpenOptions::new().read(true).open(&path) else {
        let mut defaults = StoredUserPreferences::default();
        let _ = defaults.star_prompt.ensure_first_launch_at(now_unix_secs());
        let stored_creds = credential_store::load_credentials(dir, use_os_keychain);
        if stored_creds.has_any_key() {
            hydrate_profile_credentials_in_memory(&mut defaults.client_profile, &stored_creds);
            defaults.onboarding = OnboardingState {
                status: OnboardingStatus::Completed,
                completed_version: Some(env!("CARGO_PKG_VERSION").to_string()),
                updated_at_ms: now_unix_ms(),
                ..OnboardingState::default()
            };
        }
        return LoadedUserPreferences {
            exists_on_disk: false,
            preferences: defaults,
        };
    };

    let Ok(meta) = file.metadata() else {
        return LoadedUserPreferences {
            exists_on_disk: false,
            preferences: StoredUserPreferences::default(),
        };
    };
    if !meta.is_file() || meta.len() > MAX_PREFS_BYTES {
        return LoadedUserPreferences {
            exists_on_disk: false,
            preferences: StoredUserPreferences::default(),
        };
    };

    let mut bytes = Vec::new();
    if file
        .take(MAX_PREFS_BYTES + 1)
        .read_to_end(&mut bytes)
        .is_err()
        || (bytes.len() as u64) > MAX_PREFS_BYTES
    {
        return LoadedUserPreferences {
            exists_on_disk: false,
            preferences: StoredUserPreferences::default(),
        };
    }

    let raw_val = match serde_json::from_slice::<serde_json::Value>(&bytes) {
        Ok(v) => v,
        Err(_) => {
            // 损坏配置兜底：备份损坏原文件至 user_preferences.corrupt.bak 后回退内置默认配置
            let _ = fs::write(dir.join(PREFS_CORRUPT_BACKUP_FILENAME), &bytes);
            let mut defaults = StoredUserPreferences::default();
            let _ = defaults.star_prompt.ensure_first_launch_at(now_unix_secs());
            return LoadedUserPreferences {
                exists_on_disk: false,
                preferences: defaults,
            };
        }
    };

    let disk_schema = raw_val
        .get("schemaVersion")
        .and_then(|v| v.as_u64())
        .unwrap_or(1) as u32;
    let had_onboarding_key = raw_val.get("onboarding").is_some();

    let mut prefs: StoredUserPreferences = match serde_json::from_value(raw_val) {
        Ok(p) => p,
        Err(_) => {
            let _ = fs::write(dir.join(PREFS_CORRUPT_BACKUP_FILENAME), &bytes);
            let mut defaults = StoredUserPreferences::default();
            let _ = defaults.star_prompt.ensure_first_launch_at(now_unix_secs());
            return LoadedUserPreferences {
                exists_on_disk: false,
                preferences: defaults,
            };
        }
    };

    let inline_creds = extract_profile_credentials(&prefs.client_profile);
    let mut active_creds = credential_store::load_credentials(dir, use_os_keychain);
    let mut needs_migration_commit = disk_schema < CURRENT_PREFS_SCHEMA_VERSION;

    // 旧配置升级后计数从 0 开始、不从历史 magic_optimize.stats 回填，仅补齐首次启动时间戳防误触发
    if prefs.star_prompt.ensure_first_launch_at(now_unix_secs()) {
        needs_migration_commit = true;
    }

    if inline_creds.has_any_key() {
        if !inline_creds.deepseek_api_key.is_empty() {
            active_creds.deepseek_api_key = inline_creds.deepseek_api_key;
        }
        if !inline_creds.custom_api_key.is_empty() {
            active_creds.custom_api_key = inline_creds.custom_api_key;
        }
        needs_migration_commit = true;
    }

    // 老版本升级迁移：若原配置文件未包含 onboarding 字段，且老用户已配置过有效 API Key，
    // 自动标记 onboarding.status = Completed，绝不打断老用户正常使用！
    if (!had_onboarding_key || disk_schema < 2) && active_creds.has_any_key() {
        prefs.onboarding = OnboardingState {
            status: OnboardingStatus::Completed,
            completed_version: Some(env!("CARGO_PKG_VERSION").to_string()),
            updated_at_ms: now_unix_ms(),
            ..prefs.onboarding.clone()
        };
        needs_migration_commit = true;
    }

    prefs = prefs.sanitized();

    if needs_migration_commit {
        if disk_schema < 2 && !dir.join(PREFS_V1_BACKUP_FILENAME).exists() {
            let _ = fs::write(dir.join(PREFS_V1_BACKUP_FILENAME), &bytes);
        }
        hydrate_profile_credentials_in_memory(&mut prefs.client_profile, &active_creds);
        if let Ok(saved) = save_preferences_internal(dir, prefs.clone(), use_os_keychain) {
            return LoadedUserPreferences {
                exists_on_disk: true,
                preferences: saved,
            };
        }
    }

    hydrate_profile_credentials_in_memory(&mut prefs.client_profile, &active_creds);
    LoadedUserPreferences {
        exists_on_disk: true,
        preferences: prefs,
    }
}

pub fn save_preferences(
    dir: &Path,
    mut prefs: StoredUserPreferences,
) -> io::Result<StoredUserPreferences> {
    prefs.install_client_id =
        crate::device_anchor::cached_or_fallback_anchor_id(&prefs.install_client_id);
    save_preferences_internal(dir, prefs, os_keychain_write_enabled())
}

pub fn save_preferences_internal(
    dir: &Path,
    prefs: StoredUserPreferences,
    use_os_keychain: bool,
) -> io::Result<StoredUserPreferences> {
    let mut sanitized = prefs.sanitized();
    let _ = sanitized.star_prompt.ensure_first_launch_at(now_unix_secs());

    // 提取模型密钥写入安全凭据存储（若传入 profile 包含 modelSettings，同步覆盖/清空对应密钥；
    // 若未包含 modelSettings，则保留已有凭据并在内存中回填）
    let existing_creds = credential_store::load_credentials(dir, use_os_keychain);
    let has_model_settings_obj = sanitized
        .client_profile
        .get("modelSettings")
        .and_then(|v| v.as_object())
        .is_some();

    let final_creds = if has_model_settings_obj {
        let incoming = extract_profile_credentials(&sanitized.client_profile);
        // 凭据落盘失败必须上抛：否则设置页提示保存成功，重启后 API Key 却丢失。
        credential_store::save_credentials(dir, &incoming, use_os_keychain)
            .map_err(io::Error::other)?;
        incoming
    } else {
        existing_creds
    };

    let mut disk_copy = sanitized.clone();
    redact_profile_credentials_for_disk(&mut disk_copy.client_profile);

    let payload = serde_json::to_vec_pretty(&disk_copy)
        .map_err(|err| io::Error::new(ErrorKind::InvalidData, err))?;
    if (payload.len() as u64) > MAX_PREFS_BYTES {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "user_preferences.json exceeds 256 KB safety limit",
        ));
    }

    fs::create_dir_all(dir)?;
    let target = preferences_path(dir);
    let (temp, mut file) = loop {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = dir.join(format!(".sena-prefs-{}-{seq}.tmp", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(f) => break (candidate, f),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };

    let write_res = (|| {
        file.write_all(&payload)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, &target)
    })();
    let _ = fs::remove_file(&temp);
    write_res?;

    hydrate_profile_credentials_in_memory(&mut sanitized.client_profile, &final_creds);
    Ok(sanitized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn onboarding_milestones_keep_first_time_and_old_json_still_loads() {
        let legacy: OnboardingState =
            serde_json::from_str(r#"{"status":"skipped","updatedAtMs":5}"#).unwrap();
        assert_eq!(legacy.status, OnboardingStatus::Skipped);
        assert_eq!(legacy.key_verified_at_ms, 0);
        assert_eq!(legacy.first_optimize_at_ms, 0);

        let mut st = legacy;
        st.record_milestone(OnboardingMilestone::KeyVerified, 100);
        st.record_milestone(OnboardingMilestone::KeyVerified, 200);
        assert_eq!(st.key_verified_at_ms, 100);
        st.record_milestone(OnboardingMilestone::FirstOptimize, 300);
        st.record_milestone(OnboardingMilestone::FirstOptimize, 400);
        assert_eq!(st.first_optimize_at_ms, 300);
        st.record_milestone(OnboardingMilestone::ReminderShown, 500);
        st.record_milestone(OnboardingMilestone::ReminderShown, 600);
        assert_eq!(st.last_reminder_at_ms, 600);

        let json = serde_json::to_value(&st).unwrap();
        assert_eq!(json["keyVerifiedAtMs"], 100);
        assert_eq!(json["firstOptimizeAtMs"], 300);
        assert_eq!(json["lastReminderAtMs"], 600);
        assert_eq!(OnboardingMilestone::from_name("first_optimize"), Some(OnboardingMilestone::FirstOptimize));
        assert_eq!(OnboardingMilestone::from_name("bogus"), None);
    }

    #[test]
    fn atomic_preferences_round_trip_and_sanitize_audio_and_magic_settings() {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("sena-prefs-test-{}-{seq}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();

        let initial = load_preferences_internal(&dir, false);
        assert!(!initial.exists_on_disk);
        assert_eq!(
            initial.preferences.schema_version,
            CURRENT_PREFS_SCHEMA_VERSION
        );
        assert!(initial.preferences.auto_clear_on_open);
        assert!(initial.preferences.agent_bridge_enabled);
        assert!(initial.preferences.auto_perch_enabled);
        assert!(initial.preferences.audio.enabled);
        assert!(initial.preferences.audio.typing_sound_enabled);
        assert_eq!(initial.preferences.onboarding.status, OnboardingStatus::Pending);
        assert_eq!(initial.preferences.release_channel, ReleaseChannel::Stable);
        assert!(initial.preferences.install_client_id.len() >= 32);
        assert!(initial.preferences.magic_optimize.enabled);
        assert!(!initial.preferences.magic_optimize.consent_granted);
        assert_eq!(initial.preferences.magic_optimize.idle_threshold_secs, 10);
        assert_eq!(initial.preferences.magic_optimize.shortcut, "Alt+E");
        assert_eq!(initial.preferences.magic_optimize.triage_mode, "auto");

        let mut ratios = BTreeMap::new();
        ratios.insert("Antigravity".to_string(), 0.35);
        ratios.insert("OverflowApp".to_string(), 1.8); // clamped to 1.0

        let mut custom = StoredUserPreferences {
            schema_version: 1,
            auto_clear_on_open: false,
            agent_bridge_enabled: false,
            auto_perch_enabled: true,
            audio: AudioSettings {
                enabled: true,
                typing_sound_enabled: false,
                stream_sound_enabled: false,
                typing_tone_mode: crate::audio_engine::TypingToneMode::Piano,
                piano_piece: crate::audio_engine::PianoPieceId::Moonlight,
                typing_volume: 4.2,       // clamped to 1.0
                interaction_volume: -0.5, // clamped to 0.0
            },
            magic_optimize: MagicOptimizeSettings {
                enabled: true,
                consent_granted: true,
                idle_threshold_secs: 99, // clamped to 30
                shortcut: "   ".to_string(),
                default_role: "software_architect".to_string(),
                thinking_mode: "invalid_mode".to_string(),
                triage_mode: "bogus".to_string(),
                stats: MagicOptimizeStats {
                    exposures: 5,
                    triggered: 3,
                    succeeded: 2,
                    fallback_copied: 1,
                    undone: 0,
                    auto_muted: 0,
                },
            },
            onboarding: OnboardingState {
                status: OnboardingStatus::Skipped,
                completed_version: None,
                updated_at_ms: 12345,
                key_verified_at_ms: 111,
                first_optimize_at_ms: 0,
                last_reminder_at_ms: 222,
            },
            star_prompt: StarPromptState::default(),
            release_channel: ReleaseChannel::Beta,
            custom_update_endpoint: "https://localhost:9443/sena".to_string(),
            install_client_id: initial.preferences.install_client_id.clone(),
            preferred_rim_ratios: ratios,
            client_profile: serde_json::json!({
                "locale": "zh-CN",
                "modelSettings": {
                    "providerMode": "deepseek",
                    "deepseekApiKey": "sk-live-super-secret-key",
                    "customBaseUrl": "",
                    "customModelName": "",
                    "customApiKey": ""
                },
                "customPersonas": [{ "id": "custom_1", "name": "Rust 專家" }]
            }),
        };
        custom = save_preferences_internal(&dir, custom, false).unwrap();
        assert_eq!(custom.schema_version, CURRENT_PREFS_SCHEMA_VERSION);
        assert_eq!(custom.audio.typing_volume, 1.0);
        assert_eq!(custom.audio.interaction_volume, 0.0);
        assert_eq!(custom.magic_optimize.idle_threshold_secs, 30);
        assert_eq!(custom.magic_optimize.shortcut, "Alt+E");
        assert_eq!(custom.magic_optimize.thinking_mode, "auto");
        assert_eq!(custom.magic_optimize.triage_mode, "auto");
        assert!(custom.magic_optimize.consent_granted);
        assert_eq!(custom.preferred_rim_ratios.get("Antigravity"), Some(&0.35));
        assert_eq!(custom.preferred_rim_ratios.get("OverflowApp"), Some(&1.0));
        assert_eq!(
            custom.client_profile["modelSettings"]["deepseekApiKey"],
            "sk-live-super-secret-key"
        );

        // Verify raw user_preferences.json on disk NEVER stores the plaintext API key
        let disk_raw = fs::read_to_string(preferences_path(&dir)).unwrap();
        assert!(
            !disk_raw.contains("sk-live-super-secret-key"),
            "user_preferences.json must redact API keys on disk"
        );

        let reloaded = load_preferences_internal(&dir, false);
        assert!(reloaded.exists_on_disk);
        assert!(!reloaded.preferences.auto_clear_on_open);
        assert_eq!(reloaded.preferences.release_channel, ReleaseChannel::Beta);
        assert_eq!(
            reloaded.preferences.onboarding.status,
            OnboardingStatus::Skipped
        );
        assert_eq!(
            reloaded.preferences.client_profile["modelSettings"]["deepseekApiKey"],
            "sk-live-super-secret-key"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn v1_migration_creates_backup_extracts_secret_and_marks_existing_user_completed() {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("sena-prefs-mig-{}-{seq}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();

        let legacy_v1 = serde_json::json!({
            "autoClearOnOpen": true,
            "agentBridgeEnabled": true,
            "audio": {
                "enabled": true,
                "typingSoundEnabled": true,
                "typingToneMode": "piano",
                "pianoPiece": "canon_in_d",
                "typingVolume": 0.5,
                "interactionVolume": 0.65
            },
            "clientProfile": {
                "locale": "zh-CN",
                "modelSettings": {
                    "providerMode": "deepseek",
                    "deepseekApiKey": "sk-legacy-v1-user-key",
                    "customBaseUrl": "",
                    "customModelName": "",
                    "customApiKey": ""
                }
            }
        });
        fs::write(
            preferences_path(&dir),
            serde_json::to_vec_pretty(&legacy_v1).unwrap(),
        )
        .unwrap();

        let migrated = load_preferences_internal(&dir, false);
        assert!(migrated.exists_on_disk);
        assert_eq!(
            migrated.preferences.schema_version,
            CURRENT_PREFS_SCHEMA_VERSION
        );
        assert_eq!(
            migrated.preferences.onboarding.status,
            OnboardingStatus::Completed,
            "Existing v1 user with configured API key should auto-complete onboarding"
        );
        assert_eq!(
            migrated.preferences.client_profile["modelSettings"]["deepseekApiKey"],
            "sk-legacy-v1-user-key"
        );
        assert!(
            dir.join(PREFS_V1_BACKUP_FILENAME).exists(),
            "v1 backup file must be created before schema v2 overwrite"
        );
        let new_disk = fs::read_to_string(preferences_path(&dir)).unwrap();
        assert!(!new_disk.contains("sk-legacy-v1-user-key"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_preferences_file_creates_corrupt_backup_and_recovers_to_defaults() {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("sena-prefs-corrupt-{}-{seq}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();

        fs::write(preferences_path(&dir), b"{ invalid json ::: ").unwrap();

        let recovered = load_preferences_internal(&dir, false);
        assert!(!recovered.exists_on_disk);
        assert_eq!(
            recovered.preferences.onboarding.status,
            OnboardingStatus::Pending
        );
        assert!(recovered.preferences.audio.enabled);
        assert!(dir.join(PREFS_CORRUPT_BACKUP_FILENAME).exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn star_prompt_state_machine_enforces_thresholds_cooldowns_three_show_cap_and_legacy_zero_start() {
        let t0 = 1_765_000_000i64;
        let mut st = StarPromptState::default();
        assert!(st.ensure_first_launch_at(t0));
        assert_eq!(st.optimize_count, 0);
        assert!(!st.can_trigger(t0));

        // 9 optimizations on day 1 -> not triggered yet
        for _ in 0..9 {
            st.record_optimize_success(t0 + 60);
        }
        assert_eq!(st.optimize_count, 9);
        assert!(!st.can_trigger(t0 + 120));

        // 10th optimization -> eligible immediately
        st.record_optimize_success(t0 + 180);
        assert_eq!(st.optimize_count, 10);
        assert!(st.can_trigger(t0 + 180));

        // Shown #1 and dismissed via 'x' -> 7-day cooldown enforced
        st.record_shown(t0 + 200);
        assert_eq!(st.shown_count, 1);
        st.apply_dismiss_later(t0 + 205, true);
        assert_eq!(st.state, StarPromptStatus::Pending);
        assert!(!st.can_trigger(t0 + 205 + STAR_PROMPT_SEVEN_DAYS_SECS - 1));
        let t_week1 = t0 + 205 + STAR_PROMPT_SEVEN_DAYS_SECS;
        assert!(st.can_trigger(t_week1));

        // Shown #2 and dismissed via 'x'
        st.record_shown(t_week1);
        assert_eq!(st.shown_count, 2);
        st.apply_dismiss_later(t_week1 + 3, true);
        assert_eq!(st.state, StarPromptStatus::Pending);
        let t_week2 = t_week1 + 3 + STAR_PROMPT_SEVEN_DAYS_SECS;
        assert!(st.can_trigger(t_week2));

        // Shown #3 and dismissed via 'x' -> permanently closed, 4th appearance impossible
        st.record_shown(t_week2);
        assert_eq!(st.shown_count, 3);
        st.apply_dismiss_later(t_week2 + 2, true);
        assert_eq!(st.state, StarPromptStatus::DismissedForever);
        assert!(!st.can_trigger(t_week2 + 10 * STAR_PROMPT_SEVEN_DAYS_SECS));

        // 7-day + >=3 fallback check
        let mut fb = StarPromptState {
            optimize_count: 3,
            first_launch_at: t0,
            state: StarPromptStatus::Pending,
            shown_count: 0,
            last_shown_at: 0,
        };
        assert!(!fb.can_trigger(t0 + STAR_PROMPT_SEVEN_DAYS_SECS - 1));
        assert!(fb.can_trigger(t0 + STAR_PROMPT_SEVEN_DAYS_SECS));
        fb.apply_open_star(t0 + STAR_PROMPT_SEVEN_DAYS_SECS + 10);
        assert_eq!(fb.state, StarPromptStatus::Done);
        assert!(!fb.can_trigger(t0 + 30 * STAR_PROMPT_SEVEN_DAYS_SECS));

        // Legacy v2.1.8 config with 50 prior magic optimizations starts star_prompt.optimize_count at 0
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("sena-prefs-star-leg-{}-{seq}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let legacy_v218 = serde_json::json!({
            "schemaVersion": 2,
            "autoClearOnOpen": true,
            "agentBridgeEnabled": true,
            "magicOptimize": {
                "enabled": true,
                "consentGranted": true,
                "stats": { "exposures": 80, "triggered": 55, "succeeded": 50, "fallbackCopied": 2, "undone": 3, "autoMuted": 0 }
            },
            "onboarding": { "status": "completed", "updatedAtMs": 1000 }
        });
        fs::write(
            preferences_path(&dir),
            serde_json::to_vec_pretty(&legacy_v218).unwrap(),
        )
        .unwrap();
        let loaded = load_preferences_internal(&dir, false);
        assert_eq!(loaded.preferences.star_prompt.optimize_count, 0);
        assert!(loaded.preferences.star_prompt.first_launch_at > 0);
        assert!(!loaded.preferences.star_prompt.can_trigger(now_unix_secs()));

        // Verify exact spec snake_case JSON keys on disk
        let raw_disk: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(preferences_path(&dir)).unwrap()).unwrap();
        assert_eq!(raw_disk["star_prompt"]["optimize_count"], 0);
        assert_eq!(raw_disk["star_prompt"]["state"], "pending");
        assert_eq!(raw_disk["star_prompt"]["shown_count"], 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn install_client_id_sanitizer_enforces_relay_16_to_128_charset_contract() {
        assert!(is_valid_install_client_id(&generate_install_client_id()));
        assert!(is_valid_install_client_id("device_alpha-0001_valid"));
        assert!(!is_valid_install_client_id(""));
        assert!(!is_valid_install_client_id("short-12chars"));
        assert!(!is_valid_install_client_id("invalid space in client id 1234"));
        assert!(!is_valid_install_client_id(&"x".repeat(129)));

        let mut bad = StoredUserPreferences {
            install_client_id: "too-short-9".to_string(),
            ..StoredUserPreferences::default()
        };
        bad = bad.sanitized();
        assert!(is_valid_install_client_id(&bad.install_client_id));

        let valid_custom = "sena_device_id_custom_2026_abcd1234";
        let kept = StoredUserPreferences {
            install_client_id: format!("  {valid_custom}  "),
            ..StoredUserPreferences::default()
        }
        .sanitized();
        assert_eq!(kept.install_client_id, valid_custom);
    }
}
