//! Windows-native desktop companion adapter:
//! - DWM frameless transparent window styling (`DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE`,
//!   `DWMWCP_DONOTROUND`, `DWMNCRP_ENABLED`) + `SetWindowSubclass` guarding `WM_STYLECHANGING`,
//!   `WM_NCCALCSIZE`, `WM_NCACTIVATE`, `WM_NCPAINT`, and `WM_MOUSEACTIVATE` (`MA_NOACTIVATE`)
//! - Per-Monitor DPI v2 coordinate conversion (`EnumDisplayMonitors` global bijection)
//! - Fullscreen game / presentation auto-avoidance (`SHQueryUserNotificationState`)
//! - De-identified hardware keystroke counter via `RegisterRawInputDevices` (`RIDEV_INPUTSINK`)
//!   with zero keycode storage, plus `GetLastInputInfo` pointer/fallback counters
//! - Hybrid 4-layer input box locator: `GetGUIThreadInfo` + `SetWinEventHook` dirty tracking +
//!   batched `IUIAutomationCacheRequest` (`ValuePattern` & `TextPattern`/`TextEditPattern` +
//!   `TreeWalker` ancestor snapping + Chromium `WM_GETOBJECT` wakeup) + click-point
//!   `ElementFromPointBuildCache` + Win32 `rcCaret` fallback

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Mutex, Once, OnceLock};
use std::time::Duration;

use windows::core::{w, BOOL, BSTR};
use windows::Win32::Foundation::{CloseHandle, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMNCRP_ENABLED, DWMWA_BORDER_COLOR,
    DWMWA_NCRENDERING_POLICY, DWMWA_TRANSITIONS_FORCEDISABLED, DWMWA_WINDOW_CORNER_PREFERENCE,
    DWMWCP_DONOTROUND,
};
use windows::Win32::Graphics::Gdi::{
    ClientToScreen, EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint, HDC, HMONITOR,
    MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    COINIT_MULTITHREADED,
};
use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationCacheRequest, IUIAutomationElement,
    IUIAutomationTextPattern, IUIAutomationTreeWalker, IUIAutomationValuePattern, SetWinEventHook,
    HWINEVENTHOOK, UIA_AriaRolePropertyId, UIA_AutomationIdPropertyId,
    UIA_BoundingRectanglePropertyId, UIA_ClassNamePropertyId, UIA_ComboBoxControlTypeId,
    UIA_ControlTypePropertyId, UIA_CustomControlTypeId, UIA_DocumentControlTypeId,
    UIA_EditControlTypeId, UIA_GroupControlTypeId, UIA_IsKeyboardFocusablePropertyId,
    UIA_IsPasswordPropertyId, UIA_ListControlTypeId, UIA_ListItemControlTypeId,
    UIA_MenuBarControlTypeId, UIA_MenuControlTypeId, UIA_MenuItemControlTypeId,
    UIA_PaneControlTypeId, UIA_ProcessIdPropertyId, UIA_TextControlTypeId, UIA_TextEditPatternId,
    UIA_TextPattern2Id, UIA_TextPatternId, UIA_ToolTipControlTypeId, UIA_ValuePatternId,
};
use windows::Win32::UI::Controls::MARGINS;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, GetLastInputInfo, LASTINPUTINFO, VK_CONTROL, VK_LBUTTON,
    VK_LMENU, VK_LWIN, VK_MENU, VK_RBUTTON, VK_RMENU, VK_RWIN,
};
use windows::Win32::UI::Input::{
    GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER,
    RIDEV_INPUTSINK, RID_INPUT, RIM_TYPEKEYBOARD,
};
use windows::Win32::UI::Shell::{
    DefSubclassProc, SHQueryUserNotificationState, SetWindowSubclass, QUNS_BUSY,
    QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, EnumChildWindows, GetAncestor,
    GetClassNameW, GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetMessageW,
    GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    IsZoomed, RegisterClassW, SendMessageTimeoutW, SetForegroundWindow, SetWindowLongPtrW,
    SetWindowPos, TranslateMessage, WindowFromPoint, EVENT_OBJECT_FOCUS,
    EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND, GA_ROOT, GUITHREADINFO, GWL_EXSTYLE,
    GWL_STYLE, HWND_MESSAGE, MA_NOACTIVATE, MSG, OBJID_CLIENT, RI_KEY_BREAK, SMTO_ABORTIFHUNG,
    STYLESTRUCT, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_GETOBJECT, WM_INPUT, WM_MOUSEACTIVATE,
    WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCPAINT, WM_STYLECHANGING, WNDCLASSW, WS_BORDER, WS_CAPTION,
    WS_DLGFRAME, WS_EX_APPWINDOW, WS_EX_CLIENTEDGE, WS_EX_DLGMODALFRAME, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_EX_WINDOWEDGE,
    WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

/// `DWMWA_COLOR_NONE` (`0xFFFFFFFE`) suppresses the 1px active/inactive DWM frame border on Windows 11+.
const DWM_COLOR_NONE: u32 = 0xFFFF_FFFE;
const SUBCLASS_ID_FRAMELESS: usize = 0x5E4A_0001;

// ---------------------------------------------------------------------------
// Per-Monitor DPI v2 Metrics & Multi-Monitor Coordinate Bijection
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
pub struct WinMonitorMetrics {
    pub mon_x: i32,
    pub mon_y: i32,
    pub mon_w: i32,
    pub mon_h: i32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_w: i32,
    pub work_h: i32,
    pub scale: f64,
}

impl WinMonitorMetrics {
    pub fn logical_origin(&self) -> (f64, f64) {
        (
            (self.mon_x as f64) / self.scale,
            (self.mon_y as f64) / self.scale,
        )
    }

    pub fn logical_size(&self) -> (f64, f64) {
        (
            (self.mon_w as f64) / self.scale,
            (self.mon_h as f64) / self.scale,
        )
    }

    pub fn contains_logical(&self, lx: f64, ly: f64) -> bool {
        let (ox, oy) = self.logical_origin();
        let (lw, lh) = self.logical_size();
        lx >= ox && lx < ox + lw && ly >= oy && ly < oy + lh
    }

    pub fn phys_to_logical(&self, px: i32, py: i32) -> (f64, f64) {
        let (lx0, ly0) = self.logical_origin();
        (
            lx0 + ((px - self.mon_x) as f64) / self.scale,
            ly0 + ((py - self.mon_y) as f64) / self.scale,
        )
    }

    pub fn logical_to_phys(&self, lx: f64, ly: f64) -> (i32, i32) {
        let (lx0, ly0) = self.logical_origin();
        (
            self.mon_x + ((lx - lx0) * self.scale).round() as i32,
            self.mon_y + ((ly - ly0) * self.scale).round() as i32,
        )
    }
}

unsafe fn metrics_from_hmonitor(hmon: HMONITOR) -> Option<WinMonitorMetrics> {
    let mut mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
        return None;
    }
    let mut dpi_x: u32 = 96;
    let mut dpi_y: u32 = 96;
    let _ = GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
    let scale = ((dpi_x.max(96)) as f64 / 96.0).clamp(1.0, 4.0);
    Some(WinMonitorMetrics {
        mon_x: mi.rcMonitor.left,
        mon_y: mi.rcMonitor.top,
        mon_w: (mi.rcMonitor.right - mi.rcMonitor.left).max(1),
        mon_h: (mi.rcMonitor.bottom - mi.rcMonitor.top).max(1),
        work_x: mi.rcWork.left,
        work_y: mi.rcWork.top,
        work_w: (mi.rcWork.right - mi.rcWork.left).max(1),
        work_h: (mi.rcWork.bottom - mi.rcWork.top).max(1),
        scale,
    })
}

