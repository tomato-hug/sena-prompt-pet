#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = sena_prompt_pet_lib::agent_bridge::try_handle_cli_args(std::env::args()) {
        std::process::exit(code);
    }
    sena_prompt_pet_lib::run()
}
