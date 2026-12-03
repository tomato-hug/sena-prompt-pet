use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const DEFAULT_CONFIG: &str = include_str!("../../src/companion/default.json");
const MAX_CONFIG_BYTES: u64 = 256 * 1024;
const MAX_OVERLAY_BYTES: u64 = 128 * 1024;
const MAX_PACK_BYTES: u64 = 64 * 1024;
const MAX_PACK_FILES: usize = 24;
const ENABLED_FILENAME: &str = "companion-enabled.json";
const CUSTOM_OVERLAY_FILENAME: &str = "companion.custom.json";
const CUSTOM_BACKUP_FILENAME: &str = "companion.custom.backup.json";
const PACKS_DIRNAME: &str = "packs";
static TEMP_ID: AtomicU64 = AtomicU64::new(0);

pub const BUILTIN_PRESET_SPECS: [(&str, &str, &str, &str, &str); 6] = [
    (
        "fox_gentle",
        "🦊 温润白狐（默认）",
        "🦊 Gentle Fox (Default)",
        "耳朵在呢。",
        "I'm all ears.",
    ),
    (
        "sharp_reviewer",
        "🖋️ 毒舌主审",
        "🖋️ Sharp Reviewer",
        "先把目标讲人话。",
        "State the real goal first.",
    ),
    (
        "energetic_junior",
        "✨ 元气学妹",
        "✨ Peppy Junior",
        "灵感来啦，冲呀 (｡•̀ᴗ-)✧",
        "Spark incoming, let's go! (｡•̀ᴗ-)✧",
    ),
    (
        "guochao_keeper",
        "🍵 古风司辰",
        "🍵 Scroll Keeper",
        "墨已研妥，但凭落笔。",
        "Ink is ground; write at your ease.",
    ),
    (
        "minimal_hacker",
        "⌨️ 极简黑客",
        "⌨️ Zero-Noise Ops",
        "就绪。给上下文。",
        "Ready. Drop context.",
    ),
    (
        "lazy_nightowl",
        "🌙 慵懒夜猫",
        "🌙 Cozy Night-Owl",
        "慢点敲嘛，夜还长呢……",
        "Easy there... the night's still young.",
    ),
];

pub const TEMPO_SPECS: [(&str, &str, &str); 3] = [
    ("silent", "静默伴读（心流零打扰）", "Silent Focus (Flow Mode)"),
    ("balanced", "适度回应（默认推荐）", "Balanced Tempo (Default)"),
    ("lively", "热闹捧场（高频陪伴）", "Lively Cheer (Expressive)"),
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalPackFile {
    pub filename: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionDiskSnapshot {
    pub stamp: String,
    pub custom_overlay: Option<String>,
    pub legacy_override: Option<String>,
    pub external_packs: Vec<ExternalPackFile>,
    pub config_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuickOverlaySummary {
    pub active_preset_id: String,
    pub tempo_mode: String,
    pub mute_until_ms: Option<i64>,
}

impl Default for QuickOverlaySummary {
    fn default() -> Self {
        Self {
            active_preset_id: "fox_gentle".to_string(),
            tempo_mode: "balanced".to_string(),
            mute_until_ms: None,
        }
    }
}

pub fn config_path(dir: &Path) -> PathBuf {
    dir.join("companion.json")
}

pub fn custom_overlay_path(dir: &Path) -> PathBuf {
    dir.join(CUSTOM_OVERLAY_FILENAME)
}

pub fn custom_backup_path(dir: &Path) -> PathBuf {
    dir.join(CUSTOM_BACKUP_FILENAME)
}

pub fn packs_dir_path(dir: &Path) -> PathBuf {
    dir.join(PACKS_DIRNAME)
}

fn path_stamp(path: &Path) -> io::Result<String> {
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok("missing".into()),
        Err(err) => return Err(err),
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!(
            "{}-{}-{}-{}-{}-{}",
            meta.ino(),
            meta.len(),
            meta.mtime(),
            meta.mtime_nsec(),
            meta.ctime(),
            meta.ctime_nsec()
        ))
    }
    #[cfg(not(unix))]
    {
        Ok(format!("{}-{:?}", meta.len(), meta.modified()?))
    }
}

#[allow(dead_code)]
pub fn stamp(dir: &Path) -> io::Result<String> {
    path_stamp(&config_path(dir))
}

pub fn composite_stamp(dir: &Path) -> io::Result<String> {
    let base = path_stamp(&config_path(dir))?;
    let overlay = path_stamp(&custom_overlay_path(dir))?;
    let mut pack_stamps = Vec::new();
    let packs_dir = packs_dir_path(dir);
    if let Ok(entries) = fs::read_dir(&packs_dir) {
        let mut names: Vec<String> = entries
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|name| is_safe_pack_filename(name))
            .collect();
        names.sort();
        names.truncate(MAX_PACK_FILES);
        for name in names {
            let st = path_stamp(&packs_dir.join(&name)).unwrap_or_else(|_| "err".into());
            pack_stamps.push(format!("{name}:{st}"));
        }
    }
    Ok(format!("v2|{base}|{overlay}|{}", pack_stamps.join(",")))
}

