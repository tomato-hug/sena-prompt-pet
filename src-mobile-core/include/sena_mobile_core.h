#ifndef SENA_MOBILE_CORE_H
#define SENA_MOBILE_CORE_H

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Returns a newly allocated UTF-8 JSON C string with engine version metadata.
 * Caller MUST free the returned string via `sena_free_string`.
 */
char *sena_engine_version_json(void);

/**
 * Runs < 1ms Stage-0 lossless denoising, D-06 secret scanner, and smart role inference.
 * Caller MUST free the returned string via `sena_free_string`.
 */
char *sena_preprocess_draft_json(const char *req_json);

/**
 * Tests LLM endpoint connectivity and returns UTF-8 JSON result.
 * Caller MUST free the returned string via `sena_free_string`.
 */
char *sena_test_connection_json(const char *req_json);

/**
 * Executes prompt compilation, `@role:` / `@triage:` resolution, and hard-token fidelity audit.
 * Caller MUST free the returned string via `sena_free_string`.
 */
char *sena_optimize_prompt_json(const char *req_json);

/**
 * Releases memory allocated by any `sena_*_json` function. Safe to pass NULL.
 */
void sena_free_string(char *ptr);

#ifdef __cplusplus
}
#endif

#endif /* SENA_MOBILE_CORE_H */