pub fn monitor_metrics_at_phys(px: i32, py: i32) -> WinMonitorMetrics {
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: px, y: py }, MONITOR_DEFAULTTONEAREST);
        metrics_from_hmonitor(hmon).unwrap_or(WinMonitorMetrics {
            mon_x: 0,
            mon_y: 0,
            mon_w: 1920,
            mon_h: 1080,
            work_x: 0,
            work_y: 0,
            work_w: 1920,
            work_h: 1032,
            scale: 1.0,
        })
    }
}

/// Convert global logical coordinates `(lx, ly)` to physical screen coordinates `(px, py)`
/// across arbitrary multi-monitor mixed-DPI topologies (including negative secondary monitor origins).
pub fn logical_to_phys_global(lx: f64, ly: f64) -> (i32, i32) {
    unsafe extern "system" fn enum_mon_cb(
        hmon: HMONITOR,
        _hdc: HDC,
        _rc: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let out = &mut *(lparam.0 as *mut Vec<WinMonitorMetrics>);
        if let Some(m) = metrics_from_hmonitor(hmon) {
            out.push(m);
        }
        true.into()
    }

    unsafe {
        let mut monitors: Vec<WinMonitorMetrics> = Vec::with_capacity(4);
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(enum_mon_cb),
            LPARAM((&mut monitors as *mut Vec<WinMonitorMetrics>) as isize),
        );
        if let Some(exact) = monitors.iter().find(|m| m.contains_logical(lx, ly)) {
            return exact.logical_to_phys(lx, ly);
        }
        if let Some(nearest) = monitors.iter().min_by(|a, b| {
            let (ax, ay) = a.logical_origin();
            let (aw, ah) = a.logical_size();
            let (bx, by) = b.logical_origin();
            let (bw, bh) = b.logical_size();
            let da = (lx - (ax + aw * 0.5)).hypot(ly - (ay + ah * 0.5));
            let db = (lx - (bx + bw * 0.5)).hypot(ly - (by + bh * 0.5));
            da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
        }) {
            return nearest.logical_to_phys(lx, ly);
        }
        monitor_metrics_at_phys(0, 0).logical_to_phys(lx, ly)
    }
}

// ---------------------------------------------------------------------------
// Frameless Transparent Window DWM Styling & Subclass Guard
// ---------------------------------------------------------------------------

#[inline]
fn sanitize_style_bits(raw_style: u32, non_activating_pet: bool) -> u32 {
    let mut style = raw_style & !(WS_BORDER.0 | WS_DLGFRAME.0);
    if non_activating_pet {
        style &= !(WS_CAPTION.0
            | WS_THICKFRAME.0
            | WS_SYSMENU.0
            | WS_MINIMIZEBOX.0
            | WS_MAXIMIZEBOX.0);
        style |= WS_POPUP.0;
    } else {
        // Keep WS_THICKFRAME on optimizer so startResizeDragging continues working,
        // while WM_NCCALCSIZE -> 0 and DWMWA_BORDER_COLOR = DWM_COLOR_NONE suppress visual borders.
        style &= !(WS_CAPTION.0 | WS_MINIMIZEBOX.0 | WS_MAXIMIZEBOX.0);
    }
    style
}

#[inline]
fn sanitize_exstyle_bits(raw_ex: u32, non_activating_pet: bool) -> u32 {
    let strip_edges = WS_EX_APPWINDOW.0
        | WS_EX_WINDOWEDGE.0
        | WS_EX_CLIENTEDGE.0
        | WS_EX_DLGMODALFRAME.0
        | WS_EX_STATICEDGE.0;
    let mut ex = (raw_ex & !strip_edges) | WS_EX_TOOLWINDOW.0;
    if non_activating_pet {
        ex |= WS_EX_LAYERED.0 | WS_EX_NOACTIVATE.0;
    }
    ex
}

unsafe extern "system" fn frameless_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _uid: usize,
    ref_data: usize,
) -> LRESULT {
    let non_activating_pet = ref_data == 1;
    match msg {
        // Guard against tao's internal SetWindowLongW resets during show() / set_size() / cursor toggles
        WM_STYLECHANGING if lparam.0 != 0 => {
            let ss = &mut *(lparam.0 as *mut STYLESTRUCT);
            if wparam.0 == GWL_STYLE.0 as usize {
                ss.styleNew = sanitize_style_bits(ss.styleNew, non_activating_pet);
            } else if wparam.0 == GWL_EXSTYLE.0 as usize {
                ss.styleNew = sanitize_exstyle_bits(ss.styleNew, non_activating_pet);
            }
            return LRESULT(0);
        }
        // Force client rect == window rect to eliminate the 6px top resize bar & frame insets
        WM_NCCALCSIZE => {
            if !IsZoomed(hwnd).as_bool() {
                return LRESULT(0);
            }
        }
        // Suppress classic Win32 non-client border repaint upon focus/activation transitions
        WM_NCACTIVATE => {
            if non_activating_pet {
                return LRESULT(1);
            }
            return DefWindowProcW(hwnd, msg, wparam, LPARAM(-1));
        }
        WM_NCPAINT => {
            return LRESULT(0);
        }
        // Prevent clicks on WebView2 child HWNDs inside the pet window from activating the pet HWND
        WM_MOUSEACTIVATE if non_activating_pet => {
            return LRESULT(MA_NOACTIVATE as isize);
        }
        _ => {}
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

/// Remove Windows 10/11 system frame borders, top resize bars, and DWM 1px halos on frameless
/// transparent WebView2 windows, while locking non-activating focus semantics on the pet window.
pub fn configure_frameless_transparent_window(raw_hwnd: isize, non_activating_pet: bool) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);
    unsafe {
        // 1. Install subclass first so subsequent style updates are automatically sanitized
        let _ = SetWindowSubclass(
            hwnd,
            Some(frameless_subclass_proc),
            SUBCLASS_ID_FRAMELESS,
            usize::from(non_activating_pet),
        );

        // 2. Keep DWM non-client compositing ENABLED (disabling it falls back to classic Win32 gray frames!),
        //    disable Win11 rounded-corner halo, and explicitly set Win11 border color to NONE.
        let nc_policy = DWMNCRP_ENABLED;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_NCRENDERING_POLICY,
            (&nc_policy as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&nc_policy) as u32,
        );
        let corner_pref = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&corner_pref as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&corner_pref) as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            (&DWM_COLOR_NONE as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&DWM_COLOR_NONE) as u32,
        );
        let disable_transitions: u32 = 1;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            (&disable_transitions as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&disable_transitions) as u32,
        );

        let margins = MARGINS {
            cxLeftWidth: 0,
            cxRightWidth: 0,
            cyTopHeight: 0,
            cyBottomHeight: 0,
        };
        let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);

        // 3. Apply sanitized style & exstyle and flush cached frame metrics via SWP_FRAMECHANGED
        let cur_style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        let next_style = sanitize_style_bits(cur_style, non_activating_pet);
        if next_style != cur_style {
            let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, next_style as isize);
        }

        let cur_ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let next_ex = sanitize_exstyle_bits(cur_ex, non_activating_pet);
        if next_ex != cur_ex {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex as isize);
        }

        let _ = SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