pub fn is_safe_pack_filename(name: &str) -> bool {
    if name.len() <= ".senapack.json".len()
        || name.len() > 96
        || !name.ends_with(".senapack.json")
        || name.starts_with('.')
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
    {
        return false;
    }
    let stem = &name[..name.len() - ".senapack.json".len()];
    !stem.is_empty()
        && stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
}

fn read_bounded(path: &Path, limit: u64) -> io::Result<String> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(0x0004);
    }
    let file = options.open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() > limit {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "companion file is not a regular file within the size limit",
        ));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "companion file exceeds the size limit",
        ));
    }
    String::from_utf8(bytes).map_err(|err| io::Error::new(ErrorKind::InvalidData, err))
}

fn publish(path: &Path, value: &[u8], replace: bool) -> io::Result<()> {
    let dir = path.parent().ok_or(ErrorKind::InvalidInput)?;
    fs::create_dir_all(dir)?;
    let (temp, mut file) = loop {
        let id = TEMP_ID.fetch_add(1, Ordering::Relaxed);
        let temp = dir.join(format!(".sena-companion-{}-{id}.tmp", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&temp) {
            Ok(file) => break (temp, file),
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    };
    let result = (|| {
        file.write_all(value)?;
        file.sync_all()?;
        drop(file);
        if replace {
            fs::rename(&temp, path)
        } else {
            match fs::hard_link(&temp, path) {
                Err(err) if err.kind() == ErrorKind::AlreadyExists => Ok(()),
                result => result,
            }
        }
    })();
    let _ = fs::remove_file(temp);
    result
}

#[derive(Default)]
pub struct ConfigReader {
    seen_user_file: bool,
}

impl ConfigReader {
    pub fn read(&mut self, dir: &Path) -> io::Result<String> {
        let path = config_path(dir);
        match read_bounded(&path, MAX_CONFIG_BYTES) {
            Err(err) if err.kind() == ErrorKind::NotFound && !self.seen_user_file => {
                publish(&path, DEFAULT_CONFIG.as_bytes(), false)?;
                self.seen_user_file = true;
                read_bounded(&path, MAX_CONFIG_BYTES)
            }
            result => {
                self.seen_user_file |= result.is_ok()
                    || result
                        .as_ref()
                        .is_err_and(|err| err.kind() == ErrorKind::InvalidData);
                result
            }
        }
    }

    pub fn read_snapshot(&mut self, dir: &Path) -> io::Result<CompanionDiskSnapshot> {
        let custom_overlay = match read_bounded(&custom_overlay_path(dir), MAX_OVERLAY_BYTES) {
            Ok(raw) => Some(raw),
            Err(err) if err.kind() == ErrorKind::NotFound => None,
            Err(err) => return Err(err),
        };

        let legacy_raw = match self.read(dir) {
            Ok(raw) => Some(raw),
            Err(err) if err.kind() == ErrorKind::NotFound => None,
            Err(err) => {
                if custom_overlay.is_some() {
                    None
                } else {
                    return Err(err);
                }
            }
        };

        let legacy_override = legacy_raw.filter(|raw| raw.trim() != DEFAULT_CONFIG.trim());

        let mut external_packs = Vec::new();
        let packs_dir = packs_dir_path(dir);
        if let Ok(entries) = fs::read_dir(&packs_dir) {
            let mut names: Vec<String> = entries
                .filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|name| is_safe_pack_filename(name))
                .collect();
            names.sort();
            names.truncate(MAX_PACK_FILES);
            for filename in names {
                if let Ok(content) = read_bounded(&packs_dir.join(&filename), MAX_PACK_BYTES) {
                    external_packs.push(ExternalPackFile { filename, content });
                }
            }
        }

        let current_stamp = composite_stamp(dir)?;
        Ok(CompanionDiskSnapshot {
            stamp: current_stamp,
            custom_overlay,
            legacy_override,
            external_packs,
            config_dir: dir.to_string_lossy().into_owned(),
        })
    }
}

pub fn read_overlay_summary(dir: &Path) -> QuickOverlaySummary {
    let Ok(raw) = read_bounded(&custom_overlay_path(dir), MAX_OVERLAY_BYTES) else {
        return QuickOverlaySummary::default();
    };
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) else {
        return QuickOverlaySummary::default();
    };
    summary_from_map(&map)
}

