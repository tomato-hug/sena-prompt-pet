use serde::Serialize;
use std::collections::{HashSet, VecDeque};
use std::ffi::{c_char, c_void, CString};
use std::ptr;
use std::time::{Duration, Instant};

pub const PET_RIM_ANCHOR_X: f64 = 94.0;
pub const PET_RIM_ANCHOR_Y: f64 = 178.0;

const PERCH_HOLD_AFTER_TYPING_SECS: f32 = 12.0;
const MANUAL_DRAG_PAUSE_SECS: f32 = 15.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerchSettingsStatus {
    pub auto_perch_enabled: bool,
    pub accessibility_trusted: bool,
    pub currently_perched: bool,
    pub target_app: Option<String>,
    pub target_source: Option<String>,
}

#[derive(Debug, Clone)]
pub struct DetectedRimTarget {
    pub win_logical_x: f64,
    pub win_logical_y: f64,
    pub app_name: String,
    pub source: &'static str,
}

#[cfg(target_os = "macos")]
mod macos_ax {
    use super::*;

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFNumberRef = *const c_void;
    type CFBooleanRef = *const c_void;
    type AXUIElementRef = *const c_void;
    type AXValueRef = *const c_void;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CF_NUMBER_SINT32_TYPE: i32 = 3;
    const K_AX_ERROR_SUCCESS: i32 = 0;
    const K_AX_VALUE_CGPOINT_TYPE: u32 = 1;
    const K_AX_VALUE_CGSIZE_TYPE: u32 = 2;
    const CG_WINDOW_LIST_OPTS: u32 = (1 << 0) | (1 << 4);

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub struct CGPoint {
        pub x: f64,
        pub y: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub struct CGSize {
        pub width: f64,
        pub height: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub struct CGRect {
        pub origin: CGPoint,
        pub size: CGSize,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: CFBooleanRef;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;

        fn CFRelease(cf: CFTypeRef);
        fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
        fn CFStringCreateWithCString(
            alloc: *const c_void,
            c_str: *const c_char,
            encoding: u32,
        ) -> CFStringRef;
        fn CFStringGetLength(the_string: CFStringRef) -> isize;
        fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: isize,
            encoding: u32,
        ) -> bool;

        fn CFArrayGetCount(the_array: CFArrayRef) -> isize;
        fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: isize) -> *const c_void;

        fn CFDictionaryGetValue(the_dict: CFDictionaryRef, key: *const c_void) -> *const c_void;
        fn CFDictionaryCreate(
            allocator: *const c_void,
            keys: *const *const c_void,
            values: *const *const c_void,
            num_values: isize,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFDictionaryRef;

        fn CFNumberGetValue(
            number: CFNumberRef,
            the_type: i32,
            value_ptr: *mut c_void,
        ) -> bool;
        fn CFBooleanGetValue(boolean: CFBooleanRef) -> bool;
        fn CFGetTypeID(cf: CFTypeRef) -> usize;
        fn CFBooleanGetTypeID() -> usize;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> CFArrayRef;
        fn CGRectMakeWithDictionaryRepresentation(
            dict: CFDictionaryRef,
            rect: *mut CGRect,
        ) -> bool;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(the_dict: CFDictionaryRef) -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
        fn AXUIElementSetAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: CFTypeRef,
        ) -> i32;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> i32;
        fn AXValueGetValue(value: AXValueRef, the_type: u32, value_ptr: *mut c_void) -> bool;
    }

    struct CfGuard(CFTypeRef);
    impl Drop for CfGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    unsafe fn retain_guard(ptr: CFTypeRef) -> Option<CfGuard> {
        if ptr.is_null() {
            None
        } else {
            Some(CfGuard(CFRetain(ptr)))
        }
    }

    unsafe fn make_cfstring(s: &str) -> Option<CfGuard> {
        let c = CString::new(s).ok()?;
        let ptr = CFStringCreateWithCString(ptr::null(), c.as_ptr(), K_CF_STRING_ENCODING_UTF8);
        if ptr.is_null() {
            None
        } else {
            Some(CfGuard(ptr))
        }
    }

