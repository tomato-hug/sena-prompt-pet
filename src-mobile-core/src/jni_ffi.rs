//! Zero-dependency, standard UTF-8 `jbyteArray` JNI bridge (`com.sena.promptpet.core.RustPromptBridge`).
//!
//! Uses `byte[]` (`GetArrayLength` / `GetByteArrayRegion` / `NewByteArray` / `SetByteArrayRegion`)
//! rather than JNI Modified-UTF-8 `jstring`, guaranteeing 100% lossless round-trip of 4-byte
//! Unicode emojis (`⭐`, `🦊`, `✨`) and CJK characters across Android ART and desktop JVMs.

use std::ffi::c_void;
use std::panic::{catch_unwind, AssertUnwindSafe};

pub type JniEnv = *mut *const *const c_void;
pub type JClass = *mut c_void;
pub type JByteArray = *mut c_void;
pub type JSize = i32;
pub type JByte = i8;

// Standard JNI Native Interface table indices (verified against OpenJDK & Android NDK `jni.h`):
//   171 -> GetArrayLength
//   176 -> NewByteArray
//   200 -> GetByteArrayRegion
//   208 -> SetByteArrayRegion
const SLOT_GET_ARRAY_LENGTH: usize = 171;
const SLOT_NEW_BYTE_ARRAY: usize = 176;
const SLOT_GET_BYTE_ARRAY_REGION: usize = 200;
const SLOT_SET_BYTE_ARRAY_REGION: usize = 208;

type FnGetArrayLength = unsafe extern "system" fn(JniEnv, JByteArray) -> JSize;
type FnNewByteArray = unsafe extern "system" fn(JniEnv, JSize) -> JByteArray;
type FnGetByteArrayRegion =
    unsafe extern "system" fn(JniEnv, JByteArray, JSize, JSize, *mut JByte);
type FnSetByteArrayRegion =
    unsafe extern "system" fn(JniEnv, JByteArray, JSize, JSize, *const JByte);

unsafe fn read_jbyte_array_utf8(env: JniEnv, input: JByteArray) -> Result<String, String> {
    if env.is_null() || (*env).is_null() {
        return Err("null JNIEnv".to_string());
    }
    if input.is_null() {
        return Ok(String::new());
    }
    let vtable = *env;
    let get_len: FnGetArrayLength = std::mem::transmute(*vtable.add(SLOT_GET_ARRAY_LENGTH));
    let get_region: FnGetByteArrayRegion =
        std::mem::transmute(*vtable.add(SLOT_GET_BYTE_ARRAY_REGION));

    let len = get_len(env, input);
    if len <= 0 {
        return Ok(String::new());
    }
    let mut buf = vec![0u8; len as usize];
    get_region(env, input, 0, len, buf.as_mut_ptr() as *mut JByte);
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

unsafe fn write_jbyte_array_utf8(env: JniEnv, text: &str) -> JByteArray {
    if env.is_null() || (*env).is_null() {
        return std::ptr::null_mut();
    }
    let vtable = *env;
    let new_arr: FnNewByteArray = std::mem::transmute(*vtable.add(SLOT_NEW_BYTE_ARRAY));
    let set_region: FnSetByteArrayRegion =
        std::mem::transmute(*vtable.add(SLOT_SET_BYTE_ARRAY_REGION));

    let bytes = text.as_bytes();
    let len = bytes.len().min(i32::MAX as usize) as JSize;
    let arr = new_arr(env, len);
    if !arr.is_null() && len > 0 {
        set_region(env, arr, 0, len, bytes.as_ptr() as *const JByte);
    }
    arr
}

fn safe_json_error(msg: &str) -> String {
    serde_json::json!({
        "ok": false,
        "error": msg,
    })
    .to_string()
}

#[no_mangle]
pub unsafe extern "system" fn Java_com_sena_promptpet_core_RustPromptBridge_nativeEngineVersionBytes(
    env: JniEnv,
    _cls: JClass,
) -> JByteArray {
    let out = catch_unwind(AssertUnwindSafe(crate::engine_version_json))
        .unwrap_or_else(|_| safe_json_error("panic in nativeEngineVersionBytes"));
    write_jbyte_array_utf8(env, &out)
}

#[no_mangle]
pub unsafe extern "system" fn Java_com_sena_promptpet_core_RustPromptBridge_nativePreprocessDraftBytes(
    env: JniEnv,
    _cls: JClass,
    req_bytes: JByteArray,
) -> JByteArray {
    let out = catch_unwind(AssertUnwindSafe(|| match read_jbyte_array_utf8(env, req_bytes) {
        Ok(json_in) => crate::preprocess_draft_json(&json_in),
        Err(e) => safe_json_error(&e),
    }))
    .unwrap_or_else(|_| safe_json_error("panic in nativePreprocessDraftBytes"));
    write_jbyte_array_utf8(env, &out)
}

#[no_mangle]
pub unsafe extern "system" fn Java_com_sena_promptpet_core_RustPromptBridge_nativeTestConnectionBytes(
    env: JniEnv,
    _cls: JClass,
    req_bytes: JByteArray,
) -> JByteArray {
    let out = catch_unwind(AssertUnwindSafe(|| match read_jbyte_array_utf8(env, req_bytes) {
        Ok(json_in) => crate::test_connection_sync_json(&json_in),
        Err(e) => safe_json_error(&e),
    }))
    .unwrap_or_else(|_| safe_json_error("panic in nativeTestConnectionBytes"));
    write_jbyte_array_utf8(env, &out)
}

#[no_mangle]
pub unsafe extern "system" fn Java_com_sena_promptpet_core_RustPromptBridge_nativeOptimizePromptBytes(
    env: JniEnv,
    _cls: JClass,
    req_bytes: JByteArray,
) -> JByteArray {
    let out = catch_unwind(AssertUnwindSafe(|| match read_jbyte_array_utf8(env, req_bytes) {
        Ok(json_in) => crate::optimize_prompt_sync_json(&json_in),
        Err(e) => safe_json_error(&e),
    }))
    .unwrap_or_else(|_| safe_json_error("panic in nativeOptimizePromptBytes"));
    write_jbyte_array_utf8(env, &out)
}
