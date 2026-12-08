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
//!   (`RIDEV_INPUTSINK | RIDEV_DEVNOTIFY`) with self-healing ownership check and 256-byte dynamic
//!   `GetRawInputData` buffer (strictly `RIM_TYPEKEYBOARD` hardware packets — zero mouse cross-talk)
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
    MonitorFromPoint, MonitorFromWindow, ScreenToClient, HDC, HMONITOR, MONITORINFO,
    MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    COINIT_MULTITHREADED, SAFEARRAY,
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
    IUIAutomationTextPattern2, IUIAutomationTreeWalker, IUIAutomationValuePattern, SetWinEventHook,
    UIA_AriaRolePropertyId, UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId,
    UIA_ClassNamePropertyId, UIA_ComboBoxControlTypeId, UIA_ControlTypePropertyId,
    UIA_CustomControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId,
    UIA_GroupControlTypeId, UIA_HasKeyboardFocusPropertyId, UIA_IsEnabledPropertyId,
    UIA_IsKeyboardFocusablePropertyId, UIA_IsOffscreenPropertyId, UIA_IsPasswordPropertyId,
    UIA_ListControlTypeId, UIA_ListItemControlTypeId, UIA_MenuBarControlTypeId,
    UIA_MenuControlTypeId, UIA_MenuItemControlTypeId, UIA_NamePropertyId,
    UIA_NativeWindowHandlePropertyId, UIA_PaneControlTypeId, UIA_ProcessIdPropertyId,
    UIA_TextControlTypeId, UIA_TextEditPatternId, UIA_TextPattern2Id, UIA_TextPatternId,
    UIA_ToolTipControlTypeId, UIA_ValueIsReadOnlyPropertyId, UIA_ValuePatternId, HWINEVENTHOOK,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, VK_CONTROL, VK_LBUTTON, VK_LMENU, VK_LWIN, VK_MENU, VK_RBUTTON,
    VK_RMENU, VK_RWIN,
};
use windows::Win32::UI::Input::{
    GetRawInputData, GetRegisteredRawInputDevices, RegisterRawInputDevices, HRAWINPUT, RAWINPUT,
    RAWINPUTDEVICE, RAWINPUTHEADER, RIDEV_DEVNOTIFY, RIDEV_INPUTSINK, RID_INPUT, RIM_TYPEKEYBOARD,
    RIM_TYPEMOUSE,
};
use windows::Win32::UI::Shell::{
    DefSubclassProc, SHQueryUserNotificationState, SetWindowSubclass, QUNS_PRESENTATION_MODE,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    ChildWindowFromPointEx, CreateWindowExW, DefWindowProcW, DispatchMessageW, EnumChildWindows,
    GetAncestor, GetClassNameW, GetCursorPos, GetForegroundWindow, GetGUIThreadInfo,
    GetLayeredWindowAttributes, GetMessageW, GetTopWindow, GetWindow, GetWindowLongPtrW,
    GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, RegisterClassW,
    SendMessageTimeoutW, SetForegroundWindow, SetTimer, SetWindowLongPtrW, SetWindowPos,
    TranslateMessage, WindowFromPoint, CWP_SKIPINVISIBLE, CWP_SKIPTRANSPARENT, EVENT_OBJECT_FOCUS,
    EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND, GA_ROOT, GUITHREADINFO, GWL_EXSTYLE,
    GWL_STYLE, GW_HWNDNEXT, HWND_MESSAGE, LAYERED_WINDOW_ATTRIBUTES_FLAGS, LWA_ALPHA,
    MA_NOACTIVATE, MSG, OBJID_CLIENT, RI_KEY_BREAK, RI_MOUSE_LEFT_BUTTON_DOWN, SMTO_ABORTIFHUNG,
    STYLESTRUCT, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_ERASEBKGND, WM_GETOBJECT, WM_INPUT,
    WM_MOUSEACTIVATE, WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCPAINT, WM_STYLECHANGED, WM_STYLECHANGING,
    WM_TIMER, WNDCLASSW, WS_BORDER, WS_CAPTION, WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_DLGFRAME,
    WS_EX_APPWINDOW, WS_EX_CLIENTEDGE, WS_EX_DLGMODALFRAME, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_EX_WINDOWEDGE,
    WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

#[link(name = "oleaut32")]
extern "system" {
    fn SafeArrayDestroy(psa: *const SAFEARRAY) -> i32;
}

/// `DWMWA_COLOR_NONE` (`0xFFFFFFFE`) suppresses the 1px active/inactive DWM frame border on Windows 11+.
const DWM_COLOR_NONE: u32 = 0xFFFF_FFFE;
const SUBCLASS_ID_FRAMELESS: usize = 0x5E4A_0001;
const RAWINPUT_WATCHDOG_TIMER_ID: usize = 0x5E4A_0010;
const ES_PASSWORD_STYLE_BIT: u32 = 0x0020;

// ---------------------------------------------------------------------------
// Per-Monitor DPI v2 Metrics & Multi-Monitor Coordinate Bijection
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
#[allow(dead_code)]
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
    /// 本屏在无缝逻辑布局（`crate::monitor_layout`）中的逻辑原点。
    /// 混合 DPI 时它不等于 `mon_x / scale`；只有经过 `layout_win_metrics` 的值才可用于跨屏换算。
    pub logical_x: f64,
    pub logical_y: f64,
}

#[allow(dead_code)]
impl WinMonitorMetrics {
    pub fn logical_origin(&self) -> (f64, f64) {
        (self.logical_x, self.logical_y)
    }

    pub fn logical_size(&self) -> (f64, f64) {
        (
            (self.mon_w as f64) / self.scale,
            (self.mon_h as f64) / self.scale,
        )
    }

    pub fn contains_logical(&self, lx: f64, ly: f64) -> bool {
        self.as_laid_out().contains_logical(lx, ly)
    }

    pub fn phys_to_logical(&self, px: i32, py: i32) -> (f64, f64) {
        self.as_laid_out().phys_to_logical(px as f64, py as f64)
    }

    pub fn logical_to_phys(&self, lx: f64, ly: f64) -> (i32, i32) {
        let (px, py) = self.as_laid_out().logical_to_phys(lx, ly);
        (px.round() as i32, py.round() as i32)
    }

    fn phys_monitor(&self) -> crate::monitor_layout::PhysMonitor {
        crate::monitor_layout::PhysMonitor::new(
            self.mon_x, self.mon_y, self.mon_w, self.mon_h, self.scale,
        )
    }

    fn as_laid_out(&self) -> crate::monitor_layout::LaidOutMonitor {
        crate::monitor_layout::LaidOutMonitor {
            phys: self.phys_monitor(),
            lx: self.logical_x,
            ly: self.logical_y,
        }
    }

    const FALLBACK: WinMonitorMetrics = WinMonitorMetrics {
        mon_x: 0,
        mon_y: 0,
        mon_w: 1920,
        mon_h: 1080,
        work_x: 0,
        work_y: 0,
        work_w: 1920,
        work_h: 1032,
        scale: 1.0,
        logical_x: 0.0,
        logical_y: 0.0,
    };
}

/// 给原始枚举结果填上无缝布局的逻辑原点（顺序不变）。纯函数，便于单测。
fn layout_win_metrics(mut raw: Vec<WinMonitorMetrics>) -> Vec<WinMonitorMetrics> {
    let phys: Vec<_> = raw.iter().map(WinMonitorMetrics::phys_monitor).collect();
    for (m, laid) in raw.iter_mut().zip(crate::monitor_layout::layout_monitors(&phys)) {
        m.scale = laid.phys.scale;
        m.logical_x = laid.lx;
        m.logical_y = laid.ly;
    }
    raw
}

fn laid_out_view(monitors: &[WinMonitorMetrics]) -> Vec<crate::monitor_layout::LaidOutMonitor> {
    monitors.iter().map(WinMonitorMetrics::as_laid_out).collect()
}

/// 包含物理点的屏；都不包含时取最近的屏（`MONITOR_DEFAULTTONEAREST` 语义）。
fn metrics_in_layout_at_phys(
    monitors: &[WinMonitorMetrics],
    px: i32,
    py: i32,
) -> Option<WinMonitorMetrics> {
    crate::monitor_layout::index_at_phys(&laid_out_view(monitors), px as f64, py as f64)
        .map(|i| monitors[i])
}

/// 包含逻辑点的屏（布局保证唯一）；都不包含时取逻辑距离最近的屏。
fn metrics_in_layout_at_logical(
    monitors: &[WinMonitorMetrics],
    lx: f64,
    ly: f64,
) -> Option<WinMonitorMetrics> {
    crate::monitor_layout::index_at_logical(&laid_out_view(monitors), lx, ly).map(|i| monitors[i])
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
    let scale = crate::monitor_layout::normalize_scale((dpi_x.max(96)) as f64 / 96.0);
    let mon_x = mi.rcMonitor.left;
    let mon_y = mi.rcMonitor.top;
    Some(WinMonitorMetrics {
        mon_x,
        mon_y,
        mon_w: (mi.rcMonitor.right - mi.rcMonitor.left).max(1),
        mon_h: (mi.rcMonitor.bottom - mi.rcMonitor.top).max(1),
        work_x: mi.rcWork.left,
        work_y: mi.rcWork.top,
        work_w: (mi.rcWork.right - mi.rcWork.left).max(1),
        work_h: (mi.rcWork.bottom - mi.rcWork.top).max(1),
        scale,
        // 单屏视角的原点，仅作布局不可用时的兜底；`layout_win_metrics` 会覆盖它。
        logical_x: mon_x as f64 / scale,
        logical_y: mon_y as f64 / scale,
    })
}

const MONITOR_LAYOUT_TTL: Duration = Duration::from_millis(250);
static MONITOR_LAYOUT_CACHE: Mutex<Option<(std::time::Instant, Vec<WinMonitorMetrics>)>> =
    Mutex::new(None);

/// 当前全部显示器的无缝布局。指针快照每帧都会调用，因此做 250ms 的短缓存；
/// 拓扑/缩放变更后最多 250ms 即生效。
fn current_monitor_layout() -> Vec<WinMonitorMetrics> {
    let now = std::time::Instant::now();
    if let Ok(guard) = MONITOR_LAYOUT_CACHE.lock() {
        if let Some((at, cached)) = guard.as_ref() {
            if now.saturating_duration_since(*at) < MONITOR_LAYOUT_TTL && !cached.is_empty() {
                return cached.clone();
            }
        }
    }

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

    let mut raw: Vec<WinMonitorMetrics> = Vec::with_capacity(4);
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(enum_mon_cb),
            LPARAM((&mut raw as *mut Vec<WinMonitorMetrics>) as isize),
        );
    }
    let layout = layout_win_metrics(raw);
    if !layout.is_empty() {
        if let Ok(mut guard) = MONITOR_LAYOUT_CACHE.lock() {
            *guard = Some((now, layout.clone()));
        }
    }
    layout
}

