"""Windows-only acceptance fixture: an owned input window and real Win32 key events."""
import argparse
import ctypes
from ctypes import wintypes
import json
from pathlib import Path
import sys
import time

parser = argparse.ArgumentParser()
parser.add_argument('action', choices=['editor', 'focus', 'key', 'release', 'select'])
parser.add_argument('value')
parser.add_argument('edge', nargs='?', default='tap', choices=['tap', 'down', 'up'])
parser.add_argument('--title', default='Easy Type acceptance input')
parser.add_argument('--state')
parser.add_argument('--title-prefix', action='store_true')
args = parser.parse_args()
user32 = ctypes.WinDLL('user32', use_last_error=True)
user32.GetForegroundWindow.restype = wintypes.HWND
user32.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
user32.FindWindowW.restype = wintypes.HWND
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
user32.BringWindowToTop.argtypes = [wintypes.HWND]
user32.SetFocus.argtypes = [wintypes.HWND]
user32.keybd_event.argtypes = [wintypes.BYTE, wintypes.BYTE, wintypes.DWORD, ctypes.c_size_t]
user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
user32.GetAsyncKeyState.restype = ctypes.c_short
user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
user32.SendMessageW.restype = ctypes.c_ssize_t
class GUITHREADINFO(ctypes.Structure):
    _fields_ = [('cbSize', wintypes.DWORD), ('flags', wintypes.DWORD),
                ('hwndActive', wintypes.HWND), ('hwndFocus', wintypes.HWND),
                ('hwndCapture', wintypes.HWND), ('hwndMenuOwner', wintypes.HWND),
                ('hwndMoveSize', wintypes.HWND), ('hwndCaret', wintypes.HWND),
                ('rcCaret', wintypes.RECT)]
def menu_mode():
    info = GUITHREADINFO()
    info.cbSize = ctypes.sizeof(info)
    return bool(user32.GetGUIThreadInfo(0, ctypes.byref(info)) and info.flags & 0x1C)
def keyboard_focus():
    info = GUITHREADINFO()
    info.cbSize = ctypes.sizeof(info)
    user32.GetGUIThreadInfo(0, ctypes.byref(info))
    return info.hwndFocus
title = args.title

if args.action == 'editor':
    user32.MapVirtualKeyW.argtypes = [wintypes.UINT, wintypes.UINT]
    user32.MapVirtualKeyW.restype = wintypes.UINT
    # Use Windows' real Unicode EDIT control, avoiding toolkit IME translations.
    proc_type = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT,
                                   ctypes.c_size_t, ctypes.c_ssize_t)
    class WNDCLASSW(ctypes.Structure):
        _fields_ = [('style', wintypes.UINT), ('lpfnWndProc', proc_type),
                    ('cbClsExtra', ctypes.c_int), ('cbWndExtra', ctypes.c_int),
                    ('hInstance', wintypes.HINSTANCE), ('hIcon', wintypes.HICON),
                    ('hCursor', wintypes.HANDLE), ('hbrBackground', wintypes.HBRUSH),
                    ('lpszMenuName', wintypes.LPCWSTR), ('lpszClassName', wintypes.LPCWSTR)]
    user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
    user32.DefWindowProcW.restype = ctypes.c_ssize_t
    user32.CallWindowProcW.argtypes = [ctypes.c_void_p, wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
    user32.CallWindowProcW.restype = ctypes.c_ssize_t
    user32.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
                                     ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                     wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, ctypes.c_void_p]
    user32.CreateWindowExW.restype = wintypes.HWND
    user32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_void_p]
    user32.SetWindowLongPtrW.restype = ctypes.c_void_p
    user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
    user32.SendMessageW.restype = ctypes.c_ssize_t
    user32.SetTimer.argtypes = [wintypes.HWND, ctypes.c_size_t, wintypes.UINT, ctypes.c_void_p]
    kernel32 = ctypes.WinDLL('kernel32')
    kernel32.GetModuleHandleW.restype = wintypes.HMODULE
    instance = kernel32.GetModuleHandleW(None)
    escape_count = 0
    keyboard_events = []
    edit = None
    path = Path(args.value)
    def snapshot():
        content = ctypes.create_unicode_buffer(user32.GetWindowTextLengthW(edit) + 1)
        user32.GetWindowTextW(edit, content, len(content))
        temporary = path.with_suffix('.tmp')
        temporary.write_text(json.dumps({'text': content.value,
                                         'escapeCount': escape_count,
                                         'inputHandle': edit}, ensure_ascii=False), encoding='utf8')
        try:
            temporary.replace(path)
        except PermissionError:
            pass  # Retry if a Windows reader briefly owns the previous snapshot.
        key_path = Path(str(path) + '.keys.json')
        key_temporary = Path(str(key_path) + '.tmp')
        key_temporary.write_text(json.dumps(keyboard_events), encoding='utf8')
        try:
            key_temporary.replace(key_path)
        except PermissionError:
            pass
    @proc_type
    def window_proc(hwnd, message, wparam, lparam):
        if message == 0x0002:
            user32.PostQuitMessage(0)
            return 0
        if message == 0x0113 and edit:
            snapshot()
            return 0
        if message == 0x0007 and edit:
            user32.SetFocus(edit)
        return user32.DefWindowProcW(hwnd, message, wparam, lparam)
    @proc_type
    def edit_proc(hwnd, message, wparam, lparam):
        global escape_count
        if message in (0x0100, 0x0101, 0x0104, 0x0105):
            keyboard_events.append({'key': wparam, 'message': message,
                'scanCode': (lparam >> 16) & 0xFF,
                'physicalKey': user32.MapVirtualKeyW((lparam >> 16) & 0xFF, 3) if wparam == 0xE5 else wparam,
                'alt': bool(user32.GetKeyState(0x12) & 0x8000),
                'control': bool(user32.GetKeyState(0x11) & 0x8000),
                'shift': bool(user32.GetKeyState(0x10) & 0x8000)})
        if message == 0x0100 and wparam == 0x1B:
            escape_count += 1
        return user32.CallWindowProcW(original_edit_proc, hwnd, message, wparam, lparam)
    name = f'EasyTypeAcceptance{time.time_ns()}'
    window_class = WNDCLASSW(0, window_proc, 0, 0, instance, None, None, None, None, name)
    if not user32.RegisterClassW(ctypes.byref(window_class)):
        raise ctypes.WinError(ctypes.get_last_error())
    root = user32.CreateWindowExW(0, name, title, 0x10CF0000, 80, 80, 640, 280, None, None, instance, None)
    edit = user32.CreateWindowExW(0x200, 'EDIT', 'Acceptance: ', 0x50301044,
                                 0, 0, 620, 230, root, None, instance, None)
    if not root or not edit:
        raise ctypes.WinError(ctypes.get_last_error())
    original_edit_proc = user32.SetWindowLongPtrW(edit, -4, ctypes.cast(edit_proc, ctypes.c_void_p))
    user32.SendMessageW(edit, 0x00B1, 12, 12)
    user32.SetFocus(edit)
    user32.SetTimer(root, 1, 60, None)
    snapshot()
    message = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
        user32.TranslateMessage(ctypes.byref(message))
        user32.DispatchMessageW(ctypes.byref(message))
