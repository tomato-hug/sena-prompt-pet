//! Windows-native desktop companion adapter:
//! - Pure `WS_POPUP` frameless transparent window styling (`DWMNCRP_USEWINDOWSTYLE` +
//!   `DwmEnableBlurBehindWindow` empty region + `DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE` +
//!   `DWMWCP_DONOTROUND`) + `SetWindowSubclass` guarding 32/64-bit `WM_STYLECHANGING`,
//!   `WM_STYLECHANGED`, `WM_NCCALCSIZE`, `WM_NCACTIVATE`, `WM_NCPAINT`, `WM_ERASEBKGND`,
//!   and `WM_MOUSEACTIVATE` (`MA_NOACTIVATE`)
//! - Per-Monitor DPI v2 coordinate conversion (`EnumDisplayMonitors` global bijection)
//! - Verified exclusive fullscreen game / presentation auto-avoidance (`SHQueryUserNotificationState`
//!   excluding `QUNS_BUSY` Focus-Assist false positives)
//! - De-identified hardware keystroke counter via post-`EventLoop` `RegisterRawInputDevices`
//!   (`RIDEV_INPUTSINK | RIDEV_DEVNOTIFY`) with self-healing ownership check, 256-byte dynamic
//!   `GetRawInputData` buffer, and session-global `GetLastInputInfo` UIPI fallback
//! - Hybrid 4-layer input box locator: `GetGUIThreadInfo` (`hwndFocus` + `rcCaret`) +
//!   `SetWinEventHook` dirty tracking + batched `IUIAutomationCacheRequest` (`CachedIsReadOnly` +
//!   `TextPattern`/`TextEditPattern` + `TreeWalker` ancestor snapping + real MSAA/UIA browser AX
//!   wakeup) + click/cursor `ElementFromPointBuildCache` + native Win32 editor/caret fallback

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Mutex, Once, OnceLock};
use std::time::Duration;