fn summary_from_map(map: &Map<String, Value>) -> QuickOverlaySummary {
    let active_preset_id = map
        .get("activePresetId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("fox_gentle")
        .to_string();
    let tempo_mode = map
        .get("tempoMode")
        .and_then(|v| v.as_str())
        .filter(|s| matches!(*s, "silent" | "balanced" | "lively"))
        .unwrap_or("balanced")
        .to_string();
    let mute_until_ms = map.get("muteUntilMs").and_then(|v| v.as_i64());
    QuickOverlaySummary {
        active_preset_id,
        tempo_mode,
        mute_until_ms,
    }
}

fn default_overlay_map() -> Map<String, Value> {
    let Value::Object(map) = json!({
        "version": 2,
        "activePresetId": "fox_gentle",
        "tempoMode": "balanced",
        "muteUntilMs": Value::Null,
        "skinToneLinkEnabled": true,
        "activePackIds": [],
        "customPresets": [],
        "pinnedLines": [],
        "mutedLineIds": [],
        "starredLineIds": [],
    }) else {
        unreachable!()
    };
    map
}

pub fn mutate_overlay_quick(
    dir: &Path,
    preset_id: Option<&str>,
    tempo_mode: Option<&str>,
    toggle_mute_1h_now_ms: Option<i64>,
) -> io::Result<QuickOverlaySummary> {
    let mut map = read_bounded(&custom_overlay_path(dir), MAX_OVERLAY_BYTES)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| match v {
            Value::Object(m) => Some(m),
            _ => None,
        })
        .unwrap_or_else(default_overlay_map);

    map.insert("version".into(), json!(2));

    if let Some(pid) = preset_id {
        map.insert("activePresetId".into(), json!(pid));
        map.remove("overrides");
    }
    if let Some(tm) = tempo_mode {
        if matches!(tm, "silent" | "balanced" | "lively") {
            map.insert("tempoMode".into(), json!(tm));
        }
    }
    if let Some(now_ms) = toggle_mute_1h_now_ms {
        let currently_muted = map
            .get("muteUntilMs")
            .and_then(|v| v.as_i64())
            .is_some_and(|until| until > now_ms);
        if currently_muted {
            map.insert("muteUntilMs".into(), Value::Null);
        } else {
            map.insert("muteUntilMs".into(), json!(now_ms + 3_600_000));
        }
    }

    let serialized = serde_json::to_string_pretty(&Value::Object(map.clone()))
        .map_err(|err| io::Error::new(ErrorKind::InvalidData, err))?;
    save_custom_overlay(dir, &serialized)?;
    Ok(summary_from_map(&map))
}

