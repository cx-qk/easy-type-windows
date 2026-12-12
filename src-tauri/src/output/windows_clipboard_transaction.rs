use super::{windows_dictation_output::{DictationTarget, NativeFocus}, windows_focus};
use std::{mem::size_of, sync::Mutex, thread, time::Duration};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{GetLastError, SetLastError, HANDLE, HGLOBAL, HWND, WIN32_ERROR},
        Graphics::Gdi::{CopyEnhMetaFileW, HENHMETAFILE},
        System::{
            Com::{STGMEDIUM, STGMEDIUM_0, TYMED, TYMED_ENHMF, TYMED_GDI, TYMED_HGLOBAL, TYMED_MFPICT},
            DataExchange::{
                CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData, GetClipboardOwner,
                GetClipboardSequenceNumber, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
            Ole::{
                OleDuplicateData, ReleaseStgMedium, CF_BITMAP, CF_DSPBITMAP, CF_DSPENHMETAFILE,
                CF_DSPMETAFILEPICT, CF_ENHMETAFILE, CF_GDIOBJLAST, CF_METAFILEPICT,
                CF_OWNERDISPLAY, CF_PALETTE, CF_PRIVATEFIRST, CF_UNICODETEXT,
                CLIPBOARD_FORMAT,
            },
        },
    },
};

const PASTE_SETTLE: Duration = Duration::from_millis(500);
static PASTE_TRANSACTION: Mutex<()> = Mutex::new(());

struct Clipboard;

impl Clipboard {
    fn open(owner: HWND) -> Result<Self, String> {
        for _ in 0..12 {
            if unsafe { OpenClipboard(Some(owner)) }.is_ok() {
                return Ok(Self);
            }
            thread::sleep(Duration::from_millis(10));
        }
        Err("Clipboard is busy".into())
    }

    fn snapshot(&self) -> Result<Vec<ClipboardItem>, String> {
        let mut items = Vec::new();
        let mut format = 0;
        loop {
            unsafe { SetLastError(WIN32_ERROR(0)) };
            format = unsafe { EnumClipboardFormats(format) };
            if format == 0 {
                return if unsafe { GetLastError() }.0 == 0 {
                    Ok(items)
                } else {
                    Err("Could not read clipboard formats".into())
                };
            }
            items.push(ClipboardItem::duplicate(format)?);
        }
    }

    fn replace(&self, items: &mut [ClipboardItem]) -> Result<(), String> {
        unsafe { EmptyClipboard() }.map_err(|e| e.to_string())?;
        let mut error = None;
        for item in items {
            if let Err(reason) = item.publish() {
                error.get_or_insert(reason);
            }
        }
        error.map_or(Ok(()), Err)
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        let _ = unsafe { CloseClipboard() };
    }
}

struct ClipboardItem {
    format: u32,
    handle: HANDLE,
    medium: TYMED,
}

impl ClipboardItem {
    fn duplicate(format: u32) -> Result<Self, String> {
        let kind = CLIPBOARD_FORMAT(u16::try_from(format).map_err(|e| e.to_string())?);
        if kind == CF_OWNERDISPLAY || (CF_PRIVATEFIRST.0..=CF_GDIOBJLAST.0).contains(&kind.0) {
            return Err("Clipboard contains a format that cannot be safely restored".into());
        }
        let source = unsafe { GetClipboardData(format) }.map_err(|e| e.to_string())?;
        let (handle, medium) = unsafe {
            match kind {
                CF_ENHMETAFILE | CF_DSPENHMETAFILE => (
                    HANDLE(CopyEnhMetaFileW(HENHMETAFILE(source.0), PCWSTR::null()).0),
                    TYMED_ENHMF,
                ),
                CF_BITMAP | CF_DSPBITMAP => (
                    OleDuplicateData(source, CF_BITMAP, GMEM_MOVEABLE),
                    TYMED_GDI,
                ),
                CF_PALETTE => (OleDuplicateData(source, kind, GMEM_MOVEABLE), TYMED_GDI),
                CF_METAFILEPICT | CF_DSPMETAFILEPICT => (
                    OleDuplicateData(source, CF_METAFILEPICT, GMEM_MOVEABLE),
                    TYMED_MFPICT,
                ),
                _ => (OleDuplicateData(source, kind, GMEM_MOVEABLE), TYMED_HGLOBAL),
            }
        };
        if handle.is_invalid() {
            return Err(format!("Could not preserve clipboard format {format}"));
        }
        Ok(Self { format, handle, medium })
    }

    fn memory<T: Copy>(format: u32, data: &[T]) -> Result<Self, String> {
        let handle = unsafe { GlobalAlloc(GMEM_MOVEABLE, std::mem::size_of_val(data)) }
            .map_err(|e| e.to_string())?;
        let item = Self { format, handle: HANDLE(handle.0), medium: TYMED_HGLOBAL };
        let target = unsafe { GlobalLock(handle) }.cast::<T>();
        if target.is_null() {
            return Err("Could not allocate clipboard data".into());
        }
        unsafe {
            std::ptr::copy_nonoverlapping(data.as_ptr(), target, data.len());
            let _ = GlobalUnlock(handle);
        }
        Ok(item)
    }

