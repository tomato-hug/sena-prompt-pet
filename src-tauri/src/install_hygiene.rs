//! 安装卫生：清理同一 bundle id 的旧副本，修复指向旧路径的开机自启。
//!
//! 为什么必须做（伴读趴墙失效的环境性根因）：
//! - macOS 包使用 ad-hoc 签名（`signingIdentity: "-"`），TCC 的「辅助功能」授权按 cdhash 绑定到
//!   *某一个具体的二进制*；而系统设置里同一 bundle id（`com.sena.promptpet`）只显示一个开关。
//! - 多个版本并存（`/Applications` 新版 + `~/Applications` 旧版 + 失效的 LaunchAgent）时，
//!   开机自启或用户误开的旧副本会顶掉授权；2.3.0 启动时检测到未授权又会 `tccutil reset`，
//!   各副本轮流清掉对方的授权 —— 表现为「开关是开的，但读不到输入框，趴墙失效」。
//!
//! DMG 拖拽安装没有安装期钩子，所以 macOS 侧在「已安装位置的新版本首次运行」时执行清理：
//! - 只在自身位于 `/Applications` 或 `~/Applications` 时动手（从 DMG / App Translocation /
//!   构建目录运行时一律不动，避免把唯一的已安装副本删掉）；
//! - 只扫描这两个安装目录（深度 2），按 `CFBundleIdentifier` 精确匹配；
//! - 版本 ≤ 自身的副本：先结束其进程，再 **移到废纸篓**（可恢复，绝不直接删除）；
//! - 版本更新或无法读取版本的副本：保留，只记入报告；
//! - LaunchAgent 指向别的可执行文件时，通过 autostart 插件按当前路径重写（保留用户的开关选择）。
//!
//! Windows 侧由 NSIS 安装钩子（`src-tauri/windows/installer-hooks.nsh`）在安装期完成。

use serde::Serialize;
use std::cmp::Ordering;
use std::path::Path;
#[cfg(target_os = "macos")]
use std::path::PathBuf;
use std::sync::Mutex;

/// 与当前版本比较后，对一个同 bundle id 副本的处置。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StrayDecision {
    /// 版本 ≤ 当前：结束进程并移到废纸篓。
    TrashOlderOrSame,
    /// 版本更新：保留（当前运行的才是旧的，交给用户决定）。
    KeepNewer,
    /// 读不到版本号：保留，宁可漏删不可误删。
    KeepUnknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrayCopyView {
    pub path: String,
    pub version: Option<String>,
    pub decision: StrayDecision,
    /// 实际结果：`trashed` / `kept` / `trash_failed: <原因>`。
    pub result: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallHygieneReport {
    pub ran: bool,
    /// 未执行清理的原因（非 macOS、未打包运行、不在安装目录等）。
    pub skipped_reason: Option<String>,
    pub own_bundle: Option<String>,
    pub own_version: String,
    pub strays: Vec<StrayCopyView>,
    /// LaunchAgent 原本指向的可执行文件（仅在发生重写时记录）。
    pub autostart_repaired_from: Option<String>,
}

static LAST_REPORT: Mutex<Option<InstallHygieneReport>> = Mutex::new(None);

pub(crate) fn last_report() -> Option<InstallHygieneReport> {
    LAST_REPORT.lock().ok().and_then(|g| g.clone())
}

fn store_report(report: InstallHygieneReport) {
    if let Ok(mut guard) = LAST_REPORT.lock() {
        *guard = Some(report);
    }
}

/// 语义化版本比较（`MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]`），无效输入返回 `None`。
///
/// 规则同 SemVer 2.0：正式版 > 同号预发布版；预发布标识逐段比较，数字段按数值、
/// 数字段 < 字母段、段数少者更小；构建元数据不参与比较。
pub(crate) fn compare_versions(a: &str, b: &str) -> Option<Ordering> {
    let (a_core, a_pre) = split_version(a)?;
    let (b_core, b_pre) = split_version(b)?;
    match a_core.cmp(&b_core) {
        Ordering::Equal => {}
        other => return Some(other),
    }
    Some(match (a_pre, b_pre) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(x), Some(y)) => compare_prerelease(x, y),
    })
}

