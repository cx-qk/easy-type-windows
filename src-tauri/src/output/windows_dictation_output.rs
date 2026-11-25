use super::{windows_clipboard_transaction, windows_focus, InsertResult, InsertionStrategy};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, GUITHREADINFO,
};

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct NativeFocus {
    window: usize,
    control: usize,
    process: u32,
}

impl NativeFocus {
    pub(crate) fn capture() -> Option<Self> {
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

    fn still_focused(&self) -> bool {
        Self::capture().as_ref() == Some(self)
    }
}

#[derive(Clone)]
pub(crate) struct DictationTarget {
    native: NativeFocus,
    input_id: Vec<i32>,
}

impl DictationTarget {
    pub(crate) fn resolve(native: NativeFocus) -> Option<Self> {
        if !native.still_focused() {
            return None;
        }
        let input_id = windows_focus::focused_input_id()?;
        native.still_focused().then_some(Self { native, input_id })
    }

    fn still_focused(&self) -> bool {
        self.native.still_focused()
            && windows_focus::focused_input_id().as_ref() == Some(&self.input_id)
            && self.native.still_focused()
    }

    pub(crate) fn value_for_learning(&self) -> Option<String> {
        if !self.native.still_focused() {
            return None;
        }
        windows_focus::input_value(&self.input_id, 8192)
    }

    pub(crate) fn paste(&self, text: &str, owner: usize, commit: impl FnOnce() -> bool) -> InsertResult {
        let strategy = InsertionStrategy::ClipboardPaste;
        match windows_clipboard_transaction::paste(owner, text, || self.still_focused(), commit) {
            Ok(()) => InsertResult::inserted(strategy, text.chars().count()),
            Err(reason) => {
                let mut result = InsertResult::failed(strategy);
                result.message = Some(reason);
                result
            }
        }
    }
}
