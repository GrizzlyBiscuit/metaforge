// Desktop entry point. All shell logic lives in lib.rs (the Tauri v2
// layout), so a mobile target can call the same run() through
// tauri::mobile_entry_point instead of forking the shell.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    metaforge_app_lib::run();
}
