//! WebView2 microphone grants for local dictation and opt-in pre-roll.
use tauri::Manager;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2PermissionRequestedEventArgs3, COREWEBVIEW2_PERMISSION_KIND,
    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE,
    COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PERMISSION_STATE_DENY,
};
use webview2_com::{take_pwstr, PermissionRequestedEventHandler};
use windows_core::{Interface, PWSTR};

fn app_origin(uri: &str) -> Option<&'static str> {
    let url = url::Url::parse(uri).ok()?;
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return None;
    }
    match (url.scheme(), url.host_str()) {
        ("http", Some("tauri.localhost")) => Some("http://tauri.localhost"),
        ("https", Some("tauri.localhost")) => Some("https://tauri.localhost"),
        ("tauri", Some("localhost")) => Some("tauri://localhost"),
        _ => None,
    }
}

fn microphone_permission_state(
    request_uri: &str,
    current_uri: &str,
    active: bool,
) -> Option<COREWEBVIEW2_PERMISSION_STATE> {
    let (request, current) = app_origin(request_uri).zip(app_origin(current_uri))?;
    if request != current {
        return None;
    }
    Some(if active {
        COREWEBVIEW2_PERMISSION_STATE_ALLOW
    } else {
        // A cancellation can overtake an outstanding getUserMedia request.
        // Settle it rather than leaving an invisible default prompt pending.
        COREWEBVIEW2_PERMISSION_STATE_DENY
    })
}

pub(crate) fn install(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    if window.label() != "main" {
        return Ok(());
    }
    let app = window.app_handle().clone();
    window.with_webview(move |platform| {
        // These COM objects and their callbacks stay on WebView2's UI thread.
        let installed = unsafe {
            (|| -> windows_core::Result<()> {
                let core = platform.controller().CoreWebView2()?;
                let handler = PermissionRequestedEventHandler::create(Box::new(move |sender, args| {
                    let (Some(sender), Some(args)) = (sender, args) else {
                        return Ok(());
                    };
                    let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                    args.PermissionKind(&mut kind)?;
                    if kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                        return Ok(());
                    }
                    let mut request_uri = PWSTR::null();
                    args.Uri(&mut request_uri)?;
                    let request_uri = take_pwstr(request_uri);
                    let mut current_uri = PWSTR::null();
                    sender.Source(&mut current_uri)?;
                    let current_uri = take_pwstr(current_uri);
                    let Some(state) = microphone_permission_state(
                        &request_uri,
                        &current_uri,
                        crate::audio::browser::has_active_session()
                            || app.try_state::<crate::storage::ConfigManager>()
                                .is_some_and(|config| config.microphone_pre_roll_enabled()),
                    ) else {
                        return Ok(());
                    };
                    // Grant this request only: future acquisitions must pass the
                    // capture authorization and origin checks again, including after restart.
                    args.cast::<ICoreWebView2PermissionRequestedEventArgs3>()?
                        .SetSavesInProfile(false)?;
                    args.SetState(state)?;
                    Ok(())
                }));
                let mut token = 0;
                core.add_PermissionRequested(&handler, &mut token)?;
                // WebView2 retains the callback until the main webview is destroyed.
                Ok(())
            })()
        };
        if let Err(error) = installed {
            tracing::error!("Failed to install local capture microphone permission handler: {error}");
        }
    })
}

#[cfg(test)]
mod tests {
    use super::{
        microphone_permission_state, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
        COREWEBVIEW2_PERMISSION_STATE_DENY,
    };

    #[test]
    fn only_an_active_capture_from_the_current_local_origin_is_allowed() {
        for origin in [
            "http://tauri.localhost",
            "https://tauri.localhost",
            "tauri://localhost",
        ] {
            assert_eq!(
                microphone_permission_state(origin, &format!("{origin}/index.html"), true),
                Some(COREWEBVIEW2_PERMISSION_STATE_ALLOW)
            );
            assert_eq!(
                microphone_permission_state(origin, origin, false),
                Some(COREWEBVIEW2_PERMISSION_STATE_DENY)
            );
        }
        for uri in [
            "https://example.com",
            "http://tauri.localhost.example.com",
            "http://tauri.localhost:1234",
            "http://user@tauri.localhost",
            "file:///index.html",
            "invalid",
        ] {
            assert_eq!(microphone_permission_state(uri, "http://tauri.localhost", true), None);
            assert_eq!(microphone_permission_state("http://tauri.localhost", uri, true), None);
        }
        assert_eq!(
            microphone_permission_state("https://tauri.localhost", "http://tauri.localhost", true),
            None
        );
    }
}