/// 物理点所在显示器的度量，逻辑原点取自无缝布局，可直接用 `phys_to_logical` 得到全局无歧义的逻辑坐标。
pub fn monitor_metrics_at_phys(px: i32, py: i32) -> WinMonitorMetrics {
    if let Some(m) = metrics_in_layout_at_phys(&current_monitor_layout(), px, py) {
        return m;
    }
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: px, y: py }, MONITOR_DEFAULTTONEAREST);
        metrics_from_hmonitor(hmon).unwrap_or(WinMonitorMetrics::FALLBACK)
    }
}

/// 物理点 → 全局无歧义逻辑坐标（与 `logical_to_phys_global` 互逆）。
pub fn phys_to_logical_global(px: i32, py: i32) -> (f64, f64) {
    monitor_metrics_at_phys(px, py).phys_to_logical(px, py)
}

/// Convert global logical coordinates `(lx, ly)` to physical screen coordinates `(px, py)`
/// across arbitrary multi-monitor mixed-DPI topologies (including negative secondary monitor origins).
/// 逻辑空间由 `crate::monitor_layout` 布局，各屏逻辑矩形互不重叠，所以“包含该点的屏”唯一。
pub fn logical_to_phys_global(lx: f64, ly: f64) -> (i32, i32) {
    metrics_in_layout_at_logical(&current_monitor_layout(), lx, ly)
        .unwrap_or_else(|| monitor_metrics_at_phys(0, 0))
        .logical_to_phys(lx, ly)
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
        Some(phys_to_logical_global(pt.x, pt.y))
    }
}

pub fn current_pointer_snapshot() -> Option<(f64, f64, bool, bool, bool)> {
    let (lx, ly, left_down, _, right_down, alt_down) = current_pointer_snapshot_with_provenance()?;
    Some((lx, ly, left_down, right_down, alt_down))
}

pub fn current_pointer_snapshot_with_provenance() -> Option<(f64, f64, bool, bool, bool, bool)> {
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).ok()?;
        let (lx, ly) = phys_to_logical_global(pt.x, pt.y);
        let left_down = (GetKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) != 0;
        let physical_left_down = left_down && !LAST_LEFT_PRESS_SYNTHETIC.load(Ordering::Acquire);
        let right_down = (GetKeyState(i32::from(VK_RBUTTON.0)) as u16 & 0x8000) != 0;
        let alt_down = (GetKeyState(i32::from(VK_MENU.0)) as u16 & 0x8000) != 0;
        Some((lx, ly, left_down, physical_left_down, right_down, alt_down))
    }
}

pub fn drag_button_released() -> bool {
    unsafe { (GetKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) == 0 }
}

unsafe fn query_hwnd_layered_alpha(hwnd: HWND, ex_style: u32) -> Option<u8> {
    if (ex_style & WS_EX_LAYERED.0) == 0 {
        return None;
    }
    let mut alpha: u8 = 255;
    let mut flags = LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
    if GetLayeredWindowAttributes(hwnd, None, Some(&mut alpha), Some(&mut flags)).is_ok()
        && (flags.0 & LWA_ALPHA.0) != 0
    {
        Some(alpha)
    } else {
        None
    }
}