/// Fast, flicker-free click-through toggle for the pet window on Windows: mutates only
/// `WS_EX_TRANSPARENT` on `GWL_EXSTYLE` without triggering `tao`'s `SWP_FRAMECHANGED` style reset.
pub fn set_window_click_through(raw_hwnd: isize, ignore: bool) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);
    unsafe {
        let cur_ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let mut next_ex = sanitize_exstyle_bits(cur_ex, true);
        if ignore {
            next_ex |= WS_EX_TRANSPARENT.0;
        } else {
            next_ex &= !WS_EX_TRANSPARENT.0;
        }
        if next_ex != cur_ex {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex as isize);
        }
    }
}

pub fn current_cursor_logical_position() -> Option<(f64, f64)> {
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).ok()?;
        let metrics = monitor_metrics_at_phys(pt.x, pt.y);
        Some(metrics.phys_to_logical(pt.x, pt.y))
    }
}

pub fn current_pointer_snapshot() -> Option<(f64, f64, bool, bool, bool)> {
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).ok()?;
        let metrics = monitor_metrics_at_phys(pt.x, pt.y);
        let (lx, ly) = metrics.phys_to_logical(pt.x, pt.y);
        let left_down = (GetKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) != 0;
        let right_down = (GetKeyState(i32::from(VK_RBUTTON.0)) as u16 & 0x8000) != 0;
        let alt_down = (GetKeyState(i32::from(VK_MENU.0)) as u16 & 0x8000) != 0;
        Some((lx, ly, left_down, right_down, alt_down))
    }
}

pub fn drag_button_released() -> bool {
    unsafe { (GetKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) == 0 }
}

pub fn is_pet_unoccluded_at_point(lx: f64, ly: f64, own_pid: u32) -> bool {
    unsafe {
        let (px, py) = logical_to_phys_global(lx, ly);
        let hit_hwnd = WindowFromPoint(POINT { x: px, y: py });
        if hit_hwnd.0.is_null() {
            return true;
        }
        let root = GetAncestor(hit_hwnd, GA_ROOT);
        let check = if root.0.is_null() { hit_hwnd } else { root };
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(check, Some(&mut pid));
        if pid == own_pid {
            return true;
        }
        // When WS_EX_TRANSPARENT is momentarily enabled on the pet window, WindowFromPoint
        // sees the normal underlying client window, which should still allow waking hit-capture.
        let ex = GetWindowLongPtrW(check, GWL_EXSTYLE) as u32;
        const WS_EX_TOPMOST_BIT: u32 = 0x0000_0008;
        (ex & WS_EX_TOPMOST_BIT) == 0
    }
}

/// Detect exclusive fullscreen Direct3D games or fullscreen presentation mode.
pub fn is_fullscreen_busy_active() -> bool {
    unsafe {
        match SHQueryUserNotificationState() {
            Ok(state) => {
                state == QUNS_RUNNING_D3D_FULL_SCREEN
                    || state == QUNS_PRESENTATION_MODE
                    || state == QUNS_BUSY
            }
            Err(_) => false,
        }
    }
}

static LAST_EXTERNAL_HWND: Mutex<Option<(i32, isize)>> = Mutex::new(None);

pub fn get_frontmost_pid() -> Option<i32> {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == 0 {
            None
        } else {
            Some(pid as i32)
        }
    }
}

pub fn get_frontmost_external_pid(own_pid: i32) -> Option<i32> {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return None;
        }
        let mut pid_u32: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid_u32));
        let pid = pid_u32 as i32;
        if pid > 0 && pid != own_pid {
            if let Ok(mut g) = LAST_EXTERNAL_HWND.lock() {
                *g = Some((pid, fg.0 as isize));
            }
            Some(pid)
        } else {
            None
        }
    }
}

pub fn restore_focus_to_pid(target_pid: i32) {
    if target_pid <= 0 {
        return;
    }
    let saved_hwnd = LAST_EXTERNAL_HWND
        .lock()
        .ok()
        .and_then(|g| *g)
        .and_then(|(pid, raw)| (pid == target_pid && raw != 0).then_some(raw));
    if let Some(raw) = saved_hwnd {
        unsafe {
            let hwnd = HWND(raw as *mut core::ffi::c_void);
            if IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() {
                let _ = SetForegroundWindow(hwnd);
            }
        }
    }
}

