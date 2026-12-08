use sena_prompt_pet_lib::device_anchor;
use sena_prompt_pet_lib::prompt_engine::{
    execute_streaming_optimization, test_model_connection, ConnectionTestRequest, OptimizeRequest,
    OFFICIAL_RELAY_MODEL_ID,
};
use std::env;
use std::fs;

#[test]
fn rust_client_end_to_end_against_live_sqlite_relay_gateway() {
    let Ok(relay_base_url) = env::var("SENA_LIVE_RELAY_URL") else {
        // Offline default (`cargo test`): skip cleanly unless live gateway URL is provided.
        return;
    };
    let expected_server_epoch_ms: u64 = env::var("SENA_EXPECTED_SERVER_EPOCH_MS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let fail_first_endpoint = env::var("SENA_UPSTREAM_FAIL_ONCE_CONTROL_URL").ok();

    // Never touch the developer's real macOS Keychain during automated E2E tests.
    env::set_var("SENA_DISABLE_DEVICE_KEYCHAIN", "1");

    let temp_dir = env::temp_dir().join(format!("sena_rust_e2e_cfg_{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp_dir);
    fs::create_dir_all(&temp_dir).expect("create temp config dir");
    device_anchor::set_runtime_config_dir(temp_dir.clone());

    tauri::async_runtime::block_on(async {
        let initial_status = device_anchor::get_device_anchor_status(Some(&temp_dir), None);
        assert!(
            initial_status.anchor_id.len() >= 16,
            "expected valid anchor_id, got {}",
            initial_status.anchor_id
        );
        assert!(
            initial_status.has_hardware_digest,
            "macOS host should produce salted hardware HMAC digest"
        );

        // 1) Rust test_model_connection -> triggers /v1/device/activate (issuing dtk1 token),
        //    calibrates Rust monotonic server clock, and verifies ping deducts 0 quota.
        let ping_res = test_model_connection(ConnectionTestRequest {
            api_base_url: relay_base_url.clone(),
            api_key: initial_status.anchor_id.clone(),
            model_name: OFFICIAL_RELAY_MODEL_ID.to_string(),
            ui_locale: "zh-CN".to_string(),
            idempotency_key: None,
        })
        .await
        .expect("Rust test_model_connection should succeed");

        assert!(ping_res.ok);
        let ping_quota = ping_res
            .relay_quota
            .expect("relay_quota must be parsed from X-Sena-Quota-* headers");
        assert_eq!(ping_quota.monthly_limit, 2);
        assert_eq!(ping_quota.monthly_used, 0);
        assert_eq!(ping_quota.monthly_remaining, 2);

        // Verify dtk1 DeviceToken is now persisted in the sealed anchor vault & clock is calibrated
        let post_activate_status = device_anchor::get_device_anchor_status(Some(&temp_dir), None);
        assert!(
            post_activate_status.has_device_token,
            "DeviceToken (dtk1.*) should be issued by SQLite gateway and sealed by Rust client"
        );
        assert!(
            post_activate_status.clock_calibrated,
            "Rust monotonic server clock must calibrate from X-Sena-Server-Time"
        );
        if expected_server_epoch_ms > 0 {
            let diff = post_activate_status
                .calibrated_server_epoch_ms
                .abs_diff(expected_server_epoch_ms);
            assert!(
                diff < 5_000,
                "Rust calibrated server clock ({}) should match gateway epoch ({}), diff={}ms",
                post_activate_status.calibrated_server_epoch_ms,
                expected_server_epoch_ms,
                diff
            );
        }

        // 2) Arm upstream to fail with HTTP 502 once: verify Rust's built-in 350ms pre-stream retry
        //    reuses the exact same X-Sena-Idempotency-Key, gateway refunds attempt #1 and settles
        //    attempt #2 with total deduction == 1!
        if let Some(ref ctrl_url) = fail_first_endpoint {
            let ctrl_resp = reqwest::Client::new()
                .post(ctrl_url)
                .send()
                .await
                .expect("arm fail_once upstream mode");
            assert!(ctrl_resp.status().is_success());
        }

        let make_opt_req = |idem: Option<String>| OptimizeRequest {
            raw_input: "请帮我写一段桌面宠物空闲陪伴台词设计提示词".to_string(),
            is_auto_role: false,
            role_id: "software_architect".to_string(),
            thinking_mode: "direct".to_string(),
            triage_mode: "off".to_string(),
            role_title: "资深桌宠交互策划".to_string(),
            role_system_spec: "输出结构化高质量提示词".to_string(),
            candidate_roles: vec![],
            ui_locale: "zh-CN".to_string(),
            api_base_url: relay_base_url.clone(),
            api_key: post_activate_status.anchor_id.clone(),
            model_name: OFFICIAL_RELAY_MODEL_ID.to_string(),
            idempotency_key: idem,
            scene: Some("panel_optimize".to_string()),
        };

        let mut acc1 = String::new();
        let mut last_quota1 = None;
        execute_streaming_optimization(make_opt_req(None), |chunk| {
            if !chunk.delta.is_empty() {
                acc1.push_str(&chunk.delta);
            }
            if chunk.relay_quota.is_some() {
                last_quota1 = chunk.relay_quota;
            }
        })
        .await
        .expect("Rust streaming optimization with 502->200 idempotent retry should succeed");

        assert!(
            acc1.contains("角色设定"),
            "expected streamed SSE content, got: {}",
            acc1
        );
        let q1 = last_quota1.expect("stream should emit relay_quota snapshot");
        assert_eq!(q1.monthly_used, 1);
        assert_eq!(q1.monthly_remaining, 1);

        // 3) Consume 2nd quota -> monthly_remaining reaches 0
        let mut last_quota2 = None;
        execute_streaming_optimization(make_opt_req(None), |chunk| {
            if chunk.relay_quota.is_some() {
                last_quota2 = chunk.relay_quota;
            }
        })
        .await
        .expect("2nd Rust streaming optimization should succeed");
        let q2 = last_quota2.expect("2nd stream should emit relay_quota snapshot");
        assert_eq!(q2.monthly_used, 2);
        assert_eq!(q2.monthly_remaining, 0);

        // 4) 3rd call hits authoritative SQLite circuit breaker -> 403 [relay_quota_exhausted]
        let mut err_quota = None;
        let third_err = execute_streaming_optimization(make_opt_req(None), |chunk| {
            if chunk.relay_quota.is_some() {
                err_quota = chunk.relay_quota;
            }
        })
        .await
        .expect_err("3rd call must be rejected by SQLite monthly quota limit");

        assert!(
            third_err.contains("relay_quota_exhausted"),
            "expected [relay_quota_exhausted] error code, got: {}",
            third_err
        );
        let eq = err_quota.expect("403 body quota snapshot must be emitted to UI");
        assert_eq!(eq.monthly_remaining, 0);
    });

    let _ = fs::remove_dir_all(&temp_dir);
}