    fn publish(&mut self) -> Result<(), String> {
        unsafe { SetClipboardData(self.format, Some(self.handle)) }.map_err(|e| e.to_string())?;
        self.handle = HANDLE::default();
        Ok(())
    }
}

impl Drop for ClipboardItem {
    fn drop(&mut self) {
        if !self.handle.is_invalid() {
            // STGMEDIUM stores all handle types in the same union slot.
            let mut owned = STGMEDIUM {
                tymed: self.medium.0 as u32,
                u: STGMEDIUM_0 { hGlobal: HGLOBAL(self.handle.0) },
                ..Default::default()
            };
            unsafe { ReleaseStgMedium(&mut owned) };
        }
    }
}

pub(super) fn paste(
    owner: usize,
    text: &str,
    learning_enabled: bool,
    expected: Option<&windows_focus::Selection>,
    commit: impl FnOnce() -> bool,
    on_sent: impl FnOnce(Option<(DictationTarget, String)>),
) -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_V,
    };

    let _transaction = PASTE_TRANSACTION.lock().unwrap_or_else(|e| e.into_inner());
    super::windows_modifier_guard::wait_for_modifier_release().map_err(|e| e.to_string())?;
    let owner = HWND(owner as *mut _);
    let units: Vec<_> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let privacy_format = unsafe { RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")) };
    if privacy_format == 0 {
        return Err("Could not protect temporary clipboard text".into());
    }
    let mut temporary = [
        ClipboardItem::memory(CF_UNICODETEXT.0.into(), &units)?,
        ClipboardItem::memory(privacy_format, &[0u32])?,
    ];
    let clipboard = Clipboard::open(owner)?;
    let mut original = clipboard.snapshot()?;
    let saved_sequence = unsafe { GetClipboardSequenceNumber() };
    drop(clipboard);

    // Never call into another application's accessibility provider while
    // holding the clipboard. Copying large clipboard formats can take time.
    // Resolve the editor once, after transcription and cleanup.
    let native = NativeFocus::capture().ok_or("No window has keyboard focus at output")?;
    windows_focus::check_output_safety()?;
    if expected.is_some() && windows_focus::selection().as_ref() != expected {
        return Err("The selection changed while editing".into());
    }
    let clipboard = Clipboard::open(owner)?;
    if unsafe { GetClipboardSequenceNumber() } != saved_sequence {
        return Err("The clipboard changed during input lookup".into());
    }
    if let Err(reason) = clipboard.replace(&mut temporary) {
        let _ = clipboard.replace(&mut original);
        return Err(reason);
    }
    drop(clipboard);
    // Windows can publish the completed clipboard transaction as it closes.
    // Verify ownership as well so a copy made between close and this read is not ours.
    let sequence = unsafe { GetClipboardSequenceNumber() };
    let still_owns_clipboard = || unsafe {
        GetClipboardOwner().ok() == Some(owner) && GetClipboardSequenceNumber() == sequence
    };
    let input = |key, flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: key, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 },
        },
    };
    let keys = [input(VK_CONTROL, 0), input(VK_V, 0), input(VK_V, KEYEVENTF_KEYUP), input(VK_CONTROL, KEYEVENTF_KEYUP)];
    let result = (|| {
        if super::windows_modifier_guard::any_modifier_is_down() {
            return Err("A modifier was pressed while preparing the paste".into());
        }
        // Only guard against a window switch during clipboard preparation.
        if !native.still_focused() {
            return Err("The focused window changed while preparing the clipboard".into());
        }
        if !still_owns_clipboard() {
            return Err("Another program replaced the clipboard before paste".into());
        }
        if !commit() {
            return Err("The dictation was no longer current before paste".into());
        }
        let count = unsafe { SendInput(keys.len() as u32, keys.as_ptr(), size_of::<INPUT>() as i32) };
        if count == keys.len() as u32 {
            let sent_at = std::time::Instant::now();
            let learning = if learning_enabled {
                thread::sleep(std::time::Duration::from_millis(200));
                native.still_focused().then(|| windows_focus::pasted_input(text)).flatten()
                    .map(|id| (DictationTarget::new(native.clone(), id), String::new()))
            } else { None };
            on_sent(learning);
            thread::sleep(PASTE_SETTLE.saturating_sub(sent_at.elapsed()));
            Ok(())
        } else {
            if count > 0 {
                let releases = if count == 2 { &keys[2..] } else { &keys[3..] };
                unsafe { SendInput(releases.len() as u32, releases.as_ptr(), size_of::<INPUT>() as i32) };
            }
            Err("Windows did not accept the paste shortcut".into())
        }
    })();
    if let Ok(clipboard) = Clipboard::open(owner) {
        if still_owns_clipboard() {
            if let Err(error) = clipboard.replace(&mut original) {
                tracing::warn!(%error, "Could not restore the previous clipboard");
            }
        }
    }
    result
}