pub fn preset_catchphrase_for_locale(preset_id: &str, is_en: bool) -> Option<&'static str> {
    BUILTIN_PRESET_SPECS
        .iter()
        .find(|spec| spec.0 == preset_id)
        .map(|spec| if is_en { spec.4 } else { spec.3 })
}

pub fn save_custom_overlay(dir: &Path, json: &str) -> io::Result<String> {
    if json.len() as u64 > MAX_OVERLAY_BYTES {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "companion custom overlay exceeds 128 KiB limit",
        ));
    }
    let parsed: Value = serde_json::from_str(json)
        .map_err(|err| io::Error::new(ErrorKind::InvalidData, err))?;
    if !parsed.is_object() {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "companion custom overlay must be a JSON object",
        ));
    }
    publish(&custom_overlay_path(dir), json.as_bytes(), true)?;
    composite_stamp(dir)
}

pub fn reset_custom_overlay_with_backup(dir: &Path) -> io::Result<String> {
    let overlay_path = custom_overlay_path(dir);
    if let Ok(existing) = read_bounded(&overlay_path, MAX_OVERLAY_BYTES) {
        let _ = publish(&custom_backup_path(dir), existing.as_bytes(), true);
    }
    match fs::remove_file(&overlay_path) {
        Ok(()) => {}
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => return Err(err),
    }
    composite_stamp(dir)
}

pub fn import_pack_file(dir: &Path, filename: &str, content: &str) -> io::Result<String> {
    let trimmed = filename.trim();
    let normalized = if trimmed.ends_with(".senapack.json") {
        trimmed.to_string()
    } else if trimmed.ends_with(".json") {
        format!("{}.senapack.json", &trimmed[..trimmed.len() - 5])
    } else {
        format!("{trimmed}.senapack.json")
    };
    if !is_safe_pack_filename(&normalized) {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "invalid .senapack.json filename",
        ));
    }
    if content.len() as u64 > MAX_PACK_BYTES {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "tone pack exceeds 64 KiB limit",
        ));
    }
    let parsed: Value = serde_json::from_str(content)
        .map_err(|err| io::Error::new(ErrorKind::InvalidData, err))?;
    if !parsed.is_object() {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "tone pack must be a JSON object",
        ));
    }
    let packs_dir = packs_dir_path(dir);
    fs::create_dir_all(&packs_dir)?;
    publish(&packs_dir.join(&normalized), content.as_bytes(), true)?;
    composite_stamp(dir)
}

pub fn delete_pack_file(dir: &Path, filename: &str) -> io::Result<String> {
    if !is_safe_pack_filename(filename) {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "invalid .senapack.json filename",
        ));
    }
    let target = packs_dir_path(dir).join(filename);
    match fs::remove_file(&target) {
        Ok(()) => {}
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => return Err(err),
    }
    composite_stamp(dir)
}

pub fn load_enabled(dir: &Path) -> bool {
    match read_bounded(&dir.join(ENABLED_FILENAME), 16) {
        Ok(raw) => serde_json::from_str::<bool>(&raw).unwrap_or(false),
        Err(err) => err.kind() == ErrorKind::NotFound,
    }
}

