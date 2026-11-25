use windows::core::{Interface, IUnknown};
use windows::Win32::{
    System::{
        Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
        Ole::{SafeArrayAccessData, SafeArrayDestroy, SafeArrayGetDim, SafeArrayGetLBound, SafeArrayGetUBound, SafeArrayUnaccessData},
    },
    UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomation2, IUIAutomationElement, IUIAutomationTextPattern,
        IUIAutomationValuePattern, UIA_EditControlTypeId, UIA_TextPatternId, UIA_ValuePatternId,
    },
};

struct ComApartment;
impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

fn with_focus<T>(read: impl FnOnce(IUIAutomationElement) -> Option<T>) -> Option<T> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _apartment = ComApartment;
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None::<&IUnknown>, CLSCTX_INPROC_SERVER).ok()?;
        if let Ok(settings) = automation.cast::<IUIAutomation2>() {
            let _ = settings.SetConnectionTimeout(100);
            let _ = settings.SetTransactionTimeout(150);
        }
        read(automation.GetFocusedElement().ok()?)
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

pub(super) fn focused_input_id() -> Option<Vec<i32>> {
    with_focus(|element| unsafe {
        if !element.CurrentHasKeyboardFocus().ok()?.as_bool()
            || !element.CurrentIsEnabled().ok()?.as_bool()
            || element.CurrentIsPassword().ok()?.as_bool()
        {
            return None;
        }
        let value = element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).ok();
        if let Some(value) = &value {
            if value.CurrentIsReadOnly().ok()?.as_bool() {
                return None;
            }
        }
        // A keyboard-focused text surface can accept paste without exposing a writable value.
        if element.CurrentControlType().ok()? != UIA_EditControlTypeId
            && element.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).is_err()
        {
            return None;
        }
        runtime_id(&element)
    })
}

pub(super) fn input_value(expected_id: &[i32], max_units: usize) -> Option<String> {
    with_focus(|element| unsafe {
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