pub fn process_display_name(pid: u32) -> String {
    if pid == 0 {
        return String::new();
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || len == 0 {
            return String::new();
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        Path::new(&full)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string()
    }
}

// ---------------------------------------------------------------------------
// De-identified Hardware Keystroke Counter (Raw Input RIDEV_INPUTSINK)
// & Pointer Activity Counters
// ---------------------------------------------------------------------------

static RAW_KEYDOWN_PULSES: AtomicU32 = AtomicU32::new(0);
static RAW_INPUT_ACTIVE: AtomicBool = AtomicBool::new(false);

struct RawKeyHoldState {
    held_since_tick: [u32; 256],
}

static RAW_HOLD_STATE: Mutex<RawKeyHoldState> = Mutex::new(RawKeyHoldState {
    held_since_tick: [0; 256],
});

unsafe extern "system" fn raw_input_sink_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_INPUT {
        let mut size: u32 = std::mem::size_of::<RAWINPUT>() as u32;
        let mut raw = RAWINPUT::default();
        let copied = GetRawInputData(
            HRAWINPUT(lparam.0 as *mut core::ffi::c_void),
            RID_INPUT,
            Some((&mut raw as *mut RAWINPUT) as *mut core::ffi::c_void),
            &mut size,
            std::mem::size_of::<RAWINPUTHEADER>() as u32,
        );
        if copied != u32::MAX && raw.header.dwType == RIM_TYPEKEYBOARD.0 {
            let kb = raw.data.keyboard;
            let vkey = u32::from(kb.VKey) as usize;
            // Ignore dummy 0x00 / 0xFF scan-code prefix packets
            if vkey > 0 && vkey < 0xFF {
                let is_key_up = (u32::from(kb.Flags) & RI_KEY_BREAK) != 0;
                // Exclude pure modifier keys (Shift/Ctrl/Alt/Win/CapsLock) to match macOS kCGEventKeyDown
                let is_modifier_only = matches!(
                    vkey,
                    0x10..=0x12 | 0x14 | 0x5B | 0x5C | 0xA0..=0xA5
                );
                if !is_modifier_only {
                    if let Ok(mut hold) = RAW_HOLD_STATE.lock() {
                        if is_key_up {
                            hold.held_since_tick[vkey] = 0;
                        } else {
                            let now_tick = GetTickCount().max(1);
                            let prev_tick = hold.held_since_tick[vkey];
                            // Suppress OS key auto-repeat while preserving full N-key rollover;
                            // recover automatically if a prior key-up was lost across UIPI focus switch (>1.5s).
                            let is_fresh_press =
                                prev_tick == 0 || now_tick.wrapping_sub(prev_tick) > 1500;
                            hold.held_since_tick[vkey] = now_tick;
                            if is_fresh_press {
                                // Privacy guarantee: only increment an anonymous counter; no keycode leaves this scope.
                                RAW_KEYDOWN_PULSES.fetch_add(1, Ordering::Release);
                            }
                        }
                    }
                }
            }
        }
        return LRESULT(0);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn ensure_raw_input_listener() {
    static INIT: Once = Once::new();
    INIT.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("sena-win-rawinput".into())
            .spawn(|| unsafe {
                let cls_name = w!("SenaRawInputSinkClass");
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(raw_input_sink_wnd_proc),
                    lpszClassName: cls_name,
                    hInstance: HINSTANCE::default(),
                    ..Default::default()
                };
                let _ = RegisterClassW(&wc);
                let Ok(hwnd) = CreateWindowExW(
                    Default::default(),
                    cls_name,
                    w!("SenaRawInputSink"),
                    Default::default(),
                    0,
                    0,
                    0,
                    0,
                    Some(HWND_MESSAGE),
                    None,
                    None,
                    None,
                ) else {
                    eprintln!("[RawInput] Failed to create HWND_MESSAGE sink window");
                    return;
                };

                let rid = RAWINPUTDEVICE {
                    usUsagePage: 0x01,
                    usUsage: 0x06,
                    dwFlags: RIDEV_INPUTSINK,
                    hwndTarget: hwnd,
                };
                if let Err(err) =
                    RegisterRawInputDevices(&[rid], std::mem::size_of::<RAWINPUTDEVICE>() as u32)
                {
                    eprintln!("[RawInput] RegisterRawInputDevices failed: {err}");
                    return;
                }
                RAW_INPUT_ACTIVE.store(true, Ordering::Release);

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
    });
}

#[inline]
fn is_shortcut_modifier_down() -> bool {
    unsafe {
        let down = |vk: i32| (GetAsyncKeyState(vk) as u16 & 0x8000) != 0;
        down(i32::from(VK_CONTROL.0))
            || down(i32::from(VK_MENU.0))
            || down(i32::from(VK_LMENU.0))
            || down(i32::from(VK_RMENU.0))
            || down(i32::from(VK_LWIN.0))
            || down(i32::from(VK_RWIN.0))
    }
}

#[derive(Default)]
struct AnonymousTickTracker {
    initialized: bool,
    last_dw_time: u32,
    last_cursor: (i32, i32),
    last_buttons: (bool, bool),
    key_ticks: u32,
    browse_ticks: u32,
    move_ticks: u32,
}

static ANON_TRACKER: Mutex<AnonymousTickTracker> = Mutex::new(AnonymousTickTracker {
    initialized: false,
    last_dw_time: 0,
    last_cursor: (0, 0),
    last_buttons: (false, false),
    key_ticks: 0,
    browse_ticks: 0,
    move_ticks: 0,
});

fn refresh_anonymous_counters() -> (u32, u32, u32) {
    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if !GetLastInputInfo(&mut lii).as_bool() {
            let g = ANON_TRACKER.lock().unwrap();
            return (g.key_ticks, g.browse_ticks, g.move_ticks);
        }
        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let left = (GetKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) != 0;
        let right = (GetKeyState(i32::from(VK_RBUTTON.0)) as u16 & 0x8000) != 0;

        let mut g = ANON_TRACKER.lock().unwrap();
        if !g.initialized {
            g.initialized = true;
            g.last_dw_time = lii.dwTime;
            g.last_cursor = (pt.x, pt.y);
            g.last_buttons = (left, right);
            return (g.key_ticks, g.browse_ticks, g.move_ticks);
        }

        let cursor_moved = (pt.x - g.last_cursor.0).abs() + (pt.y - g.last_cursor.1).abs() >= 2;
        let button_edge = (left && !g.last_buttons.0) || (right && !g.last_buttons.1);
        let button_changed = (left, right) != g.last_buttons;

        if cursor_moved {
            g.move_ticks = g.move_ticks.wrapping_add(1);
        }
        if button_edge {
            g.browse_ticks = g.browse_ticks.wrapping_add(1);
        }

        if lii.dwTime != g.last_dw_time {
            g.last_dw_time = lii.dwTime;
            if !cursor_moved && !button_changed {
                g.key_ticks = g.key_ticks.wrapping_add(1);
            }
        }

        g.last_cursor = (pt.x, pt.y);
        g.last_buttons = (left, right);
        (g.key_ticks, g.browse_ticks, g.move_ticks)
    }
}

/// Returns `(cumulative_keydown_pulses, shortcut_modifier_is_down)`.
pub fn read_keydown_counter() -> (u32, bool) {
    ensure_raw_input_listener();
    let shortcut_down = is_shortcut_modifier_down();
    if RAW_INPUT_ACTIVE.load(Ordering::Acquire) {
        (RAW_KEYDOWN_PULSES.load(Ordering::Acquire), shortcut_down)
    } else {
        let (keys, _, _) = refresh_anonymous_counters();
        (keys, shortcut_down)
    }
}

pub fn read_pointer_counters() -> (u32, u32) {
    let (_, browse, moves) = refresh_anonymous_counters();
    (browse, moves)
}

pub fn read_clipboard_sequence() -> isize {
    unsafe { GetClipboardSequenceNumber() as isize }
}

// ---------------------------------------------------------------------------
// WinEventHook Geometry / Focus Dirty Observer & Chromium AX Prewarm
// ---------------------------------------------------------------------------

static WIN_UIA_DIRTY_SEQ: AtomicU64 = AtomicU64::new(0);
static WATCHED_PERCH_PID: AtomicI32 = AtomicI32::new(0);

unsafe extern "system" fn win_event_hook_proc(
    _hook: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _id_event_thread: u32,
    _dwms_event_time: u32,
) {
    if event == EVENT_SYSTEM_FOREGROUND || event == EVENT_OBJECT_FOCUS {
        WIN_UIA_DIRTY_SEQ.fetch_add(1, Ordering::Release);
        return;
    }
    if event == EVENT_OBJECT_LOCATIONCHANGE {
        let watched = WATCHED_PERCH_PID.load(Ordering::Acquire);
        if watched > 0 && !hwnd.0.is_null() {
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid as i32 == watched {
                WIN_UIA_DIRTY_SEQ.fetch_add(1, Ordering::Release);
            }
        }
    }
}

fn ensure_win_event_observer() {
    static INIT: Once = Once::new();
    INIT.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("sena-win-winevent".into())
            .spawn(|| unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
                let _h1 = SetWinEventHook(
                    EVENT_SYSTEM_FOREGROUND,
                    EVENT_SYSTEM_FOREGROUND,
                    None,
                    Some(win_event_hook_proc),
                    0,
                    0,
                    flags,
                );
                let _h2 = SetWinEventHook(
                    EVENT_OBJECT_FOCUS,
                    EVENT_OBJECT_LOCATIONCHANGE,
                    None,
                    Some(win_event_hook_proc),
                    0,
                    0,
                    flags,
                );
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
    });
}

pub fn set_watched_perch_pid(pid: Option<i32>) {
    ensure_win_event_observer();
    WATCHED_PERCH_PID.store(pid.unwrap_or(0).max(0), Ordering::Release);
}