    unsafe fn cfstring_to_rust(cf: CFStringRef) -> Option<String> {
        if cf.is_null() {
            return None;
        }
        let len = CFStringGetLength(cf);
        let max_sz = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8) + 2;
        if max_sz <= 0 || max_sz > 4096 {
            return None;
        }
        let mut buf = vec![0u8; max_sz as usize];
        if CFStringGetCString(
            cf,
            buf.as_mut_ptr() as *mut c_char,
            max_sz,
            K_CF_STRING_ENCODING_UTF8,
        ) {
            let nul = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
            String::from_utf8(buf[..nul].to_vec()).ok()
        } else {
            None
        }
    }

    unsafe fn copy_ax_attr(elem: AXUIElementRef, attr: &str) -> Option<CfGuard> {
        let key = make_cfstring(attr)?;
        let mut out: CFTypeRef = ptr::null();
        let code = AXUIElementCopyAttributeValue(elem, key.0, &mut out);
        if code == K_AX_ERROR_SUCCESS && !out.is_null() {
            Some(CfGuard(out))
        } else {
            None
        }
    }

    unsafe fn read_ax_string(elem: AXUIElementRef, attr: &str) -> Option<String> {
        let val = copy_ax_attr(elem, attr)?;
        cfstring_to_rust(val.0)
    }

    unsafe fn read_ax_bool(elem: AXUIElementRef, attr: &str) -> Option<bool> {
        let val = copy_ax_attr(elem, attr)?;
        if CFGetTypeID(val.0) == CFBooleanGetTypeID() {
            Some(CFBooleanGetValue(val.0))
        } else {
            None
        }
    }

    unsafe fn read_ax_rect(elem: AXUIElementRef) -> Option<CGRect> {
        let pos_val = copy_ax_attr(elem, "AXPosition")?;
        let size_val = copy_ax_attr(elem, "AXSize")?;
        let mut pt = CGPoint::default();
        let mut sz = CGSize::default();
        let ok_p = AXValueGetValue(
            pos_val.0,
            K_AX_VALUE_CGPOINT_TYPE,
            &mut pt as *mut _ as *mut c_void,
        );
        let ok_s = AXValueGetValue(
            size_val.0,
            K_AX_VALUE_CGSIZE_TYPE,
            &mut sz as *mut _ as *mut c_void,
        );
        if ok_p && ok_s && sz.width > 1.0 && sz.height > 1.0 {
            Some(CGRect {
                origin: pt,
                size: sz,
            })
        } else {
            None
        }
    }

    pub fn is_accessibility_trusted() -> bool {
        unsafe { AXIsProcessTrusted() }
    }

    pub fn prompt_accessibility_permission() -> bool {
        unsafe {
            let Some(k_prompt) = make_cfstring("AXTrustedCheckOptionPrompt") else {
                return AXIsProcessTrusted();
            };
            let keys = [k_prompt.0];
            let vals = [kCFBooleanTrue];
            let dict = CFDictionaryCreate(
                ptr::null(),
                keys.as_ptr(),
                vals.as_ptr(),
                1,
                &kCFTypeDictionaryKeyCallBacks as *const _,
                &kCFTypeDictionaryValueCallBacks as *const _,
            );
            if dict.is_null() {
                return AXIsProcessTrusted();
            }
            let _guard = CfGuard(dict);
            AXIsProcessTrustedWithOptions(dict)
        }
    }

    fn is_ignored_system_owner(name: &str) -> bool {
        let lower = name.to_lowercase();
        matches!(
            lower.as_str(),
            "dock"
                | "windowserver"
                | "control center"
                | "控制中心"
                | "notification center"
                | "通知中心"
                | "systemuiserver"
                | "spotlight"
                | "loginwindow"
                | "screencaptureui"
                | "finder"
                | "访达"
        )
    }

    fn is_ai_or_chat_companion_app(name: &str) -> bool {
        let lower = name.to_lowercase();
        const KEYWORDS: &[&str] = &[
            "workbuddy",
            "codex",
            "claude",
            "chatgpt",
            "openai",
            "cursor",
            "windsurf",
            "trae",
            "zed",
            "code",
            "visual studio",
            "antigravity",
            "gemini",
            "deepseek",
            "cherry",
            "chatbox",
            "lm studio",
            "jan",
            "warp",
            "iterm",
            "terminal",
            "终端",
            "chrome",
            "safari",
            "arc",
            "edge",
            "firefox",
            "brave",
            "wechat",
            "微信",
            "feishu",
            "飞书",
            "lark",
            "dingtalk",
            "钉钉",
            "slack",
            "discord",
            "telegram",
            "notion",
            "obsidian",
            "notes",
            "备忘录",
            "textedit",
            "文本编辑",
        ];
        KEYWORDS.iter().any(|kw| lower.contains(kw))
    }

    pub fn find_frontmost_external_window(our_pid: i32) -> Option<(i32, String, CGRect)> {
        unsafe {
            let arr = CGWindowListCopyWindowInfo(CG_WINDOW_LIST_OPTS, 0);
            if arr.is_null() {
                return None;
            }
            let _arr_guard = CfGuard(arr);

            let k_layer = make_cfstring("kCGWindowLayer")?;
            let k_pid = make_cfstring("kCGWindowOwnerPID")?;
            let k_owner = make_cfstring("kCGWindowOwnerName")?;
            let k_bounds = make_cfstring("kCGWindowBounds")?;

            let count = CFArrayGetCount(arr);
            for i in 0..count {
                let dict = CFArrayGetValueAtIndex(arr, i);
                if dict.is_null() {
                    continue;
                }

                let layer_num = CFDictionaryGetValue(dict, k_layer.0);
                if layer_num.is_null() {
                    continue;
                }
                let mut layer: i32 = -1;
                if !CFNumberGetValue(
                    layer_num,
                    K_CF_NUMBER_SINT32_TYPE,
                    &mut layer as *mut _ as *mut c_void,
                ) || layer != 0
                {
                    continue;
                }

                let pid_num = CFDictionaryGetValue(dict, k_pid.0);
                if pid_num.is_null() {
                    continue;
                }
                let mut pid: i32 = 0;
                if !CFNumberGetValue(
                    pid_num,
                    K_CF_NUMBER_SINT32_TYPE,
                    &mut pid as *mut _ as *mut c_void,
                ) || pid <= 0
                    || pid == our_pid
                {
                    continue;
                }

                let owner_cf = CFDictionaryGetValue(dict, k_owner.0);
                let owner_name = cfstring_to_rust(owner_cf).unwrap_or_default();
                if owner_name.is_empty() || is_ignored_system_owner(&owner_name) {
                    continue;
                }

                let bounds_dict = CFDictionaryGetValue(dict, k_bounds.0);
                if bounds_dict.is_null() {
                    continue;
                }
                let mut rect = CGRect::default();
                if !CGRectMakeWithDictionaryRepresentation(bounds_dict, &mut rect) {
                    continue;
                }

                if rect.size.width < 220.0 || rect.size.height < 110.0 {
                    continue;
                }

                return Some((pid, owner_name, rect));
            }
            None
        }
    }

    /// 提前预热目标 Electron/Chromium 应用的无障碍节点树（解决首次敲键时 AX 树尚未异步构建完毕导致返回空的问题）
    pub fn prewarm_electron_ax_tree(pid: i32, activated_ax_pids: &mut HashSet<i32>) {
        if !is_accessibility_trusted() || activated_ax_pids.contains(&pid) {
            return;
        }
        unsafe {
            let app_el = AXUIElementCreateApplication(pid);
            if !app_el.is_null() {
                let _g = CfGuard(app_el);
                if let Some(k_manual) = make_cfstring("AXManualAccessibility") {
                    let _ = AXUIElementSetAttributeValue(app_el, k_manual.0, kCFBooleanTrue);
                }
                if let Some(k_enhanced) = make_cfstring("AXEnhancedUserInterface") {
                    let _ = AXUIElementSetAttributeValue(app_el, k_enhanced.0, kCFBooleanTrue);
                }
                activated_ax_pids.insert(pid);
            }
        }
    }

    unsafe fn is_editable_composer_node(elem: AXUIElementRef) -> Option<CGRect> {
        let role = read_ax_string(elem, "AXRole").unwrap_or_default();
        let subrole = read_ax_string(elem, "AXSubrole").unwrap_or_default();
        let is_text_role = matches!(
            role.as_str(),
            "AXTextArea" | "AXTextField" | "AXSearchField" | "AXComboBox"
        );
        let is_editable_attr = read_ax_bool(elem, "AXEditable").unwrap_or(false);
        let has_sel_range = copy_ax_attr(elem, "AXSelectedTextRange").is_some();
        let dom_classes = read_ax_string(elem, "AXDOMClassList").unwrap_or_default();

        let qualifies = is_text_role
            || is_editable_attr
            || subrole.contains("Editable")
            || dom_classes.contains("ProseMirror")
            || (role == "AXGroup" && has_sel_range);

        if !qualifies {
            return None;
        }

        let rect = read_ax_rect(elem)?;
        if rect.size.width >= 115.0 && rect.size.height >= 18.0 && rect.size.height <= 410.0 {
            Some(rect)
        } else {
            None
        }
    }

    /// 当外层容器是 AXWebArea 或大尺寸 AXGroup（如 Claude / WorkBuddy 的 Electron WebView）时，
    /// 向下执行有界广度优先搜索（最多检查 180 个节点），精准定位内部真实的底部/中部可编辑输入框！
    unsafe fn search_composer_in_subtree(root: AXUIElementRef) -> Option<(CfGuard, CGRect)> {
        let mut queue: VecDeque<(CfGuard, usize)> = VecDeque::new();
        if let Some(rg) = retain_guard(root) {
            queue.push_back((rg, 0));
        }

        let mut visited = 0usize;
        let mut best_fallback: Option<(CfGuard, CGRect)> = None;

        while let Some((node, depth)) = queue.pop_front() {
            visited += 1;
            if visited > 180 {
                break;
            }

            if depth > 0 {
                if let Some(rect) = is_editable_composer_node(node.0) {
                    let is_focused = read_ax_bool(node.0, "AXFocused").unwrap_or(false);
                    if is_focused {
                        return Some((node, rect));
                    }
                    // 优先选更靠窗口下半部的聊天输入栏（如 Claude / WorkBuddy 底部 Composer）
                    let replace = match &best_fallback {
                        None => true,
                        Some((_, prev_r)) => rect.origin.y >= prev_r.origin.y,
                    };
                    if replace {
                        if let Some(cloned) = retain_guard(node.0) {
                            best_fallback = Some((cloned, rect));
                        }
                    }
                }
            }

            if depth >= 9 {
                continue;
            }

            if let Some(children_arr) = copy_ax_attr(node.0, "AXChildren") {
                let n = CFArrayGetCount(children_arr.0).min(28);
                for idx in 0..n {
                    let child_ptr = CFArrayGetValueAtIndex(children_arr.0, idx);
                    if let Some(cg) = retain_guard(child_ptr) {
                        queue.push_back((cg, depth + 1));
                    }
                }
            }
        }

        best_fallback
    }

    unsafe fn snap_to_outer_composer_card(elem: AXUIElementRef, mut rect: CGRect) -> CGRect {
        let mut cur_parent = copy_ax_attr(elem, "AXParent");
        for _ in 0..3 {
            let Some(parent_guard) = cur_parent else {
                break;
            };
            if let Some(p_rect) = read_ax_rect(parent_guard.0) {
                let dy_top = rect.origin.y - p_rect.origin.y;
                let dw = p_rect.size.width - rect.size.width;
                let dh = p_rect.size.height - rect.size.height;
                if dy_top >= 0.0
                    && dy_top <= 34.0
                    && dw >= -4.0
                    && dw <= 210.0
                    && dh >= 0.0
                    && dh <= 96.0
                    && p_rect.size.height <= 380.0
                {
                    rect = p_rect;
                }
            }
            cur_parent = copy_ax_attr(parent_guard.0, "AXParent");
        }
        rect
    }

    fn query_focused_input_box(
        pid: i32,
        activated_ax_pids: &mut HashSet<i32>,
    ) -> Option<CGRect> {
        if !is_accessibility_trusted() {
            return None;
        }
        prewarm_electron_ax_tree(pid, activated_ax_pids);

        unsafe {
            let app_el = AXUIElementCreateApplication(pid);
            if app_el.is_null() {
                return None;
            }
            let _app_guard = CfGuard(app_el);

            let focused_opt = copy_ax_attr(app_el, "AXFocusedUIElement").or_else(|| {
                let sys = AXUIElementCreateSystemWide();
                if sys.is_null() {
                    None
                } else {
                    let _sys_g = CfGuard(sys);
                    copy_ax_attr(sys, "AXFocusedUIElement")
                }
            });

            if let Some(focused) = focused_opt {
                // 1) 直接命中可编辑输入框节点
                if let Some(direct_rect) = is_editable_composer_node(focused.0) {
                    let snapped = snap_to_outer_composer_card(focused.0, direct_rect);
                    if snapped.origin.y >= 136.0 {
                        return Some(snapped);
                    }
                }

                // 2) 若焦点落在 AXWebArea 或大尺寸外层容器，向下深搜内部真实输入栏！
                if let Some((inner_node, inner_rect)) = search_composer_in_subtree(focused.0) {
                    let snapped = snap_to_outer_composer_card(inner_node.0, inner_rect);
                    if snapped.origin.y >= 136.0 {
                        return Some(snapped);
                    }
                }
            }

            // 3) 若应用尚未把焦点下发到子元素，从 AXFocusedWindow 向下扫描一次活跃 Composer
            if let Some(foc_win) = copy_ax_attr(app_el, "AXFocusedWindow") {
                if let Some((inner_node, inner_rect)) = search_composer_in_subtree(foc_win.0) {
                    let snapped = snap_to_outer_composer_card(inner_node.0, inner_rect);
                    if snapped.origin.y >= 136.0 {
                        return Some(snapped);
                    }
                }
            }

            None
        }
    }

    pub fn detect_best_perch_target(
        our_pid: i32,
        activated_ax_pids: &mut HashSet<i32>,
    ) -> Option<DetectedRimTarget> {
        let (pid, owner_name, win_rect) = find_frontmost_external_window(our_pid)?;

        // 第一优先级：通过 AX 定位精确输入框上边框（覆盖全屏/最大化/普通窗口下的 Claude、WorkBuddy、Codex 等）
        if let Some(input_rect) = query_focused_input_box(pid, activated_ax_pids) {
            let min_cx = input_rect.origin.x + 74.0;
            let max_cx = (input_rect.origin.x + input_rect.size.width - 74.0).max(min_cx);
            let target_cx = (input_rect.origin.x + input_rect.size.width * 0.72).clamp(min_cx, max_cx);
            let target_rim_y = input_rect.origin.y;

            return Some(DetectedRimTarget {
                win_logical_x: target_cx - PET_RIM_ANCHOR_X,
                win_logical_y: target_rim_y - PET_RIM_ANCHOR_Y,
                app_name: owner_name,
                source: "input_box",
            });
        }

        // 第二优先级：若为顶部空间充裕（y >= 136pt）的浮动对话框窗口，贴附对话框上边框；
        // 若不支持（如未授权辅助功能且窗口贴近屏幕顶端 / 自绘无 AX 节点应用），严格按用户确认策略返回 None，留在原地敲全息键盘！
        if win_rect.origin.y >= 136.0
            && win_rect.size.height <= 780.0
            && is_ai_or_chat_companion_app(&owner_name)
        {
            let min_cx = win_rect.origin.x + 88.0;
            let max_cx = (win_rect.origin.x + win_rect.size.width - 110.0).max(min_cx);
            let target_cx = (win_rect.origin.x + win_rect.size.width * 0.76).clamp(min_cx, max_cx);
            let target_rim_y = win_rect.origin.y + 1.5;

            return Some(DetectedRimTarget {
                win_logical_x: target_cx - PET_RIM_ANCHOR_X,
                win_logical_y: target_rim_y - PET_RIM_ANCHOR_Y,
                app_name: owner_name,
                source: "window_rim",
            });
        }

        None
    }
}

