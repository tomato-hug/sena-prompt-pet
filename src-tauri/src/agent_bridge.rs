use crate::audio_engine::SfxCue;
use crate::SharedAppState;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream};
#[cfg(unix)]
use std::os::unix::net::{UnixListener, UnixStream};
#[cfg(unix)]
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const AGENT_BRIDGE_PORT: u16 = 27431;
pub const AGENT_BRIDGE_UNIX_SOCK: &str = "/tmp/sena-agent-bridge.sock";
const MAX_HTTP_REQ_BYTES: usize = 4096;
const MAX_AGENT_CHARS: usize = 18;
const MAX_MESSAGE_CHARS: usize = 42;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentStatusKind {
    Thinking,
    Waiting,
    Done,
    Error,
    Idle,
}

impl AgentStatusKind {
    pub fn from_raw(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "thinking" | "running" | "coding" | "working" | "start" => Some(Self::Thinking),
            "waiting" | "confirm" | "permission" | "input" | "awaiting_confirmation"
            | "notification" => Some(Self::Waiting),
            "done" | "completed" | "complete" | "success" | "stop" | "happy" => Some(Self::Done),
            "error" | "err" | "failed" | "fail" => Some(Self::Error),
            "idle" | "clear" | "reset" => Some(Self::Idle),
            _ => None,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Thinking => "thinking",
            Self::Waiting => "waiting",
            Self::Done => "done",
            Self::Error => "error",
            Self::Idle => "idle",
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingAgentEvent {
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default, alias = "msg")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizedAgentEvent {
    pub status: AgentStatusKind,
    pub agent: Option<String>,
    pub message: Option<String>,
}

fn sanitize_plain_text(raw: &str, max_chars: usize) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .filter(|&c| c != '<' && c != '>')
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if cleaned.is_empty() {
        return None;
    }
    let count = cleaned.chars().count();
    if count <= max_chars {
        Some(cleaned)
    } else {
        let truncated: String = cleaned.chars().take(max_chars.saturating_sub(1)).collect();
        Some(format!("{truncated}…"))
    }
}

impl IncomingAgentEvent {
    pub fn validate(self) -> Result<SanitizedAgentEvent, &'static str> {
        let status = AgentStatusKind::from_raw(&self.status).ok_or("unsupported status")?;
        let agent = self
            .agent
            .as_deref()
            .and_then(|s| sanitize_plain_text(s, MAX_AGENT_CHARS));
        let message = self
            .message
            .as_deref()
            .and_then(|s| sanitize_plain_text(s, MAX_MESSAGE_CHARS));
        Ok(SanitizedAgentEvent {
            status,
            agent,
            message,
        })
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query_event(query: &str) -> IncomingAgentEvent {
    let mut ev = IncomingAgentEvent::default();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = match pair.split_once('=') {
            Some((k, v)) => (percent_decode(k), percent_decode(v)),
            None => (percent_decode(pair), String::new()),
        };
        match k.as_str() {
            "status" | "state" => ev.status = v,
            "agent" | "source" => ev.agent = Some(v),
            "msg" | "message" | "text" => ev.message = Some(v),
            _ => {}
        }
    }
    ev
}

#[derive(Debug, PartialEq, Eq)]
pub enum ParsedHttpOutcome {
    HealthCheck,
    Event(SanitizedAgentEvent),
    ForbiddenOrigin,
    NotFound,
    BadRequest(&'static str),
}

pub fn parse_http_agent_request(raw: &[u8]) -> ParsedHttpOutcome {
    let text = String::from_utf8_lossy(raw);
    let (head, body) = match text.split_once("\r\n\r\n") {
        Some((h, b)) => (h, b),
        None => match text.split_once("\n\n") {
            Some((h, b)) => (h, b),
            None => return ParsedHttpOutcome::BadRequest("incomplete http header"),
        },
    };

    let mut lines = head.lines();
    let Some(req_line) = lines.next() else {
        return ParsedHttpOutcome::BadRequest("empty request line");
    };
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");

    // Reject cross-origin browser requests (CSRF / webpage probing protection)
    for header in lines {
        if let Some((name, val)) = header.split_once(':') {
            let lower_name = name.trim().to_ascii_lowercase();
            let trimmed_val = val.trim().to_ascii_lowercase();
            if lower_name == "origin"
                && !trimmed_val.is_empty()
                && trimmed_val != "tauri://localhost"
                && trimmed_val != "http://tauri.localhost"
            {
                return ParsedHttpOutcome::ForbiddenOrigin;
            }
            if lower_name == "sec-fetch-site" && trimmed_val == "cross-site" {
                return ParsedHttpOutcome::ForbiddenOrigin;
            }
        }
    }

    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (target, ""),
    };

