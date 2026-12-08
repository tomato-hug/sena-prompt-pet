use crate::credential_store;
use crate::minisign_verify::sha256;
use crate::user_settings;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DEVICE_ANCHOR_KEYCHAIN_SERVICE: &str = "com.sena.promptpet.device_anchor";
pub const DEVICE_ANCHOR_KEYCHAIN_ACCOUNT: &str = "device_identity_v1";
const DEVICE_ANCHOR_VAULT_FILENAME: &str = "device_anchor.vault.json";

const HW_DIGEST_HMAC_SALT: &[u8] = b"SenaPromptPet::DeviceHwDigest::v1::Salt2026";
const ANCHOR_DERIVE_HMAC_SALT: &[u8] = b"SenaPromptPet::AnchorIdDerive::v1";

const ACTIVATE_OPPORTUNISTIC_TIMEOUT: Duration = Duration::from_millis(2500);
const ACTIVATE_FORCED_TIMEOUT: Duration = Duration::from_secs(5);
const NEGATIVE_ACTIVATE_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const FORCED_REFRESH_COOLDOWN: Duration = Duration::from_secs(5 * 60);

const MIN_VALID_SERVER_EPOCH_MS: u64 = 1_700_000_000_000;
const MAX_VALID_SERVER_EPOCH_MS: u64 = 4_102_444_800_000;

static IDEMPOTENCY_SEQ: AtomicU64 = AtomicU64::new(1);
static HARDWARE_IDENTITY_CACHE: OnceLock<(String, Option<String>)> = OnceLock::new();
static RUNTIME_CONFIG_DIR: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
static RUNTIME_ANCHOR_STATE: OnceLock<Mutex<RuntimeAnchorMemory>> = OnceLock::new();
static MONOTONIC_CLOCK_ANCHOR: OnceLock<Mutex<Option<MonotonicServerClockAnchor>>> =
    OnceLock::new();

#[derive(Debug, Default)]
struct RuntimeAnchorMemory {
    record: Option<PersistedDeviceAnchorRecord>,
    negative_activate_until: Option<Instant>,
    last_forced_refresh_at: Option<Instant>,
}

