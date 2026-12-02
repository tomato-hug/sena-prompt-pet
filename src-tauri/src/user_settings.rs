use crate::audio_engine::AudioSettings;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const PREFS_FILENAME: &str = "user_preferences.json";
const MAX_PREFS_BYTES: u64 = 256 * 1024;
pub const DEFAULT_MAGIC_SHORTCUT: &str = "Alt+E";
static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredUserPreferences {
    #[serde(default = "default_true")]
    pub auto_clear_on_open: bool,
    #[serde(default = "default_true")]
    pub agent_bridge_enabled: bool,
    #[serde(default)]
    pub audio: AudioSettings,
    #[serde(default)]
    pub magic_optimize: MagicOptimizeSettings,
    /// Mirrors frontend user assets (modelSettings, customPersonas, locale, thinkingDepthMap)
    /// inside ~/Library/Application Support/com.sena.promptpet/ so WebView cache resets never lose data.
    #[serde(default)]
    pub client_profile: serde_json::Value,
}

impl Default for StoredUserPreferences {
    fn default() -> Self {
        Self {
            auto_clear_on_open: true,
            agent_bridge_enabled: true,
            audio: AudioSettings::default(),
            magic_optimize: MagicOptimizeSettings::default(),
            client_profile: serde_json::Value::Null,
        }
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

pub fn load_preferences(dir: &Path) -> LoadedUserPreferences {
    let path = preferences_path(dir);
    let Ok(file) = OpenOptions::new().read(true).open(&path) else {
        return LoadedUserPreferences {
            exists_on_disk: false,
            preferences: StoredUserPreferences::default(),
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

    match serde_json::from_slice::<StoredUserPreferences>(&bytes) {
        Ok(mut prefs) => {
            prefs.audio = prefs.audio.sanitized();
            prefs.magic_optimize = prefs.magic_optimize.sanitized();
            LoadedUserPreferences {
                exists_on_disk: true,
                preferences: prefs,
            }
        }
        Err(_) => LoadedUserPreferences {
            exists_on_disk: false,
            preferences: StoredUserPreferences::default(),
        },
    }
}

pub fn save_preferences(
    dir: &Path,
    mut prefs: StoredUserPreferences,
) -> io::Result<StoredUserPreferences> {
    prefs.audio = prefs.audio.sanitized();
    prefs.magic_optimize = prefs.magic_optimize.sanitized();
    let payload = serde_json::to_vec_pretty(&prefs)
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
    Ok(prefs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_preferences_round_trip_and_sanitize_audio_and_magic_settings() {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("sena-prefs-test-{}-{seq}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();

        let initial = load_preferences(&dir);
        assert!(!initial.exists_on_disk);
        assert!(initial.preferences.auto_clear_on_open);
        assert!(initial.preferences.agent_bridge_enabled);
        assert!(initial.preferences.magic_optimize.enabled);
        assert!(!initial.preferences.magic_optimize.consent_granted);
        assert_eq!(initial.preferences.magic_optimize.idle_threshold_secs, 10);
        assert_eq!(initial.preferences.magic_optimize.shortcut, "Alt+E");
        assert_eq!(initial.preferences.magic_optimize.triage_mode, "auto");

        let mut custom = StoredUserPreferences {
            auto_clear_on_open: false,
            agent_bridge_enabled: false,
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
            client_profile: serde_json::json!({
                "locale": "zh-CN",
                "customPersonas": [{ "id": "custom_1", "name": "Rust 專家" }]
            }),
        };
        custom = save_preferences(&dir, custom).unwrap();
        assert_eq!(custom.audio.typing_volume, 1.0);
        assert_eq!(custom.audio.interaction_volume, 0.0);
        assert_eq!(custom.magic_optimize.idle_threshold_secs, 30);
        assert_eq!(custom.magic_optimize.shortcut, "Alt+E");
        assert_eq!(custom.magic_optimize.thinking_mode, "auto");
        assert_eq!(custom.magic_optimize.triage_mode, "auto");
        assert!(custom.magic_optimize.consent_granted);

        let reloaded = load_preferences(&dir);
        assert!(reloaded.exists_on_disk);
        assert!(!reloaded.preferences.auto_clear_on_open);
        assert!(reloaded.preferences.magic_optimize.consent_granted);
        assert_eq!(reloaded.preferences.magic_optimize.idle_threshold_secs, 30);
        assert_eq!(reloaded.preferences.magic_optimize.stats.succeeded, 2);
        assert_eq!(reloaded.preferences.client_profile["locale"], "zh-CN");

        let _ = fs::remove_dir_all(&dir);
    }
}