pub fn take_uia_observer_dirty(last_seen: &mut u64) -> bool {
    ensure_win_event_observer();
    let cur = WIN_UIA_DIRTY_SEQ.load(Ordering::Acquire);
    if cur != *last_seen {
        *last_seen = cur;
        true
    } else {
        false
    }
}

/// Wake up Chromium / Electron / Firefox lazy accessibility trees by sending `WM_GETOBJECT`
/// (`OBJID_CLIENT`) to renderer host child windows.
unsafe fn wakeup_browser_accessibility_on_hwnd(top_hwnd: HWND) {
    unsafe extern "system" fn enum_child_cb(child: HWND, _: LPARAM) -> BOOL {
        let mut cls_buf = [0u16; 128];
        let len = GetClassNameW(child, &mut cls_buf) as usize;
        if len > 0 {
            let cls = String::from_utf16_lossy(&cls_buf[..len]);
            if cls.contains("Chrome_RenderWidgetHostHWND") || cls.contains("MozillaWindowClass") {
                let mut _res: usize = 0;
                let _ = SendMessageTimeoutW(
                    child,
                    WM_GETOBJECT,
                    WPARAM(0),
                    LPARAM(OBJID_CLIENT.0 as isize),
                    SMTO_ABORTIFHUNG,
                    28,
                    Some(&mut _res),
                );
            }
        }
        true.into()
    }
    if !top_hwnd.0.is_null() {
        let _ = EnumChildWindows(Some(top_hwnd), Some(enum_child_cb), LPARAM(0));
    }
}

pub fn prewarm_foreground_pid(expected_pid: i32) {
    if expected_pid <= 0 {
        return;
    }
    let _ = uia_worker_sender().try_send(UiaRequest::PrewarmPid { expected_pid });
}

// ---------------------------------------------------------------------------
// Dedicated Background Thread for Hybrid Windows UI Automation (UIA)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct WinForegroundWindow {
    pub pid: i32,
    pub window_id: u32,
    pub raw_hwnd: isize,
    pub app_name: String,
    pub win_left: f64,
    pub win_top: f64,
    pub win_right: f64,
    pub win_bottom: f64,
    pub display_top_y: f64,
}

#[derive(Debug, Clone, Default)]
pub struct UiaFocusedInputInfo {
    pub is_editable: bool,
    pub is_password: bool,
    pub focused_in_overlay: bool,
    pub bounds_logical: Option<(f64, f64, f64, f64)>,
    pub text_value: Option<String>,
}

enum UiaRequest {
    PrewarmPid {
        expected_pid: i32,
    },
    QueryInput {
        expected_pid: i32,
        host_hwnd: isize,
        recent_click_logical: Option<(f64, f64)>,
        include_value: bool,
        reply: SyncSender<UiaFocusedInputInfo>,
    },
    WriteFocusedValue {
        expected_pid: i32,
        new_text: String,
        reply: SyncSender<bool>,
    },
}

unsafe fn build_uia_cache_request(
    uia: &IUIAutomation,
) -> windows::core::Result<IUIAutomationCacheRequest> {
    let req = uia.CreateCacheRequest()?;
    for prop in [
        UIA_ProcessIdPropertyId,
        UIA_ControlTypePropertyId,
        UIA_IsPasswordPropertyId,
        UIA_IsKeyboardFocusablePropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_AriaRolePropertyId,
        UIA_ClassNamePropertyId,
        UIA_AutomationIdPropertyId,
    ] {
        let _ = req.AddProperty(prop);
    }
    for pat in [
        UIA_ValuePatternId,
        UIA_TextPatternId,
        UIA_TextPattern2Id,
        UIA_TextEditPatternId,
    ] {
        let _ = req.AddPattern(pat);
    }
    Ok(req)
}

fn uia_worker_sender() -> &'static SyncSender<UiaRequest> {
    static TX: OnceLock<SyncSender<UiaRequest>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<UiaRequest>(16);
        std::thread::Builder::new()
            .name("sena-win-uia".into())
            .spawn(move || unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let uia: Option<IUIAutomation> =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok();
                let cache_req = uia.as_ref().and_then(|u| build_uia_cache_request(u).ok());
                let walker = uia.as_ref().and_then(|u| u.ControlViewWalker().ok());

                while let Ok(req) = rx.recv() {
                    let (Some(automation), Some(creq)) = (uia.as_ref(), cache_req.as_ref()) else {
                        match req {
                            UiaRequest::PrewarmPid { .. } => {}
                            UiaRequest::QueryInput { reply, .. } => {
                                let _ = reply.send(UiaFocusedInputInfo::default());
                            }
                            UiaRequest::WriteFocusedValue { reply, .. } => {
                                let _ = reply.send(false);
                            }
                        }
                        continue;
                    };

                    match req {
                        UiaRequest::PrewarmPid { expected_pid } => {
                            let fg = GetForegroundWindow();
                            if !fg.0.is_null() {
                                let mut pid: u32 = 0;
                                GetWindowThreadProcessId(fg, Some(&mut pid));
                                if pid as i32 == expected_pid {
                                    wakeup_browser_accessibility_on_hwnd(fg);
                                }
                            }
                        }
                        UiaRequest::QueryInput {
                            expected_pid,
                            host_hwnd,
                            recent_click_logical,
                            include_value,
                            reply,
                        } => {
                            let info = inspect_hybrid_input_target(
                                automation,
                                creq,
                                walker.as_ref(),
                                expected_pid,
                                host_hwnd,
                                recent_click_logical,
                                include_value,
                            );
                            let _ = reply.send(info);
                        }
                        UiaRequest::WriteFocusedValue {
                            expected_pid,
                            new_text,
                            reply,
                        } => {
                            let ok = write_focused_element_value(
                                automation,
                                creq,
                                expected_pid,
                                &new_text,
                            );
                            let _ = reply.send(ok);
                        }
                    }
                }
            })
            .expect("spawn sena-win-uia");
        tx
    })
}

unsafe fn cached_strings(elem: &IUIAutomationElement) -> (String, String, String) {
    let role = elem
        .CachedAriaRole()
        .map(|s| s.to_string())
        .unwrap_or_default();
    let cls = elem
        .CachedClassName()
        .map(|s| s.to_string())
        .unwrap_or_default();
    let aid = elem
        .CachedAutomationId()
        .map(|s| s.to_string())
        .unwrap_or_default();
    (role, cls, aid)
}

#[allow(non_upper_case_globals)]
unsafe fn is_cached_overlay_element(elem: &IUIAutomationElement) -> bool {
    let ctrl = elem.CachedControlType().unwrap_or_default();
    if matches!(
        ctrl,
        UIA_MenuControlTypeId
            | UIA_MenuBarControlTypeId
            | UIA_MenuItemControlTypeId
            | UIA_ToolTipControlTypeId
            | UIA_ListControlTypeId
            | UIA_ListItemControlTypeId
    ) {
        return true;
    }
    let (role, cls, aid) = cached_strings(elem);
    let cls_tokens: Vec<&str> = cls.split_whitespace().collect();
    let aid_opt = (!aid.is_empty()).then_some(aid.as_str());
    crate::window_perch::is_transient_overlay_semantics(&role, None, &cls_tokens, aid_opt)
}

