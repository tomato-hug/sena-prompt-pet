const DEFAULT_OFFICIAL_RELAY_URL: &str = "https://relay.douqu.online/v1";

fn first_non_empty_env(keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn main() {
    println!("cargo:rerun-if-env-changed=SENA_BUILD_PRIMARY_UPDATE_ENDPOINT");
    println!("cargo:rerun-if-env-changed=SENA_BUILD_FALLBACK_UPDATE_ENDPOINT");
    println!("cargo:rerun-if-env-changed=SENA_BUILD_UPDATER_PUBKEY");
    println!("cargo:rerun-if-env-changed=SENA_BUILD_OFFICIAL_RELAY_URL");
    println!("cargo:rerun-if-env-changed=SENA_OFFICIAL_RELAY_URL");
    println!("cargo:rerun-if-env-changed=VITE_SENA_RELAY_URL");
    println!("cargo:rerun-if-env-changed=SENA_DISABLE_DEFAULT_RELAY");

    let disable_default = std::env::var("SENA_DISABLE_DEFAULT_RELAY")
        .map(|v| v.trim() == "1")
        .unwrap_or(false);

    let resolved_relay = first_non_empty_env(&[
        "SENA_BUILD_OFFICIAL_RELAY_URL",
        "SENA_OFFICIAL_RELAY_URL",
        "VITE_SENA_RELAY_URL",
    ])
    .or_else(|| {
        if disable_default {
            None
        } else {
            Some(DEFAULT_OFFICIAL_RELAY_URL.to_string())
        }
    });

    if let Some(url) = resolved_relay {
        println!("cargo:rustc-env=SENA_BUILD_OFFICIAL_RELAY_URL={url}");
    }

    tauri_build::build()
}