pub struct PerchController {
    pub auto_perch_enabled: bool,
    our_pid: i32,
    home_logical_pos: Option<(f64, f64)>,
    current_logical_pos: Option<(f64, f64)>,
    flight_start_pos: Option<(f64, f64)>,
    flight_target_pos: Option<(f64, f64)>,
    flight_progress: f64,

    active_target: Option<DetectedRimTarget>,
    last_typing_at: Option<Instant>,
    last_probe_at: Option<Instant>,
    manual_drag_pause_until: Option<Instant>,
    #[cfg(target_os = "macos")]
    activated_ax_pids: HashSet<i32>,
}

impl PerchController {
    pub fn new() -> Self {
        Self {
            auto_perch_enabled: true,
            our_pid: std::process::id() as i32,
            home_logical_pos: None,
            current_logical_pos: None,
            flight_start_pos: None,
            flight_target_pos: None,
            flight_progress: 1.0,
            active_target: None,
            last_typing_at: None,
            last_probe_at: None,
            manual_drag_pause_until: None,
            #[cfg(target_os = "macos")]
            activated_ax_pids: HashSet::new(),
        }
    }

    pub fn set_home_logical_pos(&mut self, x: f64, y: f64) {
        self.home_logical_pos = Some((x, y));
        self.current_logical_pos = Some((x, y));
        self.flight_target_pos = None;
        self.flight_progress = 1.0;
        self.active_target = None;
    }