use windows::core::{w, Interface, BOOL, BSTR};
use windows::Win32::Foundation::{
    CloseHandle, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM,
};
use windows::Win32::Graphics::Dwm::{
    DwmEnableBlurBehindWindow, DwmSetWindowAttribute, DWMNCRP_USEWINDOWSTYLE, DWMWA_BORDER_COLOR,
    DWMWA_NCRENDERING_POLICY, DWMWA_TRANSITIONS_FORCEDISABLED, DWMWA_WINDOW_CORNER_PREFERENCE,
    DWMWCP_DONOTROUND, DWM_BB_BLURREGION, DWM_BB_ENABLE, DWM_BLURBEHIND,
};
use windows::Win32::Graphics::Gdi::{
    ClientToScreen, CreateRectRgn, DeleteObject, EnumDisplayMonitors, GetMonitorInfoW,
    MonitorFromPoint, MonitorFromWindow, HDC, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    COINIT_MULTITHREADED,
};
use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Accessibility::{
    AccessibleObjectFromWindow, CUIAutomation, IAccessible, IUIAutomation,
    IUIAutomationCacheRequest, IUIAutomationElement, IUIAutomationTextPattern,
    IUIAutomationTreeWalker, IUIAutomationValuePattern, SetWinEventHook, HWINEVENTHOOK,
    UIA_AriaRolePropertyId, UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId,
    UIA_ClassNamePropertyId, UIA_ComboBoxControlTypeId, UIA_ControlTypePropertyId,
    UIA_CustomControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId,
    UIA_GroupControlTypeId, UIA_HasKeyboardFocusPropertyId, UIA_IsEnabledPropertyId,
    UIA_IsKeyboardFocusablePropertyId, UIA_IsPasswordPropertyId, UIA_ListControlTypeId,
    UIA_ListItemControlTypeId, UIA_MenuBarControlTypeId, UIA_MenuControlTypeId,
    UIA_MenuItemControlTypeId, UIA_NamePropertyId, UIA_NativeWindowHandlePropertyId,
    UIA_PaneControlTypeId, UIA_ProcessIdPropertyId, UIA_TextControlTypeId, UIA_TextEditPatternId,
    UIA_TextPattern2Id, UIA_TextPatternId, UIA_ToolTipControlTypeId,
    UIA_ValueIsReadOnlyPropertyId, UIA_ValuePatternId,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, GetLastInputInfo, LASTINPUTINFO, VK_CONTROL, VK_LBUTTON,
    VK_LMENU, VK_LWIN, VK_MENU, VK_RBUTTON, VK_RMENU, VK_RWIN,
};
use windows::Win32::UI::Input::{
    GetRawInputData, GetRegisteredRawInputDevices, RegisterRawInputDevices, HRAWINPUT, RAWINPUT,
    RAWINPUTDEVICE, RAWINPUTHEADER, RIDEV_DEVNOTIFY, RIDEV_INPUTSINK, RID_INPUT, RIM_TYPEKEYBOARD,
};
use windows::Win32::UI::Shell::{
    DefSubclassProc, SHQueryUserNotificationState, SetWindowSubclass, QUNS_PRESENTATION_MODE,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, EnumChildWindows, GetAncestor,
    GetClassNameW, GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetMessageW,
    GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    RegisterClassW, SendMessageTimeoutW, SetForegroundWindow, SetTimer, SetWindowLongPtrW,
    SetWindowPos, TranslateMessage, WindowFromPoint, EVENT_OBJECT_FOCUS,
    EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND, GA_ROOT, GUITHREADINFO, GWL_EXSTYLE,
    GWL_STYLE, HWND_MESSAGE, MA_NOACTIVATE, MSG, OBJID_CLIENT, RI_KEY_BREAK, SMTO_ABORTIFHUNG,
    STYLESTRUCT, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_ERASEBKGND, WM_GETOBJECT, WM_INPUT,
    WM_MOUSEACTIVATE, WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCPAINT, WM_STYLECHANGED, WM_STYLECHANGING,
    WM_TIMER, WNDCLASSW, WS_BORDER, WS_CAPTION, WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_DLGFRAME,
    WS_EX_APPWINDOW, WS_EX_CLIENTEDGE, WS_EX_DLGMODALFRAME, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_EX_WINDOWEDGE, WS_MAXIMIZEBOX,
    WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

/// `DWMWA_COLOR_NONE` (`0xFFFFFFFE`) suppresses the 1px active/inactive DWM frame border on Windows 11+.
const DWM_COLOR_NONE: u32 = 0xFFFF_FFFE;
const SUBCLASS_ID_FRAMELESS: usize = 0x5E4A_0001;
const RAWINPUT_WATCHDOG_TIMER_ID: usize = 0x5E4A_0010;
const ES_PASSWORD_STYLE_BIT: u32 = 0x0020;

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
// Pure WS_POPUP Frameless Transparent Window DWM Styling & Subclass Guard
// ---------------------------------------------------------------------------

const FORBIDDEN_FRAME_STYLES: u32 = WS_CAPTION.0
    | WS_THICKFRAME.0
    | WS_SYSMENU.0
    | WS_MINIMIZEBOX.0
    | WS_MAXIMIZEBOX.0
    | WS_BORDER.0
    | WS_DLGFRAME.0;

const FORBIDDEN_EDGE_EXSTYLES: u32 = WS_EX_APPWINDOW.0
    | WS_EX_WINDOWEDGE.0
    | WS_EX_CLIENTEDGE.0
    | WS_EX_DLGMODALFRAME.0
    | WS_EX_STATICEDGE.0;

#[inline]
fn sanitize_style_bits(raw_style: u32, _non_activating_pet: bool) -> u32 {
    // Both pet and optimizer use pure WS_POPUP with zero frame/sizing bits so neither
    // Windows 10 nor Windows 11 DWM draws a 1px frame, drop shadow, or top 6px resize bar.
    (raw_style & !FORBIDDEN_FRAME_STYLES) | WS_POPUP.0 | WS_CLIPSIBLINGS.0 | WS_CLIPCHILDREN.0
}

#[inline]
fn sanitize_exstyle_bits(raw_ex: u32, non_activating_pet: bool) -> u32 {
    let mut ex = (raw_ex & !FORBIDDEN_EDGE_EXSTYLES) | WS_EX_TOOLWINDOW.0;
    if non_activating_pet {
        ex |= WS_EX_NOACTIVATE.0;
        // Pair WS_EX_LAYERED strictly with WS_EX_TRANSPARENT (matching tao's click-through
        // invariant so hovering/clicking never exposes an uninitialized GDI layered surface).
        if (ex & WS_EX_TRANSPARENT.0) != 0 {
            ex |= WS_EX_LAYERED.0;
        } else {
            ex &= !WS_EX_LAYERED.0;
        }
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
        // Intercept both 32-bit SetWindowLongW (used inside tao's WindowFlags::apply_diff on show/resize)
        // and 64-bit SetWindowLongPtrW by casting wparam.0 to i32!
        WM_STYLECHANGING if lparam.0 != 0 => {
            let ss = &mut *(lparam.0 as *mut STYLESTRUCT);
            let idx = wparam.0 as i32;
            if idx == GWL_STYLE.0 {
                ss.styleNew = sanitize_style_bits(ss.styleNew, non_activating_pet);
            } else if idx == GWL_EXSTYLE.0 {
                ss.styleNew = sanitize_exstyle_bits(ss.styleNew, non_activating_pet);
            }
            return LRESULT(0);
        }
        WM_STYLECHANGED if lparam.0 != 0 => {
            let ss = &*(lparam.0 as *const STYLESTRUCT);
            let idx = wparam.0 as i32;
            if idx == GWL_STYLE.0 {
                let clean = sanitize_style_bits(ss.styleNew, non_activating_pet);
                if clean != ss.styleNew {
                    let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, clean as isize);
                }
            } else if idx == GWL_EXSTYLE.0 {
                let clean = sanitize_exstyle_bits(ss.styleNew, non_activating_pet);
                if clean != ss.styleNew {
                    let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, clean as isize);
                }
            }
            return LRESULT(0);
        }
        // Force client rect == window rect (zero non-client inset on all four edges)
        WM_NCCALCSIZE => {
            return LRESULT(0);
        }
        // Suppress non-client frame repaint upon focus/activation transitions while letting tao
        // observe active-focus state on the optimizer window via lParam = -1.
        WM_NCACTIVATE => {
            if non_activating_pet {
                return LRESULT(1);
            }
            return DefSubclassProc(hwnd, msg, wparam, LPARAM(-1));
        }
        WM_NCPAINT => {
            return LRESULT(0);
        }
        WM_ERASEBKGND => {
            return LRESULT(1);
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
        // 1. Install subclass first so subsequent style updates (including tao's SetWindowLongW) are sanitized
        let _ = SetWindowSubclass(
            hwnd,
            Some(frameless_subclass_proc),
            SUBCLASS_ID_FRAMELESS,
            usize::from(non_activating_pet),
        );

        // 2. Apply pure WS_POPUP style & clean toolwindow exstyle first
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

        // 3. Use DWMNCRP_USEWINDOWSTYLE (NEVER DWMNCRP_ENABLED, which ignores WS_POPUP and forces a DWM frame!),
        //    re-assert tao's empty-region DwmEnableBlurBehindWindow for per-pixel DirectComposition alpha,
        //    and suppress Win11 popup corner rounding & 1px border color.
        let nc_policy = DWMNCRP_USEWINDOWSTYLE;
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

        let empty_rgn = CreateRectRgn(0, 0, -1, -1);
        let blur = DWM_BLURBEHIND {
            dwFlags: DWM_BB_ENABLE | DWM_BB_BLURREGION,
            fEnable: true.into(),
            hRgnBlur: empty_rgn,
            fTransitionOnMaximized: false.into(),
        };
        let _ = DwmEnableBlurBehindWindow(hwnd, &blur);
        if !empty_rgn.is_invalid() {
            let _ = DeleteObject(empty_rgn.into());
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

/// Fast, flicker-free click-through toggle for the pet window on Windows: pairs
/// `WS_EX_TRANSPARENT | WS_EX_LAYERED` when `ignore == true` and clears both when `false`.
pub fn set_window_click_through(raw_hwnd: isize, ignore: bool) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);
    unsafe {
        let cur_ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let mut next_ex = cur_ex;
        if ignore {
            next_ex |= WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0;
        } else {
            next_ex &= !(WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0);
        }
        next_ex = sanitize_exstyle_bits(next_ex, true);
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
        let ex = GetWindowLongPtrW(check, GWL_EXSTYLE) as u32;
        const WS_EX_TOPMOST_BIT: u32 = 0x0000_0008;
        (ex & WS_EX_TOPMOST_BIT) == 0
    }
}

/// Detect true exclusive fullscreen Direct3D games or fullscreen presentation mode.
/// IMPORTANT: Never treat `QUNS_BUSY` as fullscreen busy — Windows 10/11 returns `QUNS_BUSY`
/// whenever Focus Assist / Do Not Disturb is active or ordinary maximized apps are open!
pub fn is_fullscreen_busy_active() -> bool {
    unsafe {
        let Ok(state) = SHQueryUserNotificationState() else {
            return false;
        };
        if state != QUNS_RUNNING_D3D_FULL_SCREEN && state != QUNS_PRESENTATION_MODE {
            return false;
        }
        let fg = GetForegroundWindow();
        if fg.0.is_null() || !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return false;
        }
        let mut cls_buf = [0u16; 64];
        let cls_len = GetClassNameW(fg, &mut cls_buf) as usize;
        if cls_len > 0 {
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len]);
            if matches!(cls.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd") {
                return false;
            }
        }
        let mut rc = RECT::default();
        if GetWindowRect(fg, &mut rc).is_err() {
            return false;
        }
        let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let Some(m) = metrics_from_hmonitor(hmon) else {
            return state == QUNS_RUNNING_D3D_FULL_SCREEN;
        };
        rc.left <= m.mon_x + 2
            && rc.top <= m.mon_y + 2
            && rc.right >= m.mon_x + m.mon_w - 2
            && rc.bottom >= m.mon_y + m.mon_h - 2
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
// De-identified Hardware Keystroke Counter (Post-EventLoop Raw Input + UIPI Fallback)
// ---------------------------------------------------------------------------

