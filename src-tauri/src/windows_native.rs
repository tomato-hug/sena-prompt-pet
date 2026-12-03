//! Windows-native desktop companion adapter:
//! - DWM frameless transparent window styling (no 1px border / rounded-corner halo)
//! - Non-activating tool window (`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`) & focus restoration
//! - Per-Monitor DPI v2 coordinate conversion & taskbar-aware `rcWork` bounds
//! - Fullscreen game / presentation auto-avoidance (`SHQueryUserNotificationState`)
//! - De-identified idle/activity counters (`GetLastInputInfo` + `GetClipboardSequenceNumber`)
//! - UI Automation (`IUIAutomation`) focused editable composer bounds & `ValuePattern` read/write

use std::path::Path;
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use windows::core::BSTR;
use windows::Win32::Foundation::{CloseHandle, HWND, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMNCRP_DISABLED, DWMWA_NCRENDERING_POLICY,
    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationValuePattern,
    UIA_ComboBoxControlTypeId, UIA_CustomControlTypeId, UIA_DocumentControlTypeId,
    UIA_EditControlTypeId, UIA_GroupControlTypeId, UIA_PaneControlTypeId, UIA_ValuePatternId,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, GetLastInputInfo, LASTINPUTINFO, VK_LBUTTON, VK_MENU, VK_RBUTTON,
};
use windows::Win32::UI::Shell::{
    SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetCursorPos, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, SetWindowLongPtrW,
    WindowFromPoint, GA_ROOT, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW,
};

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

pub fn monitor_metrics_at_phys(px: i32, py: i32) -> WinMonitorMetrics {
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: px, y: py }, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let got_info = GetMonitorInfoW(hmon, &mut mi).as_bool();
        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        let _ = GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
        let scale = ((dpi_x.max(96)) as f64 / 96.0).clamp(1.0, 4.0);

        if got_info {
            WinMonitorMetrics {
                mon_x: mi.rcMonitor.left,
                mon_y: mi.rcMonitor.top,
                mon_w: (mi.rcMonitor.right - mi.rcMonitor.left).max(1),
                mon_h: (mi.rcMonitor.bottom - mi.rcMonitor.top).max(1),
                work_x: mi.rcWork.left,
                work_y: mi.rcWork.top,
                work_w: (mi.rcWork.right - mi.rcWork.left).max(1),
                work_h: (mi.rcWork.bottom - mi.rcWork.top).max(1),
                scale,
            }
        } else {
            WinMonitorMetrics {
                mon_x: 0,
                mon_y: 0,
                mon_w: 1920,
                mon_h: 1080,
                work_x: 0,
                work_y: 0,
                work_w: 1920,
                work_h: 1032,
                scale,
            }
        }
    }
}

/// Remove Windows 11 DWM rounded-corner border halo on transparent frameless windows,
/// and apply `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` for the non-focusable pet window.
pub fn configure_frameless_transparent_window(raw_hwnd: isize, non_activating_pet: bool) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);
    unsafe {
        let corner_pref = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&corner_pref as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&corner_pref) as u32,
        );
        let nc_policy = DWMNCRP_DISABLED;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_NCRENDERING_POLICY,
            (&nc_policy as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&nc_policy) as u32,
        );

        let cur_ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as usize;
        let mut next_ex = (cur_ex & !(WS_EX_APPWINDOW.0 as usize)) | (WS_EX_TOOLWINDOW.0 as usize);
        if non_activating_pet {
            next_ex |= (WS_EX_LAYERED.0 as usize) | (WS_EX_NOACTIVATE.0 as usize);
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
        let mut cur_pt = POINT::default();
        let metrics = if GetCursorPos(&mut cur_pt).is_ok() {
            monitor_metrics_at_phys(cur_pt.x, cur_pt.y)
        } else {
            monitor_metrics_at_phys(0, 0)
        };
        let (px, py) = metrics.logical_to_phys(lx, ly);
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
// De-identified Activity Counters (Zero Keycode Access via LASTINPUTINFO)
// ---------------------------------------------------------------------------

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
            let dt_ms = lii.dwTime.wrapping_sub(g.last_dw_time);
            g.last_dw_time = lii.dwTime;
            if !cursor_moved && !button_changed {
                // Input timestamp advanced without pointer motion or mouse button change -> keyboard pulse
                let burst = if (8..=42).contains(&dt_ms) { 1 } else { 1 };
                g.key_ticks = g.key_ticks.wrapping_add(burst);
            }
        }

        g.last_cursor = (pt.x, pt.y);
        g.last_buttons = (left, right);
        (g.key_ticks, g.browse_ticks, g.move_ticks)
    }
}

pub fn read_keydown_counter() -> (u32, bool) {
    let (keys, _, _) = refresh_anonymous_counters();
    (keys, true)
}

pub fn read_pointer_counters() -> (u32, u32) {
    let (_, browse, moves) = refresh_anonymous_counters();
    (browse, moves)
}

pub fn read_clipboard_sequence() -> isize {
    unsafe { GetClipboardSequenceNumber() as isize }
}

// ---------------------------------------------------------------------------
// Dedicated Background Thread for Windows UI Automation (UIA)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct WinForegroundWindow {
    pub pid: i32,
    pub window_id: u32,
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
    pub bounds_logical: Option<(f64, f64, f64, f64)>,
    pub text_value: Option<String>,
}

enum UiaRequest {
    QueryFocused {
        expected_pid: i32,
        include_value: bool,
        reply: SyncSender<UiaFocusedInputInfo>,
    },
    WriteFocusedValue {
        expected_pid: i32,
        new_text: String,
        reply: SyncSender<bool>,
    },
}