#[allow(non_upper_case_globals)]
unsafe fn is_editable_cached_element(
    elem: &IUIAutomationElement,
    walker: Option<&IUIAutomationTreeWalker>,
    creq: &IUIAutomationCacheRequest,
) -> (bool, bool) {
    let is_pwd = elem
        .CachedIsPassword()
        .map(|b| b.as_bool())
        .unwrap_or(false);
    if is_pwd {
        return (false, true);
    }

    let ctrl_type = elem.CachedControlType().unwrap_or_default();
    let (role_raw, cls_raw, aid_raw) = cached_strings(elem);
    let role = role_raw.to_ascii_lowercase();
    let cls_lower = cls_raw.to_ascii_lowercase();
    let cls_tokens: Vec<&str> = cls_raw.split_whitespace().collect();
    let aid_opt = (!aid_raw.is_empty()).then_some(aid_raw.as_str());

    let writable_value_pattern = elem
        .GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        .ok()
        .is_some_and(|vp| !vp.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(true));
    let has_text_edit_pattern = elem.GetCachedPattern(UIA_TextEditPatternId).is_ok();
    let is_focusable = elem
        .CachedIsKeyboardFocusable()
        .map(|b| b.as_bool())
        .unwrap_or(false);
    let has_text_pattern = elem
        .GetCachedPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId)
        .is_ok()
        || elem.GetCachedPattern(UIA_TextPattern2Id).is_ok();

    // Filter out VS Code / Cursor / Windsurf main code editor tabs while keeping AI chat composers
    if cls_lower.contains("monaco") || cls_lower.contains("native-edit-context") {
        let mut ancestor_chain: Vec<(String, String)> = Vec::new();
        if let Some(w) = walker {
            let mut cur = elem.clone();
            for _ in 0..7 {
                let Ok(p) = w.GetParentElementBuildCache(&cur, creq) else {
                    break;
                };
                let (_, p_cls, p_aid) = cached_strings(&p);
                ancestor_chain.push((p_cls, p_aid));
                cur = p;
            }
        }
        let borrowed_hops: Vec<(Vec<&str>, Option<&str>)> = ancestor_chain
            .iter()
            .map(|(c, id)| {
                (
                    c.split_whitespace().collect::<Vec<&str>>(),
                    (!id.is_empty()).then_some(id.as_str()),
                )
            })
            .collect();
        let hop_refs: Vec<(&[&str], Option<&str>)> = borrowed_hops
            .iter()
            .map(|(v, id)| (v.as_slice(), *id))
            .collect();
        if !crate::window_perch::classify_monaco_ancestor_chain(&cls_tokens, &hop_refs) {
            return (false, false);
        }
    }

    if ctrl_type == UIA_EditControlTypeId {
        return (true, false);
    }

    if ctrl_type == UIA_ComboBoxControlTypeId {
        let ok = crate::window_perch::is_editable_combobox_semantics(
            None,
            writable_value_pattern || has_text_edit_pattern,
            has_text_pattern && is_focusable,
            false,
            &cls_tokens,
            aid_opt,
        );
        return (ok, false);
    }

    if matches!(
        ctrl_type,
        UIA_DocumentControlTypeId
            | UIA_CustomControlTypeId
            | UIA_GroupControlTypeId
            | UIA_PaneControlTypeId
            | UIA_TextControlTypeId
    ) {
        if cls_raw.contains("Chrome_RenderWidgetHostHWND") {
            return (false, false);
        }
        const COMPOSER_CLASS_HINTS: &[&str] = &[
            "monaco",
            "prosemirror",
            "codemirror",
            "cm-content",
            "ql-editor",
            "lexical",
            "tiptap",
            "slate",
            "drafteditor",
            "richedit",
            "composer",
            "chat-input",
            "prompt-textarea",
            "antigravity",
            "aislash",
        ];
        if writable_value_pattern
            || has_text_edit_pattern
            || matches!(role.as_str(), "textbox" | "searchbox")
            || COMPOSER_CLASS_HINTS.iter().any(|k| cls_lower.contains(k))
        {
            return (true, false);
        }
        // Rich-text contenteditable divs / RichTextBoxes expose focusable TextPattern without ValuePattern;
        // guard height <= 520px so read-only full-page web Document viewports are never misclassified.
        if is_focusable && has_text_pattern && ctrl_type != UIA_TextControlTypeId {
            if let Ok(rc) = elem.CachedBoundingRectangle() {
                let h = rc.bottom - rc.top;
                if (16..=520).contains(&h) && role != "document" && role != "main" {
                    return (true, false);
                }
            }
        }
    }

    (false, false)
}

/// Walk 1..=3 ancestors to snap fine-grained text lines / inner `<p>` nodes to their outer composer card,
/// stopping before sidebars or full-window layout shells.
unsafe fn snap_to_outer_composer_bounds(
    elem: &IUIAutomationElement,
    walker: Option<&IUIAutomationTreeWalker>,
    creq: &IUIAutomationCacheRequest,
    win_phys_h: i32,
) -> Option<RECT> {
    let mut best = elem.CachedBoundingRectangle().ok()?;
    let mut best_w = best.right - best.left;
    let mut best_h = best.bottom - best.top;
    if best_w < 36 || best_h < 14 || best_h > 760 {
        return None;
    }

    let Some(w) = walker else {
        return (best_w >= 48 && best_h >= 16).then_some(best);
    };

    let mut cur = elem.clone();
    for _ in 0..3 {
        let Ok(parent) = w.GetParentElementBuildCache(&cur, creq) else {
            break;
        };
        if is_cached_overlay_element(&parent) {
            break;
        }
        let Ok(prc) = parent.CachedBoundingRectangle() else {
            break;
        };
        let pw = prc.right - prc.left;
        let ph = prc.bottom - prc.top;
        if pw < best_w || ph < best_h || ph > 420 || ph > (win_phys_h * 55 / 100).max(320) {
            break;
        }
        let (_, p_cls, p_aid) = cached_strings(&parent);
        let p_tokens: Vec<&str> = p_cls.split_whitespace().collect();
        let p_aid_opt = (!p_aid.is_empty()).then_some(p_aid.as_str());
        if crate::window_perch::is_layout_panel_or_viewport_shell(
            &p_tokens,
            p_aid_opt,
            ph as f64,
            win_phys_h.max(400) as f64,
        ) {
            break;
        }
        // Snap outward when parent looks like the padded input capsule / composer card around the text node
        let pad_top = best.top - prc.top;
        let pad_bot = prc.bottom - best.bottom;
        let cls_l = p_cls.to_ascii_lowercase();
        let has_card_hint = [
            "composer", "input", "editor", "chat", "prompt", "textarea", "box", "field",
        ]
        .iter()
        .any(|k| cls_l.contains(k));
        if (pad_top >= 0 && pad_top <= 56 && pad_bot >= 0 && pad_bot <= 96 && pw <= best_w + 260)
            || (has_card_hint && ph <= best_h + 140)
        {
            best = prc;
            best_w = pw;
            best_h = ph;
        }
        cur = parent;
    }

    (best_w >= 48 && (16..=760).contains(&best_h)).then_some(best)
}

fn phys_rect_to_logical(rc: RECT) -> (f64, f64, f64, f64) {
    let w = rc.right - rc.left;
    let h = rc.bottom - rc.top;
    let metrics = monitor_metrics_at_phys(rc.left + w / 2, rc.top + h / 2);
    let (l, t) = metrics.phys_to_logical(rc.left, rc.top);
    let (r, b) = metrics.phys_to_logical(rc.right, rc.bottom);
    (l, t, r, b)
}