static RAW_INPUT_ARMED: AtomicBool = AtomicBool::new(false);
static RAW_INPUT_ACTIVE: AtomicBool = AtomicBool::new(false);
static RAW_KEYDOWN_PULSES: AtomicU32 = AtomicU32::new(0);
static LAST_RAW_EVENT_TICK: AtomicU32 = AtomicU32::new(0);
static UIPI_FALLBACK_PULSES: AtomicU32 = AtomicU32::new(0);

struct RawKeyHoldState {
    held_since_tick: [u32; 256],
}

static RAW_HOLD_STATE: Mutex<RawKeyHoldState> = Mutex::new(RawKeyHoldState {
    held_since_tick: [0; 256],
});

unsafe fn register_keyboard_raw_input_sink(hwnd: HWND) -> bool {
    let rid = RAWINPUTDEVICE {
        usUsagePage: 0x01,
        usUsage: 0x06,
        dwFlags: RIDEV_INPUTSINK | RIDEV_DEVNOTIFY,
        hwndTarget: hwnd,
    };
    RegisterRawInputDevices(&[rid], std::mem::size_of::<RAWINPUTDEVICE>() as u32).is_ok()
}

/// Verify that our `SenaRawInputSink` still owns `(0x01, 0x06)` with `RIDEV_INPUTSINK`.
/// `tao::EventLoop` registers `(0x01, 0x06)` with `RIDEV_DEVNOTIFY` (no `RIDEV_INPUTSINK`),
/// which would silently drop background keystrokes if called after us!
unsafe fn ensure_keyboard_raw_input_ownership(hwnd: HWND) {
    let cb_size = std::mem::size_of::<RAWINPUTDEVICE>() as u32;
    let mut count: u32 = 0;
    let _ = GetRegisteredRawInputDevices(None, &mut count, cb_size);
    if count > 0 {
        let mut list = vec![RAWINPUTDEVICE::default(); (count as usize).saturating_add(4)];
        let mut cap = list.len() as u32;
        let fetched = GetRegisteredRawInputDevices(Some(list.as_mut_ptr()), &mut cap, cb_size);
        if fetched != u32::MAX {
            let owned = list[..(fetched as usize).min(list.len())].iter().any(|d| {
                d.usUsagePage == 0x01
                    && d.usUsage == 0x06
                    && d.hwndTarget == hwnd
                    && (d.dwFlags.0 & RIDEV_INPUTSINK.0) != 0
            });
            if owned {
                return;
            }
        }
    }
    if register_keyboard_raw_input_sink(hwnd) {
        RAW_INPUT_ACTIVE.store(true, Ordering::Release);
    }
}

