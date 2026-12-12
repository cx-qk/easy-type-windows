use super::{windows_clipboard_transaction, windows_focus};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, GUITHREADINFO,
};

#[derive(Clone, PartialEq, Eq)]
pub(super) struct NativeFocus {
    window: usize,
    control: usize,
    process: u32,
}

impl NativeFocus {
    pub(super) fn capture() -> Option<Self> {
        unsafe {
            let window = GetForegroundWindow();
            if window.is_null() {
                return None;
            }
            let mut process = 0;
            let thread = GetWindowThreadProcessId(window, &mut process);
            let mut info: GUITHREADINFO = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
            if thread == 0 || GetGUIThreadInfo(thread, &mut info) == 0 || info.hwndFocus.is_null() {
                return None;
            }
            Some(Self { window: window as usize, control: info.hwndFocus as usize, process })
        }
    }

    pub(super) fn still_focused(&self) -> bool {
        Self::capture().as_ref() == Some(self)
    }
}

#[derive(Clone)]
pub(crate) struct DictationTarget {
    native: NativeFocus,
    input_id: Vec<i32>,
}

impl DictationTarget {
    pub(super) fn new(native: NativeFocus, input_id: Vec<i32>) -> Self {
        Self { native, input_id }
    }

    pub(crate) fn value_for_learning(&self) -> Option<String> {
        if !self.native.still_focused() {
            return None;
        }
        windows_focus::input_value(&self.input_id, 8192)
    }
}

// The clipboard must stay available briefly after SendInput. Let the same worker
// restore it under the transaction lock without delaying the next recording.
pub(crate) async fn paste(
    owner: Option<usize>,
    text: String,
    learn: bool,
    expected: Option<windows_focus::Selection>,
    commit: impl FnOnce() -> bool + Send + 'static,
) -> Result<Option<(DictationTarget, String)>, String> {
    let owner = owner.ok_or("Clipboard window is unavailable")?;
    let (sent, received) = tokio::sync::oneshot::channel();
    let worker = tokio::task::spawn_blocking(move || {
        windows_clipboard_transaction::paste(owner, &text, learn, expected.as_ref(), commit, |learning| {
            let _ = sent.send(learning);
        })
    });
    match received.await {
        Ok(learning) => Ok(learning),
        Err(_) => match worker.await {
            Ok(Err(reason)) => Err(reason),
            Ok(Ok(())) => Err("Paste completed without a delivery signal".into()),
            Err(error) => Err(format!("Could not run dictation output: {error}")),
        },
    }
}