/// 自顶向下遍历 Win32 顶层 Z 序链 (`GetTopWindow` -> `GetWindow(GW_HWNDNEXT)`)，
/// 自动穿透虚拟光标精灵、`Computer Use` 透明覆盖层及本进程悬浮窗，定位底层真实目标根窗口与最深可见子控件 `HWND`。
unsafe fn penetrate_hwnd_at_physical_point(
    pt: POINT,
    own_pid: u32,
    expected_pid: Option<u32>,
) -> (Option<HWND>, Option<HWND>, bool) {
    let metrics = monitor_metrics_at_phys(pt.x, pt.y);
    let screen_w = metrics.mon_w.max(1) as f64;
    let screen_h = metrics.mon_h.max(1) as f64;
    let mut penetrated_foreign_overlay = false;
    let mut cur_opt = GetTopWindow(None).ok();
    let mut target_root: Option<HWND> = None;

    for _ in 0..96 {
        let Some(cur) = cur_opt else {
            break;
        };
        if cur.0.is_null() {
            break;
        }
        let next_opt = GetWindow(cur, GW_HWNDNEXT).ok();
        if !IsWindowVisible(cur).as_bool() || IsIconic(cur).as_bool() {
            cur_opt = next_opt;
            continue;
        }
        let mut rc = RECT::default();
        if GetWindowRect(cur, &mut rc).is_err()
            || pt.x < rc.left
            || pt.x >= rc.right
            || pt.y < rc.top
            || pt.y >= rc.bottom
        {
            cur_opt = next_opt;
            continue;
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(cur, Some(&mut pid));
        let ex = GetWindowLongPtrW(cur, GWL_EXSTYLE) as u32;
        let alpha_u8 = query_hwnd_layered_alpha(cur, ex);
        let mut cls_buf = [0u16; 96];
        let cls_len = GetClassNameW(cur, &mut cls_buf) as usize;
        let cls_name = if cls_len > 0 {
            String::from_utf16_lossy(&cls_buf[..cls_len])
        } else {
            String::new()
        };
        let suspect_foreign = pid != 0
            && pid != own_pid
            && expected_pid != Some(pid)
            && (ex & (WS_EX_TOPMOST.0 | WS_EX_LAYERED.0 | WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0))
                != 0;
        let owner_name = if suspect_foreign {
            process_display_name(pid)
        } else {
            String::new()
        };

        let sample = crate::window_perch::WindowLayerSample {
            pid,
            own_pid,
            target_pid: expected_pid,
            owner_name: &owner_name,
            class_name: &cls_name,
            win32_ex_style: ex,
            alpha_u8,
            macos_layer: 0,
            width: (rc.right - rc.left) as f64,
            height: (rc.bottom - rc.top) as f64,
            screen_width: screen_w,
            screen_height: screen_h,
        };

        if crate::window_perch::is_virtual_cursor_or_overlay_window(&sample) {
            if pid != 0 && pid != own_pid {
                penetrated_foreign_overlay = true;
            }
            cur_opt = next_opt;
            continue;
        }

        target_root = Some(cur);
        break;
    }

    let Some(root_hwnd) = target_root.or_else(|| {
        let fallback = WindowFromPoint(pt);
        (!fallback.0.is_null()).then(|| {
            let r = GetAncestor(fallback, GA_ROOT);
            if r.0.is_null() {
                fallback
            } else {
                r
            }
        })
    }) else {
        return (None, None, penetrated_foreign_overlay);
    };

    let mut deepest = root_hwnd;
    for _ in 0..12 {
        let mut client_pt = pt;
        if !ScreenToClient(deepest, &mut client_pt).as_bool() {
            break;
        }
        let child =
            ChildWindowFromPointEx(deepest, client_pt, CWP_SKIPINVISIBLE | CWP_SKIPTRANSPARENT);
        if child.0.is_null() || child == deepest {
            break;
        }
        deepest = child;
    }

    (Some(root_hwnd), Some(deepest), penetrated_foreign_overlay)
}

pub fn is_pet_unoccluded_at_point(lx: f64, ly: f64, own_pid: u32) -> bool {
    unsafe {
        let (px, py) = logical_to_phys_global(lx, ly);
        let pt = POINT { x: px, y: py };
        let metrics = monitor_metrics_at_phys(px, py);
        let screen_w = metrics.mon_w.max(1) as f64;
        let screen_h = metrics.mon_h.max(1) as f64;
        let mut cur_opt = GetTopWindow(None).ok();

        for _ in 0..96 {
            let Some(cur) = cur_opt else {
                break;
            };
            if cur.0.is_null() {
                break;
            }
            let next_opt = GetWindow(cur, GW_HWNDNEXT).ok();
            if !IsWindowVisible(cur).as_bool() || IsIconic(cur).as_bool() {
                cur_opt = next_opt;
                continue;
            }
            let mut rc = RECT::default();
            if GetWindowRect(cur, &mut rc).is_err()
                || px < rc.left
                || px >= rc.right
                || py < rc.top
                || py >= rc.bottom
            {
                cur_opt = next_opt;
                continue;
            }
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(cur, Some(&mut pid));
            if pid == own_pid {
                let w_logical = ((rc.right - rc.left) as f64) / metrics.scale;
                let h_logical = ((rc.bottom - rc.top) as f64) / metrics.scale;
                let is_pet_size =
                    (w_logical - 180.0).abs() <= 16.0 && (h_logical - 220.0).abs() <= 16.0;
                return is_pet_size;
            }
            let ex = GetWindowLongPtrW(cur, GWL_EXSTYLE) as u32;
            if (ex & WS_EX_TOPMOST.0) == 0 {
                // Reached normal non-topmost windows without hitting an occluding topmost window
                return true;
            }
            let alpha_u8 = query_hwnd_layered_alpha(cur, ex);
            let mut cls_buf = [0u16; 96];
            let cls_len = GetClassNameW(cur, &mut cls_buf) as usize;
            let cls_name = if cls_len > 0 {
                String::from_utf16_lossy(&cls_buf[..cls_len])
            } else {
                String::new()
            };
            let owner_name = process_display_name(pid);
            let sample = crate::window_perch::WindowLayerSample {
                pid,
                own_pid,
                target_pid: None,
                owner_name: &owner_name,
                class_name: &cls_name,
                win32_ex_style: ex,
                alpha_u8,
                macos_layer: 0,
                width: (rc.right - rc.left) as f64,
                height: (rc.bottom - rc.top) as f64,
                screen_width: screen_w,
                screen_height: screen_h,
            };
            if crate::window_perch::is_virtual_cursor_or_overlay_window(&sample) {
                cur_opt = next_opt;
                continue;
            }
            return false;
        }
        let _ = pt;
        true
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
// De-identified Hardware Keystroke Counter (Strict RIM_TYPEKEYBOARD Isolation)
// ---------------------------------------------------------------------------

static RAW_INPUT_ARMED: AtomicBool = AtomicBool::new(false);
static RAW_INPUT_ACTIVE: AtomicBool = AtomicBool::new(false);
static RAW_KEYDOWN_PULSES: AtomicU32 = AtomicU32::new(0);
static RAW_MOUSE_BROWSE_PULSES: AtomicU32 = AtomicU32::new(0);
static RAW_MOUSE_MOVE_PULSES: AtomicU32 = AtomicU32::new(0);
static PHYSICAL_RAW_PULSES: AtomicU32 = AtomicU32::new(0);
static SYNTHETIC_AGENT_PULSES: AtomicU32 = AtomicU32::new(0);
static LAST_LEFT_PRESS_SYNTHETIC: AtomicBool = AtomicBool::new(false);
static WIN_AGENT_YIELDING: AtomicBool = AtomicBool::new(false);
/// 自注入按键脉冲屏蔽截止时刻（`GetTickCount` 毫秒），防止星奈自身发出的
/// `Ctrl+A` / `Ctrl+C` / `Ctrl+V` 被 `decode_and_count_raw_input` 误计入 `SYNTHETIC_AGENT_PULSES`。
static SELF_SYNTHETIC_SUPPRESS_UNTIL_TICK: AtomicU32 = AtomicU32::new(0);

fn suppress_own_synthetic_raw_input(duration: Duration) {
    let now_tick = unsafe { GetTickCount() }.max(1);
    let ms = duration.as_millis().min(5_000) as u32;
    let until = match now_tick.wrapping_add(ms) {
        0 => 1,
        v => v,
    };
    SELF_SYNTHETIC_SUPPRESS_UNTIL_TICK.store(until, Ordering::Release);
}

#[inline]
fn is_own_synthetic_raw_input_suppressed(now_tick: u32) -> bool {
    let until = SELF_SYNTHETIC_SUPPRESS_UNTIL_TICK.load(Ordering::Acquire);
    until != 0 && until.wrapping_sub(now_tick) <= 5_000
}

const RI_MOUSE_RIGHT_BUTTON_DOWN_BIT: u32 = 0x0004;
const RI_MOUSE_MIDDLE_BUTTON_DOWN_BIT: u32 = 0x0010;
const RI_MOUSE_WHEEL_BIT: u32 = 0x0400;
const RI_MOUSE_HWHEEL_BIT: u32 = 0x0800;

/// Pure predicate: accepts only genuine non-modifier keyboard virtual keys (`0x08..0xFE`),
/// explicitly rejecting mouse button VKeys (`0x01..=0x06`), dummy `0x00`/`0xFF` scan-code
/// prefixes, and pure modifier keys (`Shift`/`Ctrl`/`Alt`/`Win`/`CapsLock`).
#[inline]
fn is_qualifying_keyboard_vkey(vkey: usize) -> bool {
    if vkey < 0x08 || vkey >= 0xFF {
        return false;
    }
    !matches!(vkey, 0x10..=0x12 | 0x14 | 0x5B | 0x5C | 0xA0..=0xA5)
}

pub fn poll_input_provenance_deltas() -> (u32, u32) {
    (
        PHYSICAL_RAW_PULSES.swap(0, Ordering::AcqRel),
        SYNTHETIC_AGENT_PULSES.swap(0, Ordering::AcqRel),
    )
}

pub fn set_agent_coexistence_yielding(yielding: bool) {
    WIN_AGENT_YIELDING.store(yielding, Ordering::Release);
}

#[inline]
pub fn is_agent_coexistence_yielding() -> bool {
    WIN_AGENT_YIELDING.load(Ordering::Acquire)
}

struct RawKeyHoldState {
    held_since_tick: [u32; 256],
}

static RAW_HOLD_STATE: Mutex<RawKeyHoldState> = Mutex::new(RawKeyHoldState {
    held_since_tick: [0; 256],
});

unsafe fn register_keyboard_raw_input_sink(hwnd: HWND) -> bool {
    let rids = [
        RAWINPUTDEVICE {
            usUsagePage: 0x01,
            usUsage: 0x06,
            dwFlags: RIDEV_INPUTSINK | RIDEV_DEVNOTIFY,
            hwndTarget: hwnd,
        },
        RAWINPUTDEVICE {
            usUsagePage: 0x01,
            usUsage: 0x02,
            dwFlags: RIDEV_INPUTSINK | RIDEV_DEVNOTIFY,
            hwndTarget: hwnd,
        },
    ];
    RegisterRawInputDevices(&rids, std::mem::size_of::<RAWINPUTDEVICE>() as u32).is_ok()
}

/// Verify that our `SenaRawInputSink` still owns BOTH `(0x01, 0x06)` (keyboard) AND `(0x01, 0x02)` (mouse)
/// with `RIDEV_INPUTSINK`, preventing `tao::EventLoop` from stripping background HID visibility.
unsafe fn ensure_keyboard_raw_input_ownership(hwnd: HWND) {
    let cb_size = std::mem::size_of::<RAWINPUTDEVICE>() as u32;
    let mut count: u32 = 0;
    let _ = GetRegisteredRawInputDevices(None, &mut count, cb_size);
    if count > 0 {
        let mut list = vec![RAWINPUTDEVICE::default(); (count as usize).saturating_add(4)];
        let mut cap = list.len() as u32;
        let fetched = GetRegisteredRawInputDevices(Some(list.as_mut_ptr()), &mut cap, cb_size);
        if fetched != u32::MAX {
            let slice = &list[..(fetched as usize).min(list.len())];
            let kb_owned = slice.iter().any(|d| {
                d.usUsagePage == 0x01
                    && d.usUsage == 0x06
                    && d.hwndTarget == hwnd
                    && (d.dwFlags.0 & RIDEV_INPUTSINK.0) != 0
            });
            let mouse_owned = slice.iter().any(|d| {
                d.usUsagePage == 0x01
                    && d.usUsage == 0x02
                    && d.hwndTarget == hwnd
                    && (d.dwFlags.0 & RIDEV_INPUTSINK.0) != 0
            });
            if kb_owned && mouse_owned {
                return;
            }
        }
    }
    if register_keyboard_raw_input_sink(hwnd) {
        RAW_INPUT_ACTIVE.store(true, Ordering::Release);
    }
}

unsafe fn decode_and_count_raw_input(hraw: HRAWINPUT) {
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
    let is_hardware_device = !raw.header.hDevice.0.is_null();

    if raw.header.dwType == RIM_TYPEMOUSE.0 {
        let mouse = unsafe { raw.data.mouse };
        let btn_flags = u32::from(unsafe { mouse.Anonymous.Anonymous.usButtonFlags });
        if (btn_flags & RI_MOUSE_LEFT_BUTTON_DOWN) != 0 {
            if is_hardware_device {
                LAST_LEFT_PRESS_SYNTHETIC.store(false, Ordering::Release);
                PHYSICAL_RAW_PULSES.fetch_add(1, Ordering::Release);
            } else {
                // SendInput / mouse_event from Computer Use has hDevice == NULL!
                LAST_LEFT_PRESS_SYNTHETIC.store(true, Ordering::Release);
                SYNTHETIC_AGENT_PULSES.fetch_add(1, Ordering::Release);
            }
        }
        if is_hardware_device {
            let browse_mask = RI_MOUSE_LEFT_BUTTON_DOWN
                | RI_MOUSE_RIGHT_BUTTON_DOWN_BIT
                | RI_MOUSE_MIDDLE_BUTTON_DOWN_BIT
                | RI_MOUSE_WHEEL_BIT
                | RI_MOUSE_HWHEEL_BIT;
            if (btn_flags & browse_mask) != 0 {
                RAW_MOUSE_BROWSE_PULSES.fetch_add(1, Ordering::Release);
            }
            if mouse.lLastX != 0 || mouse.lLastY != 0 {
                RAW_MOUSE_MOVE_PULSES.fetch_add(1, Ordering::Release);
            }
        }
        return;
    }

    if raw.header.dwType != RIM_TYPEKEYBOARD.0 {
        return;
    }

    let now_tick = GetTickCount().max(1);
    let kb = unsafe { raw.data.keyboard };
    let vkey = u32::from(kb.VKey) as usize;
    if !is_qualifying_keyboard_vkey(vkey) {
        return;
    }
    let is_key_up = (u32::from(kb.Flags) & RI_KEY_BREAK) != 0;
    if !is_hardware_device {
        if !is_key_up && !is_own_synthetic_raw_input_suppressed(now_tick) {
            SYNTHETIC_AGENT_PULSES.fetch_add(1, Ordering::Release);
        }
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
                // Privacy guarantee: only increment anonymous counters; no keycode leaves this scope.
                RAW_KEYDOWN_PULSES.fetch_add(1, Ordering::Release);
                PHYSICAL_RAW_PULSES.fetch_add(1, Ordering::Release);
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
            decode_and_count_raw_input(HRAWINPUT(lparam.0 as *mut core::ffi::c_void));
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
                    eprintln!(
                        "[RawInput] Initial RegisterRawInputDevices failed; watchdog will retry"
                    );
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
struct FallbackPointerTracker {
    initialized: bool,
    last_cursor: (i32, i32),
    last_buttons: (bool, bool),
    browse_ticks: u32,
    move_ticks: u32,
}

static FALLBACK_POINTER_TRACKER: Mutex<FallbackPointerTracker> =
    Mutex::new(FallbackPointerTracker {
        initialized: false,
        last_cursor: (0, 0),
        last_buttons: (false, false),
        browse_ticks: 0,
        move_ticks: 0,
    });

fn fallback_pointer_counters() -> (u32, u32) {
    unsafe {
        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let left = (GetKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) != 0;
        let right = (GetKeyState(i32::from(VK_RBUTTON.0)) as u16 & 0x8000) != 0;

        let mut g = FALLBACK_POINTER_TRACKER.lock().unwrap();
        if !g.initialized {
            g.initialized = true;
            g.last_cursor = (pt.x, pt.y);
            g.last_buttons = (left, right);
            return (g.browse_ticks, g.move_ticks);
        }

        if pt.x != g.last_cursor.0 || pt.y != g.last_cursor.1 {
            g.move_ticks = g.move_ticks.wrapping_add(1);
        }
        if (left && !g.last_buttons.0) || (right && !g.last_buttons.1) {
            g.browse_ticks = g.browse_ticks.wrapping_add(1);
        }

        g.last_cursor = (pt.x, pt.y);
        g.last_buttons = (left, right);
        (g.browse_ticks, g.move_ticks)
    }
}

/// Returns `(cumulative_keydown_pulses, shortcut_modifier_is_down)`.
/// Strictly isolated to physical `RIM_TYPEKEYBOARD` key-down packets — moving the mouse,
/// scrolling the wheel, or using high-polling-rate mice/touchpads can NEVER increment this counter.
pub fn read_keydown_counter() -> (u32, bool) {
    if RAW_INPUT_ARMED.load(Ordering::Acquire) {
        spawn_raw_input_listener_once();
    }
    let shortcut_down = is_shortcut_modifier_down();
    (RAW_KEYDOWN_PULSES.load(Ordering::Acquire), shortcut_down)
}

pub fn read_pointer_counters() -> (u32, u32) {
    if RAW_INPUT_ACTIVE.load(Ordering::Acquire) {
        (
            RAW_MOUSE_BROWSE_PULSES.load(Ordering::Acquire),
            RAW_MOUSE_MOVE_PULSES.load(Ordering::Acquire),
        )
    } else {
        fallback_pointer_counters()
    }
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
#[allow(dead_code)]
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
    pub confidence_score: Option<u8>,
}

pub use crate::magic_optimizer::{
    anchor_matches_live_target, drafts_semantically_equal, requires_paste_writeback,
    resolve_writeback_strategy, VerifiedWritebackOutcome, WindowsInputAnchor,
    WritebackFallbackReason, WritebackMethod, WritebackStrategy,
};

pub struct VerifiedWritebackRequest<'a> {
    pub anchor: &'a WindowsInputAnchor,
    /// 期望当前输入框仍保持的草稿（正向写回传采集时的 `raw_input`，8 秒撤销传 `optimized_text`）。
    pub expected_current_text: Option<&'a str>,
    /// 待写入的目标文本（正向写回传 `optimized_text`，8 秒撤销传 `original_text`）。
    pub replacement_text: &'a str,
    /// 8 秒撤销阶段设为 `true`：允许富文本编辑器因前次粘贴重挂载 DOM 节点后凭 `focus_hwnd` + 同列几何重叠 + 文本一致放行。
    pub allow_remount_bounds_fallback: bool,
    pub uia_timeout_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UiaPrecheckDecision {
    CompletedViaUiaSetValue,
    ProceedSimulatedPaste,
    AbortToClipboard(WritebackFallbackReason),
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
    CaptureInputAnchor {
        expected_pid: i32,
        expected_window_id: Option<u32>,
        reply: SyncSender<WindowsInputAnchor>,
    },
    VerifyAndTryWriteback {
        anchor: WindowsInputAnchor,
        expected_current_text: Option<String>,
        new_text: String,
        allow_remount_bounds_fallback: bool,
        reply: SyncSender<UiaPrecheckDecision>,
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
        UIA_IsOffscreenPropertyId,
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
                            UiaRequest::CaptureInputAnchor {
                                expected_pid,
                                expected_window_id,
                                reply,
                            } => {
                                let _ = reply.send(WindowsInputAnchor {
                                    pid: expected_pid,
                                    window_id: expected_window_id,
                                    ..Default::default()
                                });
                            }
                            UiaRequest::VerifyAndTryWriteback { reply, .. } => {
                                let _ = reply.send(UiaPrecheckDecision::AbortToClipboard(
                                    WritebackFallbackReason::FocusDrifted,
                                ));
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
                        UiaRequest::CaptureInputAnchor {
                            expected_pid,
                            expected_window_id,
                            reply,
                        } => {
                            let anchor = capture_focused_element_anchor(
                                automation,
                                creq,
                                walker.as_ref(),
                                expected_pid,
                                expected_window_id,
                            );
                            let _ = reply.send(anchor);
                        }
                        UiaRequest::VerifyAndTryWriteback {
                            anchor,
                            expected_current_text,
                            new_text,
                            allow_remount_bounds_fallback,
                            reply,
                        } => {
                            let decision = verify_and_try_uia_writeback(
                                automation,
                                creq,
                                walker.as_ref(),
                                &anchor,
                                expected_current_text.as_deref(),
                                &new_text,
                                allow_remount_bounds_fallback,
                            );
                            let _ = reply.send(decision);
                        }
                        UiaRequest::WriteFocusedValue {
                            expected_pid,
                            new_text,
                            reply,
                        } => {
                            let ok = write_focused_element_value(
                                automation,
                                creq,
                                walker.as_ref(),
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
    let explicitly_readonly = value_pat
        .as_ref()
        .is_some_and(|vp| !is_value_pattern_writable(vp));
    let writable_value_pattern = value_pat
        .as_ref()
        .is_some_and(|vp| is_value_pattern_writable(vp));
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
        if cls_raw.contains("Chrome_RenderWidgetHostHWND") || cls_raw.contains("MozillaWindowClass")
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
        if !explicitly_readonly
            && is_focusable
            && has_text_pattern
            && ctrl_type != UIA_TextControlTypeId
        {
            let is_readonly_web_root =
                matches!(role.as_str(), "document" | "main" | "region" | "article");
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
                "composer", "input", "editor", "chat", "prompt", "textarea", "box", "field",
                "search",
            ]
            .iter()
            .any(|k| cls_l.contains(k));
            if (pad_top >= 0
                && pad_top <= 56
                && pad_bot >= 0
                && pad_bot <= 96
                && pw <= best_w + 260)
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
    phys_rect_to_logical_in(&current_monitor_layout(), rc)
}

/// 整块矩形按其中心所在屏换算（与 `monitor_layout::phys_rect_to_logical` 同一规则），保持矩形形状。
fn phys_rect_to_logical_in(monitors: &[WinMonitorMetrics], rc: RECT) -> (f64, f64, f64, f64) {
    let w = rc.right - rc.left;
    let h = rc.bottom - rc.top;
    let (cx, cy) = (rc.left + w / 2, rc.top + h / 2);
    let metrics = metrics_in_layout_at_phys(monitors, cx, cy)
        .unwrap_or_else(|| monitor_metrics_at_phys(cx, cy));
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

/// 提取 UIA `ITextPattern2::GetCaretRange` 真实文本插入符几何信号（安全释放 `SAFEARRAY`），
/// 依次回退 `GetGUIThreadInfo.rcCaret` 与静态 `TextPattern`。
unsafe fn probe_uia_caret_signal(
    elem: &IUIAutomationElement,
    has_gti_caret: bool,
) -> crate::window_perch::CaretSignal {
    let tp2_opt = elem
        .GetCachedPatternAs::<IUIAutomationTextPattern2>(UIA_TextPattern2Id)
        .ok()
        .or_else(|| {
            elem.GetCurrentPatternAs::<IUIAutomationTextPattern2>(UIA_TextPattern2Id)
                .ok()
        });
    if let Some(tp2) = tp2_opt {
        let mut is_active = BOOL::default();
        if let Ok(caret_range) = tp2.GetCaretRange(&mut is_active) {
            let mut has_valid_rect = false;
            if let Ok(psa) = caret_range.GetBoundingRectangles() {
                if !psa.is_null() {
                    let sa = &*psa;
                    if sa.cDims == 1 && sa.cbElements == 8 && !sa.pvData.is_null() {
                        let total_f64 = sa.rgsabound[0].cElements as usize;
                        if total_f64 >= 4 {
                            let slice =
                                std::slice::from_raw_parts(sa.pvData as *const f64, total_f64);
                            // UIA bounding rectangles are [left, top, width, height]
                            if slice[3].is_finite() && slice[3] >= 2.0 {
                                has_valid_rect = true;
                            }
                        }
                    }
                    let _ = SafeArrayDestroy(psa);
                }
            }
            if is_active.as_bool() || has_valid_rect {
                return crate::window_perch::CaretSignal::ActiveTextCaret;
            }
        }
    }
    if has_gti_caret {
        return crate::window_perch::CaretSignal::Win32GuiCaret;
    }
    if elem.GetCachedPattern(UIA_TextPatternId).is_ok()
        || elem.GetCachedPattern(UIA_TextPattern2Id).is_ok()
    {
        return crate::window_perch::CaretSignal::TextPatternPassive;
    }
    crate::window_perch::CaretSignal::None
}

#[inline]
fn bounds_match_click_logical(bounds: (f64, f64, f64, f64), click_opt: Option<(f64, f64)>) -> bool {
    let Some((cx, cy)) = click_opt else {
        return false;
    };
    ((bounds.0 - 36.0)..=(bounds.2 + 36.0)).contains(&cx)
        && ((bounds.1 - 36.0)..=(bounds.3 + 36.0)).contains(&cy)
}

#[allow(clippy::too_many_arguments)]
unsafe fn evaluate_candidate_with_ancestors(
    start_elem: &IUIAutomationElement,
    walker: Option<&IUIAutomationTreeWalker>,
    creq: &IUIAutomationCacheRequest,
    win_phys_h: i32,
    win_size_logical: (f64, f64),
    source_kind: crate::window_perch::CandidateSourceKind,
    has_gti_caret: bool,
    recent_click_logical: Option<(f64, f64)>,
    include_value: bool,
    max_hops: usize,
) -> Option<(
    UiaFocusedInputInfo,
    crate::window_perch::InputCandidateSignals,
)> {
    if is_cached_overlay_element(start_elem) {
        return Some((
            UiaFocusedInputInfo {
                focused_in_overlay: true,
                ..Default::default()
            },
            crate::window_perch::InputCandidateSignals {
                source_kind,
                is_overlay_or_virtual_cursor: true,
                ..Default::default()
            },
        ));
    }

    let start_collapsed = start_elem
        .CachedBoundingRectangle()
        .map(|rc| (rc.right - rc.left) <= 4 || (rc.bottom - rc.top) <= 4)
        .unwrap_or(true)
        || start_elem
            .CachedIsOffscreen()
            .map(|b| b.as_bool())
            .unwrap_or(false);
    let effective_hops = if start_collapsed {
        max_hops.max(6)
    } else {
        max_hops
    };
    let start_caret = probe_uia_caret_signal(start_elem, has_gti_caret);
    let start_focus = start_elem
        .CachedHasKeyboardFocus()
        .map(|b| b.as_bool())
        .unwrap_or(false);

    let mut cur = start_elem.clone();
    for hop in 0..=effective_hops {
        if hop > 0 && is_cached_overlay_element(&cur) {
            break;
        }
        let (is_edit, is_pwd) = is_editable_cached_element(&cur, walker, creq);
        if is_pwd {
            return Some((
                UiaFocusedInputInfo {
                    is_password: true,
                    ..Default::default()
                },
                crate::window_perch::InputCandidateSignals {
                    source_kind,
                    has_keyboard_focus: start_focus
                        || matches!(
                            source_kind,
                            crate::window_perch::CandidateSourceKind::FocusedElement
                                | crate::window_perch::CandidateSourceKind::GuiThreadFocusHwnd
                        ),
                    is_password: true,
                    ..Default::default()
                },
            ));
        }
        if is_edit {
            let bounds_logical = snap_to_outer_composer_bounds(&cur, walker, creq, win_phys_h)
                .map(phys_rect_to_logical);
            if let Some(bounds) = bounds_logical {
                let text_value = if include_value {
                    extract_cached_text_value(&cur)
                        .or_else(|| extract_cached_text_value(start_elem))
                } else {
                    None
                };
                let cur_caret = probe_uia_caret_signal(&cur, has_gti_caret);
                let caret = if start_caret != crate::window_perch::CaretSignal::None {
                    start_caret
                } else {
                    cur_caret
                };
                let has_focus = start_focus
                    || cur
                        .CachedHasKeyboardFocus()
                        .map(|b| b.as_bool())
                        .unwrap_or(false);
                let is_offscreen = cur
                    .CachedIsOffscreen()
                    .map(|b| b.as_bool())
                    .unwrap_or(false);
                let promoted = hop > 0 && start_collapsed;
                return Some((
                    UiaFocusedInputInfo {
                        is_editable: true,
                        bounds_logical: Some(bounds),
                        text_value,
                        ..Default::default()
                    },
                    crate::window_perch::InputCandidateSignals {
                        source_kind,
                        has_keyboard_focus: has_focus,
                        is_writable_composer: true,
                        has_text_edit_pattern: cur.GetCachedPattern(UIA_TextEditPatternId).is_ok(),
                        is_offscreen,
                        promoted_from_collapsed_proxy: promoted,
                        caret,
                        has_active_physical_click: recent_click_logical.is_some(),
                        matches_physical_click_anchor: bounds_match_click_logical(
                            bounds,
                            recent_click_logical,
                        ),
                        bounds_logical: Some(bounds),
                        window_size_logical: win_size_logical,
                        ..Default::default()
                    },
                ));
            }
        }
        if hop == effective_hops {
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

unsafe fn inspect_native_win32_focus_hwnd(
    focus_hwnd: HWND,
    has_gti_caret: bool,
    recent_click_logical: Option<(f64, f64)>,
    win_size_logical: (f64, f64),
) -> Option<(
    UiaFocusedInputInfo,
    crate::window_perch::InputCandidateSignals,
)> {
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
            return Some((
                UiaFocusedInputInfo {
                    is_password: true,
                    ..Default::default()
                },
                crate::window_perch::InputCandidateSignals {
                    source_kind: crate::window_perch::CandidateSourceKind::GuiThreadFocusHwnd,
                    has_keyboard_focus: true,
                    is_password: true,
                    ..Default::default()
                },
            ));
        }
    }
    let mut rc = RECT::default();
    if GetWindowRect(focus_hwnd, &mut rc).is_err() {
        return None;
    }
    if rc.right - rc.left < 40 || rc.bottom - rc.top < 14 {
        return None;
    }
    let bounds = phys_rect_to_logical(rc);
    Some((
        UiaFocusedInputInfo {
            is_editable: true,
            bounds_logical: Some(bounds),
            ..Default::default()
        },
        crate::window_perch::InputCandidateSignals {
            source_kind: crate::window_perch::CandidateSourceKind::GuiThreadFocusHwnd,
            has_keyboard_focus: true,
            is_writable_composer: true,
            caret: if has_gti_caret {
                crate::window_perch::CaretSignal::Win32GuiCaret
            } else {
                crate::window_perch::CaretSignal::TextPatternPassive
            },
            has_active_physical_click: recent_click_logical.is_some(),
            matches_physical_click_anchor: bounds_match_click_logical(bounds, recent_click_logical),
            bounds_logical: Some(bounds),
            window_size_logical: win_size_logical,
            ..Default::default()
        },
    ))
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
    let (wl, wt, wr, wb) = phys_rect_to_logical(win_rc);
    let win_size_logical = ((wr - wl).max(200.0), (wb - wt).max(200.0));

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
    let has_gti_caret = has_gti
        && !gti.hwndCaret.0.is_null()
        && (4..=110).contains(&(gti.rcCaret.bottom - gti.rcCaret.top));

    let mut candidates: Vec<(
        UiaFocusedInputInfo,
        crate::window_perch::InputCandidateSignals,
    )> = Vec::with_capacity(4);
    let mut saw_focused_overlay = false;

    // Layer 2A: Batched UIA Focused Element + 1x1 Proxy Promotion + Ancestor Card Snapping
    if let Ok(elem) = automation.GetFocusedElementBuildCache(creq) {
        let pid_matches = elem
            .CachedProcessId()
            .map(|el_pid| expected_pid <= 0 || el_pid == expected_pid)
            .unwrap_or(true);
        if pid_matches {
            let (_, cls_raw, _) = cached_strings(&elem);
            let resolved_elem = if cls_raw.contains("Chrome_RenderWidgetHostHWND")
                || cls_raw.contains("MozillaWindowClass")
                || cls_raw.contains("CefBrowserWindow")
            {
                wakeup_browser_accessibility_on_hwnd(host_hwnd, Some((automation, creq)));
                automation.GetFocusedElementBuildCache(creq).ok()
            } else {
                Some(elem)
            };
            if let Some(foc_el) = resolved_elem {
                if let Some((hit, sig)) = evaluate_candidate_with_ancestors(
                    &foc_el,
                    walker,
                    creq,
                    win_phys_h,
                    win_size_logical,
                    crate::window_perch::CandidateSourceKind::FocusedElement,
                    has_gti_caret,
                    recent_click_logical,
                    include_value,
                    3,
                ) {
                    if hit.focused_in_overlay {
                        saw_focused_overlay = true;
                    }
                    candidates.push((hit, sig));
                }
            }
        }
    }

    // Layer 2B: Inspect GetGUIThreadInfo::hwndFocus via UIA & direct Win32 Edit/RichEdit/Scintilla class
    if has_gti && !gti.hwndFocus.0.is_null() {
        if let Ok(focus_el) = automation.ElementFromHandleBuildCache(gti.hwndFocus, creq) {
            if let Some((hit, sig)) = evaluate_candidate_with_ancestors(
                &focus_el,
                walker,
                creq,
                win_phys_h,
                win_size_logical,
                crate::window_perch::CandidateSourceKind::GuiThreadFocusHwnd,
                has_gti_caret,
                recent_click_logical,
                include_value,
                2,
            ) {
                if hit.focused_in_overlay {
                    saw_focused_overlay = true;
                }
                candidates.push((hit, sig));
            }
        }
        if !include_value {
            if let Some(win32_pair) = inspect_native_win32_focus_hwnd(
                gti.hwndFocus,
                has_gti_caret,
                recent_click_logical,
                win_size_logical,
            ) {
                candidates.push(win32_pair);
            }
        }
    }

    // Layer 3: Z-Order Virtual-Cursor Penetrated Click-Point / Live-Cursor Hit-Test
    // Evaluated even when Layer 2A found a candidate so fresh physical clicks beat stale focus!
    let probe_phys_pt: Option<(POINT, crate::window_perch::CandidateSourceKind)> =
        if let Some((clx, cly)) = recent_click_logical {
            let (cpx, cpy) = logical_to_phys_global(clx, cly);
            Some((
                POINT { x: cpx, y: cpy },
                crate::window_perch::CandidateSourceKind::PhysicalClickPoint,
            ))
        } else if !include_value && !is_agent_coexistence_yielding() {
            let mut cur_pt = POINT::default();
            if GetCursorPos(&mut cur_pt).is_ok()
                && cur_pt.x >= win_rc.left
                && cur_pt.x <= win_rc.right
                && cur_pt.y >= win_rc.top
                && cur_pt.y <= win_rc.bottom
            {
                Some((
                    cur_pt,
                    crate::window_perch::CandidateSourceKind::LiveCursorPoint,
                ))
            } else {
                None
            }
        } else {
            None
        };

    if let Some((pt, pt_source)) = probe_phys_pt {
        let own_pid = std::process::id();
        let exp_u32 = (expected_pid > 0).then_some(expected_pid as u32);
        let (root_opt, deepest_opt, penetrated_overlay) =
            penetrate_hwnd_at_physical_point(pt, own_pid, exp_u32);
        if let Some(check) = root_opt {
            let mut hit_pid: u32 = 0;
            GetWindowThreadProcessId(check, Some(&mut hit_pid));
            if hit_pid != own_pid && (expected_pid <= 0 || hit_pid as i32 == expected_pid) {
                if recent_click_logical.is_some() {
                    wakeup_browser_accessibility_on_hwnd(check, Some((automation, creq)));
                }
                let mut hit_elem_opt =
                    automation
                        .ElementFromPointBuildCache(pt, creq)
                        .ok()
                        .filter(|el| {
                            // If a topmost non-WS_EX_TRANSPARENT virtual cursor overlay intercepted UIA ElementFromPoint,
                            // reject the foreign overlay PID and fall back to deepest_child HWND below!
                            if !penetrated_overlay {
                                return true;
                            }
                            el.CachedProcessId()
                                .map(|epid| epid == hit_pid as i32)
                                .unwrap_or(false)
                        });
                if hit_elem_opt.is_none() {
                    if let Some(deep_hwnd) = deepest_opt {
                        hit_elem_opt = automation.ElementFromHandleBuildCache(deep_hwnd, creq).ok();
                    }
                }
                if let Some(hit_el) = hit_elem_opt {
                    if let Some((hit, sig)) = evaluate_candidate_with_ancestors(
                        &hit_el,
                        walker,
                        creq,
                        win_phys_h,
                        win_size_logical,
                        pt_source,
                        has_gti_caret,
                        recent_click_logical,
                        include_value,
                        4,
                    ) {
                        if recent_click_logical.is_some() {
                            saw_focused_overlay = false;
                            candidates.push((hit, sig));
                        } else if sig.has_keyboard_focus || hit.is_password {
                            candidates.push((hit, sig));
                        }
                    }
                } else if !include_value && recent_click_logical.is_some() {
                    if let Some(deep_hwnd) = deepest_opt {
                        if let Some(mut win32_pair) = inspect_native_win32_focus_hwnd(
                            deep_hwnd,
                            has_gti_caret,
                            recent_click_logical,
                            win_size_logical,
                        ) {
                            win32_pair.1.source_kind =
                                crate::window_perch::CandidateSourceKind::PhysicalClickPoint;
                            win32_pair.1.matches_physical_click_anchor = true;
                            candidates.push(win32_pair);
                        }
                    }
                }
            }
        }
    }

    // Layer 4: Win32 Caret Fallback for custom-drawn editors (Duilib / Qt / WeChat / WPS / legacy Win32)
    if !include_value && has_gti_caret {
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
                let bounds = phys_rect_to_logical(synth_rc);
                let caret_focused = gti.hwndCaret == gti.hwndFocus;
                candidates.push((
                    UiaFocusedInputInfo {
                        is_editable: true,
                        bounds_logical: Some(bounds),
                        ..Default::default()
                    },
                    crate::window_perch::InputCandidateSignals {
                        source_kind: crate::window_perch::CandidateSourceKind::Win32CaretFallback,
                        has_keyboard_focus: caret_focused,
                        is_writable_composer: true,
                        caret: crate::window_perch::CaretSignal::Win32GuiCaret,
                        has_active_physical_click: recent_click_logical.is_some(),
                        matches_physical_click_anchor: bounds_match_click_logical(
                            bounds,
                            recent_click_logical,
                        ),
                        bounds_logical: Some(bounds),
                        window_size_logical: win_size_logical,
                        ..Default::default()
                    },
                ));
            }
        }
    }

    let (winner, veto) = crate::window_perch::select_best_input_candidate(candidates);
    if veto == Some(crate::window_perch::VetoReason::PasswordOrSecure) {
        return UiaFocusedInputInfo {
            is_password: true,
            confidence_score: Some(0),
            ..Default::default()
        };
    }
    if let Some((mut chosen, dec)) = winner {
        chosen.confidence_score = Some(dec.score);
        return chosen;
    }
    if saw_focused_overlay {
        return UiaFocusedInputInfo {
            focused_in_overlay: true,
            confidence_score: Some(0),
            ..Default::default()
        };
    }
    UiaFocusedInputInfo::default()
}

unsafe fn extract_element_runtime_id(elem: &IUIAutomationElement) -> Option<Vec<i32>> {
    let psa = elem.GetRuntimeId().ok()?;
    if psa.is_null() {
        return None;
    }
    let mut out = None;
    let sa = &*psa;
    if sa.cDims == 1 && sa.cbElements == 4 && !sa.pvData.is_null() {
        let len = sa.rgsabound[0].cElements as usize;
        if (1..=16).contains(&len) {
            let slice = std::slice::from_raw_parts(sa.pvData as *const i32, len);
            out = Some(slice.to_vec());
        }
    }
    let _ = SafeArrayDestroy(psa);
    out
}

fn logical_rect_to_pt_tuple(bounds: (f64, f64, f64, f64)) -> (i32, i32, i32, i32) {
    (
        bounds.0.round() as i32,
        bounds.1.round() as i32,
        bounds.2.round() as i32,
        bounds.3.round() as i32,
    )
}

/// 向上回溯最多 4 层，将内部段落节点（如 ProseMirror `<p>`）收敛到稳定的外层可编辑输入框容器，
/// 避免输入框内换行或粘贴重排导致 `RuntimeId` 漂移。
unsafe fn resolve_composer_anchor_element(
    start: &IUIAutomationElement,
    walker: Option<&IUIAutomationTreeWalker>,
    creq: &IUIAutomationCacheRequest,
) -> IUIAutomationElement {
    let mut best = start.clone();
    let Some(w) = walker else {
        return best;
    };
    let mut cur = start.clone();
    for _ in 0..4 {
        let Ok(parent) = w.GetParentElementBuildCache(&cur, creq) else {
            break;
        };
        let ctrl = parent.CachedControlType().unwrap_or_default();
        if ctrl == UIA_PaneControlTypeId || ctrl == UIA_DocumentControlTypeId {
            let (p_role, p_cls, _) = cached_strings(&parent);
            if matches!(
                p_role.to_ascii_lowercase().as_str(),
                "document" | "main" | "region" | "article"
            ) || p_cls.contains("Chrome_RenderWidgetHostHWND")
            {
                break;
            }
        }
        let (p_editable, p_pwd) = is_editable_cached_element(&parent, Some(w), creq);
        if p_editable && !p_pwd {
            best = parent.clone();
            cur = parent;
        } else {
            break;
        }
    }
    best
}

/// 读取控件**实时非缓存**文本值：
/// 只要控件暴露了 `ValuePattern` 或 `TextPattern`，即使当前内容被清空（`""`），
/// 也返回 `Some(String::new())` 而非 `None`，从而精确捕获「流式期间用户已按回车发送」。
unsafe fn extract_live_text_value(elem: &IUIAutomationElement) -> Option<String> {
    if let Ok(vp) = elem.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
        if let Ok(bstr) = vp.CurrentValue() {
            return Some(bstr.to_string());
        }
    }
    if let Ok(tp) = elem.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
        if let Ok(range) = tp.DocumentRange() {
            if let Ok(bstr) = range.GetText(65_536) {
                return Some(bstr.to_string());
            }
        }
    }
    None
}

unsafe fn current_foreground_focus_snapshot() -> Option<(i32, u32, Option<isize>, String)> {
    let fg = GetForegroundWindow();
    if fg.0.is_null() || !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
        return None;
    }
    let mut pid_u32: u32 = 0;
    let tid = GetWindowThreadProcessId(fg, Some(&mut pid_u32));
    let pid = pid_u32 as i32;
    if pid <= 0 {
        return None;
    }
    let window_id = (fg.0 as usize as u32).max(1);
    let mut gti = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    let focus_hwnd =
        if tid != 0 && GetGUIThreadInfo(tid, &mut gti).is_ok() && !gti.hwndFocus.0.is_null() {
            Some(gti.hwndFocus.0 as isize)
        } else {
            Some(fg.0 as isize)
        };
    let proc_stem = process_display_name(pid_u32);
    Some((pid, window_id, focus_hwnd, proc_stem))
}

unsafe fn capture_focused_element_anchor(
    automation: &IUIAutomation,
    creq: &IUIAutomationCacheRequest,
    walker: Option<&IUIAutomationTreeWalker>,
    expected_pid: i32,
    expected_window_id: Option<u32>,
) -> WindowsInputAnchor {
    let snap = current_foreground_focus_snapshot();
    let focus_hwnd = snap
        .as_ref()
        .filter(|(p, _, _, _)| *p == expected_pid)
        .and_then(|(_, _, fh, _)| *fh);
    let mut anchor = WindowsInputAnchor {
        pid: expected_pid,
        window_id: expected_window_id.or_else(|| snap.map(|(_, wid, _, _)| wid)),
        focus_hwnd,
        ..Default::default()
    };
    if let Ok(focused_elem) = automation.GetFocusedElementBuildCache(creq) {
        let pid_ok = focused_elem
            .CachedProcessId()
            .map(|p| expected_pid <= 0 || p == expected_pid)
            .unwrap_or(true);
        if pid_ok {
            let (editable, pwd) = is_editable_cached_element(&focused_elem, walker, creq);
            if editable && !pwd {
                let container = resolve_composer_anchor_element(&focused_elem, walker, creq);
                anchor.uia_runtime_id = extract_element_runtime_id(&container);
                anchor.composer_bounds_pt = container
                    .CachedBoundingRectangle()
                    .ok()
                    .map(phys_rect_to_logical)
                    .map(logical_rect_to_pt_tuple);
            }
        }
    }
    anchor
}

/// 在 `sena-win-uia` 工作线程内执行的原子预检与 `SetValue` 快路径尝试。
unsafe fn verify_and_try_uia_writeback(
    automation: &IUIAutomation,
    creq: &IUIAutomationCacheRequest,
    walker: Option<&IUIAutomationTreeWalker>,
    anchor: &WindowsInputAnchor,
    expected_current_text: Option<&str>,
    new_text: &str,
    allow_remount_bounds_fallback: bool,
) -> UiaPrecheckDecision {
    let Some((fg_pid, fg_wid, live_focus_hwnd, proc_stem)) = current_foreground_focus_snapshot()
    else {
        return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::FocusDrifted);
    };
    if crate::window_perch::is_terminal_host_app_name(&proc_stem) {
        return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::UnsafeTargetVetoed);
    }

    let Ok(focused_elem) = automation.GetFocusedElementBuildCache(creq) else {
        if !anchor.captured_via_uia
            && anchor_matches_live_target(
                anchor,
                fg_pid,
                Some(fg_wid),
                None,
                live_focus_hwnd,
                None,
                false,
            )
            && read_keydown_counter().0 == anchor.keydown_seq_at_capture
        {
            return UiaPrecheckDecision::ProceedSimulatedPaste;
        }
        return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::FocusDrifted);
    };

    if let Ok(el_pid) = focused_elem.CachedProcessId() {
        if anchor.pid > 0 && el_pid != anchor.pid {
            return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::FocusDrifted);
        }
    }
    if is_cached_overlay_element(&focused_elem) {
        return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::FocusDrifted);
    }

    let (is_editable, is_password) = is_editable_cached_element(&focused_elem, walker, creq);
    if is_password {
        return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::UnsafeTargetVetoed);
    }
    if !is_editable {
        return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::FocusDrifted);
    }

    let anchor_elem = resolve_composer_anchor_element(&focused_elem, walker, creq);
    let live_rid = extract_element_runtime_id(&anchor_elem);
    let live_bounds_pt = anchor_elem
        .CachedBoundingRectangle()
        .ok()
        .map(phys_rect_to_logical)
        .map(logical_rect_to_pt_tuple);

    if !anchor_matches_live_target(
        anchor,
        fg_pid,
        Some(fg_wid),
        live_rid.as_deref(),
        live_focus_hwnd,
        live_bounds_pt,
        allow_remount_bounds_fallback,
    ) {
        return UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::FocusDrifted);
    }

    if let Some(expected_draft) = expected_current_text {
        let live_text_opt = extract_live_text_value(&focused_elem)
            .or_else(|| extract_live_text_value(&anchor_elem));
        match live_text_opt {
            Some(ref live_draft) => {
                if !drafts_semantically_equal(live_draft, expected_draft) {
                    return UiaPrecheckDecision::AbortToClipboard(
                        WritebackFallbackReason::DraftModified,
                    );
                }
            }
            None => {
                if anchor.captured_via_uia
                    || read_keydown_counter().0 != anchor.keydown_seq_at_capture
                {
                    return UiaPrecheckDecision::AbortToClipboard(
                        WritebackFallbackReason::DraftModified,
                    );
                }
            }
        }
    }

    let (_, elem_cls, _) = cached_strings(&focused_elem);
    let vp_opt = focused_elem
        .GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        .ok()
        .filter(|vp| is_value_pattern_writable(vp));

    match resolve_writeback_strategy(&proc_stem, &elem_cls, vp_opt.is_some()) {
        WritebackStrategy::SimulatedPaste => UiaPrecheckDecision::ProceedSimulatedPaste,
        WritebackStrategy::UiaSetValueWithVerify => {
            if let Some(vp) = vp_opt {
                let bstr = BSTR::from(new_text);
                if vp.SetValue(&bstr).is_ok() {
                    if let Some(after_text) = extract_live_text_value(&focused_elem) {
                        if drafts_semantically_equal(&after_text, new_text) {
                            return UiaPrecheckDecision::CompletedViaUiaSetValue;
                        }
                    }
                }
            }
            UiaPrecheckDecision::ProceedSimulatedPaste
        }
    }
}