unsafe fn decode_and_count_raw_keyboard(hraw: HRAWINPUT) {
    let header_size = std::mem::size_of::<RAWINPUTHEADER>() as u32;
    let mut stack_buf = [0u64; 32]; // 256-byte 8-byte-aligned fast buffer for composite/WOW64 HID packets
    let mut size = std::mem::size_of_val(&stack_buf) as u32;
    let copied = GetRawInputData(
        hraw,
        RID_INPUT,
        Some(stack_buf.as_mut_ptr() as *mut core::ffi::c_void),
        &mut size,
        header_size,
    );

    let mut heap_buf: Vec<u64> = Vec::new();
    let raw_ptr: *const RAWINPUT = if copied != u32::MAX && copied >= header_size {
        stack_buf.as_ptr() as *const RAWINPUT
    } else {
        let mut needed: u32 = 0;
        if GetRawInputData(hraw, RID_INPUT, None, &mut needed, header_size) != 0
            || needed < header_size
            || needed > 4096
        {
            return;
        }
        let words = (needed as usize).div_ceil(8);
        heap_buf.resize(words, 0);
        let mut actual = (words * 8) as u32;
        let copied2 = GetRawInputData(
            hraw,
            RID_INPUT,
            Some(heap_buf.as_mut_ptr() as *mut core::ffi::c_void),
            &mut actual,
            header_size,
        );
        if copied2 == u32::MAX || copied2 < header_size {
            return;
        }
        heap_buf.as_ptr() as *const RAWINPUT
    };

    let raw = &*raw_ptr;
    if raw.header.dwType != RIM_TYPEKEYBOARD.0 {
        return;
    }

    let now_tick = GetTickCount().max(1);
    LAST_RAW_EVENT_TICK.store(now_tick, Ordering::Release);

    let kb = raw.data.keyboard;
    let vkey = u32::from(kb.VKey) as usize;
    // Ignore dummy 0xFF scan-code prefix packets; allow valid keys (1..0xFE)
    if vkey == 0 || vkey >= 0xFF {
        return;
    }
    let is_key_up = (u32::from(kb.Flags) & RI_KEY_BREAK) != 0;
    // Exclude pure modifier keys (Shift/Ctrl/Alt/Win/CapsLock) to match macOS kCGEventKeyDown
    let is_modifier_only = matches!(vkey, 0x10..=0x12 | 0x14 | 0x5B | 0x5C | 0xA0..=0xA5);
    if is_modifier_only {
        return;
    }
    if let Ok(mut hold) = RAW_HOLD_STATE.lock() {
        if is_key_up {
            hold.held_since_tick[vkey] = 0;
        } else {
            let prev_tick = hold.held_since_tick[vkey];
            // Suppress OS key auto-repeat while preserving full N-key rollover;
            // recover automatically if a prior key-up was lost across UIPI focus switch (>1.2s).
            let is_fresh_press = prev_tick == 0 || now_tick.wrapping_sub(prev_tick) > 1200;
            hold.held_since_tick[vkey] = now_tick;
            if is_fresh_press {
                // Privacy guarantee: only increment an anonymous counter; no keycode leaves this scope.
                RAW_KEYDOWN_PULSES.fetch_add(1, Ordering::Release);
            }
        }
    }
}

unsafe extern "system" fn raw_input_sink_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_INPUT => {
            decode_and_count_raw_keyboard(HRAWINPUT(lparam.0 as *mut core::ffi::c_void));
            return LRESULT(0);
        }
        WM_TIMER if wparam.0 == RAWINPUT_WATCHDOG_TIMER_ID => {
            ensure_keyboard_raw_input_ownership(hwnd);
            return LRESULT(0);
        }
        _ => {}
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn spawn_raw_input_listener_once() {
    static INIT: Once = Once::new();
    INIT.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("sena-win-rawinput".into())
            .spawn(|| unsafe {
                let hinst: HINSTANCE = GetModuleHandleW(None)
                    .map(|m| HINSTANCE(m.0))
                    .unwrap_or_default();
                let cls_name = w!("SenaRawInputSinkClass");
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(raw_input_sink_wnd_proc),
                    lpszClassName: cls_name,
                    hInstance: hinst,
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
                    Some(hinst),
                    None,
                ) else {
                    eprintln!("[RawInput] Failed to create HWND_MESSAGE sink window");
                    return;
                };

                if register_keyboard_raw_input_sink(hwnd) {
                    RAW_INPUT_ACTIVE.store(true, Ordering::Release);
                } else {
                    eprintln!("[RawInput] Initial RegisterRawInputDevices failed; watchdog will retry");
                }
                let _ = SetTimer(Some(hwnd), RAWINPUT_WATCHDOG_TIMER_ID, 1500, None);

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
    });
}

/// Called inside Tauri `.setup()` AFTER `tao::EventLoop::new()` has completed so our
/// `RIDEV_INPUTSINK` registration is never overwritten by `tao`'s startup `RIDEV_DEVNOTIFY`.
pub fn arm_raw_input_after_event_loop() {
    RAW_INPUT_ARMED.store(true, Ordering::Release);
    spawn_raw_input_listener_once();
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
    last_uipi_key_dw_time: u32,
    last_cursor: (i32, i32),
    last_buttons: (bool, bool),
    browse_ticks: u32,
    move_ticks: u32,
}

