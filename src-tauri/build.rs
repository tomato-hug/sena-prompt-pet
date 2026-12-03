fn main() {
    println!("cargo:rerun-if-env-changed=SENA_BUILD_PRIMARY_UPDATE_ENDPOINT");
    println!("cargo:rerun-if-env-changed=SENA_BUILD_FALLBACK_UPDATE_ENDPOINT");
    println!("cargo:rerun-if-env-changed=SENA_BUILD_UPDATER_PUBKEY");
    tauri_build::build()
}