    pub fn on_user_manual_drag(&mut self, new_logical_x: f64, new_logical_y: f64) {
        self.home_logical_pos = Some((new_logical_x, new_logical_y));
        self.current_logical_pos = Some((new_logical_x, new_logical_y));
        self.active_target = None;
        self.flight_target_pos = None;
        self.flight_progress = 1.0;
        self.manual_drag_pause_until =
            Some(Instant::now() + Duration::from_secs_f32(MANUAL_DRAG_PAUSE_SECS));
    }

    pub fn set_auto_perch_enabled(&mut self, enabled: bool) {
        self.auto_perch_enabled = enabled;
        if !enabled && self.active_target.is_some() {
            self.release_to_home();
        }
    }

    pub fn is_perched(&self) -> bool {
        self.active_target.is_some()
    }

    pub fn status(&self) -> PerchSettingsStatus {
        #[cfg(target_os = "macos")]
        let trusted = macos_ax::is_accessibility_trusted();
        #[cfg(not(target_os = "macos"))]
        let trusted = false;

        PerchSettingsStatus {
            auto_perch_enabled: self.auto_perch_enabled,
            accessibility_trusted: trusted,
            currently_perched: self.active_target.is_some(),
            target_app: self.active_target.as_ref().map(|t| t.app_name.clone()),
            target_source: self.active_target.as_ref().map(|t| t.source.to_string()),
        }
    }

