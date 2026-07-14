// PERSONA — Tauri shell entry point.
//
// This process does NOTHING but host the offline web frontend in a locked-down
// kiosk window. There are no Tauri commands, no IPC surface, and no network
// plugins: all "analysis" is a scripted lookup that happens entirely in the
// frontend (see src/app.js). Keeping the Rust side empty is deliberate — the
// exhibit's whole promise is that there is no data surface at all.

use tauri::{menu::Menu, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Kiosk hardening: replace the platform default menu with an empty one
        // so there is no app menu bar (macOS) / window menu. Combined with the
        // decorations-off, fullscreen window in tauri.conf.json this presents
        // as a bare terminal, not an app.
        .menu(|handle| Menu::new(handle))
        .setup(|app| {
            // Make the kiosk window SCREEN-CAPTURABLE (the opposite of content
            // protection). We want it to show up in Meet / Zoom / WhatsApp
            // share pickers so the exhibit can be demoed remotely.
            //
            // `contentProtected: false` in tauri.conf.json is necessary but, on
            // recent macOS, not sufficient: the NSWindow can still default to
            // sharingType `.none` (which hides the window from pickers / renders
            // it black). Calling set_content_protected(false) explicitly forces
            // sharingType -> .readOnly (capturable) on macOS and WDA_NONE on
            // Windows. Verified via CGWindowListCopyWindowInfo (sharingState
            // flips None(0) -> ReadOnly(1)). See tauri-apps/tauri#14189.
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_content_protected(false);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