pub fn save_enabled(dir: &Path, enabled: bool) -> io::Result<()> {
    publish(
        &dir.join(ENABLED_FILENAME),
        if enabled { b"true" } else { b"false" },
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            let id = TEMP_ID.fetch_add(1, Ordering::Relaxed);
            let path =
                std::env::temp_dir().join(format!("sena-companion-{}-{id}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn concurrent_first_reads_publish_a_complete_default_and_preserve_user_edits() {
        let dir = TestDir::new();
        std::thread::scope(|scope| {
            for _ in 0..6 {
                scope.spawn(|| {
                    assert_eq!(
                        ConfigReader::default().read(&dir.0).unwrap(),
                        DEFAULT_CONFIG
                    )
                });
            }
        });
        let path = config_path(&dir.0);
        fs::write(&path, "user edit").unwrap();
        let mut reader = ConfigReader::default();
        assert_eq!(reader.read(&dir.0).unwrap(), "user edit");
        fs::remove_file(&path).unwrap();
        assert_eq!(reader.read(&dir.0).unwrap_err().kind(), ErrorKind::NotFound);
        assert!(!path.exists());
        fs::write(&path, "replaced by editor").unwrap();
        assert_eq!(reader.read(&dir.0).unwrap(), "replaced by editor");
    }

    #[test]
    fn limits_apply_before_editor_data_enters_the_webview() {
        let dir = TestDir::new();
        let path = config_path(&dir.0);
        fs::write(&path, vec![b'a'; MAX_CONFIG_BYTES as usize + 1]).unwrap();
        assert_eq!(
            ConfigReader::default().read(&dir.0).unwrap_err().kind(),
            ErrorKind::InvalidData
        );
        assert_eq!(path.metadata().unwrap().len(), MAX_CONFIG_BYTES + 1);
    }

    #[test]
    fn preference_is_a_separate_boolean_and_invalid_existing_state_fails_closed() {
        let dir = TestDir::new();
        assert!(load_enabled(&dir.0));
        save_enabled(&dir.0, false).unwrap();
        assert!(!load_enabled(&dir.0));
        save_enabled(&dir.0, true).unwrap();
        assert!(load_enabled(&dir.0));
        assert!(!config_path(&dir.0).exists());
        fs::write(dir.0.join(ENABLED_FILENAME), "{").unwrap();
        assert!(!load_enabled(&dir.0));
    }

    #[test]
    fn snapshot_distinguishes_default_seed_from_legacy_override_and_manages_overlay_and_packs() {
        let dir = TestDir::new();
        let mut reader = ConfigReader::default();

        let snap0 = reader.read_snapshot(&dir.0).unwrap();
        assert!(snap0.custom_overlay.is_none());
        assert!(snap0.legacy_override.is_none());
        assert!(snap0.external_packs.is_empty());

        fs::write(config_path(&dir.0), r#"{"version":1,"custom":true}"#).unwrap();
        let snap_legacy = reader.read_snapshot(&dir.0).unwrap();
        assert_eq!(
            snap_legacy.legacy_override.as_deref(),
            Some(r#"{"version":1,"custom":true}"#)
        );
        assert_ne!(snap_legacy.stamp, snap0.stamp);

        let overlay_json = r#"{"version":2,"activePresetId":"sharp_reviewer","pinnedLines":[{"id":"pin.1","text":"hi"}]}"#;
        let st1 = save_custom_overlay(&dir.0, overlay_json).unwrap();
        let snap_v2 = reader.read_snapshot(&dir.0).unwrap();
        assert_eq!(snap_v2.stamp, st1);

        let sum1 = mutate_overlay_quick(&dir.0, Some("guochao_keeper"), Some("silent"), Some(1_000)).unwrap();
        assert_eq!(sum1.active_preset_id, "guochao_keeper");
        assert_eq!(sum1.tempo_mode, "silent");
        assert_eq!(sum1.mute_until_ms, Some(3_601_000));
        let raw_after = fs::read_to_string(custom_overlay_path(&dir.0)).unwrap();
        assert!(raw_after.contains("pin.1"));

        let sum2 = mutate_overlay_quick(&dir.0, None, None, Some(2_000)).unwrap();
        assert_eq!(sum2.mute_until_ms, None);

        assert!(import_pack_file(&dir.0, "../evil.senapack.json", "{}").is_err());
        let pack_json = r#"{"format":"senapack-v1","id":"pack.demo","dialogue":[]}"#;
        import_pack_file(&dir.0, "demo_pack", pack_json).unwrap();
        let snap_pack = reader.read_snapshot(&dir.0).unwrap();
        assert_eq!(snap_pack.external_packs.len(), 1);
        assert_eq!(snap_pack.external_packs[0].filename, "demo_pack.senapack.json");

        delete_pack_file(&dir.0, "demo_pack.senapack.json").unwrap();
        assert!(reader.read_snapshot(&dir.0).unwrap().external_packs.is_empty());

        reset_custom_overlay_with_backup(&dir.0).unwrap();
        assert!(!custom_overlay_path(&dir.0).exists());
        assert!(custom_backup_path(&dir.0).exists());
    }
}