    fn start_flight_to(&mut self, tx: f64, ty: f64) {
        if let Some((prev_tx, prev_ty)) = self.flight_target_pos {
            if (prev_tx - tx).hypot(prev_ty - ty) < 3.5 {
                return;
            }
        } else if let Some((cx, cy)) = self.current_logical_pos {
            if (cx - tx).hypot(cy - ty) < 3.5 {
                return;
            }
        }
        let start = self
            .current_logical_pos
            .or(self.home_logical_pos)
            .unwrap_or((tx, ty));
        self.flight_start_pos = Some(start);
        self.flight_target_pos = Some((tx, ty));
        self.flight_progress = 0.0;
    }

    pub fn release_to_home(&mut self) {
        self.active_target = None;
        if let Some((hx, hy)) = self.home_logical_pos {
            self.start_flight_to(hx, hy);
        }
    }

    pub fn on_keystroke_activity(&mut self, optimizer_visible: bool) -> Option<String> {
        let now = Instant::now();
        self.last_typing_at = Some(now);

        if !self.auto_perch_enabled || optimizer_visible {
            return None;
        }
        if let Some(pause_until) = self.manual_drag_pause_until {
            if now < pause_until {
                return None;
            }
        }

        let should_probe = self
            .last_probe_at
            .map(|t| now.duration_since(t) >= Duration::from_millis(240))
            .unwrap_or(true);
        if !should_probe {
            return None;
        }
        self.last_probe_at = Some(now);

        #[cfg(target_os = "macos")]
        {
            if let Some(target) =
                macos_ax::detect_best_perch_target(self.our_pid, &mut self.activated_ax_pids)
            {
                let prev_app = self.active_target.as_ref().map(|a| a.app_name.clone());
                let greeted_app = if prev_app.as_deref() != Some(target.app_name.as_str()) {
                    Some(target.app_name.clone())
                } else {
                    None
                };
                self.start_flight_to(target.win_logical_x, target.win_logical_y);
                self.active_target = Some(target);
                return greeted_app;
            } else if self.active_target.is_some() {
                // 切换到了不支持贴边的窗口打字 -> 平滑回原位敲击全息键盘
                self.release_to_home();
            }
        }

        None
    }