static ANON_TRACKER: Mutex<AnonymousTickTracker> = Mutex::new(AnonymousTickTracker {
    initialized: false,
    last_dw_time: 0,
    last_uipi_key_dw_time: 0,
    last_cursor: (0, 0),
    last_buttons: (false, false),
    browse_ticks: 0,
    move_ticks: 0,
});

fn refresh_anonymous_counters() -> (u32, u32) {
    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if !GetLastInputInfo(&mut lii).as_bool() {
            let g = ANON_TRACKER.lock().unwrap();
            return (g.browse_ticks, g.move_ticks);
        }
        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let left = (GetKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) != 0;
        let right = (GetKeyState(i32::from(VK_RBUTTON.0)) as u16 & 0x8000) != 0;

        let mut g = ANON_TRACKER.lock().unwrap();
        if !g.initialized {
            g.initialized = true;
            g.last_dw_time = lii.dwTime;
            g.last_uipi_key_dw_time = lii.dwTime;
            g.last_cursor = (pt.x, pt.y);
            g.last_buttons = (left, right);
            return (g.browse_ticks, g.move_ticks);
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
                let now_tick = GetTickCount().max(1);
                let last_raw = LAST_RAW_EVENT_TICK.load(Ordering::Acquire);
                let raw_silent = last_raw == 0 || now_tick.wrapping_sub(last_raw) > 95;
                // UIPI fallback: when typing in an elevated (Administrator) foreground window,
                // WM_INPUT is suppressed by UIPI while GetLastInputInfo still advances globally.
                // Debounce >= 72ms so a single keydown + keyup pair is counted once.
                if raw_silent && lii.dwTime.wrapping_sub(g.last_uipi_key_dw_time) >= 72 {
                    g.last_uipi_key_dw_time = lii.dwTime;
                    UIPI_FALLBACK_PULSES.fetch_add(1, Ordering::Release);
                }
            }
        }

        g.last_cursor = (pt.x, pt.y);
        g.last_buttons = (left, right);
        (g.browse_ticks, g.move_ticks)
    }
}

/// Returns `(cumulative_keydown_pulses, shortcut_modifier_is_down)`.
pub fn read_keydown_counter() -> (u32, bool) {
    if RAW_INPUT_ARMED.load(Ordering::Acquire) {
        spawn_raw_input_listener_once();
    }
    let _ = refresh_anonymous_counters();
    let shortcut_down = is_shortcut_modifier_down();
    let total = RAW_KEYDOWN_PULSES
        .load(Ordering::Acquire)
        .wrapping_add(UIPI_FALLBACK_PULSES.load(Ordering::Acquire));
    (total, shortcut_down)
}

pub fn read_pointer_counters() -> (u32, u32) {
    refresh_anonymous_counters()
}

pub fn read_clipboard_sequence() -> isize {
    unsafe { GetClipboardSequenceNumber() as isize }
}

// ---------------------------------------------------------------------------
// WinEventHook Geometry / Focus Dirty Observer & Chromium/Firefox AX Wakeup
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

struct BrowserWakeCtx<'a> {
    uia: &'a IUIAutomation,
    creq: &'a IUIAutomationCacheRequest,
}