unsafe fn write_focused_element_value(
    automation: &IUIAutomation,
    creq: &IUIAutomationCacheRequest,
    walker: Option<&IUIAutomationTreeWalker>,
    expected_pid: i32,
    new_text: &str,
) -> bool {
    let proc_stem = if expected_pid > 0 {
        process_display_name(expected_pid as u32)
    } else {
        String::new()
    };
    let Ok(elem) = automation.GetFocusedElementBuildCache(creq) else {
        return false;
    };
    if let Ok(el_pid) = elem.CachedProcessId() {
        if expected_pid > 0 && el_pid != expected_pid {
            return false;
        }
    }
    let (is_editable, is_password) = is_editable_cached_element(&elem, walker, creq);
    if !is_editable || is_password {
        return false;
    }
    let (_, elem_cls, _) = cached_strings(&elem);
    if requires_paste_writeback(&proc_stem, &elem_cls) {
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

pub fn capture_uia_input_anchor(
    expected_pid: i32,
    expected_window_id: Option<u32>,
    timeout_ms: u64,
) -> WindowsInputAnchor {
    let fallback = WindowsInputAnchor {
        pid: expected_pid,
        window_id: expected_window_id,
        ..Default::default()
    };
    let (tx, rx) = mpsc::sync_channel(1);
    if uia_worker_sender()
        .try_send(UiaRequest::CaptureInputAnchor {
            expected_pid,
            expected_window_id,
            reply: tx,
        })
        .is_err()
    {
        return fallback;
    }
    rx.recv_timeout(Duration::from_millis(timeout_ms))
        .unwrap_or(fallback)
}

#[allow(dead_code)]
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

// ---------------------------------------------------------------------------
// Ctrl+A / Ctrl+C capture fallback with lossless clipboard restore
// ---------------------------------------------------------------------------

/// Format IDs whose clipboard handle is NOT an HGLOBAL (GDI objects, owner-display,
/// private handle ranges). They cannot be byte-copied, so they are skipped in snapshots;
/// Windows re-synthesizes CF_BITMAP from the captured CF_DIB.
fn is_hglobal_clipboard_format(fmt: u32) -> bool {
    !matches!(
        fmt,
        2 | 3 | 9 | 14 | 0x80 | 0x82 | 0x83 | 0x8E | 0x200..=0x3FF
    )
}

const MAX_CLIPBOARD_SNAPSHOT_BYTES: usize = 64 * 1024 * 1024;

pub struct ClipboardSnapshot {
    formats: Vec<(u32, Vec<u8>)>,
}

fn open_clipboard_with_retry() -> bool {
    use windows::Win32::System::DataExchange::OpenClipboard;
    for _ in 0..12 {
        if unsafe { OpenClipboard(None) }.is_ok() {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
    }
    false
}

/// Byte-copies every HGLOBAL-backed clipboard format. `None` means the clipboard could not be
/// opened or was too large to back up — callers must then NOT touch the clipboard at all.
pub fn snapshot_clipboard() -> Option<ClipboardSnapshot> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EnumClipboardFormats, GetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    unsafe {
        if !open_clipboard_with_retry() {
            return None;
        }
        let mut formats = Vec::new();
        let mut total = 0usize;
        let mut ok = true;
        let mut fmt = EnumClipboardFormats(0);
        while fmt != 0 {
            if is_hglobal_clipboard_format(fmt) {
                if let Ok(handle) = GetClipboardData(fmt) {
                    let hg = HGLOBAL(handle.0);
                    let size = GlobalSize(hg);
                    let ptr = GlobalLock(hg) as *const u8;
                    if !ptr.is_null() {
                        total = total.saturating_add(size);
                        if total > MAX_CLIPBOARD_SNAPSHOT_BYTES {
                            let _ = GlobalUnlock(hg);
                            ok = false;
                            break;
                        }
                        formats.push((fmt, std::slice::from_raw_parts(ptr, size).to_vec()));
                        let _ = GlobalUnlock(hg);
                    }
                }
            }
            fmt = EnumClipboardFormats(fmt);
        }
        let _ = CloseClipboard();
        ok.then_some(ClipboardSnapshot { formats })
    }
}

/// Restores a snapshot only if nobody changed the clipboard since `expected_seq`.
pub fn restore_clipboard_if_unchanged(snapshot: &ClipboardSnapshot, expected_seq: u32) -> bool {
    use windows::Win32::Foundation::{GlobalFree, HANDLE};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    unsafe {
        if GetClipboardSequenceNumber() != expected_seq || !open_clipboard_with_retry() {
            return false;
        }
        if GetClipboardSequenceNumber() != expected_seq || EmptyClipboard().is_err() {
            let _ = CloseClipboard();
            return false;
        }
        let mut all_ok = true;
        for (fmt, bytes) in &snapshot.formats {
            let Ok(hg) = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1)) else {
                all_ok = false;
                continue;
            };
            let dst = GlobalLock(hg) as *mut u8;
            if dst.is_null() {
                let _ = GlobalFree(Some(hg));
                all_ok = false;
                continue;
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), dst, bytes.len());
            let _ = GlobalUnlock(hg);
            if SetClipboardData(*fmt, Some(HANDLE(hg.0))).is_err() {
                // Ownership only transfers on success.
                let _ = GlobalFree(Some(hg));
                all_ok = false;
            }
        }
        let _ = CloseClipboard();
        all_ok
    }
}

