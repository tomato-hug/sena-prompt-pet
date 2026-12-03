use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const DEFAULT_CONFIG: &str = include_str!("../../src/companion/default.json");
const MAX_CONFIG_BYTES: u64 = 256 * 1024;
const ENABLED_FILENAME: &str = "companion-enabled.json";
static TEMP_ID: AtomicU64 = AtomicU64::new(0);

pub fn config_path(dir: &Path) -> PathBuf {
    dir.join("companion.json")
}

pub fn stamp(dir: &Path) -> io::Result<String> {
    let meta = match fs::metadata(config_path(dir)) {
        Ok(meta) => meta,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok("missing".into()),
        Err(err) => return Err(err),
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!(
            "{}-{}-{}-{}-{}-{}",
            meta.ino(),
            meta.len(),
            meta.mtime(),
            meta.mtime_nsec(),
            meta.ctime(),
            meta.ctime_nsec()
        ))
    }
    #[cfg(not(unix))]
    {
        Ok(format!("{}-{:?}", meta.len(), meta.modified()?))
    }
}

fn read_bounded(path: &Path, limit: u64) -> io::Result<String> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // A misplaced FIFO must not wait for a writer while checking its type.
        options.custom_flags(0x0004); // Darwin O_NONBLOCK
    }
    let file = options.open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() > limit {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "companion file is not a regular file within the size limit",
        ));
    }
    // The file may grow between metadata() and read().
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "companion file exceeds the size limit",
        ));
    }
    String::from_utf8(bytes).map_err(|err| io::Error::new(ErrorKind::InvalidData, err))
}

/// Publish a complete file in the target directory. A hard link installs the
/// default only if the user's path is still absent when the write completes.
fn publish(path: &Path, value: &[u8], replace: bool) -> io::Result<()> {
    let dir = path.parent().ok_or(ErrorKind::InvalidInput)?;
    fs::create_dir_all(dir)?;
    let (temp, mut file) = loop {
        let id = TEMP_ID.fetch_add(1, Ordering::Relaxed);
        let temp = dir.join(format!(".sena-companion-{}-{id}.tmp", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&temp) {
            Ok(file) => break (temp, file),
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    };
    let result = (|| {
        file.write_all(value)?;
        file.sync_all()?;
        drop(file);
        if replace {
            fs::rename(&temp, path)
        } else {
            match fs::hard_link(&temp, path) {
                Err(err) if err.kind() == ErrorKind::AlreadyExists => Ok(()),
                result => result,
            }
        }
    })();
    let _ = fs::remove_file(temp);
    result
}

#[derive(Default)]
pub struct ConfigReader {
    seen_user_file: bool,
}

impl ConfigReader {
    pub fn read(&mut self, dir: &Path) -> io::Result<String> {
        let path = config_path(dir);
        match read_bounded(&path, MAX_CONFIG_BYTES) {
            Err(err) if err.kind() == ErrorKind::NotFound && !self.seen_user_file => {
                publish(&path, DEFAULT_CONFIG.as_bytes(), false)?;
                self.seen_user_file = true;
                read_bounded(&path, MAX_CONFIG_BYTES)
            }
            result => {
                // Editors can momentarily rename or truncate a file during a
                // save. Only seed on first use. The webview keeps its last
                // validated config on a read or schema error.
                self.seen_user_file |= result.is_ok()
                    || result
                        .as_ref()
                        .is_err_and(|err| err.kind() == ErrorKind::InvalidData);
                result
            }
        }
    }
}

pub fn load_enabled(dir: &Path) -> bool {
    match read_bounded(&dir.join(ENABLED_FILENAME), 16) {
        Ok(raw) => serde_json::from_str::<bool>(&raw).unwrap_or(false),
        Err(err) => err.kind() == ErrorKind::NotFound,
    }
}

pub fn save_enabled(dir: &Path, enabled: bool) -> io::Result<()> {
    publish(
        &dir.join(ENABLED_FILENAME),
        if enabled { b"true" } else { b"false" },
        true,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            let id = TEMP_ID.fetch_add(1, Ordering::Relaxed);
            let path =
                std::env::temp_dir().join(format!("sena-companion-{}-{id}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn concurrent_first_reads_publish_a_complete_default_and_preserve_user_edits() {
        let dir = TestDir::new();
        std::thread::scope(|scope| {
            for _ in 0..6 {
                scope.spawn(|| {
                    assert_eq!(
                        ConfigReader::default().read(&dir.0).unwrap(),
                        DEFAULT_CONFIG
                    )
                });
            }
        });
        let path = config_path(&dir.0);
        fs::write(&path, "user edit").unwrap();
        let mut reader = ConfigReader::default();
        assert_eq!(reader.read(&dir.0).unwrap(), "user edit");
        fs::remove_file(&path).unwrap();
        assert_eq!(reader.read(&dir.0).unwrap_err().kind(), ErrorKind::NotFound);
        assert!(!path.exists());
        fs::write(&path, "replaced by editor").unwrap();
        assert_eq!(reader.read(&dir.0).unwrap(), "replaced by editor");
    }

    #[test]
    fn limits_apply_before_editor_data_enters_the_webview() {
        let dir = TestDir::new();
        let path = config_path(&dir.0);
        fs::write(&path, vec![b'a'; MAX_CONFIG_BYTES as usize + 1]).unwrap();
        assert_eq!(
            ConfigReader::default().read(&dir.0).unwrap_err().kind(),
            ErrorKind::InvalidData
        );
        assert_eq!(path.metadata().unwrap().len(), MAX_CONFIG_BYTES + 1);
    }

    #[test]
    fn preference_is_a_separate_boolean_and_invalid_existing_state_fails_closed() {
        let dir = TestDir::new();
        assert!(load_enabled(&dir.0));
        save_enabled(&dir.0, false).unwrap();
        assert!(!load_enabled(&dir.0));
        save_enabled(&dir.0, true).unwrap();
        assert!(load_enabled(&dir.0));
        assert!(!config_path(&dir.0).exists());
        fs::write(dir.0.join(ENABLED_FILENAME), "{").unwrap();
        assert!(!load_enabled(&dir.0));
    }
}