fn split_version(raw: &str) -> Option<([u64; 3], Option<&str>)> {
    let raw = raw.trim();
    let raw = raw.split_once('+').map_or(raw, |(v, _)| v);
    let (core, pre) = match raw.split_once('-') {
        Some((core, pre)) if !pre.is_empty() => (core, Some(pre)),
        Some(_) => return None,
        None => (raw, None),
    };
    let mut parts = [0u64; 3];
    let mut count = 0;
    for (i, seg) in core.split('.').enumerate() {
        if i >= 3 {
            return None;
        }
        parts[i] = seg.parse().ok()?;
        count += 1;
    }
    (count > 0).then_some((parts, pre))
}

fn compare_prerelease(a: &str, b: &str) -> Ordering {
    let mut xs = a.split('.');
    let mut ys = b.split('.');
    loop {
        match (xs.next(), ys.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) => {
                let ord = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(nx), Ok(ny)) => nx.cmp(&ny),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => x.cmp(y),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

pub(crate) fn decide_stray(own_version: &str, other_version: Option<&str>) -> StrayDecision {
    match other_version.and_then(|v| compare_versions(v, own_version)) {
        Some(Ordering::Less | Ordering::Equal) => StrayDecision::TrashOlderOrSame,
        Some(Ordering::Greater) => StrayDecision::KeepNewer,
        None => StrayDecision::KeepUnknown,
    }
}

/// 当前 `.app` 是否位于「已安装」目录（`/Applications` 或 `<home>/Applications`，深度 ≤ 2）。
/// 只有已安装副本才有资格清理其它副本。
pub(crate) fn is_installed_location(bundle: &Path, home: Option<&Path>) -> bool {
    let mut roots = vec![Path::new("/Applications").to_path_buf()];
    if let Some(home) = home {
        roots.push(home.join("Applications"));
    }
    roots.iter().any(|root| {
        bundle
            .strip_prefix(root)
            .is_ok_and(|rel| (1..=2).contains(&rel.components().count()))
    })
}

/// LaunchAgent 的 `ProgramArguments[0]` 是否指向另一个可执行文件（旧副本或已不存在的路径）。
pub(crate) fn launch_agent_points_elsewhere(program: &str, own_exe: &Path) -> bool {
    let program = Path::new(program);
    let canon = program.canonicalize().unwrap_or_else(|_| program.to_path_buf());
    canon != own_exe
}

/// 启动后在后台线程执行一次（macOS）；其它平台只记录跳过原因。
pub(crate) fn spawn(app: tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let spawned = std::thread::Builder::new()
            .name("install-hygiene".into())
            .spawn(move || {
                // 避开启动高峰与 1.2s 处的辅助功能检查，扫描本身只读两个目录。
                std::thread::sleep(std::time::Duration::from_millis(2500));
                let report = macos::run(&app);
                for stray in &report.strays {
                    eprintln!(
                        "[install-hygiene] {} ({}) -> {}",
                        stray.path,
                        stray.version.as_deref().unwrap_or("?"),
                        stray.result
                    );
                }
                if let Some(reason) = &report.skipped_reason {
                    eprintln!("[install-hygiene] skipped: {reason}");
                }
                store_report(report);
            });
        if let Err(err) = spawned {
            eprintln!("[install-hygiene] failed to spawn: {err}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        store_report(InstallHygieneReport {
            ran: false,
            skipped_reason: Some("handled_by_installer".into()),
            own_bundle: None,
            own_version: app.package_info().version.to_string(),
            strays: Vec::new(),
            autostart_repaired_from: None,
        });
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use std::process::Command;
    use tauri::Manager;
    use tauri_plugin_autostart::ManagerExt;

    pub(super) fn run(app: &tauri::AppHandle) -> InstallHygieneReport {
        let own_version = app.package_info().version.to_string();
        let mut report = InstallHygieneReport {
            own_version: own_version.clone(),
            ..Default::default()
        };

        let own_exe = match std::env::current_exe().and_then(|p| p.canonicalize()) {
            Ok(p) => p,
            Err(err) => {
                report.skipped_reason = Some(format!("current_exe_unavailable: {err}"));
                return report;
            }
        };
        let Some(own_bundle) = own_exe
            .ancestors()
            .find(|p| p.extension().is_some_and(|e| e == "app"))
            .map(Path::to_path_buf)
        else {
            report.skipped_reason = Some("not_running_from_app_bundle".into());
            return report;
        };
        report.own_bundle = Some(own_bundle.display().to_string());

        let home = app.path().home_dir().ok();
        if !is_installed_location(&own_bundle, home.as_deref()) {
            // DMG 挂载卷、App Translocation、构建目录：这些都不是「安装」，绝不清理已安装副本。
            report.skipped_reason = Some("not_in_applications_folder".into());
            return report;
        }
        report.ran = true;

        let identifier = app.config().identifier.clone();
        for stray in find_same_id_bundles(&identifier, &own_bundle, home.as_deref()) {
            let version = bundle_short_version(&stray);
            let decision = decide_stray(&own_version, version.as_deref());
            let result = match decision {
                StrayDecision::TrashOlderOrSame => {
                    terminate_bundle_processes(&stray);
                    match move_to_trash(&stray) {
                        Ok(()) => "trashed".to_string(),
                        Err(err) => format!("trash_failed: {err}"),
                    }
                }
                StrayDecision::KeepNewer | StrayDecision::KeepUnknown => "kept".to_string(),
            };
            report.strays.push(StrayCopyView {
                path: stray.display().to_string(),
                version,
                decision,
                result,
            });
        }

        report.autostart_repaired_from = repair_autostart(app, &own_exe, home.as_deref());
        report
    }

    /// 扫描 `/Applications` 与 `~/Applications`（深度 2，不进入 `.app` 内部），
    /// 返回 `CFBundleIdentifier` 与自身相同、且不是自身的 bundle。
    fn find_same_id_bundles(identifier: &str, own_bundle: &Path, home: Option<&Path>) -> Vec<PathBuf> {
        let mut roots = vec![PathBuf::from("/Applications")];
        if let Some(home) = home {
            roots.push(home.join("Applications"));
        }
        let mut found = Vec::new();
        for root in roots {
            collect_bundles(&root, 2, &mut |bundle| {
                let Ok(canon) = bundle.canonicalize() else {
                    return;
                };
                if canon == own_bundle || found.contains(&canon) {
                    return;
                }
                if bundle_identifier(&canon).as_deref() == Some(identifier) {
                    found.push(canon);
                }
            });
        }
        found
    }

    fn collect_bundles(dir: &Path, depth: u8, visit: &mut dyn FnMut(&Path)) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
            if !is_dir {
                continue;
            }
            if path.extension().is_some_and(|e| e == "app") {
                visit(&path);
            } else if depth > 1 {
                collect_bundles(&path, depth - 1, visit);
            }
        }
    }

    fn info_plist(bundle: &Path) -> Option<plist::Dictionary> {
        plist::Value::from_file(bundle.join("Contents/Info.plist"))
            .ok()?
            .into_dictionary()
    }

    fn bundle_identifier(bundle: &Path) -> Option<String> {
        info_plist(bundle)?
            .get("CFBundleIdentifier")?
            .as_string()
            .map(str::to_owned)
    }

    fn bundle_short_version(bundle: &Path) -> Option<String> {
        info_plist(bundle)?
            .get("CFBundleShortVersionString")?
            .as_string()
            .map(str::to_owned)
    }

    /// 结束从该 bundle 启动的进程（SIGTERM），避免旧副本继续占用辅助功能授权或与新版同时趴墙。
    fn terminate_bundle_processes(bundle: &Path) {
        let prefix = format!("{}/Contents/MacOS/", bundle.display());
        let Ok(out) = Command::new("/bin/ps").args(["-axww", "-o", "pid=,comm="]).output() else {
            return;
        };
        let listing = String::from_utf8_lossy(&out.stdout);
        let own_pid = std::process::id();
        for line in listing.lines() {
            let line = line.trim_start();
            let Some((pid, comm)) = line.split_once(char::is_whitespace) else {
                continue;
            };
            let Ok(pid) = pid.parse::<u32>() else {
                continue;
            };
            if pid != own_pid && comm.trim_start().starts_with(&prefix) {
                let _ = Command::new("/bin/kill").args(["-TERM", &pid.to_string()]).status();
            }
        }
    }

    fn move_to_trash(bundle: &Path) -> Result<(), String> {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let path = bundle.to_str().ok_or("non_utf8_path")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|err| err.localizedDescription().to_string())
    }

    /// 自启已开启但 LaunchAgent 指向别的可执行文件时，按当前路径重写；返回原指向。
    fn repair_autostart(app: &tauri::AppHandle, own_exe: &Path, home: Option<&Path>) -> Option<String> {
        let plist_path = home?
            .join("Library/LaunchAgents")
            .join(format!("{}.plist", app.package_info().name));
        let program = plist::Value::from_file(&plist_path)
            .ok()?
            .into_dictionary()?
            .get("ProgramArguments")?
            .as_array()?
            .first()?
            .as_string()?
            .to_owned();
        if !launch_agent_points_elsewhere(&program, own_exe) {
            return None;
        }
        let manager = app.autolaunch();
        // LaunchAgent 模式下 enable() 以当前 exe 重写同名 plist，开关状态保持「开启」。
        manager.enable().ok()?;
        Some(program)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn semver_ordering_matches_release_history() {
        let ordered = [
            "2.1.8",
            "2.1.10",
            "2.2.0",
            "2.2.1",
            "2.3.0-beta.1",
            "2.3.0-beta.2",
            "2.3.0-beta.3",
            "2.3.0",
        ];
        for pair in ordered.windows(2) {
            assert_eq!(
                compare_versions(pair[0], pair[1]),
                Some(Ordering::Less),
                "{} < {}",
                pair[0],
                pair[1]
            );
        }
        assert_eq!(compare_versions("2.3.0+build.7", "2.3.0"), Some(Ordering::Equal));
        assert_eq!(compare_versions("2.3", "2.3.0"), Some(Ordering::Equal));
        assert_eq!(compare_versions("1.0.0-alpha", "1.0.0-alpha.1"), Some(Ordering::Less));
        assert_eq!(compare_versions("1.0.0-2", "1.0.0-beta"), Some(Ordering::Less));
        assert_eq!(compare_versions("garbage", "2.3.0"), None);
        assert_eq!(compare_versions("2.3.0-", "2.3.0"), None);
        assert_eq!(compare_versions("1.2.3.4", "1.2.3"), None);
    }

    #[test]
    fn only_older_or_same_copies_are_trashed() {
        assert_eq!(decide_stray("2.3.0-beta.3", Some("2.2.0")), StrayDecision::TrashOlderOrSame);
        assert_eq!(
            decide_stray("2.3.0-beta.3", Some("2.3.0-beta.3")),
            StrayDecision::TrashOlderOrSame
        );
        assert_eq!(decide_stray("2.3.0-beta.3", Some("2.3.0")), StrayDecision::KeepNewer);
        assert_eq!(decide_stray("2.3.0", None), StrayDecision::KeepUnknown);
        assert_eq!(decide_stray("2.3.0", Some("weird")), StrayDecision::KeepUnknown);
    }

    #[test]
    fn cleanup_runs_only_from_an_installed_location() {
        let home = PathBuf::from("/Users/someone");
        let installed = [
            "/Applications/SenaPromptPet.app",
            "/Applications/Utilities/SenaPromptPet.app",
            "/Users/someone/Applications/SenaPromptPet.app",
        ];
        for p in installed {
            assert!(is_installed_location(Path::new(p), Some(&home)), "{p}");
        }
        let transient = [
            "/Volumes/SenaPromptPet/SenaPromptPet.app",
            "/private/var/folders/xy/T/AppTranslocation/ABC/d/SenaPromptPet.app",
            "/Users/someone/Downloads/SenaPromptPet.app",
            "/Users/someone/dev/src-tauri/target/release/bundle/macos/SenaPromptPet.app",
            "/Applications/a/b/SenaPromptPet.app",
            "/Applications",
        ];
        for p in transient {
            assert!(!is_installed_location(Path::new(p), Some(&home)), "{p}");
        }
        assert!(!is_installed_location(
            Path::new("/Users/someone/Applications/SenaPromptPet.app"),
            None
        ));
    }

    #[test]
    fn launch_agent_repair_detects_a_foreign_program_path() {
        let own = PathBuf::from("/Applications/SenaPromptPet.app/Contents/MacOS/sena-prompt-pet");
        assert!(!launch_agent_points_elsewhere(
            "/Applications/SenaPromptPet.app/Contents/MacOS/sena-prompt-pet",
            &own
        ));
        assert!(launch_agent_points_elsewhere(
            "/Users/someone/Applications/SenaPromptPet.app/Contents/MacOS/sena-prompt-pet",
            &own
        ));
    }
}