unsafe fn extract_cached_text_value(elem: &IUIAutomationElement) -> Option<String> {
    if let Ok(vp) = elem.GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
        if let Ok(bstr) = vp.CurrentValue() {
            let s = bstr.to_string();
            if !s.is_empty() {
                return Some(s);
            }
        }
    }
    if let Ok(tp) = elem.GetCachedPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
        if let Ok(range) = tp.DocumentRange() {
            if let Ok(bstr) = range.GetText(16_384) {
                let s = bstr.to_string();
                if !s.is_empty() {
                    return Some(s);
                }
            }
        }
    }
    None
}

unsafe fn inspect_hybrid_input_target(
    automation: &IUIAutomation,
    creq: &IUIAutomationCacheRequest,
    walker: Option<&IUIAutomationTreeWalker>,
    expected_pid: i32,
    host_hwnd_raw: isize,
    recent_click_logical: Option<(f64, f64)>,
    include_value: bool,
) -> UiaFocusedInputInfo {
    let host_hwnd = if host_hwnd_raw != 0 {
        HWND(host_hwnd_raw as *mut core::ffi::c_void)
    } else {
        GetForegroundWindow()
    };
    let mut win_rc = RECT::default();
    let _ = GetWindowRect(host_hwnd, &mut win_rc);
    let win_phys_h = (win_rc.bottom - win_rc.top).max(200);

    // Layer 1: Read target GUI thread state (hwndFocus & rcCaret)
    let mut fg_pid: u32 = 0;
    let fg_tid = if !host_hwnd.0.is_null() {
        GetWindowThreadProcessId(host_hwnd, Some(&mut fg_pid))
    } else {
        0
    };
    let mut gti = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    let has_gti = fg_tid != 0
        && (expected_pid <= 0 || fg_pid as i32 == expected_pid)
        && GetGUIThreadInfo(fg_tid, &mut gti).is_ok();

    // Layer 2: Batched UIA Focused Element + Ancestor Card Snapping
    if let Ok(elem) = automation.GetFocusedElementBuildCache(creq) {
        let pid_matches = elem
            .CachedProcessId()
            .map(|el_pid| expected_pid <= 0 || el_pid == expected_pid)
            .unwrap_or(true);
        if pid_matches {
            if is_cached_overlay_element(&elem) {
                return UiaFocusedInputInfo {
                    focused_in_overlay: true,
                    ..Default::default()
                };
            }
            let (is_editable, is_password) = is_editable_cached_element(&elem, walker, creq);
            if is_password {
                return UiaFocusedInputInfo {
                    is_editable: false,
                    is_password: true,
                    ..Default::default()
                };
            }
            if is_editable {
                let bounds_logical =
                    snap_to_outer_composer_bounds(&elem, walker, creq, win_phys_h)
                        .map(phys_rect_to_logical);
                let text_value = if include_value {
                    extract_cached_text_value(&elem)
                } else {
                    None
                };
                return UiaFocusedInputInfo {
                    is_editable: true,
                    is_password: false,
                    focused_in_overlay: false,
                    bounds_logical,
                    text_value,
                };
            }

            // Walk 1..=2 ancestors in case focus landed on an inner span/paragraph inside contenteditable
            if let Some(w) = walker {
                let mut anc = elem.clone();
                for _ in 0..2 {
                    let Ok(parent) = w.GetParentElementBuildCache(&anc, creq) else {
                        break;
                    };
                    let (p_edit, p_pwd) = is_editable_cached_element(&parent, walker, creq);
                    if p_pwd {
                        return UiaFocusedInputInfo {
                            is_password: true,
                            ..Default::default()
                        };
                    }
                    if p_edit {
                        let bounds_logical =
                            snap_to_outer_composer_bounds(&parent, walker, creq, win_phys_h)
                                .map(phys_rect_to_logical);
                        let text_value = if include_value {
                            extract_cached_text_value(&parent)
                        } else {
                            None
                        };
                        return UiaFocusedInputInfo {
                            is_editable: true,
                            bounds_logical,
                            text_value,
                            ..Default::default()
                        };
                    }
                    anc = parent;
                }
            }

            // If focused element is an unawakened browser renderer host, trigger lazy AX tree wakeup
            let (_, cls_raw, _) = cached_strings(&elem);
            if cls_raw.contains("Chrome_RenderWidgetHostHWND")
                || cls_raw.contains("MozillaWindowClass")
            {
                wakeup_browser_accessibility_on_hwnd(host_hwnd);
            }
        }
    }

    // Layer 3: Click-Point ElementFromPointBuildCache Supplement (active only during post-click latch)
    if let Some((clx, cly)) = recent_click_logical {
        let (cpx, cpy) = logical_to_phys_global(clx, cly);
        let pt = POINT { x: cpx, y: cpy };
        let hit_hwnd = WindowFromPoint(pt);
        if !hit_hwnd.0.is_null() {
            let root = GetAncestor(hit_hwnd, GA_ROOT);
            let check = if root.0.is_null() { hit_hwnd } else { root };
            let mut hit_pid: u32 = 0;
            GetWindowThreadProcessId(check, Some(&mut hit_pid));
            if expected_pid <= 0 || hit_pid as i32 == expected_pid {
                wakeup_browser_accessibility_on_hwnd(check);
                if let Ok(mut hit_el) = automation.ElementFromPointBuildCache(pt, creq) {
                    for _ in 0..4 {
                        if is_cached_overlay_element(&hit_el) {
                            break;
                        }
                        let (h_edit, h_pwd) = is_editable_cached_element(&hit_el, walker, creq);
                        if h_pwd {
                            return UiaFocusedInputInfo {
                                is_password: true,
                                ..Default::default()
                            };
                        }
                        if h_edit {
                            let bounds_logical =
                                snap_to_outer_composer_bounds(&hit_el, walker, creq, win_phys_h)
                                    .map(phys_rect_to_logical);
                            if bounds_logical.is_some() {
                                let text_value = if include_value {
                                    extract_cached_text_value(&hit_el)
                                } else {
                                    None
                                };
                                return UiaFocusedInputInfo {
                                    is_editable: true,
                                    bounds_logical,
                                    text_value,
                                    ..Default::default()
                                };
                            }
                        }
                        let Some(w) = walker else { break };
                        let Ok(parent) = w.GetParentElementBuildCache(&hit_el, creq) else {
                            break;
                        };
                        hit_el = parent;
                    }
                }
            }
        }
    }

    // Layer 4: Win32 Caret Fallback for custom-drawn editors (Duilib / Qt / legacy Win32)
    if !include_value && has_gti && !gti.hwndCaret.0.is_null() {
        let caret_h = gti.rcCaret.bottom - gti.rcCaret.top;
        if (8..=64).contains(&caret_h) {
            let mut tl = POINT {
                x: gti.rcCaret.left,
                y: gti.rcCaret.top,
            };
            let mut br = POINT {
                x: gti.rcCaret.right,
                y: gti.rcCaret.bottom,
            };
            if ClientToScreen(gti.hwndCaret, &mut tl).as_bool()
                && ClientToScreen(gti.hwndCaret, &mut br).as_bool()
            {
                let win_w = (win_rc.right - win_rc.left).max(160);
                let pad_l = (win_w / 5).clamp(64, 180);
                let pad_r = (win_w / 4).clamp(96, 240);
                let synth_rc = RECT {
                    left: (tl.x - pad_l).max(win_rc.left + 12),
                    top: (tl.y - 10).max(win_rc.top + 24),
                    right: (br.x + pad_r).min(win_rc.right - 12),
                    bottom: (br.y + 10).min(win_rc.bottom - 8),
                };
                if synth_rc.right - synth_rc.left >= 72 && synth_rc.bottom - synth_rc.top >= 18 {
                    return UiaFocusedInputInfo {
                        is_editable: true,
                        bounds_logical: Some(phys_rect_to_logical(synth_rc)),
                        ..Default::default()
                    };
                }
            }
        }
    }

    UiaFocusedInputInfo::default()
}