fn read_clipboard_unicode_text() -> Option<String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        if !open_clipboard_with_retry() {
            return None;
        }
        let mut out = None;
        if let Ok(handle) = GetClipboardData(CF_UNICODETEXT) {
            let hg = HGLOBAL(handle.0);
            let units = GlobalSize(hg) / 2;
            let ptr = GlobalLock(hg) as *const u16;
            if !ptr.is_null() {
                let wide = std::slice::from_raw_parts(ptr, units);
                let end = wide.iter().position(|&c| c == 0).unwrap_or(units);
                out = Some(String::from_utf16_lossy(&wide[..end]));
                let _ = GlobalUnlock(hg);
            }
        }
        let _ = CloseClipboard();
        out
    }
}

fn any_modifier_physically_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
    };
    unsafe {
        [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN]
            .iter()
            .any(|vk| (GetAsyncKeyState(i32::from(vk.0)) as u16 & 0x8000) != 0)
    }
}

/// 写入 UTF-16LE 文本至系统剪贴板；当 `exclude_from_history == true` 时同步附加 Windows 10/11
/// 剪贴板历史（`Win+V`）与云同步排除标记，避免临时粘贴缓冲区污染用户剪贴板历史。
fn write_clipboard_unicode_text(text: &str, exclude_from_history: bool) -> Option<u32> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, RegisterClipboardFormatW,
        SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    const CF_UNICODETEXT: u32 = 13;

    unsafe {
        if !open_clipboard_with_retry() {
            return None;
        }
        if EmptyClipboard().is_err() {
            let _ = CloseClipboard();
            return None;
        }

        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let byte_len = wide.len() * std::mem::size_of::<u16>();
        let Ok(hg) = GlobalAlloc(GMEM_MOVEABLE, byte_len.max(2)) else {
            let _ = CloseClipboard();
            return None;
        };
        let dst = GlobalLock(hg) as *mut u16;
        if dst.is_null() {
            let _ = GlobalFree(Some(hg));
            let _ = CloseClipboard();
            return None;
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
        let _ = GlobalUnlock(hg);

        if SetClipboardData(CF_UNICODETEXT, Some(HANDLE(hg.0))).is_err() {
            let _ = GlobalFree(Some(hg));
            let _ = CloseClipboard();
            return None;
        }

        if exclude_from_history {
            let set_dword_flag = |fmt_name: windows::core::PCWSTR, val: u32| {
                let fmt = RegisterClipboardFormatW(fmt_name);
                if fmt != 0 {
                    if let Ok(flag_hg) = GlobalAlloc(GMEM_MOVEABLE, std::mem::size_of::<u32>()) {
                        let p = GlobalLock(flag_hg) as *mut u32;
                        if !p.is_null() {
                            *p = val;
                            let _ = GlobalUnlock(flag_hg);
                            if SetClipboardData(fmt, Some(HANDLE(flag_hg.0))).is_err() {
                                let _ = GlobalFree(Some(flag_hg));
                            }
                        } else {
                            let _ = GlobalFree(Some(flag_hg));
                        }
                    }
                }
            };
            set_dword_flag(w!("ExcludeClipboardContentFromMonitorProcessing"), 0);
            set_dword_flag(w!("CanIncludeInClipboardHistory"), 0);
            set_dword_flag(w!("CanUploadToCloudClipboard"), 0);
        }

        let _ = CloseClipboard();
        Some(GetClipboardSequenceNumber())
    }
}