elif args.action == 'release':
    keys = [(0x11, 0x1D, 0)] if args.value == 'control' else [(0xA5, 0x38, 1), (0xA4, 0x38, 0), (0x11, 0x1D, 0), (0xA0, 0x2A, 0), (0xA1, 0x36, 0)]
    for key, scan, flags in keys:
        user32.keybd_event(key, scan, flags | 2, 0)
else:
    target = user32.FindWindowW(None, title)
    if not target and args.title_prefix:
        matches = []
        enum_proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, ctypes.c_ssize_t)
        user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        @enum_proc
        def find_owned(hwnd, _):
            caption = ctypes.create_unicode_buffer(512)
            user32.GetWindowTextW(hwnd, caption, len(caption))
            if user32.IsWindowVisible(hwnd) and caption.value.startswith(title):
                matches.append(hwnd)
            return True
        user32.EnumWindows(find_owned, 0)
        if len(matches) == 1:
            target = matches[0]
    if not target:
        raise RuntimeError('Owned acceptance window not found; refusing to send keys')
    if args.action == 'focus':
        current = ctypes.WinDLL('kernel32').GetCurrentThreadId()
        foreground = user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), None)
        attached = user32.AttachThreadInput(current, foreground, True)
        try:
            user32.BringWindowToTop(target)
            user32.SetForegroundWindow(target)
        finally:
            if attached:
                user32.AttachThreadInput(current, foreground, False)
        if args.state:
            state = json.loads(Path(args.state).read_text(encoding='utf8'))
            editor_thread = user32.GetWindowThreadProcessId(target, None)
            attached = user32.AttachThreadInput(current, editor_thread, True)
            try:
                user32.SetFocus(state['inputHandle'])
            finally:
                if attached:
                    user32.AttachThreadInput(current, editor_thread, False)
        time.sleep(0.12)
    if user32.GetForegroundWindow() != target and not (args.action == 'key' and args.edge == 'up'):
        caption = ctypes.create_unicode_buffer(512)
        user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        user32.GetWindowTextW(user32.GetForegroundWindow(), caption, len(caption))
        raise RuntimeError(f'Owned acceptance window is not foreground; refusing to send keys (foreground: {caption.value})')
    if args.action == 'focus':
        sys.exit(0)
    if args.action == 'select':
        state = json.loads(Path(args.state).read_text(encoding='utf8'))
        user32.SendMessageW(state['inputHandle'], 0x00B1, 0, -1)
        sys.exit(0)
    key, scan, flags = {'rightalt': (0xA5, 0x38, 1),
                        'leftalt': (0xA4, 0x38, 0),
                        'control': (0x11, 0x1D, 0),
                        'rightshift': (0xA1, 0x36, 0),
                        'leftcontrol': (0xA2, 0x1D, 0),
                        'shift': (0xA0, 0x2A, 0),
                        'a': (0x41, 0x1E, 0),
                        'b': (0x42, 0x30, 0),
                        'c': (0x43, 0x2E, 0),
                        'm': (0x4D, 0x32, 0),
                        'o': (0x4F, 0x18, 0),
                        't': (0x54, 0x14, 0),
                        'v': (0x56, 0x2F, 0),
                        'space': (0x20, 0x39, 0),
                        'backspace': (0x08, 0x0E, 0),
                        'escape': (0x1B, 1, 0)}[args.value]
    alt_before = bool(user32.GetAsyncKeyState(0x12) & 0x8000)
    focus_before = keyboard_focus()
    menu_before = menu_mode()
    if args.edge != 'up':
        user32.keybd_event(key, scan, flags, 0)
    if args.edge == 'tap':
        time.sleep(0.08)
    if args.edge != 'down':
        user32.keybd_event(key, scan, flags | 2, 0)
    time.sleep(0.05)
    print(json.dumps({'key': args.value, 'edge': args.edge, 'altBefore': alt_before,
                      'altAfter': bool(user32.GetAsyncKeyState(0x12) & 0x8000),
                      'focusBefore': focus_before, 'focusAfter': keyboard_focus(),
                      'menuBefore': menu_before, 'menuAfter': menu_mode()}))