unsafe fn write_focused_element_value(
    automation: &IUIAutomation,
    creq: &IUIAutomationCacheRequest,
    expected_pid: i32,
    new_text: &str,
) -> bool {
    let Ok(elem) = automation.GetFocusedElementBuildCache(creq) else {
        return false;
    };
    if let Ok(el_pid) = elem.CachedProcessId() {
        if expected_pid > 0 && el_pid != expected_pid {
            return false;
        }
    }
    let (is_editable, is_password) = is_editable_cached_element(&elem, None, creq);
    if !is_editable || is_password {
        return false;
    }
    let Ok(vp) = elem.GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) else {
        return false;
    };
    if vp.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(true) {
        return false;
    }
    let bstr = BSTR::from(new_text);
    vp.SetValue(&bstr).is_ok()
}

pub fn query_uia_hybrid_input(
    expected_pid: i32,
    host_hwnd: isize,
    recent_click_logical: Option<(f64, f64)>,
    include_value: bool,
    timeout_ms: u64,
) -> UiaFocusedInputInfo {
    let (tx, rx) = mpsc::sync_channel(1);
    if uia_worker_sender()
        .try_send(UiaRequest::QueryInput {
            expected_pid,
            host_hwnd,
            recent_click_logical,
            include_value,
            reply: tx,
        })
        .is_err()
    {
        return UiaFocusedInputInfo::default();
    }
    rx.recv_timeout(Duration::from_millis(timeout_ms))
        .unwrap_or_default()
}

pub fn try_write_uia_focused_value(expected_pid: i32, text: &str, timeout_ms: u64) -> bool {
    let (tx, rx) = mpsc::sync_channel(1);
    if uia_worker_sender()
        .try_send(UiaRequest::WriteFocusedValue {
            expected_pid,
            new_text: text.to_string(),
            reply: tx,
        })
        .is_err()
    {
        return false;
    }
    rx.recv_timeout(Duration::from_millis(timeout_ms))
        .unwrap_or(false)
}

pub fn inspect_foreground_window(own_pid: i32) -> (Option<WinForegroundWindow>, bool, bool) {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() || !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
            return (None, false, false);
        }
        let mut pid_u32: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid_u32));
        let pid = pid_u32 as i32;
        if pid <= 0 {
            return (None, false, false);
        }
        if pid == own_pid {
            return (None, true, false);
        }

        let app_name = process_display_name(pid_u32);
        let lower = app_name.to_ascii_lowercase();
        // Exclude shell surfaces and transient Windows IME candidate hosts from hijacking foreground
        if matches!(
            lower.as_str(),
            "explorer"
                | "searchhost"
                | "shellexperiencehost"
                | "startmenuexperiencehost"
                | "lockapp"
                | "textinputhost"
                | "chsime"
                | "ctfmon"
        ) {
            return (None, false, false);
        }

        if let Ok(mut g) = LAST_EXTERNAL_HWND.lock() {
            *g = Some((pid, fg.0 as isize));
        }

        let mut rc = RECT::default();
        if GetWindowRect(fg, &mut rc).is_err() {
            return (None, false, false);
        }
        let w = rc.right - rc.left;
        let h = rc.bottom - rc.top;
        if w < 160 || h < 120 {
            return (None, false, false);
        }

        let metrics = monitor_metrics_at_phys(rc.left + w / 2, rc.top + h / 2);
        let (wl, wt) = metrics.phys_to_logical(rc.left, rc.top);
        let (wr, wb) = metrics.phys_to_logical(rc.right, rc.bottom);
        let (_, work_top) = metrics.phys_to_logical(metrics.work_x, metrics.work_y);
        let window_id = (fg.0 as usize as u32).max(1);

        (
            Some(WinForegroundWindow {
                pid,
                window_id,
                raw_hwnd: fg.0 as isize,
                app_name,
                win_left: wl,
                win_top: wt,
                win_right: wr,
                win_bottom: wb,
                display_top_y: work_top,
            }),
            false,
            false,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frameless_style_sanitizer_strips_tao_caption_and_windowedge_resets() {
        let tao_pet_style = WS_CAPTION.0 | WS_SYSMENU.0 | WS_THICKFRAME.0 | WS_BORDER.0;
        let clean_pet_style = sanitize_style_bits(tao_pet_style, true);
        assert_eq!(clean_pet_style & WS_CAPTION.0, 0);
        assert_eq!(clean_pet_style & WS_THICKFRAME.0, 0);
        assert_eq!(clean_pet_style & WS_BORDER.0, 0);
        assert_ne!(clean_pet_style & WS_POPUP.0, 0);

        let tao_opt_style = WS_CAPTION.0 | WS_THICKFRAME.0 | WS_BORDER.0 | WS_MAXIMIZEBOX.0;
        let clean_opt_style = sanitize_style_bits(tao_opt_style, false);
        assert_eq!(clean_opt_style & WS_CAPTION.0, 0);
        assert_eq!(clean_opt_style & WS_BORDER.0, 0);
        assert_ne!(clean_opt_style & WS_THICKFRAME.0, 0);

        let tao_ex = WS_EX_WINDOWEDGE.0 | WS_EX_APPWINDOW.0 | WS_EX_CLIENTEDGE.0;
        let clean_pet_ex = sanitize_exstyle_bits(tao_ex, true);
        assert_eq!(clean_pet_ex & (WS_EX_WINDOWEDGE.0 | WS_EX_APPWINDOW.0), 0);
        assert_ne!(clean_pet_ex & WS_EX_TOOLWINDOW.0, 0);
        assert_ne!(clean_pet_ex & WS_EX_NOACTIVATE.0, 0);
        assert_ne!(clean_pet_ex & WS_EX_LAYERED.0, 0);
    }

    #[test]
    fn monitor_metrics_bijection_roundtrips_negative_and_hidpi_coordinates() {
        let neg_hidpi = WinMonitorMetrics {
            mon_x: -2880,
            mon_y: -1620,
            mon_w: 2880,
            mon_h: 1620,
            work_x: -2880,
            work_y: -1620,
            work_w: 2880,
            work_h: 1560,
            scale: 1.5,
        };
        let (lx, ly) = neg_hidpi.phys_to_logical(-1440, -810);
        assert!(neg_hidpi.contains_logical(lx, ly));
        assert_eq!(neg_hidpi.logical_to_phys(lx, ly), (-1440, -810));
    }
}