fn send_ctrl_chord(key: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        VIRTUAL_KEY, VK_CONTROL,
    };
    suppress_own_synthetic_raw_input(Duration::from_millis(260));
    let ev = |vk: VIRTUAL_KEY, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: if up {
                    KEYEVENTF_KEYUP
                } else {
                    KEYBD_EVENT_FLAGS(0)
                },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let inputs = [
        ev(VK_CONTROL, false),
        ev(key, false),
        ev(key, true),
        ev(VK_CONTROL, true),
    ];
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) == inputs.len() as u32 }
}

/// 统一 Windows 写回执行器（正向 `Alt+E` 优化与 8 秒撤销写回唯一共用入口）。
pub fn write_back_focused_input_verified(
    req: &VerifiedWritebackRequest<'_>,
) -> VerifiedWritebackOutcome {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_A, VK_V};

    let fallback_copy = |reason: WritebackFallbackReason| -> VerifiedWritebackOutcome {
        if write_clipboard_unicode_text(req.replacement_text, false).is_some() {
            VerifiedWritebackOutcome::FallbackClipboardOnly(reason)
        } else {
            VerifiedWritebackOutcome::ClipboardWriteFailed
        }
    };

    let (tx, rx) = mpsc::sync_channel(1);
    let precheck = if uia_worker_sender()
        .try_send(UiaRequest::VerifyAndTryWriteback {
            anchor: req.anchor.clone(),
            expected_current_text: req.expected_current_text.map(str::to_owned),
            new_text: req.replacement_text.to_owned(),
            allow_remount_bounds_fallback: req.allow_remount_bounds_fallback,
            reply: tx,
        })
        .is_ok()
    {
        rx.recv_timeout(Duration::from_millis(req.uia_timeout_ms))
            .unwrap_or(UiaPrecheckDecision::AbortToClipboard(
                WritebackFallbackReason::FocusDrifted,
            ))
    } else {
        UiaPrecheckDecision::AbortToClipboard(WritebackFallbackReason::FocusDrifted)
    };

    match precheck {
        UiaPrecheckDecision::CompletedViaUiaSetValue => {
            return VerifiedWritebackOutcome::WrittenInPlace(WritebackMethod::UiaValuePattern);
        }
        UiaPrecheckDecision::AbortToClipboard(reason) => {
            return fallback_copy(reason);
        }
        UiaPrecheckDecision::ProceedSimulatedPaste => {}
    }

    // 1) 等待物理修饰键（尤其是触发热键中的 Alt / Ctrl）彻底松开，防止合成为 Ctrl+Alt+A / Ctrl+Alt+V
    let mut modifiers_clear = false;
    for _ in 0..24 {
        if !any_modifier_physically_down() {
            modifiers_clear = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    if !modifiers_clear {
        return fallback_copy(WritebackFallbackReason::ModifierStillHeld);
    }

    // 2) 备份原有多格式剪贴板快照，并写入带历史隔离标记的临时粘贴文本
    let Some(pre_paste_backup) = snapshot_clipboard() else {
        return fallback_copy(WritebackFallbackReason::SimulatedInputBlocked);
    };
    let Some(written_seq) = write_clipboard_unicode_text(req.replacement_text, true) else {
        return VerifiedWritebackOutcome::ClipboardWriteFailed;
    };

    // 3) 发键前最后一微秒同步复核前台进程与窗口未发生切窗漂移
    let still_anchored = || -> bool {
        unsafe { current_foreground_focus_snapshot() }.is_some_and(|(pid, wid, _, _)| {
            pid == req.anchor.pid && req.anchor.window_id.is_none_or(|exp| exp == wid)
        })
    };
    if !still_anchored() || any_modifier_physically_down() {
        let _ = restore_clipboard_if_unchanged(&pre_paste_backup, written_seq);
        return fallback_copy(WritebackFallbackReason::FocusDrifted);
    }

    // 4) 执行 Ctrl+A -> 28ms -> 复核焦点 -> Ctrl+V（任一步被 UIPI 拦截则保留明文在剪贴板供手动粘贴）
    if !send_ctrl_chord(VK_A) {
        let _ = write_clipboard_unicode_text(req.replacement_text, false);
        return VerifiedWritebackOutcome::FallbackClipboardOnly(
            WritebackFallbackReason::SimulatedInputBlocked,
        );
    }
    std::thread::sleep(Duration::from_millis(28));
    if !still_anchored() {
        let _ = restore_clipboard_if_unchanged(&pre_paste_backup, written_seq);
        return fallback_copy(WritebackFallbackReason::FocusDrifted);
    }
    if !send_ctrl_chord(VK_V) {
        let _ = write_clipboard_unicode_text(req.replacement_text, false);
        return VerifiedWritebackOutcome::FallbackClipboardOnly(
            WritebackFallbackReason::SimulatedInputBlocked,
        );
    }

    // 5) 450ms 异步无损还原用户原剪贴板（留足 Chromium/CEF Browser -> Renderer Mojo IPC 粘贴读取时间）
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(450));
        let _ = restore_clipboard_if_unchanged(&pre_paste_backup, written_seq);
    });

    VerifiedWritebackOutcome::WrittenInPlace(WritebackMethod::SimulatedPaste)
}