/// Wake up Chromium / Edge / Electron / Firefox lazy accessibility trees by BOTH marshaling
/// `IAccessible` via `AccessibleObjectFromWindow` + `accChildCount()` (which triggers Chromium's
/// `BrowserAccessibilityStateImpl::OnScreenReaderDetected()` -> `AXMode::kWebContents`) AND
/// querying `ElementFromHandleBuildCache` on renderer child HWNDs.
unsafe fn wakeup_browser_accessibility_on_hwnd(
    top_hwnd: HWND,
    uia_ctx: Option<(&IUIAutomation, &IUIAutomationCacheRequest)>,
) {
    unsafe extern "system" fn enum_child_cb(child: HWND, lparam: LPARAM) -> BOOL {
        let mut cls_buf = [0u16; 128];
        let len = GetClassNameW(child, &mut cls_buf) as usize;
        if len > 0 {
            let cls = String::from_utf16_lossy(&cls_buf[..len]);
            if cls.contains("Chrome_RenderWidgetHostHWND")
                || cls.contains("MozillaWindowClass")
                || cls.contains("CefBrowserWindow")
            {
                let mut _res: usize = 0;
                let _ = SendMessageTimeoutW(
                    child,
                    WM_GETOBJECT,
                    WPARAM(0),
                    LPARAM(OBJID_CLIENT.0 as isize),
                    SMTO_ABORTIFHUNG,
                    30,
                    Some(&mut _res),
                );
                let mut raw_acc: *mut core::ffi::c_void = std::ptr::null_mut();
                if AccessibleObjectFromWindow(
                    child,
                    OBJID_CLIENT.0 as u32,
                    &IAccessible::IID,
                    &mut raw_acc,
                )
                .is_ok()
                    && !raw_acc.is_null()
                {
                    let acc: IAccessible = IAccessible::from_raw(raw_acc);
                    let _ = acc.accChildCount();
                }
                if lparam.0 != 0 {
                    let ctx = &*(lparam.0 as *const BrowserWakeCtx<'_>);
                    let _ = ctx.uia.ElementFromHandleBuildCache(child, ctx.creq);
                }
            }
        }
        true.into()
    }

    if !top_hwnd.0.is_null() {
        let ctx_opt = uia_ctx.map(|(uia, creq)| BrowserWakeCtx { uia, creq });
        let ptr = ctx_opt
            .as_ref()
            .map(|c| (c as *const BrowserWakeCtx<'_>) as isize)
            .unwrap_or(0);
        let _ = EnumChildWindows(Some(top_hwnd), Some(enum_child_cb), LPARAM(ptr));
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
        UIA_HasKeyboardFocusPropertyId,
        UIA_IsEnabledPropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_AriaRolePropertyId,
        UIA_ClassNamePropertyId,
        UIA_AutomationIdPropertyId,
        UIA_NamePropertyId,
        UIA_NativeWindowHandlePropertyId,
        UIA_ValueIsReadOnlyPropertyId,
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
                                    wakeup_browser_accessibility_on_hwnd(
                                        fg,
                                        Some((automation, creq)),
                                    );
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

unsafe fn is_value_pattern_writable(vp: &IUIAutomationValuePattern) -> bool {
    if let Ok(ro) = vp.CachedIsReadOnly() {
        return !ro.as_bool();
    }
    if let Ok(ro) = vp.CurrentIsReadOnly() {
        return !ro.as_bool();
    }
    // When ValuePattern is exposed on an element and ReadOnly isn't explicitly true, treat as writable
    true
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

    let value_pat = elem
        .GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        .ok();
    let explicitly_readonly = value_pat.as_ref().is_some_and(|vp| !is_value_pattern_writable(vp));
    let writable_value_pattern = value_pat.as_ref().is_some_and(|vp| is_value_pattern_writable(vp));
    let has_text_edit_pattern = elem.GetCachedPattern(UIA_TextEditPatternId).is_ok();
    let is_focusable = elem
        .CachedIsKeyboardFocusable()
        .map(|b| b.as_bool())
        .unwrap_or(false)
        || elem
            .CachedHasKeyboardFocus()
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
        if explicitly_readonly && !has_text_edit_pattern {
            return (false, false);
        }
        return (true, false);
    }

    if ctrl_type == UIA_ComboBoxControlTypeId {
        let ok = crate::window_perch::is_editable_combobox_semantics(
            None,
            writable_value_pattern || has_text_edit_pattern,
            has_text_pattern && is_focusable,
            explicitly_readonly,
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
        if cls_raw.contains("Chrome_RenderWidgetHostHWND")
            || cls_raw.contains("MozillaWindowClass")
        {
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
            "richeditd2dpt",
            "scintilla",
            "qlineedit",
            "qtextedit",
            "qplaintextedit",
            "duirichedit",
            "composer",
            "chat-input",
            "prompt-textarea",
            "textarea",
            "searchbox",
            "antigravity",
            "aislash",
        ];
        if !explicitly_readonly
            && (writable_value_pattern
                || has_text_edit_pattern
                || matches!(role.as_str(), "textbox" | "searchbox" | "combobox")
                || COMPOSER_CLASS_HINTS.iter().any(|k| cls_lower.contains(k)))
        {
            return (true, false);
        }
        // Rich-text contenteditable divs / native RichTextBoxes expose focusable TextPattern without ValuePattern;
        // exclude full-page read-only web Document roots (role == "document" | "main" or RootWebArea).
        if !explicitly_readonly && is_focusable && has_text_pattern && ctrl_type != UIA_TextControlTypeId {
            let is_readonly_web_root = matches!(role.as_str(), "document" | "main" | "region" | "article");
            if !is_readonly_web_root {
                if let Ok(rc) = elem.CachedBoundingRectangle() {
                    let h = rc.bottom - rc.top;
                    // Native RichEdit / Word / Notepad Document panes have empty ARIA role; web root areas are tall.
                    if h >= 14 && (role_raw.is_empty() || h <= 680) {
                        return (true, false);
                    }
                }
            }
        }
    }

    (false, false)
}

/// Walk 1..=3 ancestors to snap fine-grained text lines / inner `<p>` nodes to their outer composer card,
/// while preserving tall native editors (Notepad / Word / RichEdit) without falsely rejecting `h > 760`.
unsafe fn snap_to_outer_composer_bounds(
    elem: &IUIAutomationElement,
    walker: Option<&IUIAutomationTreeWalker>,
    creq: &IUIAutomationCacheRequest,
    win_phys_h: i32,
) -> Option<RECT> {
    let mut best = elem.CachedBoundingRectangle().ok()?;
    let mut best_w = best.right - best.left;
    let mut best_h = best.bottom - best.top;
    if best_w < 36 || !(14..=4320).contains(&best_h) {
        return None;
    }

    let Some(w) = walker else {
        return (best_w >= 44 && best_h >= 14).then_some(best);
    };

    // Only walk outward when the focused node is a compact input/line (< 420px tall);
    // full-pane editors like Notepad / Word already own their exact outer editor bounds.
    if best_h <= 420 {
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
            if pw < best_w || ph < best_h || ph > 440 || ph > (win_phys_h * 55 / 100).max(320) {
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
            let pad_top = best.top - prc.top;
            let pad_bot = prc.bottom - best.bottom;
            let cls_l = p_cls.to_ascii_lowercase();
            let has_card_hint = [
                "composer", "input", "editor", "chat", "prompt", "textarea", "box", "field", "search",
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
    }

    (best_w >= 44 && (14..=4320).contains(&best_h)).then_some(best)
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

unsafe fn evaluate_candidate_with_ancestors(
    start_elem: &IUIAutomationElement,
    walker: Option<&IUIAutomationTreeWalker>,
    creq: &IUIAutomationCacheRequest,
    win_phys_h: i32,
    include_value: bool,
    max_hops: usize,
) -> Option<UiaFocusedInputInfo> {
    if is_cached_overlay_element(start_elem) {
        return Some(UiaFocusedInputInfo {
            focused_in_overlay: true,
            ..Default::default()
        });
    }
    let mut cur = start_elem.clone();
    for hop in 0..=max_hops {
        if hop > 0 && is_cached_overlay_element(&cur) {
            break;
        }
        let (is_edit, is_pwd) = is_editable_cached_element(&cur, walker, creq);
        if is_pwd {
            return Some(UiaFocusedInputInfo {
                is_password: true,
                ..Default::default()
            });
        }
        if is_edit {
            let bounds_logical =
                snap_to_outer_composer_bounds(&cur, walker, creq, win_phys_h).map(phys_rect_to_logical);
            if bounds_logical.is_some() {
                let text_value = if include_value {
                    extract_cached_text_value(&cur)
                } else {
                    None
                };
                return Some(UiaFocusedInputInfo {
                    is_editable: true,
                    bounds_logical,
                    text_value,
                    ..Default::default()
                });
            }
        }
        if hop == max_hops {
            break;
        }
        let Some(w) = walker else { break };
        let Ok(parent) = w.GetParentElementBuildCache(&cur, creq) else {
            break;
        };
        cur = parent;
    }
    None
}

unsafe fn inspect_native_win32_focus_hwnd(focus_hwnd: HWND) -> Option<UiaFocusedInputInfo> {
    if focus_hwnd.0.is_null() || !IsWindowVisible(focus_hwnd).as_bool() {
        return None;
    }
    let mut cls_buf = [0u16; 128];
    let len = GetClassNameW(focus_hwnd, &mut cls_buf) as usize;
    if len == 0 {
        return None;
    }
    let cls_lower = String::from_utf16_lossy(&cls_buf[..len]).to_ascii_lowercase();
    let is_known_win32_editor = cls_lower == "edit"
        || cls_lower.contains("richedit")
        || cls_lower.contains("scintilla")
        || cls_lower.contains("qlineedit")
        || cls_lower.contains("qtextedit")
        || cls_lower.contains("qplaintextedit");
    if !is_known_win32_editor {
        return None;
    }
    if cls_lower == "edit" || cls_lower.contains("richedit") {
        let style = GetWindowLongPtrW(focus_hwnd, GWL_STYLE) as u32;
        if (style & ES_PASSWORD_STYLE_BIT) != 0 {
            return Some(UiaFocusedInputInfo {
                is_password: true,
                ..Default::default()
            });
        }
    }
    let mut rc = RECT::default();
    if GetWindowRect(focus_hwnd, &mut rc).is_err() {
        return None;
    }
    if rc.right - rc.left < 40 || rc.bottom - rc.top < 14 {
        return None;
    }
    Some(UiaFocusedInputInfo {
        is_editable: true,
        bounds_logical: Some(phys_rect_to_logical(rc)),
        ..Default::default()
    })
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

    // Layer 2A: Batched UIA Focused Element + Ancestor Card Snapping
    if let Ok(elem) = automation.GetFocusedElementBuildCache(creq) {
        let pid_matches = elem
            .CachedProcessId()
            .map(|el_pid| expected_pid <= 0 || el_pid == expected_pid)
            .unwrap_or(true);
        if pid_matches {
            let (_, cls_raw, _) = cached_strings(&elem);
            if cls_raw.contains("Chrome_RenderWidgetHostHWND")
                || cls_raw.contains("MozillaWindowClass")
                || cls_raw.contains("CefBrowserWindow")
            {
                wakeup_browser_accessibility_on_hwnd(host_hwnd, Some((automation, creq)));
                if let Ok(re_elem) = automation.GetFocusedElementBuildCache(creq) {
                    if let Some(hit) = evaluate_candidate_with_ancestors(
                        &re_elem,
                        walker,
                        creq,
                        win_phys_h,
                        include_value,
                        3,
                    ) {
                        return hit;
                    }
                }
            } else if let Some(hit) = evaluate_candidate_with_ancestors(
                &elem,
                walker,
                creq,
                win_phys_h,
                include_value,
                3,
            ) {
                return hit;
            }
        }
    }

    // Layer 2B: Inspect GetGUIThreadInfo::hwndFocus via UIA & direct Win32 Edit/RichEdit/Scintilla class
    if has_gti && !gti.hwndFocus.0.is_null() {
        if let Ok(focus_el) = automation.ElementFromHandleBuildCache(gti.hwndFocus, creq) {
            if let Some(hit) = evaluate_candidate_with_ancestors(
                &focus_el,
                walker,
                creq,
                win_phys_h,
                include_value,
                2,
            ) {
                return hit;
            }
        }
        if !include_value {
            if let Some(win32_hit) = inspect_native_win32_focus_hwnd(gti.hwndFocus) {
                return win32_hit;
            }
        }
    }

    // Layer 3: Click-Point OR Live-Cursor ElementFromPointBuildCache Supplement
    // Uses explicit click latch first; falls back to live cursor point when inside the foreground window
    // (safe because PerchController only engages on click_hit or hardware keystroke!).
    let probe_phys_pt: Option<POINT> = if let Some((clx, cly)) = recent_click_logical {
        let (cpx, cpy) = logical_to_phys_global(clx, cly);
        Some(POINT { x: cpx, y: cpy })
    } else if !include_value {
        let mut cur_pt = POINT::default();
        if GetCursorPos(&mut cur_pt).is_ok()
            && cur_pt.x >= win_rc.left
            && cur_pt.x <= win_rc.right
            && cur_pt.y >= win_rc.top
            && cur_pt.y <= win_rc.bottom
        {
            Some(cur_pt)
        } else {
            None
        }
    } else {
        None
    };

    if let Some(pt) = probe_phys_pt {
        let hit_hwnd = WindowFromPoint(pt);
        if !hit_hwnd.0.is_null() {
            let root = GetAncestor(hit_hwnd, GA_ROOT);
            let check = if root.0.is_null() { hit_hwnd } else { root };
            let mut hit_pid: u32 = 0;
            GetWindowThreadProcessId(check, Some(&mut hit_pid));
            if hit_pid != std::process::id() && (expected_pid <= 0 || hit_pid as i32 == expected_pid)
            {
                if recent_click_logical.is_some() {
                    wakeup_browser_accessibility_on_hwnd(check, Some((automation, creq)));
                }
                if let Ok(hit_el) = automation.ElementFromPointBuildCache(pt, creq) {
                    if let Some(hit) = evaluate_candidate_with_ancestors(
                        &hit_el,
                        walker,
                        creq,
                        win_phys_h,
                        include_value,
                        4,
                    ) {
                        // If probed from passive cursor (no click), require either keyboard focus
                        // on the element or an explicit click latch so hovering un-focused inputs won't hijack.
                        let has_focus = hit_el
                            .CachedHasKeyboardFocus()
                            .map(|b| b.as_bool())
                            .unwrap_or(false);
                        if recent_click_logical.is_some() || has_focus || hit.is_password {
                            return hit;
                        }
                    }
                }
            }
        }
    }

    // Layer 4: Win32 Caret Fallback for custom-drawn editors (Duilib / Qt / WeChat / WPS / legacy Win32)
    if !include_value && has_gti && !gti.hwndCaret.0.is_null() {
        let caret_h = gti.rcCaret.bottom - gti.rcCaret.top;
        if (4..=110).contains(&caret_h) {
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
                let mut caret_win_rc = RECT::default();
                let synth_rc = if GetWindowRect(gti.hwndCaret, &mut caret_win_rc).is_ok()
                    && (caret_win_rc.right - caret_win_rc.left) >= 64
                    && (caret_win_rc.bottom - caret_win_rc.top) <= 360
                {
                    caret_win_rc
                } else {
                    let win_w = (win_rc.right - win_rc.left).max(160);
                    let pad_l = (win_w / 5).clamp(64, 180);
                    let pad_r = (win_w / 4).clamp(96, 240);
                    RECT {
                        left: (tl.x - pad_l).max(win_rc.left + 12),
                        top: (tl.y - 12).max(win_rc.top + 24),
                        right: (br.x + pad_r).min(win_rc.right - 12),
                        bottom: (br.y + 12).min(win_rc.bottom - 8),
                    }
                };
                if synth_rc.right - synth_rc.left >= 64 && synth_rc.bottom - synth_rc.top >= 16 {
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
    if !is_value_pattern_writable(&vp) {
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
        if matches!(
            lower.as_str(),
            "shellexperiencehost"
                | "startmenuexperiencehost"
                | "lockapp"
                | "textinputhost"
                | "chsime"
                | "ctfmon"
        ) {
            return (None, false, false);
        }
        // Allow File Explorer windows (CabinetWClass) with address/search inputs while excluding desktop wallpaper
        if lower == "explorer" {
            let mut cls_buf = [0u16; 64];
            let cls_len = GetClassNameW(fg, &mut cls_buf) as usize;
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len]);
            if matches!(cls.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd") {
                return (None, false, false);
            }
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
        if w < 160 || h < 100 {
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
    fn frameless_style_sanitizer_enforces_pure_ws_popup_on_both_pet_and_optimizer() {
        let tao_pet_style = WS_CAPTION.0 | WS_SYSMENU.0 | WS_THICKFRAME.0 | WS_BORDER.0;
        let clean_pet_style = sanitize_style_bits(tao_pet_style, true);
        assert_eq!(clean_pet_style & FORBIDDEN_FRAME_STYLES, 0);
        assert_ne!(clean_pet_style & WS_POPUP.0, 0);

        let tao_opt_style =
            WS_CAPTION.0 | WS_THICKFRAME.0 | WS_SYSMENU.0 | WS_BORDER.0 | WS_MAXIMIZEBOX.0;
        let clean_opt_style = sanitize_style_bits(tao_opt_style, false);
        assert_eq!(clean_opt_style & FORBIDDEN_FRAME_STYLES, 0);
        assert_ne!(clean_opt_style & WS_POPUP.0, 0);

        // Verify 32-bit zero-extended GWL_STYLE (-16 as u32 as usize) matches i32 cast
        let set_window_long_32bit_wparam: usize = (GWL_STYLE.0 as u32) as usize;
        assert_eq!(set_window_long_32bit_wparam as i32, GWL_STYLE.0);

        let tao_ex = WS_EX_WINDOWEDGE.0 | WS_EX_APPWINDOW.0 | WS_EX_CLIENTEDGE.0;
        let clean_pet_hover_ex = sanitize_exstyle_bits(tao_ex | WS_EX_LAYERED.0, true);
        assert_eq!(clean_pet_hover_ex & FORBIDDEN_EDGE_EXSTYLES, 0);
        assert_ne!(clean_pet_hover_ex & WS_EX_TOOLWINDOW.0, 0);
        assert_ne!(clean_pet_hover_ex & WS_EX_NOACTIVATE.0, 0);
        // Without WS_EX_TRANSPARENT, WS_EX_LAYERED is cleared so WebView2 DirectComposition renders cleanly
        assert_eq!(clean_pet_hover_ex & WS_EX_LAYERED.0, 0);

        let clean_pet_passthrough_ex = sanitize_exstyle_bits(tao_ex | WS_EX_TRANSPARENT.0, true);
        assert_ne!(clean_pet_passthrough_ex & WS_EX_TRANSPARENT.0, 0);
        assert_ne!(clean_pet_passthrough_ex & WS_EX_LAYERED.0, 0);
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