    if method.eq_ignore_ascii_case("GET") && (path == "/health" || path == "/ping") {
        return ParsedHttpOutcome::HealthCheck;
    }

    if path != "/agent-event" && path != "/notify" {
        return ParsedHttpOutcome::NotFound;
    }

    let incoming = if method.eq_ignore_ascii_case("GET") {
        parse_query_event(query)
    } else if method.eq_ignore_ascii_case("POST") {
        let trimmed_body = body.trim_matches(char::from(0)).trim();
        if trimmed_body.is_empty() {
            parse_query_event(query)
        } else {
            match serde_json::from_str::<IncomingAgentEvent>(trimmed_body) {
                Ok(mut parsed) => {
                    if parsed.status.is_empty() && !query.is_empty() {
                        let q = parse_query_event(query);
                        if !q.status.is_empty() {
                            parsed.status = q.status;
                        }
                    }
                    parsed
                }
                Err(_) => return ParsedHttpOutcome::BadRequest("invalid json payload"),
            }
        }
    } else {
        return ParsedHttpOutcome::BadRequest("unsupported http method");
    };

    match incoming.validate() {
        Ok(valid) => ParsedHttpOutcome::Event(valid),
        Err(reason) => ParsedHttpOutcome::BadRequest(reason),
    }
}

fn write_json_response<W: Write>(stream: &mut W, status_line: &str, json_body: &str) {
    let resp = format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{json_body}",
        json_body.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

pub fn dispatch_agent_event(app: &AppHandle, event: &SanitizedAgentEvent) -> bool {
    let state = app.state::<SharedAppState>();
    let comp_enabled = state
        .activity
        .lock()
        .map(|g| g.preference)
        .unwrap_or(true);
    let bridge_enabled = state
        .user_prefs
        .lock()
        .map(|g| g.agent_bridge_enabled)
        .unwrap_or(true);

    if !comp_enabled || !bridge_enabled {
        return false;
    }

    match event.status {
        AgentStatusKind::Done => state.audio.trigger(SfxCue::OptimizeDone),
        AgentStatusKind::Waiting => state.audio.trigger(SfxCue::PetPat),
        AgentStatusKind::Error => state.audio.trigger(SfxCue::PanelOpen),
        AgentStatusKind::Thinking | AgentStatusKind::Idle => {}
    }

    let _ = app.emit("sena://agent-status", event);
    true
}

fn handle_http_io<S: Read + Write>(mut stream: S, on_event: &dyn Fn(&SanitizedAgentEvent) -> bool) {
    let mut buf = [0u8; MAX_HTTP_REQ_BYTES];
    let mut total = 0usize;
    loop {
        match stream.read(&mut buf[total..]) {
            Ok(0) => break,
            Ok(n) => {
                total += n;
                if total >= MAX_HTTP_REQ_BYTES {
                    break;
                }
                let slice = &buf[..total];
                if let Some(hdr_end) = slice
                    .windows(4)
                    .position(|w| w == b"\r\n\r\n")
                    .map(|p| p + 4)
                {
                    let head_str = String::from_utf8_lossy(&slice[..hdr_end]);
                    let content_len = head_str
                        .lines()
                        .find_map(|line| {
                            let (k, v) = line.split_once(':')?;
                            if k.trim().eq_ignore_ascii_case("content-length") {
                                v.trim().parse::<usize>().ok()
                            } else {
                                None
                            }
                        })
                        .unwrap_or(0);
                    if total >= hdr_end + content_len.min(MAX_HTTP_REQ_BYTES - hdr_end) {
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }

    if total == 0 {
        return;
    }

    match parse_http_agent_request(&buf[..total]) {
        ParsedHttpOutcome::HealthCheck => {
            write_json_response(&mut stream, "200 OK", r#"{"ok":true,"service":"sena-agent-bridge"}"#);
        }
        ParsedHttpOutcome::Event(ev) => {
            let delivered = on_event(&ev);
            if delivered {
                write_json_response(&mut stream, "200 OK", r#"{"ok":true,"delivered":true}"#);
            } else {
                write_json_response(&mut stream, "200 OK", r#"{"ok":true,"delivered":false}"#);
            }
        }
        ParsedHttpOutcome::ForbiddenOrigin => {
            write_json_response(&mut stream, "403 Forbidden", r#"{"ok":false,"error":"forbidden origin"}"#);
        }
        ParsedHttpOutcome::NotFound => {
            write_json_response(&mut stream, "404 Not Found", r#"{"ok":false,"error":"not found"}"#);
        }
        ParsedHttpOutcome::BadRequest(msg) => {
            let body = format!(r#"{{"ok":false,"error":"{msg}"}}"#);
            write_json_response(&mut stream, "400 Bad Request", &body);
        }
    }
}

pub fn spawn_loopback_listener(app: AppHandle) {
    let app_tcp = app.clone();
    std::thread::Builder::new()
        .name("sena-agent-tcp".to_string())
        .spawn(move || {
            let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, AGENT_BRIDGE_PORT);
            let Ok(listener) = TcpListener::bind(addr) else {
                return;
            };
            for incoming in listener.incoming().flatten() {
                let _ = incoming.set_read_timeout(Some(Duration::from_millis(1800)));
                let _ = incoming.set_write_timeout(Some(Duration::from_millis(1800)));
                let app_ref = &app_tcp;
                handle_http_io(incoming, &|ev| dispatch_agent_event(app_ref, ev));
            }
        })
        .ok();

    #[cfg(unix)]
    {
        std::thread::Builder::new()
            .name("sena-agent-uds".to_string())
            .spawn(move || {
                let sock_path = Path::new(AGENT_BRIDGE_UNIX_SOCK);
                if sock_path.exists() {
                    if UnixStream::connect(sock_path).is_ok() {
                        return;
                    }
                    let _ = std::fs::remove_file(sock_path);
                }
                let Ok(listener) = UnixListener::bind(sock_path) else {
                    return;
                };
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = std::fs::set_permissions(
                        sock_path,
                        std::fs::Permissions::from_mode(0o600),
                    );
                }
                for incoming in listener.incoming().flatten() {
                    let _ = incoming.set_read_timeout(Some(Duration::from_millis(1800)));
                    let _ = incoming.set_write_timeout(Some(Duration::from_millis(1800)));
                    let app_ref = &app;
                    handle_http_io(incoming, &|ev| dispatch_agent_event(app_ref, ev));
                }
            })
            .ok();
    }
}

fn send_event_over_stream<S: Read + Write>(
    mut stream: S,
    payload: &SanitizedAgentEvent,
) -> Result<(), String> {
    let body = serde_json::to_string(payload).map_err(|e| e.to_string())?;
    let req = format!(
        "POST /agent-event HTTP/1.1\r\nHost: 127.0.0.1:{AGENT_BRIDGE_PORT}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;

    let mut resp = [0u8; 256];
    let n = stream.read(&mut resp).unwrap_or(0);
    let line = String::from_utf8_lossy(&resp[..n]);
    if line.starts_with("HTTP/1.1 200") || line.starts_with("HTTP/1.0 200") {
        Ok(())
    } else {
        Err(format!("星奈返回非预期响应: {}", line.lines().next().unwrap_or("")))
    }
}

#[cfg(unix)]
pub fn send_unix_socket_event(sock_path: &Path, payload: &SanitizedAgentEvent) -> Result<(), String> {
    let stream = UnixStream::connect(sock_path).map_err(|e| e.to_string())?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    send_event_over_stream(stream, payload)
}

pub fn send_loopback_event(port: u16, payload: &SanitizedAgentEvent) -> Result<(), String> {
    let addr = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port));
    let stream = TcpStream::connect_timeout(&addr, Duration::from_millis(450))
        .map_err(|e| format!("无法连接星奈本机监听端口 127.0.0.1:{port}: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    send_event_over_stream(stream, payload)
}

/// Checks CLI arguments before Tauri GUI initialization.
/// Supports:
///   `sena-prompt-pet --notify <thinking|waiting|done|error|idle> [message] [--agent <name>]`
/// Prefers owner-restricted Unix domain socket (`/tmp/sena-agent-bridge.sock`, works even inside
/// network-disabled AI coding sandboxes) with automatic fallback to `127.0.0.1:27431`.
pub fn try_handle_cli_args<I, S>(args: I) -> Option<i32>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let collected: Vec<String> = args.into_iter().map(|s| s.as_ref().to_string()).collect();
    let notify_idx = collected
        .iter()
        .position(|a| a == "--notify" || a == "--agent-status")?;

    let raw_status = collected
        .get(notify_idx + 1)
        .cloned()
        .unwrap_or_else(|| "done".to_string());

    let mut agent: Option<String> = None;
    let mut msg_parts: Vec<String> = Vec::new();
    let mut i = notify_idx + 2;
    while i < collected.len() {
        if collected[i] == "--agent" {
            if let Some(val) = collected.get(i + 1) {
                agent = Some(val.clone());
                i += 2;
                continue;
            }
        }
        msg_parts.push(collected[i].clone());
        i += 1;
    }

    let incoming = IncomingAgentEvent {
        status: raw_status,
        agent,
        message: if msg_parts.is_empty() {
            None
        } else {
            Some(msg_parts.join(" "))
        },
    };

    match incoming.validate() {
        Ok(valid) => {
            #[cfg(unix)]
            {
                if send_unix_socket_event(Path::new(AGENT_BRIDGE_UNIX_SOCK), &valid).is_ok() {
                    return Some(0);
                }
            }
            let _ = send_loopback_event(AGENT_BRIDGE_PORT, &valid);
            Some(0)
        }
        Err(_) => Some(2),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn parses_get_and_post_requests_and_blocks_browser_origins() {
        let get_raw = b"GET /agent-event?status=completed&agent=Claude+Code&msg=%E7%B7%A8%E8%AD%AF%E9%80%9A%E9%81%8E HTTP/1.1\r\nHost: 127.0.0.1:27431\r\n\r\n";
        assert_eq!(
            parse_http_agent_request(get_raw),
            ParsedHttpOutcome::Event(SanitizedAgentEvent {
                status: AgentStatusKind::Done,
                agent: Some("Claude Code".to_string()),
                message: Some("編譯通過".to_string()),
            })
        );

        let body = r#"{"status":"awaiting_confirmation","agent":"Codex","msg":"需要授權執行測試 <script>"}"#;
        let post_raw = format!(
            "POST /agent-event HTTP/1.1\r\nHost: 127.0.0.1:27431\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        assert_eq!(
            parse_http_agent_request(post_raw.as_bytes()),
            ParsedHttpOutcome::Event(SanitizedAgentEvent {
                status: AgentStatusKind::Waiting,
                agent: Some("Codex".to_string()),
                message: Some("需要授權執行測試 script".to_string()),
            })
        );

        let csrf_raw = b"POST /agent-event?status=done HTTP/1.1\r\nHost: 127.0.0.1:27431\r\nOrigin: https://evil.example.com\r\n\r\n";
        assert_eq!(
            parse_http_agent_request(csrf_raw),
            ParsedHttpOutcome::ForbiddenOrigin
        );
    }

    struct DuplexEnd {
        rx: std::sync::mpsc::Receiver<Vec<u8>>,
        tx: std::sync::mpsc::Sender<Vec<u8>>,
        pending: std::collections::VecDeque<u8>,
    }

    impl Read for DuplexEnd {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.pending.is_empty() {
                match self.rx.recv_timeout(Duration::from_millis(800)) {
                    Ok(chunk) => self.pending.extend(chunk),
                    Err(_) => return Ok(0),
                }
            }
            let n = buf.len().min(self.pending.len());
            for slot in buf.iter_mut().take(n) {
                *slot = self.pending.pop_front().unwrap();
            }
            Ok(n)
        }
    }

    impl Write for DuplexEnd {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            let _ = self.tx.send(buf.to_vec());
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn http_wireframe_round_trip_and_cli_arg_filter_work_deterministically() {
        assert_eq!(try_handle_cli_args(["sena-prompt-pet"]), None);
        assert_eq!(
            try_handle_cli_args(["sena-prompt-pet", "--notify", "unknown_state"]),
            Some(2)
        );

        let (c2s_tx, c2s_rx) = std::sync::mpsc::channel();
        let (s2c_tx, s2c_rx) = std::sync::mpsc::channel();
        let client_end = DuplexEnd {
            rx: s2c_rx,
            tx: c2s_tx,
            pending: std::collections::VecDeque::new(),
        };
        let server_end = DuplexEnd {
            rx: c2s_rx,
            tx: s2c_tx,
            pending: std::collections::VecDeque::new(),
        };

        let captured: Arc<Mutex<Option<SanitizedAgentEvent>>> = Arc::new(Mutex::new(None));
        let captured_srv = Arc::clone(&captured);

        let handle = std::thread::spawn(move || {
            handle_http_io(server_end, &|ev| {
                *captured_srv.lock().unwrap() = Some(ev.clone());
                true
            });
        });

        let outbound = SanitizedAgentEvent {
            status: AgentStatusKind::Done,
            agent: Some("Claude Code".to_string()),
            message: Some("全部測試已通過".to_string()),
        };
        send_event_over_stream(client_end, &outbound).unwrap();
        handle.join().unwrap();

        assert_eq!(*captured.lock().unwrap(), Some(outbound));
    }
}