/// Why the Ctrl+A / Ctrl+C capture was not attempted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CopyCaptureError {
    /// The user is still holding Alt/Ctrl/Shift/Win from the hotkey: sending Ctrl+A now
    /// would become e.g. Ctrl+Alt+A in the target app.
    ModifierHeld,
    /// The clipboard could not be backed up, so it is left untouched.
    ClipboardBusy,
}

/// Mirrors the macOS channel-B fallback: select-all + copy in the focused field, read the text,
/// then restore the user's previous clipboard. The stale clipboard content is never used.
pub fn capture_focused_text_via_copy() -> Result<Option<String>, CopyCaptureError> {
    use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_A, VK_C};

    let mut released = false;
    for _ in 0..60 {
        if !any_modifier_physically_down() {
            released = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    if !released {
        return Err(CopyCaptureError::ModifierHeld);
    }

    let backup = snapshot_clipboard().ok_or(CopyCaptureError::ClipboardBusy)?;
    let before = unsafe { GetClipboardSequenceNumber() };
    if !send_ctrl_chord(VK_A) {
        return Ok(None);
    }
    std::thread::sleep(std::time::Duration::from_millis(32));
    if !send_ctrl_chord(VK_C) {
        return Ok(None);
    }

    let mut captured = None;
    for _ in 0..25 {
        std::thread::sleep(std::time::Duration::from_millis(16));
        if unsafe { GetClipboardSequenceNumber() } != before {
            // Give the source app a moment to finish writing all formats.
            std::thread::sleep(std::time::Duration::from_millis(20));
            captured = read_clipboard_unicode_text();
            break;
        }
    }
    let after_copy = unsafe { GetClipboardSequenceNumber() };
    if after_copy != before {
        let _ = restore_clipboard_if_unchanged(&backup, after_copy);
    }
    Ok(captured.filter(|s| !s.trim().is_empty()))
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
            logical_x: -1920.0,
            logical_y: -1080.0,
        };
        let (lx, ly) = neg_hidpi.phys_to_logical(-1440, -810);
        assert!(neg_hidpi.contains_logical(lx, ly));
        assert_eq!(neg_hidpi.logical_to_phys(lx, ly), (-1440, -810));
    }

    fn raw_metrics(x: i32, y: i32, w: i32, h: i32, scale: f64) -> WinMonitorMetrics {
        WinMonitorMetrics {
            mon_x: x,
            mon_y: y,
            mon_w: w,
            mon_h: h,
            work_x: x,
            work_y: y,
            work_w: w,
            work_h: h - 48,
            scale,
            logical_x: x as f64 / scale,
            logical_y: y as f64 / scale,
        }
    }

    /// 主屏 2560x1440@100% + 右侧副屏 3840x2160@150%。
    fn primary_and_right_150() -> Vec<WinMonitorMetrics> {
        layout_win_metrics(vec![
            raw_metrics(0, 0, 2560, 1440, 1.0),
            raw_metrics(2560, 0, 3840, 2160, 1.5),
        ])
    }

    /// 物理 → 逻辑 → 物理：逐像素还原，且两次查表命中同一块屏。
    fn assert_phys_roundtrip_stays_on_monitor(layout: &[WinMonitorMetrics], px: i32, py: i32) {
        let src = metrics_in_layout_at_phys(layout, px, py).unwrap();
        let (lx, ly) = src.phys_to_logical(px, py);
        let dst = metrics_in_layout_at_logical(layout, lx, ly).unwrap();
        assert_eq!(
            (dst.mon_x, dst.mon_y),
            (src.mon_x, src.mon_y),
            "physical ({px},{py}) -> logical ({lx},{ly}) resolved to another monitor"
        );
        assert_eq!(dst.logical_to_phys(lx, ly), (px, py));
    }

    #[test]
    fn mixed_dpi_layout_keeps_right_secondary_points_on_secondary() {
        let layout = primary_and_right_150();
        let (primary, secondary) = (layout[0], layout[1]);
        // 旧方案副屏逻辑原点 = 2560/1.5 = 1706.7，与主屏 [1706.7, 2560) 重叠；新布局紧贴主屏右缘。
        assert!((secondary.logical_origin().0 - 2560.0).abs() < 1e-9);
        assert!(secondary.logical_origin().1.abs() < 1e-9);

        for (px, py) in [(2560, 0), (2600, 300), (2600, 1800), (3500, 1900), (6399, 2159)] {
            assert_phys_roundtrip_stays_on_monitor(&layout, px, py);
        }
        for (px, py) in [(0, 0), (1800, 700), (2559, 1439)] {
            assert_phys_roundtrip_stays_on_monitor(&layout, px, py);
        }

        // 旧方案的失败案例：副屏物理 (2600,300) 旧逻辑为 (1733.3,200)，落在主屏逻辑矩形内而被还原到主屏。
        let (lx, ly) = secondary.phys_to_logical(2600, 300);
        assert!(secondary.contains_logical(lx, ly));
        assert!(!primary.contains_logical(lx, ly));
    }

    #[test]
    fn mixed_dpi_layout_handles_left_secondary_with_negative_origin() {
        let layout = layout_win_metrics(vec![
            raw_metrics(-3840, -720, 3840, 2160, 1.5),
            raw_metrics(0, 0, 2560, 1440, 1.0),
        ]);
        let (sx, sy) = layout[0].logical_origin();
        // 副屏右缘与主屏左缘 (x=0) 首尾相接；共享边从物理 y=0 起连续，所以逻辑原点 y = -720/1.5。
        assert!((sx + 2560.0).abs() < 1e-9);
        assert!((sy + 480.0).abs() < 1e-9);
        assert_eq!(layout[1].logical_origin(), (0.0, 0.0));

        for (px, py) in [(-3840, -720), (-1, 0), (-1, 1439), (-2000, 1000), (-100, -700), (0, 0), (2559, 1439)] {
            assert_phys_roundtrip_stays_on_monitor(&layout, px, py);
        }
        // 工作区顶边与光标走同一份布局。
        let (_, work_top) = layout[0].phys_to_logical(layout[0].work_x, layout[0].work_y);
        assert!((work_top - sy).abs() < 1e-9);
    }

    #[test]
    fn mixed_dpi_uia_rect_and_click_anchor_share_one_logical_space() {
        let layout = primary_and_right_150();
        // UIA 输入框位于副屏靠左（旧方案下它的逻辑矩形会和主屏右侧重叠）。
        let rc = RECT {
            left: 2600,
            top: 1800,
            right: 3500,
            bottom: 1900,
        };
        let bounds = phys_rect_to_logical_in(&layout, rc);
        assert!((bounds.2 - bounds.0 - 600.0).abs() < 1e-9);
        let center = ((bounds.0 + bounds.2) / 2.0, bounds.1);
        let host = metrics_in_layout_at_logical(&layout, center.0, center.1).unwrap();
        assert_eq!(host.mon_x, 2560);

        // 在输入框里真实点击：光标与矩形同一换算，命中。
        let click_on_box = layout[1].phys_to_logical(2700, 1850);
        assert!(bounds_match_click_logical(bounds, Some(click_on_box)));
        // 在主屏 (1750,1230) 点击：旧方案下逻辑坐标恰好落进上面那个输入框的旧逻辑矩形，误判命中；现在不会。
        let click_on_primary = layout[0].phys_to_logical(1750, 1230);
        assert!(!bounds_match_click_logical(bounds, Some(click_on_primary)));
        // 点击探测点再还原成物理坐标，仍是原像素。
        let host = metrics_in_layout_at_logical(&layout, click_on_box.0, click_on_box.1).unwrap();
        assert_eq!(host.logical_to_phys(click_on_box.0, click_on_box.1), (2700, 1850));
    }

    #[test]
    fn win32_click_anchor_and_agent_yield_atomic_bridge_stay_consistent() {
        assert!(bounds_match_click_logical(
            (200.0, 760.0, 860.0, 880.0),
            Some((210.0, 800.0))
        ));
        assert!(!bounds_match_click_logical(
            (200.0, 760.0, 860.0, 880.0),
            Some((400.0, 300.0))
        ));
        set_agent_coexistence_yielding(true);
        assert!(is_agent_coexistence_yielding());
        set_agent_coexistence_yielding(false);
        assert!(!is_agent_coexistence_yielding());
    }

    #[test]
    fn clipboard_snapshot_skips_gdi_and_private_handle_formats() {
        // CF_TEXT, CF_DIB, CF_UNICODETEXT, CF_HDROP and registered formats (HTML Format etc.) are HGLOBAL
        for fmt in [1u32, 8, 13, 15, 17, 0xC0FF] {
            assert!(is_hglobal_clipboard_format(fmt));
        }
        // CF_BITMAP, CF_METAFILEPICT, CF_PALETTE, CF_ENHMETAFILE, owner-display, private & GDI ranges are not
        for fmt in [
            2u32, 3, 9, 14, 0x80, 0x82, 0x83, 0x8E, 0x200, 0x2FF, 0x300, 0x3FF,
        ] {
            assert!(!is_hglobal_clipboard_format(fmt));
        }
    }

    #[test]
    fn keyboard_vkey_filter_strictly_excludes_mouse_buttons_modifiers_and_dummy_codes() {
        // Mouse virtual keys (VK_LBUTTON..=VK_XBUTTON2) and dummy 0x00/0xFF must NEVER count as keyboard keys
        for mouse_or_dummy in [0x00usize, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0xFF] {
            assert!(!is_qualifying_keyboard_vkey(mouse_or_dummy));
        }
        // Pure modifiers (Shift/Ctrl/Alt/CapsLock/Win) must NEVER count as typing strikes
        for modifier in [
            0x10usize, 0x11, 0x12, 0x14, 0x5B, 0x5C, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5,
        ] {
            assert!(!is_qualifying_keyboard_vkey(modifier));
        }
        // Standard typing keys (Backspace=0x08, Enter=0x0D, Space=0x20, 'A'=0x41, VK_PROCESSKEY=0xE5) MUST count
        for valid_key in [0x08usize, 0x0D, 0x20, 0x41, 0x5A, 0xE5] {
            assert!(is_qualifying_keyboard_vkey(valid_key));
        }
    }

    #[test]
    fn writeback_router_and_own_synthetic_suppression_guard_behave_deterministically() {
        assert_eq!(
            resolve_writeback_strategy("WorkBuddy", "Chrome_WidgetWin_1", true),
            WritebackStrategy::SimulatedPaste
        );
        assert_eq!(
            resolve_writeback_strategy("chrome", "textarea", true),
            WritebackStrategy::UiaSetValueWithVerify
        );

        SELF_SYNTHETIC_SUPPRESS_UNTIL_TICK.store(1_000, Ordering::Release);
        assert!(is_own_synthetic_raw_input_suppressed(900));
        assert!(is_own_synthetic_raw_input_suppressed(1_000));
        assert!(!is_own_synthetic_raw_input_suppressed(1_001));
        SELF_SYNTHETIC_SUPPRESS_UNTIL_TICK.store(0, Ordering::Release);
    }
}