fn uia_worker_sender() -> &'static SyncSender<UiaRequest> {
    static TX: OnceLock<SyncSender<UiaRequest>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel::<UiaRequest>(8);
        std::thread::Builder::new()
            .name("sena-win-uia".into())
            .spawn(move || unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let uia: Option<IUIAutomation> =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok();

                while let Ok(req) = rx.recv() {
                    let Some(automation) = uia.as_ref() else {
                        match req {
                            UiaRequest::QueryFocused { reply, .. } => {
                                let _ = reply.send(UiaFocusedInputInfo::default());
                            }
                            UiaRequest::WriteFocusedValue { reply, .. } => {
                                let _ = reply.send(false);
                            }
                        }
                        continue;
                    };

                    match req {
                        UiaRequest::QueryFocused {
                            expected_pid,
                            include_value,
                            reply,
                        } => {
                            let info = inspect_focused_element(automation, expected_pid, include_value);
                            let _ = reply.send(info);
                        }
                        UiaRequest::WriteFocusedValue {
                            expected_pid,
                            new_text,
                            reply,
                        } => {
                            let ok = write_focused_element_value(automation, expected_pid, &new_text);
                            let _ = reply.send(ok);
                        }
                    }
                }
            })
            .expect("spawn sena-win-uia");
        tx
    })
}

unsafe fn is_editable_uia_element(elem: &IUIAutomationElement) -> (bool, bool) {
    let is_pwd = elem
        .CurrentIsPassword()
        .map(|b| b.as_bool())
        .unwrap_or(false);
    if is_pwd {
        return (false, true);
    }

    let ctrl_type = elem.CurrentControlType().unwrap_or_default();
    let has_editable_value_pattern = elem
        .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        .ok()
        .is_some_and(|vp| !vp.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(true));

    if ctrl_type == UIA_EditControlTypeId {
        return (true, false);
    }
    if ctrl_type == UIA_ComboBoxControlTypeId && has_editable_value_pattern {
        return (true, false);
    }
    if ctrl_type == UIA_DocumentControlTypeId
        || ctrl_type == UIA_CustomControlTypeId
        || ctrl_type == UIA_GroupControlTypeId
        || ctrl_type == UIA_PaneControlTypeId
    {
        if has_editable_value_pattern {
            return (true, false);
        }
        let role = elem
            .CurrentAriaRole()
            .map(|s| s.to_string().to_ascii_lowercase())
            .unwrap_or_default();
        let cls = elem
            .CurrentClassName()
            .map(|s| s.to_string().to_ascii_lowercase())
            .unwrap_or_default();
        if matches!(role.as_str(), "textbox" | "searchbox" | "combobox")
            || cls.contains("monaco")
            || cls.contains("prosemirror")
            || cls.contains("codemirror")
            || cls.contains("ql-editor")
            || cls.contains("DraftEditor")
        {
            return (true, false);
        }
    }
    (false, false)
}

unsafe fn inspect_focused_element(
    automation: &IUIAutomation,
    expected_pid: i32,
    include_value: bool,
) -> UiaFocusedInputInfo {
    let Ok(elem) = automation.GetFocusedElement() else {
        return UiaFocusedInputInfo::default();
    };
    if let Ok(el_pid) = elem.CurrentProcessId() {
        if expected_pid > 0 && el_pid != expected_pid {
            return UiaFocusedInputInfo::default();
        }
    }
    let (is_editable, is_password) = is_editable_uia_element(&elem);
    if is_password {
        return UiaFocusedInputInfo {
            is_editable: false,
            is_password: true,
            bounds_logical: None,
            text_value: None,
        };
    }
    if !is_editable {
        return UiaFocusedInputInfo::default();
    }

    let bounds_logical = elem.CurrentBoundingRectangle().ok().and_then(|rc| {
        let w = rc.right - rc.left;
        let h = rc.bottom - rc.top;
        if w < 48 || h < 16 || h > 680 {
            return None;
        }
        let metrics = monitor_metrics_at_phys(rc.left + w / 2, rc.top + h / 2);
        let (l, t) = metrics.phys_to_logical(rc.left, rc.top);
        let (r, b) = metrics.phys_to_logical(rc.right, rc.bottom);
        Some((l, t, r, b))
    });

    let text_value = if include_value {
        elem.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            .ok()
            .and_then(|vp| vp.CurrentValue().ok())
            .map(|bstr| bstr.to_string())
    } else {
        None
    };

    UiaFocusedInputInfo {
        is_editable: true,
        is_password: false,
        bounds_logical,
        text_value,
    }
}

unsafe fn write_focused_element_value(
    automation: &IUIAutomation,
    expected_pid: i32,
    new_text: &str,
) -> bool {
    let Ok(elem) = automation.GetFocusedElement() else {
        return false;
    };
    if let Ok(el_pid) = elem.CurrentProcessId() {
        if expected_pid > 0 && el_pid != expected_pid {
            return false;
        }
    }
    let (is_editable, is_password) = is_editable_uia_element(&elem);
    if !is_editable || is_password {
        return false;
    }
    let Ok(vp) = elem.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) else {
        return false;
    };
    if vp.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(true) {
        return false;
    }
    let bstr = BSTR::from(new_text);
    vp.SetValue(&bstr).is_ok()
}

pub fn query_uia_focused_input(expected_pid: i32, include_value: bool, timeout_ms: u64) -> UiaFocusedInputInfo {
    let (tx, rx) = mpsc::sync_channel(1);
    if uia_worker_sender()
        .try_send(UiaRequest::QueryFocused {
            expected_pid,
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

        let app_name = process_display_name(pid_u32);
        let lower = app_name.to_ascii_lowercase();
        if matches!(lower.as_str(), "explorer" | "searchhost" | "shellexperiencehost" | "startmenuexperiencehost" | "lockapp") {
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
