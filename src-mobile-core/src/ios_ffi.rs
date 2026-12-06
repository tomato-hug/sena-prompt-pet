//! Zero-dependency C-ABI FFI bridge for iOS / Swift (`staticlib` `libsena_mobile_core.a`).
//!
//! Exposes null-terminated UTF-8 C string functions callable directly from Swift across
//! the main SwiftUI Workbench, the 48pt Peeking Keyboard Extension (`UIInputViewController`),
//! and the Share / Action Extension (`NSExtensionContext`), paired with `sena_free_string`.

use std::ffi::{CStr, CString};
use std::os::raw::c_char;

fn into_raw_c_string(s: String) -> *mut c_char {
    // Replace interior NUL bytes defensively so CString::new never fails
    let sanitized = if s.as_bytes().contains(&0) {
        s.replace('\0', "")
    } else {
        s
    };
    match CString::new(sanitized) {
        Ok(cs) => cs.into_raw(),
        Err(_) => CString::new(r#"{"ok":false,"error":"CString encoding error"}"#)
            .expect("static JSON literal has no NUL")
            .into_raw(),
    }
}

unsafe fn read_c_str_lossy(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    // SAFETY: Caller passes a valid NUL-terminated UTF-8 C string pointer.
    unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned()
}

/// Returns a newly allocated UTF-8 JSON C string with engine version metadata.
/// Caller MUST release the returned pointer via `sena_free_string`.
#[no_mangle]
pub extern "C" fn sena_engine_version_json() -> *mut c_char {
    into_raw_c_string(crate::engine_version_json())
}

/// Runs Stage-0 lossless denoising, D-06 secret interception, and smart role inference (< 1ms).
/// Caller MUST release the returned pointer via `sena_free_string`.
///
/// # Safety
/// `req_json` must be either null or a valid NUL-terminated C string pointer.
#[no_mangle]
pub unsafe extern "C" fn sena_preprocess_draft_json(req_json: *const c_char) -> *mut c_char {
    let input = unsafe { read_c_str_lossy(req_json) };
    into_raw_c_string(crate::preprocess_draft_json(&input))
}

/// Tests LLM endpoint connectivity synchronously and returns UTF-8 JSON result.
/// Caller MUST release the returned pointer via `sena_free_string`.
///
/// # Safety
/// `req_json` must be either null or a valid NUL-terminated C string pointer.
#[no_mangle]
pub unsafe extern "C" fn sena_test_connection_json(req_json: *const c_char) -> *mut c_char {
    let input = unsafe { read_c_str_lossy(req_json) };
    into_raw_c_string(crate::test_connection_sync_json(&input))
}

/// Executes full prompt compilation + `@role:` / `@triage:` parsing + fidelity audit.
/// Caller MUST release the returned pointer via `sena_free_string`.
///
/// # Safety
/// `req_json` must be either null or a valid NUL-terminated C string pointer.
#[no_mangle]
pub unsafe extern "C" fn sena_optimize_prompt_json(req_json: *const c_char) -> *mut c_char {
    let input = unsafe { read_c_str_lossy(req_json) };
    into_raw_c_string(crate::optimize_prompt_sync_json(&input))
}

/// Frees a C string pointer previously returned by any `sena_*_json` function.
///
/// # Safety
/// `ptr` must be either null or a pointer returned once by `sena_*_json` in this library.
#[no_mangle]
pub unsafe extern "C" fn sena_free_string(ptr: *mut c_char) {
    if !ptr.is_null() {
        unsafe {
            let _ = CString::from_raw(ptr);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ios_c_abi_roundtrip_handles_unicode_emojis_and_null_safely() {
        unsafe {
            let ver_ptr = sena_engine_version_json();
            assert!(!ver_ptr.is_null());
            let ver_str = CStr::from_ptr(ver_ptr).to_str().unwrap().to_owned();
            sena_free_string(ver_ptr);
            let ver_val: serde_json::Value = serde_json::from_str(&ver_str).unwrap();
            assert_eq!(ver_val["ok"], true);
            assert_eq!(ver_val["builtinRoleCount"], 9);

            let req = CString::new(
                serde_json::json!({
                    "rawInput": "雨夜赛博小狐狸 ⭐🦊 85mm f/1.8 --ar 9:16",
                    "triageMode": "auto",
                    "uiLocale": "zh-CN"
                })
                .to_string(),
            )
            .unwrap();
            let prep_ptr = sena_preprocess_draft_json(req.as_ptr());
            let prep_str = CStr::from_ptr(prep_ptr).to_str().unwrap().to_owned();
            sena_free_string(prep_ptr);
            let prep_val: serde_json::Value = serde_json::from_str(&prep_str).unwrap();
            assert_eq!(prep_val["ok"], true);
            assert_eq!(prep_val["inferredRoleId"], "image_generator");

            // Null input must never crash — returns structured error JSON
            let null_ptr = sena_preprocess_draft_json(std::ptr::null());
            let null_str = CStr::from_ptr(null_ptr).to_str().unwrap().to_owned();
            sena_free_string(null_ptr);
            let null_val: serde_json::Value = serde_json::from_str(&null_str).unwrap();
            assert_eq!(null_val["ok"], false);

            // Freeing null is a safe no-op
            sena_free_string(std::ptr::null_mut());
        }
    }
}