    pub fn maintain_450ms(&mut self, optimizer_visible: bool) {
        #[cfg(target_os = "macos")]
        {
            // 后台预热前台 Electron 应用无障碍树（如刚切换到 Claude / WorkBuddy 时提前完成建树）
            if self.auto_perch_enabled && self.active_target.is_none() {
                if let Some((pid, _, _)) = macos_ax::find_frontmost_external_window(self.our_pid) {
                    macos_ax::prewarm_electron_ax_tree(pid, &mut self.activated_ax_pids);
                }
            }
        }

        if self.active_target.is_none() {
            return;
        }
        let now = Instant::now();
        let typing_idle = self
            .last_typing_at
            .map(|t| now.duration_since(t).as_secs_f32())
            .unwrap_or(999.0);

        if !self.auto_perch_enabled || typing_idle >= PERCH_HOLD_AFTER_TYPING_SECS {
            self.release_to_home();
            return;
        }

        if optimizer_visible {
            return;
        }

        #[cfg(target_os = "macos")]
        {
            match macos_ax::detect_best_perch_target(self.our_pid, &mut self.activated_ax_pids) {
                Some(updated) => {
                    self.start_flight_to(updated.win_logical_x, updated.win_logical_y);
                    self.active_target = Some(updated);
                }
                None => {
                    self.release_to_home();
                }
            }
        }
    }

    pub fn step_flight(&mut self, dt_secs: f64) -> Option<(f64, f64)> {
        let (sx, sy) = self.flight_start_pos?;
        let (tx, ty) = self.flight_target_pos?;

        let duration = 0.22_f64;
        self.flight_progress = (self.flight_progress + dt_secs / duration).min(1.0);
        let p = self.flight_progress;
        let ease = 1.0 - (1.0 - p).powi(3);
        let hop_arc = -12.0 * 4.0 * p * (1.0 - p);

        let nx = sx + (tx - sx) * ease;
        let ny = sy + (ty - sy) * ease + hop_arc;

        if p >= 1.0 {
            self.current_logical_pos = Some((tx, ty));
            self.flight_target_pos = None;
            Some((tx, ty))
        } else {
            self.current_logical_pos = Some((nx, ny));
            Some((nx, ny))
        }
    }
}

pub fn request_macos_accessibility_prompt() -> bool {
    #[cfg(target_os = "macos")]
    {
        macos_ax::prompt_accessibility_permission()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}