#[derive(Debug, Clone, Copy)]
struct MonotonicServerClockAnchor {
    base_server_epoch_ms: u64,
    captured_instant: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedDeviceAnchorRecord {
    pub version: u32,
    pub anchor_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hw_digest: Option<String>,
    #[serde(default)]
    pub token_issued_at_ms: u64,
    #[serde(default)]
    pub updated_at_ms: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SealedDeviceAnchorEnvelope {
    version: u32,
    #[serde(default)]
    sealed_hex: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAnchorStatus {
    pub anchor_id: String,
    pub platform: String,
    pub has_hardware_digest: bool,
    pub hw_digest_prefix: Option<String>,
    pub has_device_token: bool,
    pub clock_calibrated: bool,
    pub clock_offset_ms: i64,
    pub calibrated_server_epoch_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ServerClockSnapshot {
    pub calibrated: bool,
    pub server_epoch_ms: u64,
    pub offset_ms: i64,
}

#[derive(Debug, Clone)]
pub struct RelayRequestAuthContext {
    pub anchor_id: String,
    pub bearer_credential: String,
    pub device_token: Option<String>,
    pub hw_digest: Option<String>,
    pub idempotency_key: String,
    pub scene: String,
}

pub trait KeychainStore: Send + Sync {
    fn get(&self, service: &str, account: &str) -> Option<String>;
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    #[allow(dead_code)]
    fn delete(&self, service: &str, account: &str) -> Result<(), String>;
}

pub struct OsKeychainStore;

impl KeychainStore for OsKeychainStore {
    fn get(&self, service: &str, account: &str) -> Option<String> {
        if !production_os_keychain_enabled() {
            return None;
        }
        credential_store::os_keychain_get(service, account)
    }

    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        if !production_os_keychain_enabled() {
            return Ok(());
        }
        credential_store::os_keychain_set(service, account, secret)
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
        if !production_os_keychain_enabled() {
            return Ok(());
        }
        credential_store::os_keychain_delete(service, account)
    }
}

fn production_os_keychain_enabled() -> bool {
    !cfg!(test)
        && std::env::var("SENA_DISABLE_DEVICE_KEYCHAIN")
            .ok()
            .as_deref()
            != Some("1")
}

pub fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    const BLOCK_LEN: usize = 64;
    let mut key_block = [0u8; BLOCK_LEN];
    if key.len() > BLOCK_LEN {
        let hashed = sha256(key);
        key_block[..32].copy_from_slice(&hashed);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut ipad_msg = Vec::with_capacity(BLOCK_LEN + data.len());
    for &b in &key_block {
        ipad_msg.push(b ^ 0x36);
    }
    ipad_msg.extend_from_slice(data);
    let inner_hash = sha256(&ipad_msg);

    let mut opad_msg = [0u8; BLOCK_LEN + 32];
    for (i, &b) in key_block.iter().enumerate() {
        opad_msg[i] = b ^ 0x5c;
    }
    opad_msg[BLOCK_LEN..].copy_from_slice(&inner_hash);
    sha256(&opad_msg)
}

pub fn bytes_to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn platform_tag() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        std::env::consts::OS
    }
}

pub fn canonicalize_raw_hardware_id(raw: &str) -> Option<String> {
    let trimmed = raw
        .trim()
        .trim_matches(|c| matches!(c, '"' | '\'' | '{' | '}'))
        .trim();
    if trimmed.is_empty() || trimmed.len() > 256 {
        return None;
    }
    let upper = trimmed.to_ascii_uppercase();
    let alnum: String = upper
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    if alnum.len() < 8 {
        return None;
    }
    if alnum.bytes().all(|b| b == b'0') || alnum.bytes().all(|b| b == b'F') {
        return None;
    }
    Some(upper)
}

pub fn compute_salted_hardware_digest(platform: &str, raw_hw_id: &str) -> Option<String> {
    let canonical = canonicalize_raw_hardware_id(raw_hw_id)?;
    let plat = platform.trim().to_ascii_lowercase();
    let payload = format!("{plat}:{canonical}");
    let mac = hmac_sha256(HW_DIGEST_HMAC_SALT, payload.as_bytes());
    Some(bytes_to_hex(&mac))
}

pub fn is_valid_hw_digest(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn derive_hardware_bound_anchor_id(hw_digest: &str) -> Option<String> {
    let clean = hw_digest.trim().to_ascii_lowercase();
    if !is_valid_hw_digest(&clean) {
        return None;
    }
    let derived = hmac_sha256(ANCHOR_DERIVE_HMAC_SALT, clean.as_bytes());
    let hex = bytes_to_hex(&derived);
    Some(format!("sena_hw_{}", &hex[..40]))
}

pub fn parse_macos_ioreg_uuid(output: &str) -> Option<String> {
    for line in output.lines() {
        if !line.contains("IOPlatformUUID") {
            continue;
        }
        if let Some((_, rhs)) = line.split_once('=') {
            if let Some(canon) = canonicalize_raw_hardware_id(rhs) {
                return Some(canon);
            }
        }
    }
    None
}

pub fn parse_windows_reg_machine_guid(output: &str) -> Option<String> {
    for line in output.lines() {
        let trimmed = line.trim();
        if !trimmed.to_ascii_lowercase().contains("machineguid") {
            continue;
        }
        let tokens: Vec<&str> = trimmed.split_whitespace().collect();
        if let Some(last) = tokens.last() {
            if !last.eq_ignore_ascii_case("REG_SZ") && !last.eq_ignore_ascii_case("MachineGuid") {
                if let Some(canon) = canonicalize_raw_hardware_id(last) {
                    return Some(canon);
                }
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn extract_platform_hardware_uuid() -> Option<String> {
    if let Some(uuid) = macos_iokit_platform_uuid() {
        if let Some(canon) = canonicalize_raw_hardware_id(&uuid) {
            return Some(canon);
        }
    }
    let out = std::process::Command::new("/usr/sbin/ioreg")
        .args(["-rd1", "-c", "IOPlatformExpertDevice"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_macos_ioreg_uuid(&stdout)
}

#[cfg(target_os = "macos")]
fn macos_iokit_platform_uuid() -> Option<String> {
    use std::ffi::{c_char, c_void};
    use std::ptr;

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFIndex = isize;
    type MachPort = u32;
    type IoObject = u32;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_IO_MAIN_PORT_DEFAULT: MachPort = 0;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: CFIndex,
            encoding: u32,
        ) -> u8;
        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOServiceMatching(name: *const c_char) -> CFDictionaryRef;
        fn IOServiceGetMatchingService(
            main_port: MachPort,
            matching: CFDictionaryRef,
        ) -> IoObject;
        fn IORegistryEntryCreateCFProperty(
            entry: IoObject,
            key: CFStringRef,
            allocator: CFAllocatorRef,
            options: u32,
        ) -> CFTypeRef;
        fn IOObjectRelease(object: IoObject) -> i32;
    }

    unsafe {
        let matching = IOServiceMatching(b"IOPlatformExpertDevice\0".as_ptr().cast());
        if matching.is_null() {
            return None;
        }
        let service = IOServiceGetMatchingService(K_IO_MAIN_PORT_DEFAULT, matching);
        if service == 0 {
            return None;
        }
        let key_bytes = b"IOPlatformUUID";
        let cf_key = CFStringCreateWithBytes(
            ptr::null(),
            key_bytes.as_ptr(),
            key_bytes.len() as CFIndex,
            K_CF_STRING_ENCODING_UTF8,
            0,
        );
        if cf_key.is_null() {
            let _ = IOObjectRelease(service);
            return None;
        }
        let cf_prop = IORegistryEntryCreateCFProperty(service, cf_key, ptr::null(), 0);
        CFRelease(cf_key);
        let _ = IOObjectRelease(service);
        if cf_prop.is_null() {
            return None;
        }
        let mut buf = [0u8; 128];
        let ok = CFStringGetCString(
            cf_prop,
            buf.as_mut_ptr().cast(),
            buf.len() as CFIndex,
            K_CF_STRING_ENCODING_UTF8,
        );
        CFRelease(cf_prop);
        if ok == 0 {
            return None;
        }
        let nul_pos = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
        String::from_utf8(buf[..nul_pos].to_vec()).ok()
    }
}

#[cfg(target_os = "windows")]
fn extract_platform_hardware_uuid() -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let out = std::process::Command::new("reg")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "query",
            r"HKLM\SOFTWARE\Microsoft\Cryptography",
            "/v",
            "MachineGuid",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_windows_reg_machine_guid(&stdout)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn extract_platform_hardware_uuid() -> Option<String> {
    for candidate in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(raw) = fs::read_to_string(candidate) {
            if let Some(canon) = canonicalize_raw_hardware_id(&raw) {
                return Some(canon);
            }
        }
    }
    None
}

pub fn cached_platform_hardware_digest() -> (&'static str, Option<String>) {
    let plat = platform_tag();
    let (_, ref digest) = *HARDWARE_IDENTITY_CACHE.get_or_init(|| {
        let digest = extract_platform_hardware_uuid()
            .and_then(|raw_uuid| compute_salted_hardware_digest(plat, &raw_uuid));
        (plat.to_string(), digest)
    });
    (plat, digest.clone())
}

fn config_dir_slot() -> &'static Mutex<Option<PathBuf>> {
    RUNTIME_CONFIG_DIR.get_or_init(|| Mutex::new(None))
}

fn anchor_memory_slot() -> &'static Mutex<RuntimeAnchorMemory> {
    RUNTIME_ANCHOR_STATE.get_or_init(|| Mutex::new(RuntimeAnchorMemory::default()))
}

fn clock_anchor_slot() -> &'static Mutex<Option<MonotonicServerClockAnchor>> {
    MONOTONIC_CLOCK_ANCHOR.get_or_init(|| Mutex::new(None))
}

pub fn set_runtime_config_dir(dir: PathBuf) {
    if let Ok(mut guard) = config_dir_slot().lock() {
        *guard = Some(dir);
    }
}

fn get_runtime_config_dir() -> Option<PathBuf> {
    config_dir_slot().lock().ok().and_then(|g| g.clone())
}

fn anchor_vault_path(config_dir: &Path) -> PathBuf {
    config_dir.join(DEVICE_ANCHOR_VAULT_FILENAME)
}

fn read_sealed_anchor_vault(config_dir: &Path) -> Option<PersistedDeviceAnchorRecord> {
    let bytes = fs::read(anchor_vault_path(config_dir)).ok()?;
    let env: SealedDeviceAnchorEnvelope = serde_json::from_slice(&bytes).ok()?;
    let json_str = credential_store::unseal_payload(&env.sealed_hex);
    if json_str.trim().is_empty() {
        return None;
    }
    let rec: PersistedDeviceAnchorRecord = serde_json::from_str(&json_str).ok()?;
    user_settings::is_valid_install_client_id(&rec.anchor_id).then_some(rec)
}

fn write_sealed_anchor_vault(
    config_dir: &Path,
    record: &PersistedDeviceAnchorRecord,
) -> Result<(), String> {
    fs::create_dir_all(config_dir)
        .map_err(|e| format!("Failed to create device anchor directory: {e}"))?;
    let plain = serde_json::to_string(record)
        .map_err(|e| format!("Failed to serialize device anchor record: {e}"))?;
    let env = SealedDeviceAnchorEnvelope {
        version: 1,
        sealed_hex: credential_store::seal_payload(&plain),
    };
    let payload = serde_json::to_vec_pretty(&env)
        .map_err(|e| format!("Failed to serialize sealed anchor envelope: {e}"))?;
    let target = anchor_vault_path(config_dir);
    let tmp = config_dir.join(".device_anchor.vault.json.tmp");
    {
        let mut opts = fs::OpenOptions::new();
        opts.create(true).write(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp)
            .map_err(|e| format!("Failed to open temp device anchor vault: {e}"))?;
        file.write_all(&payload)
            .map_err(|e| format!("Failed to write temp device anchor vault: {e}"))?;
        let _ = file.sync_all();
    }
    fs::rename(&tmp, &target)
        .map_err(|e| format!("Failed to commit device anchor vault: {e}"))?;
    Ok(())
}

fn sanitize_device_token(raw: Option<String>) -> Option<String> {
    let trimmed = raw?.trim().to_string();
    if trimmed.len() < 16 || trimmed.len() > 512 {
        return None;
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return None;
    }
    Some(trimmed)
}

fn persist_record_everywhere(
    config_dir: Option<&Path>,
    store: &dyn KeychainStore,
    record: &PersistedDeviceAnchorRecord,
) {
    if let Ok(json) = serde_json::to_string(record) {
        let _ = store.set(
            DEVICE_ANCHOR_KEYCHAIN_SERVICE,
            DEVICE_ANCHOR_KEYCHAIN_ACCOUNT,
            &json,
        );
    }
    if let Some(dir) = config_dir {
        let _ = write_sealed_anchor_vault(dir, record);
    }
}

pub fn resolve_or_init_device_anchor_with_store(
    config_dir: Option<&Path>,
    existing_disk_client_id: Option<&str>,
    hw_digest: Option<&str>,
    store: &dyn KeychainStore,
    now_ms: u64,
) -> PersistedDeviceAnchorRecord {
    let valid_hw = hw_digest
        .map(str::trim)
        .filter(|s| is_valid_hw_digest(s))
        .map(|s| s.to_ascii_lowercase());

    if let Some(raw_kc) = store.get(
        DEVICE_ANCHOR_KEYCHAIN_SERVICE,
        DEVICE_ANCHOR_KEYCHAIN_ACCOUNT,
    ) {
        if let Ok(mut rec) = serde_json::from_str::<PersistedDeviceAnchorRecord>(&raw_kc) {
            let trimmed_anchor = rec.anchor_id.trim().to_string();
            if user_settings::is_valid_install_client_id(&trimmed_anchor) {
                rec.anchor_id = trimmed_anchor;
                rec.device_token = sanitize_device_token(rec.device_token);
                let mut mutated = false;
                if rec.hw_digest != valid_hw && valid_hw.is_some() {
                    rec.hw_digest = valid_hw;
                    rec.updated_at_ms = now_ms;
                    mutated = true;
                }
                if mutated {
                    persist_record_everywhere(config_dir, store, &rec);
                } else if let Some(dir) = config_dir {
                    if !anchor_vault_path(dir).exists() {
                        let _ = write_sealed_anchor_vault(dir, &rec);
                    }
                }
                return rec;
            }
        }
    }

    if let Some(dir) = config_dir {
        if let Some(mut rec) = read_sealed_anchor_vault(dir) {
            rec.device_token = sanitize_device_token(rec.device_token);
            if valid_hw.is_some() && rec.hw_digest != valid_hw {
                rec.hw_digest = valid_hw;
                rec.updated_at_ms = now_ms;
            }
            persist_record_everywhere(config_dir, store, &rec);
            return rec;
        }
    }

    let chosen_anchor_id = existing_disk_client_id
        .map(str::trim)
        .filter(|cid| user_settings::is_valid_install_client_id(cid))
        .map(str::to_string)
        .or_else(|| {
            valid_hw
                .as_deref()
                .and_then(derive_hardware_bound_anchor_id)
        })
        .unwrap_or_else(user_settings::generate_install_client_id);

    let record = PersistedDeviceAnchorRecord {
        version: 1,
        anchor_id: chosen_anchor_id,
        device_token: None,
        hw_digest: valid_hw,
        token_issued_at_ms: 0,
        updated_at_ms: now_ms,
    };
    persist_record_everywhere(config_dir, store, &record);
    record
}

pub fn ensure_runtime_device_anchor(
    config_dir: Option<&Path>,
    existing_disk_client_id: Option<&str>,
) -> PersistedDeviceAnchorRecord {
    if let Some(dir) = config_dir {
        set_runtime_config_dir(dir.to_path_buf());
    }
    if let Ok(guard) = anchor_memory_slot().lock() {
        if let Some(ref existing) = guard.record {
            return existing.clone();
        }
    }
    let (_, hw_digest) = cached_platform_hardware_digest();
    let effective_dir = config_dir
        .map(Path::to_path_buf)
        .or_else(get_runtime_config_dir);
    let now_ms = user_settings::now_unix_ms();
    let resolved = resolve_or_init_device_anchor_with_store(
        effective_dir.as_deref(),
        existing_disk_client_id,
        hw_digest.as_deref(),
        &OsKeychainStore,
        now_ms,
    );
    if let Ok(mut guard) = anchor_memory_slot().lock() {
        guard.record = Some(resolved.clone());
    }
    resolved
}

pub fn cached_or_fallback_anchor_id(fallback_client_id: &str) -> String {
    if let Ok(guard) = anchor_memory_slot().lock() {
        if let Some(ref rec) = guard.record {
            if user_settings::is_valid_install_client_id(&rec.anchor_id) {
                return rec.anchor_id.clone();
            }
        }
    }
    let dir = get_runtime_config_dir();
    let existing = user_settings::is_valid_install_client_id(fallback_client_id)
        .then_some(fallback_client_id.trim());
    ensure_runtime_device_anchor(dir.as_deref(), existing).anchor_id
}

pub fn get_device_anchor_status(
    config_dir: Option<&Path>,
    existing_disk_client_id: Option<&str>,
) -> DeviceAnchorStatus {
    let (plat, _) = cached_platform_hardware_digest();
    let rec = ensure_runtime_device_anchor(config_dir, existing_disk_client_id);
    let local_now_ms = user_settings::now_unix_ms();
    let clock = current_calibrated_server_clock(local_now_ms);
    let hw_prefix = rec
        .hw_digest
        .as_deref()
        .filter(|d| d.len() >= 12)
        .map(|d| d[..12].to_string());
    DeviceAnchorStatus {
        anchor_id: rec.anchor_id,
        platform: plat.to_string(),
        has_hardware_digest: rec.hw_digest.is_some(),
        hw_digest_prefix: hw_prefix,
        has_device_token: rec.device_token.is_some(),
        clock_calibrated: clock.calibrated,
        clock_offset_ms: clock.offset_ms,
        calibrated_server_epoch_ms: clock.server_epoch_ms,
    }
}

pub fn normalize_relay_activate_url(raw_base: &str) -> Option<String> {
    let mut trimmed = raw_base.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return None;
    }
    if let Some(stripped) = trimmed.strip_suffix("/chat/completions") {
        trimmed = stripped.trim_end_matches('/');
    }
    if trimmed.ends_with("/device/activate") {
        Some(trimmed.to_string())
    } else {
        Some(format!("{trimmed}/device/activate"))
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActivateDeviceResponse {
    #[serde(default)]
    device_token: Option<String>,
    #[serde(default)]
    anchor_id: Option<String>,
    #[serde(default)]
    server_epoch_ms: Option<u64>,
}

async fn request_device_token_activation(
    api_base_url: &str,
    record: &PersistedDeviceAnchorRecord,
    timeout: Duration,
) -> Option<PersistedDeviceAnchorRecord> {
    let activate_url = normalize_relay_activate_url(api_base_url)?;
    let (plat, _) = cached_platform_hardware_digest();

    let client = reqwest::Client::builder()
        .connect_timeout(timeout)
        .timeout(timeout)
        .build()
        .ok()?;

    let mut req = client
        .post(&activate_url)
        .header("X-Sena-Device-Id", &record.anchor_id)
        .header("X-Sena-Client-Version", env!("CARGO_PKG_VERSION"));
    if let Some(ref hw) = record.hw_digest {
        req = req.header("X-Sena-Hw-Digest", hw);
    }

    let resp = req
        .json(&serde_json::json!({
            "anchorId": record.anchor_id,
            "hwDigest": record.hw_digest,
            "platform": plat,
            "appVersion": env!("CARGO_PKG_VERSION"),
        }))
        .send()
        .await
        .ok()?;

    let status = resp.status();
    let headers = resp.headers().clone();
    let body_bytes = resp.bytes().await.unwrap_or_default();
    let body_str = String::from_utf8_lossy(&body_bytes);
    let local_now_ms = user_settings::now_unix_ms();
    let _ = observe_server_clock(&headers, Some(&body_str), local_now_ms);

    if !status.is_success() {
        return None;
    }

    let parsed: ActivateDeviceResponse = serde_json::from_str(&body_str).ok()?;
    if let Some(epoch) = parsed.server_epoch_ms {
        record_server_epoch_sample(epoch);
    }
    let token = sanitize_device_token(parsed.device_token)?;
    let mut updated = record.clone();
    if let Some(server_anchor) = parsed
        .anchor_id
        .as_deref()
        .map(str::trim)
        .filter(|id| user_settings::is_valid_install_client_id(id))
    {
        updated.anchor_id = server_anchor.to_string();
    }
    updated.device_token = Some(token);
    updated.token_issued_at_ms = current_calibrated_server_clock(local_now_ms).server_epoch_ms;
    updated.updated_at_ms = local_now_ms;

    let dir = get_runtime_config_dir();
    persist_record_everywhere(dir.as_deref(), &OsKeychainStore, &updated);
    if let Ok(mut guard) = anchor_memory_slot().lock() {
        guard.record = Some(updated.clone());
        guard.negative_activate_until = None;
    }
    Some(updated)
}

pub fn sanitize_relay_scene(raw: Option<&str>) -> String {
    match raw.map(str::trim).unwrap_or("") {
        "panel_optimize" => "panel_optimize".to_string(),
        "magic_cast" => "magic_cast".to_string(),
        "connection_ping" => "connection_ping".to_string(),
        "onboarding_practice" => "onboarding_practice".to_string(),
        _ => "panel_optimize".to_string(),
    }
}

pub async fn prepare_relay_auth_context(
    api_base_url: &str,
    fallback_client_id: &str,
    idempotency_key: Option<&str>,
    scene: Option<&str>,
) -> RelayRequestAuthContext {
    let dir = get_runtime_config_dir();
    let existing = user_settings::is_valid_install_client_id(fallback_client_id)
        .then_some(fallback_client_id.trim());
    let mut rec = ensure_runtime_device_anchor(dir.as_deref(), existing);

    let should_try_activate = if rec.device_token.is_some() {
        false
    } else if let Ok(guard) = anchor_memory_slot().lock() {
        guard
            .negative_activate_until
            .map(|until| Instant::now() >= until)
            .unwrap_or(true)
    } else {
        false
    };

    if should_try_activate {
        if let Some(activated) =
            request_device_token_activation(api_base_url, &rec, ACTIVATE_OPPORTUNISTIC_TIMEOUT)
                .await
        {
            rec = activated;
        } else if let Ok(mut guard) = anchor_memory_slot().lock() {
            guard.negative_activate_until = Some(Instant::now() + NEGATIVE_ACTIVATE_CACHE_TTL);
        }
    }

    build_relay_auth_context_from_record(&rec, idempotency_key, scene)
}

pub async fn refresh_relay_token_on_401(
    api_base_url: &str,
    fallback_client_id: &str,
    same_idempotency_key: &str,
    scene: &str,
) -> RelayRequestAuthContext {
    let dir = get_runtime_config_dir();
    let existing = user_settings::is_valid_install_client_id(fallback_client_id)
        .then_some(fallback_client_id.trim());
    let mut rec = ensure_runtime_device_anchor(dir.as_deref(), existing);

    let can_force_refresh = if let Ok(mut guard) = anchor_memory_slot().lock() {
        if rec.device_token.is_some() {
            rec.device_token = None;
            rec.updated_at_ms = user_settings::now_unix_ms();
            guard.record = Some(rec.clone());
            persist_record_everywhere(dir.as_deref(), &OsKeychainStore, &rec);
        }
        let now = Instant::now();
        let allowed = guard
            .last_forced_refresh_at
            .map(|last| now.saturating_duration_since(last) >= FORCED_REFRESH_COOLDOWN)
            .unwrap_or(true);
        if allowed {
            guard.last_forced_refresh_at = Some(now);
        }
        allowed
    } else {
        false
    };

    if can_force_refresh {
        if let Some(activated) =
            request_device_token_activation(api_base_url, &rec, ACTIVATE_FORCED_TIMEOUT).await
        {
            rec = activated;
        } else if let Ok(mut guard) = anchor_memory_slot().lock() {
            guard.negative_activate_until = Some(Instant::now() + NEGATIVE_ACTIVATE_CACHE_TTL);
        }
    }

    build_relay_auth_context_from_record(&rec, Some(same_idempotency_key), Some(scene))
}

fn build_relay_auth_context_from_record(
    rec: &PersistedDeviceAnchorRecord,
    idempotency_key: Option<&str>,
    scene: Option<&str>,
) -> RelayRequestAuthContext {
    let anchor_id = rec.anchor_id.clone();
    let bearer_credential = rec
        .device_token
        .clone()
        .unwrap_or_else(|| anchor_id.clone());
    RelayRequestAuthContext {
        anchor_id,
        bearer_credential,
        device_token: rec.device_token.clone(),
        hw_digest: rec.hw_digest.clone(),
        idempotency_key: sanitize_or_mint_idempotency_key(idempotency_key),
        scene: sanitize_relay_scene(scene),
    }
}

pub fn is_valid_idempotency_key(raw: &str) -> bool {
    let trimmed = raw.trim();
    (16..=96).contains(&trimmed.len())
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn generate_idempotency_key() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x5E4A_2026_1208_0001);
    let pid = std::process::id() as u64;
    let seq = IDEMPOTENCY_SEQ.fetch_add(1, Ordering::Relaxed);
    let mut seed = [0u8; 24];
    seed[..8].copy_from_slice(&nanos.to_le_bytes());
    seed[8..16].copy_from_slice(&pid.to_le_bytes());
    seed[16..24].copy_from_slice(&seq.to_le_bytes());
    let digest = sha256(&seed);
    format!("idem_{}", &bytes_to_hex(&digest)[..32])
}

pub fn sanitize_or_mint_idempotency_key(raw: Option<&str>) -> String {
    match raw.map(str::trim) {
        Some(k) if is_valid_idempotency_key(k) => k.to_string(),
        _ => generate_idempotency_key(),
    }
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = year as i64 - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = month as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + (day as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + (doe as i64) - 719_468
}

fn month_from_abbrev(abbr: &str) -> Option<u32> {
    match abbr {
        "Jan" | "JAN" | "jan" => Some(1),
        "Feb" | "FEB" | "feb" => Some(2),
        "Mar" | "MAR" | "mar" => Some(3),
        "Apr" | "APR" | "apr" => Some(4),
        "May" | "MAY" | "may" => Some(5),
        "Jun" | "JUN" | "jun" => Some(6),
        "Jul" | "JUL" | "jul" => Some(7),
        "Aug" | "AUG" | "aug" => Some(8),
        "Sep" | "SEP" | "sep" => Some(9),
        "Oct" | "OCT" | "oct" => Some(10),
        "Nov" | "NOV" | "nov" => Some(11),
        "Dec" | "DEC" | "dec" => Some(12),
        _ => None,
    }
}

pub fn parse_http_date_to_unix_ms(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    let after_comma = trimmed
        .split_once(',')
        .map(|(_, rest)| rest.trim())
        .unwrap_or(trimmed);
    let parts: Vec<&str> = after_comma.split_whitespace().collect();
    if parts.len() < 5 {
        return None;
    }
    let tz = parts[4];
    if !tz.eq_ignore_ascii_case("GMT")
        && !tz.eq_ignore_ascii_case("UTC")
        && tz != "+0000"
        && tz != "Z"
    {
        return None;
    }
    let day: u32 = parts[0].parse().ok()?;
    let month = month_from_abbrev(parts[1])?;
    let year: i32 = parts[2].parse().ok()?;
    if !(1970..=2100).contains(&year) || !(1..=31).contains(&day) {
        return None;
    }

    let mut hms = parts[3].split(':');
    let hour: u32 = hms.next()?.parse().ok()?;
    let minute: u32 = hms.next()?.parse().ok()?;
    let second: u32 = hms.next()?.parse().ok()?;
    if hour > 23 || minute > 59 || second > 60 {
        return None;
    }

    let days = days_from_civil(year, month, day);
    if days < 0 {
        return None;
    }
    let total_secs = (days as u64)
        .checked_mul(86_400)?
        .checked_add((hour as u64) * 3_600 + (minute as u64) * 60 + (second.min(59) as u64))?;
    total_secs.checked_mul(1_000)
}

pub fn parse_server_time_value(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(num) = trimmed.parse::<u64>() {
        let ms = if (1_000_000_000..1_000_000_000_000).contains(&num) {
            num.saturating_mul(1_000)
        } else {
            num
        };
        if (MIN_VALID_SERVER_EPOCH_MS..=MAX_VALID_SERVER_EPOCH_MS).contains(&ms) {
            return Some(ms);
        }
        return None;
    }
    parse_http_date_to_unix_ms(trimmed)
        .filter(|&ms| (MIN_VALID_SERVER_EPOCH_MS..=MAX_VALID_SERVER_EPOCH_MS).contains(&ms))
}

pub fn extract_server_epoch_ms(
    headers: &reqwest::header::HeaderMap,
    body_opt: Option<&str>,
) -> Option<u64> {
    if let Some(val) = headers
        .get("x-sena-server-time")
        .and_then(|v| v.to_str().ok())
        .and_then(parse_server_time_value)
    {
        return Some(val);
    }

    if let Some(body) = body_opt {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) {
            let from_root = parsed["serverEpochMs"].as_u64();
            let from_quota = parsed["quota"]["serverEpochMs"].as_u64();
            if let Some(raw_num) = from_root.or(from_quota) {
                let ms = if (1_000_000_000..1_000_000_000_000).contains(&raw_num) {
                    raw_num * 1_000
                } else {
                    raw_num
                };
                if (MIN_VALID_SERVER_EPOCH_MS..=MAX_VALID_SERVER_EPOCH_MS).contains(&ms) {
                    return Some(ms);
                }
            }
        }
    }

    headers
        .get(reqwest::header::DATE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_http_date_to_unix_ms)
        .filter(|&ms| (MIN_VALID_SERVER_EPOCH_MS..=MAX_VALID_SERVER_EPOCH_MS).contains(&ms))
}

pub fn record_server_epoch_sample(server_epoch_ms: u64) -> Option<u64> {
    if !(MIN_VALID_SERVER_EPOCH_MS..=MAX_VALID_SERVER_EPOCH_MS).contains(&server_epoch_ms) {
        return None;
    }
    let anchor = MonotonicServerClockAnchor {
        base_server_epoch_ms: server_epoch_ms,
        captured_instant: Instant::now(),
    };
    if let Ok(mut guard) = clock_anchor_slot().lock() {
        *guard = Some(anchor);
    }
    Some(server_epoch_ms)
}

pub fn observe_server_clock(
    headers: &reqwest::header::HeaderMap,
    body_opt: Option<&str>,
    local_wall_now_ms: u64,
) -> Option<ServerClockSnapshot> {
    let server_epoch_ms = extract_server_epoch_ms(headers, body_opt)?;
    record_server_epoch_sample(server_epoch_ms)?;
    Some(ServerClockSnapshot {
        calibrated: true,
        server_epoch_ms,
        offset_ms: (server_epoch_ms as i64).saturating_sub(local_wall_now_ms as i64),
    })
}

pub fn current_calibrated_server_clock(local_wall_now_ms: u64) -> ServerClockSnapshot {
    if let Ok(guard) = clock_anchor_slot().lock() {
        if let Some(anchor) = *guard {
            let elapsed_ms = anchor.captured_instant.elapsed().as_millis() as u64;
            let server_now = anchor.base_server_epoch_ms.saturating_add(elapsed_ms);
            return ServerClockSnapshot {
                calibrated: true,
                server_epoch_ms: server_now,
                offset_ms: (server_now as i64).saturating_sub(local_wall_now_ms as i64),
            };
        }
    }
    ServerClockSnapshot {
        calibrated: false,
        server_epoch_ms: local_wall_now_ms,
        offset_ms: 0,
    }
}
