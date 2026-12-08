use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const VAULT_FILE_NAME: &str = "credentials.vault.json";
const KEYCHAIN_SERVICE: &str = "com.sena.promptpet.credentials";
const ACCOUNT_DEEPSEEK: &str = "deepseek_api_key";
const ACCOUNT_CUSTOM: &str = "custom_api_key";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApiCredentials {
    #[serde(default)]
    pub deepseek_api_key: String,
    #[serde(default)]
    pub custom_api_key: String,
}

impl ApiCredentials {
    pub fn has_any_key(&self) -> bool {
        !self.deepseek_api_key.trim().is_empty() || !self.custom_api_key.trim().is_empty()
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultEnvelope {
    version: u32,
    #[serde(default)]
    deepseek_hex: String,
    #[serde(default)]
    custom_hex: String,
}

fn mask_stream_byte(idx: usize) -> u8 {
    let seed: &[u8] = b"SenaPromptPet::LocalCredentialVault::v2::MaskKey";
    let s = seed[idx % seed.len()];
    s.wrapping_mul(31).wrapping_add((idx as u8).rotate_left(3)) ^ 0xA7
}

fn seal_secret(plain: &str) -> String {
    let trimmed = plain.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity(trimmed.len() * 2);
    for (idx, b) in trimmed.as_bytes().iter().enumerate() {
        let masked = *b ^ mask_stream_byte(idx);
        out.push_str(&format!("{masked:02x}"));
    }
    out
}

fn unseal_secret(hex_str: &str) -> String {
    let clean = hex_str.trim();
    if clean.is_empty() || clean.len() % 2 != 0 {
        return String::new();
    }
    let mut bytes = Vec::with_capacity(clean.len() / 2);
    let raw = clean.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        let hi = (raw[i] as char).to_digit(16);
        let lo = (raw[i + 1] as char).to_digit(16);
        match (hi, lo) {
            (Some(h), Some(l)) => {
                let b = ((h << 4) | l) as u8;
                bytes.push(b ^ mask_stream_byte(i / 2));
            }
            _ => return String::new(),
        }
        i += 2;
    }
    String::from_utf8(bytes).unwrap_or_default()
}

pub(crate) fn seal_payload(plain: &str) -> String {
    seal_secret(plain)
}

pub(crate) fn unseal_payload(hex_str: &str) -> String {
    unseal_secret(hex_str)
}

pub(crate) fn os_keychain_get(service: &str, account: &str) -> Option<String> {
    keychain_backend::get_secret(service, account)
}

pub(crate) fn os_keychain_set(service: &str, account: &str, secret: &str) -> Result<(), String> {
    keychain_backend::set_secret(service, account, secret)
}

#[allow(dead_code)]
pub(crate) fn os_keychain_delete(service: &str, account: &str) -> Result<(), String> {
    keychain_backend::delete_secret(service, account)
}

pub fn load_credentials(config_dir: &Path, use_os_keychain: bool) -> ApiCredentials {
    let vault = read_vault_file(config_dir);
    let mut deepseek = unseal_secret(&vault.deepseek_hex);
    let mut custom = unseal_secret(&vault.custom_hex);

    if use_os_keychain {
        if let Some(kc_ds) = keychain_backend::get_secret(KEYCHAIN_SERVICE, ACCOUNT_DEEPSEEK) {
            if !kc_ds.trim().is_empty() {
                deepseek = kc_ds;
            }
        }
        if let Some(kc_cu) = keychain_backend::get_secret(KEYCHAIN_SERVICE, ACCOUNT_CUSTOM) {
            if !kc_cu.trim().is_empty() {
                custom = kc_cu;
            }
        }
    }

    ApiCredentials {
        deepseek_api_key: deepseek,
        custom_api_key: custom,
    }
}

pub fn save_credentials(
    config_dir: &Path,
    creds: &ApiCredentials,
    use_os_keychain: bool,
) -> Result<(), String> {
    let clean = ApiCredentials {
        deepseek_api_key: creds.deepseek_api_key.trim().to_string(),
        custom_api_key: creds.custom_api_key.trim().to_string(),
    };

    if use_os_keychain {
        if clean.deepseek_api_key.is_empty() {
            let _ = keychain_backend::delete_secret(KEYCHAIN_SERVICE, ACCOUNT_DEEPSEEK);
        } else {
            let _ = keychain_backend::set_secret(
                KEYCHAIN_SERVICE,
                ACCOUNT_DEEPSEEK,
                &clean.deepseek_api_key,
            );
        }
        if clean.custom_api_key.is_empty() {
            let _ = keychain_backend::delete_secret(KEYCHAIN_SERVICE, ACCOUNT_CUSTOM);
        } else {
            let _ = keychain_backend::set_secret(
                KEYCHAIN_SERVICE,
                ACCOUNT_CUSTOM,
                &clean.custom_api_key,
            );
        }
    }

    write_vault_file(config_dir, &clean)
}

fn vault_path(config_dir: &Path) -> PathBuf {
    config_dir.join(VAULT_FILE_NAME)
}

fn read_vault_file(config_dir: &Path) -> VaultEnvelope {
    let path = vault_path(config_dir);
    let Ok(bytes) = fs::read(path) else {
        return VaultEnvelope::default();
    };
    serde_json::from_slice::<VaultEnvelope>(&bytes).unwrap_or_default()
}

fn write_vault_file(config_dir: &Path, creds: &ApiCredentials) -> Result<(), String> {
    fs::create_dir_all(config_dir)
        .map_err(|e| format!("Failed to create credential vault directory: {e}"))?;
    let env = VaultEnvelope {
        version: 2,
        deepseek_hex: seal_secret(&creds.deepseek_api_key),
        custom_hex: seal_secret(&creds.custom_api_key),
    };
    let json = serde_json::to_vec_pretty(&env)
        .map_err(|e| format!("Failed to serialize credential vault: {e}"))?;
    let path = vault_path(config_dir);
    let tmp_path = config_dir.join(".credentials.vault.json.tmp");

    {
        let mut opts = fs::OpenOptions::new();
        opts.create(true).write(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts
            .open(&tmp_path)
            .map_err(|e| format!("Failed to open temp credential vault: {e}"))?;
        file.write_all(&json)
            .map_err(|e| format!("Failed to write credential vault: {e}"))?;
        let _ = file.sync_all();
    }

    fs::rename(&tmp_path, &path)
        .map_err(|e| format!("Failed to commit credential vault: {e}"))?;
    Ok(())
}

#[cfg(target_os = "macos")]
mod keychain_backend {
    use std::ffi::c_void;
    use std::ptr;

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFDataRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFIndex = isize;
    type OSStatus = i32;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const ERR_SEC_SUCCESS: OSStatus = 0;
    const ERR_SEC_ITEM_NOT_FOUND: OSStatus = -25300;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: CFTypeRef;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;

        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFDataCreate(alloc: CFAllocatorRef, bytes: *const u8, length: CFIndex) -> CFDataRef;
        fn CFDataGetLength(the_data: CFDataRef) -> CFIndex;
        fn CFDataGetBytePtr(the_data: CFDataRef) -> *const u8;
        fn CFDictionaryCreate(
            allocator: CFAllocatorRef,
            keys: *const CFTypeRef,
            values: *const CFTypeRef,
            num_values: CFIndex,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFDictionaryRef;
        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "Security", kind = "framework")]
    extern "C" {
        static kSecClass: CFStringRef;
        static kSecClassGenericPassword: CFStringRef;
        static kSecAttrService: CFStringRef;
        static kSecAttrAccount: CFStringRef;
        static kSecValueData: CFStringRef;
        static kSecReturnData: CFStringRef;
        static kSecMatchLimit: CFStringRef;
        static kSecMatchLimitOne: CFTypeRef;
        static kSecUseAuthenticationUI: CFStringRef;
        static kSecUseAuthenticationUISkip: CFStringRef;

        fn SecItemCopyMatching(query: CFDictionaryRef, result: *mut CFTypeRef) -> OSStatus;
        fn SecItemAdd(attributes: CFDictionaryRef, result: *mut CFTypeRef) -> OSStatus;
        fn SecItemUpdate(
            query: CFDictionaryRef,
            attributes_to_update: CFDictionaryRef,
        ) -> OSStatus;
        fn SecItemDelete(query: CFDictionaryRef) -> OSStatus;
    }

    struct CfGuard(CFTypeRef);
    impl Drop for CfGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    unsafe fn make_cf_string(s: &str) -> Option<CfGuard> {
        let ptr = CFStringCreateWithBytes(
            ptr::null(),
            s.as_ptr(),
            s.len() as CFIndex,
            K_CF_STRING_ENCODING_UTF8,
            0,
        );
        if ptr.is_null() {
            None
        } else {
            Some(CfGuard(ptr))
        }
    }

    unsafe fn make_cf_data(bytes: &[u8]) -> Option<CfGuard> {
        let ptr = CFDataCreate(ptr::null(), bytes.as_ptr(), bytes.len() as CFIndex);
        if ptr.is_null() {
            None
        } else {
            Some(CfGuard(ptr))
        }
    }

    unsafe fn make_cf_dict(keys: &[CFTypeRef], vals: &[CFTypeRef]) -> Option<CfGuard> {
        debug_assert_eq!(keys.len(), vals.len());
        let ptr = CFDictionaryCreate(
            ptr::null(),
            keys.as_ptr(),
            vals.as_ptr(),
            keys.len() as CFIndex,
            &kCFTypeDictionaryKeyCallBacks,
            &kCFTypeDictionaryValueCallBacks,
        );
        if ptr.is_null() {
            None
        } else {
            Some(CfGuard(ptr))
        }
    }

    pub fn get_secret(service: &str, account: &str) -> Option<String> {
        unsafe {
            let cf_service = make_cf_string(service)?;
            let cf_account = make_cf_string(account)?;
            let keys = [
                kSecClass,
                kSecAttrService,
                kSecAttrAccount,
                kSecReturnData,
                kSecMatchLimit,
                kSecUseAuthenticationUI,
            ];
            let vals = [
                kSecClassGenericPassword,
                cf_service.0,
                cf_account.0,
                kCFBooleanTrue,
                kSecMatchLimitOne,
                kSecUseAuthenticationUISkip,
            ];
            let query = make_cf_dict(&keys, &vals)?;
            let mut result: CFTypeRef = ptr::null();
            let status = SecItemCopyMatching(query.0, &mut result);
            if status != ERR_SEC_SUCCESS || result.is_null() {
                return None;
            }
            let data_guard = CfGuard(result);
            let len = CFDataGetLength(data_guard.0);
            let ptr = CFDataGetBytePtr(data_guard.0);
            if len <= 0 || ptr.is_null() {
                return None;
            }
            let slice = std::slice::from_raw_parts(ptr, len as usize);
            String::from_utf8(slice.to_vec()).ok()
        }
    }

    pub fn set_secret(service: &str, account: &str, secret: &str) -> Result<(), String> {
        unsafe {
            let cf_service = make_cf_string(service).ok_or("CFString service alloc failed")?;
            let cf_account = make_cf_string(account).ok_or("CFString account alloc failed")?;
            let cf_data = make_cf_data(secret.as_bytes()).ok_or("CFData alloc failed")?;

            let q_keys = [kSecClass, kSecAttrService, kSecAttrAccount];
            let q_vals = [kSecClassGenericPassword, cf_service.0, cf_account.0];
            let query = make_cf_dict(&q_keys, &q_vals).ok_or("CFDictionary alloc failed")?;

            let u_keys = [kSecValueData];
            let u_vals = [cf_data.0];
            let update_attrs =
                make_cf_dict(&u_keys, &u_vals).ok_or("CFDictionary update alloc failed")?;

            let status = SecItemUpdate(query.0, update_attrs.0);
            if status == ERR_SEC_SUCCESS {
                return Ok(());
            }
            if status == ERR_SEC_ITEM_NOT_FOUND {
                let a_keys = [kSecClass, kSecAttrService, kSecAttrAccount, kSecValueData];
                let a_vals = [
                    kSecClassGenericPassword,
                    cf_service.0,
                    cf_account.0,
                    cf_data.0,
                ];
                let add_dict =
                    make_cf_dict(&a_keys, &a_vals).ok_or("CFDictionary add alloc failed")?;
                let add_status = SecItemAdd(add_dict.0, ptr::null_mut());
                if add_status == ERR_SEC_SUCCESS {
                    return Ok(());
                }
                return Err(format!("SecItemAdd failed with OSStatus {add_status}"));
            }
            Err(format!("SecItemUpdate failed with OSStatus {status}"))
        }
    }

    pub fn delete_secret(service: &str, account: &str) -> Result<(), String> {
        unsafe {
            let cf_service = make_cf_string(service).ok_or("CFString service alloc failed")?;
            let cf_account = make_cf_string(account).ok_or("CFString account alloc failed")?;
            let keys = [kSecClass, kSecAttrService, kSecAttrAccount];
            let vals = [kSecClassGenericPassword, cf_service.0, cf_account.0];
            let query = make_cf_dict(&keys, &vals).ok_or("CFDictionary alloc failed")?;
            let status = SecItemDelete(query.0);
            if status == ERR_SEC_SUCCESS || status == ERR_SEC_ITEM_NOT_FOUND {
                Ok(())
            } else {
                Err(format!("SecItemDelete failed with OSStatus {status}"))
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keychain_backend {
    pub fn get_secret(service: &str, account: &str) -> Option<String> {
        let entry = keyring::Entry::new(service, account).ok()?;
        entry.get_password().ok().filter(|s| !s.trim().is_empty())
    }

    pub fn set_secret(service: &str, account: &str, secret: &str) -> Result<(), String> {
        if secret.trim().is_empty() {
            return delete_secret(service, account);
        }
        let entry = keyring::Entry::new(service, account).map_err(|e| e.to_string())?;
        entry.set_password(secret).map_err(|e| e.to_string())
    }

    pub fn delete_secret(service: &str, account: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(service, account).map_err(|e| e.to_string())?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn credential_vault_seals_secrets_with_0600_mode_and_round_trips_cleanly() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let tmp_dir = std::env::temp_dir().join(format!("sena_cred_test_{nanos}"));
        let creds = ApiCredentials {
            deepseek_api_key: "sk-deepseek-secret-998877".to_string(),
            custom_api_key: "sk-custom-secret-112233".to_string(),
        };

        save_credentials(&tmp_dir, &creds, false).expect("save credentials");

        let raw_on_disk = fs::read_to_string(tmp_dir.join(VAULT_FILE_NAME)).expect("read vault");
        assert!(
            !raw_on_disk.contains("sk-deepseek-secret-998877"),
            "Plaintext secret must never appear in credential vault JSON"
        );
        assert!(
            !raw_on_disk.contains("sk-custom-secret-112233"),
            "Plaintext custom secret must never appear in credential vault JSON"
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(tmp_dir.join(VAULT_FILE_NAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        let loaded = load_credentials(&tmp_dir, false);
        assert_eq!(loaded, creds);

        // Clearing keys updates cleanly
        save_credentials(&tmp_dir, &ApiCredentials::default(), false).expect("clear credentials");
        let cleared = load_credentials(&tmp_dir, false);
        assert!(!cleared.has_any_key());

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
