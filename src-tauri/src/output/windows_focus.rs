use windows::core::{Interface, IUnknown};
use windows::Win32::{
    System::{
        Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
        Ole::{SafeArrayAccessData, SafeArrayDestroy, SafeArrayGetDim, SafeArrayGetLBound, SafeArrayGetUBound, SafeArrayUnaccessData},
    },
    UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomation2, IUIAutomationElement, IUIAutomationTextPattern,
        IUIAutomationValuePattern, UIA_ButtonControlTypeId, UIA_CheckBoxControlTypeId, UIA_PaneControlTypeId, UIA_TextPatternId,
        UIA_ValuePatternId,
    },
};

struct ComApartment;
impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

fn with_automation<T>(read: impl FnOnce(IUIAutomation) -> Option<T>) -> Option<T> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _apartment = ComApartment;
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None::<&IUnknown>, CLSCTX_INPROC_SERVER).ok()?;
        if let Ok(settings) = automation.cast::<IUIAutomation2>() {
            let _ = settings.SetConnectionTimeout(100);
            let _ = settings.SetTransactionTimeout(150);
        }
        read(automation)
    }
}

unsafe fn runtime_id(element: &IUIAutomationElement) -> Option<Vec<i32>> {
    let array = element.GetRuntimeId().ok()?;
    if array.is_null() {
        return None;
    }
    let id = (|| {
        if SafeArrayGetDim(array) != 1 {
            return None;
        }
        let first = SafeArrayGetLBound(array, 1).ok()?;
        let last = SafeArrayGetUBound(array, 1).ok()?;
        let len = usize::try_from(last.checked_sub(first)?.checked_add(1)?).ok()?;
        if !(1..=128).contains(&len) {
            return None;
        }
        let mut data = std::ptr::null_mut();
        SafeArrayAccessData(array, &mut data).ok()?;
        let id = (!data.is_null()).then(|| std::slice::from_raw_parts(data.cast::<i32>(), len).to_vec());
        let _ = SafeArrayUnaccessData(array);
        id
    })();
    let _ = SafeArrayDestroy(array);
    id
}

// Ordinary dictation never binds an editor at recording start. Only reject
// concrete protected/non-input targets. Custom editors frequently expose no
// UIA Edit, Value or Text pattern at all.
pub(super) fn check_output_safety() -> Result<(), String> {
    with_automation(|automation| unsafe {
        let mut element = automation.GetFocusedElement().ok()?;
        for millis in [40, 80, 120] {
            if element.CurrentControlType().ok()? != UIA_PaneControlTypeId
                || !element.CurrentClassName().ok()?.to_string().starts_with("Chrome_WidgetWin_") { break; }
            std::thread::sleep(std::time::Duration::from_millis(millis));
            element = automation.GetFocusedElement().ok()?;
        }
        if element.CurrentIsPassword().ok()?.as_bool() || !element.CurrentIsEnabled().ok()?.as_bool() {
            return Some(false);
        }
        let kind = element.CurrentControlType().ok()?;
        if kind == UIA_ButtonControlTypeId || kind == UIA_CheckBoxControlTypeId { return Some(false); }
        if let Ok(value) = element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
            if value.CurrentIsReadOnly().ok()?.as_bool() { return Some(false); }
        }
        Some(true)
    }).filter(|allowed| *allowed).map(|_| ()).ok_or_else(|| "Protected or unavailable input".into())
}

pub(super) fn pasted_input(inserted: &str) -> Option<Vec<i32>> {
    with_automation(|automation| unsafe {
        let element = automation.GetFocusedElement().ok()?;
        if element.CurrentIsPassword().ok()?.as_bool() { return None; }
        let value = element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok()?;
        let text = value.CurrentValue().ok()?;
        if text.len() > 8192 || !text.to_string().contains(inserted) { return None; }
        runtime_id(&element)
    })
}

#[derive(Clone, PartialEq)]
pub(crate) struct Selection { pub text: String, id: Vec<i32> }

pub(crate) fn selection() -> Option<Selection> {
    with_automation(|automation| unsafe {
        let element = automation.GetFocusedElement().ok()?;
        if element.CurrentIsPassword().ok()?.as_bool() { return None; }
        let pattern = element.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok()?;
        let ranges = pattern.GetSelection().ok()?;
        if ranges.Length().ok()? != 1 { return None; }
        let value = ranges.GetElement(0).ok()?.GetText(8001).ok()?;
        if value.len() > 8000 { return None; }
        let text = value.to_string();
        if text.trim().is_empty() { return None; }
        Some(Selection { text, id: runtime_id(&element)? })
    })
}

pub(super) fn input_value(expected_id: &[i32], max_units: usize) -> Option<String> {
    with_automation(|automation| unsafe {
        let element = automation.GetFocusedElement().ok()?;
        if runtime_id(&element)?.as_slice() != expected_id || element.CurrentIsPassword().ok()?.as_bool() {
            return None;
        }
        let value = element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok()?;
        if value.CurrentIsReadOnly().ok()?.as_bool() {
            return None;
        }
        let text = value.CurrentValue().ok()?;
        (text.len() <= max_units).then(|| text.to_string())
    })
}
