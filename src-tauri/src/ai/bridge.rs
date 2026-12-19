use super::command_contract::{
    NativeStructuredJsonCommandError, NativeStructuredJsonRequest, NativeStructuredJsonResponse,
    ProviderExecutionMetadata,
};
use super::provider::{
    generate_anthropic_json, generate_gemini_ai_studio_json, generate_openai_json,
    NativeStructuredJsonCall,
};
use super::schema::schema_hash;
use crate::provider_http::{
    clean_provider_options, ensure_non_secret_provider_options, native_provider_http_client,
    NATIVE_AI_REQUEST_TIMEOUT_SECS,
};
use crate::provider_secrets::load_provider_secret;
#[cfg(test)]
use serde_json::json;
use std::time::Instant;
#[cfg(target_os = "android")]
#[tauri::command]
pub(crate) async fn native_ai_generate_json(
    app: tauri::AppHandle,
    request: NativeStructuredJsonRequest,
) -> Result<NativeStructuredJsonResponse, Box<NativeStructuredJsonCommandError>> {
    native_ai_generate_json_command(Some(&app), request).await
}

async fn native_ai_generate_json_command(
    app: Option<&tauri::AppHandle>,
    request: NativeStructuredJsonRequest,
) -> Result<NativeStructuredJsonResponse, Box<NativeStructuredJsonCommandError>> {
    let started_at = Instant::now();
    let request_context = request.clone();
    native_ai_generate_json_impl(app, request)
        .await
        .map_err(|message| {
            Box::new(native_ai_command_error(
                &request_context,
                message,
                started_at.elapsed().as_millis(),
            ))
        })
}

fn native_ai_command_error(
    request: &NativeStructuredJsonRequest,
    message: String,
    latency_ms: u128,
) -> NativeStructuredJsonCommandError {
    let incomplete_reason = message
        .strip_prefix("provider_output_incomplete:")
        .and_then(|detail| detail.split_whitespace().last())
        .filter(|reason| {
            !reason.is_empty()
                && reason.len() <= 128
                && reason.chars().all(|character| {
                    character.is_ascii_alphanumeric() || "_-./".contains(character)
                })
        })
        .map(str::to_string);
    if let Some(reason) = incomplete_reason {
        let safety_or_refusal_code = matches!(
            reason.to_ascii_lowercase().as_str(),
            "refusal" | "safety" | "content_filter" | "recitation"
        )
        .then(|| reason.clone());
        return NativeStructuredJsonCommandError {
            code: "provider_output_incomplete".to_string(),
            message: format!("Provider output was incomplete: {}", reason),
            execution_metadata: Some(ProviderExecutionMetadata {
                provider_id: request.provider_id.trim().to_string(),
                provider_request_id: None,
                requested_model_id: request.model_id.trim().to_string(),
                resolved_model_version: None,
                structured_output_mode: "json_schema".to_string(),
                schema_version: request.schema_version.clone(),
                schema_hash: schema_hash(&request.response_schema),
                finish_reason: (reason != "empty_output").then(|| reason.clone()),
                incomplete_reason: Some(reason),
                input_tokens: None,
                output_tokens: None,
                reasoning_tokens: None,
                input_bytes: request.prompt.len(),
                output_bytes: 0,
                latency_ms: latency_ms.min(u64::MAX as u128) as u64,
                retry_count: 0,
                safety_or_refusal_code,
            }),
        };
    }
    NativeStructuredJsonCommandError {
        code: "native_provider_error".to_string(),
        message,
        execution_metadata: None,
    }
}

pub(crate) async fn native_ai_generate_json_impl(
    app: Option<&tauri::AppHandle>,
    request: NativeStructuredJsonRequest,
) -> Result<NativeStructuredJsonResponse, String> {
    request.validate()?;
    let provider_id = request.provider_id.trim();
    let model_id = request.model_id.trim();
    ensure_non_secret_provider_options(&request.provider_options)?;
    let options = clean_provider_options(request.provider_options);
    let client = native_provider_http_client(NATIVE_AI_REQUEST_TIMEOUT_SECS)?;

    if provider_id == "openai" {
        let api_key = load_provider_secret(app, "llm_labeling", "openai", "api_key").await?;
        return generate_openai_json(
            &client,
            NativeStructuredJsonCall {
                model_id,
                prompt: &request.prompt,
                response_schema: request.response_schema,
                json_schema_name: &request.json_schema_name,
                schema_version: request.schema_version.as_deref(),
                options: &options,
            },
            api_key,
        )
        .await;
    }

    if provider_id == "anthropic" {
        let api_key = load_provider_secret(app, "llm_labeling", "anthropic", "api_key").await?;
        return generate_anthropic_json(
            &client,
            model_id,
            &request.prompt,
            request.response_schema,
            request.schema_version.as_deref(),
            &options,
            api_key,
        )
        .await;
    }

    if provider_id == "gemini-ai-studio" {
        let api_key =
            load_provider_secret(app, "llm_labeling", "gemini-ai-studio", "api_key").await?;
        return generate_gemini_ai_studio_json(
            &client,
            model_id,
            &request.prompt,
            request.response_schema,
            request.schema_version.as_deref(),
            &options,
            api_key,
        )
        .await;
    }

    if provider_id == "gemini-vertex" {
        return Err("Android local mode does not support gemini-vertex credential_path execution yet; use connected server mode for Vertex providers".to_string());
    }

    Err("This provider is unavailable in Android local mode".to_string())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_ai_rejects_secret_like_provider_options_before_store_lookup() {
        let error = tauri::async_runtime::block_on(native_ai_generate_json_command(
            None,
            NativeStructuredJsonRequest {
                provider_id: "openai".to_string(),
                model_id: "gpt-4.1-mini".to_string(),
                prompt: "Return JSON.".to_string(),
                response_schema: json!({ "type": "object" }),
                json_schema_name: "Smoke".to_string(),
                schema_version: None,
                provider_options: Some(json!({ "apiKey": "sk-proj-secretvalue" })),
            },
        ))
        .expect_err("secret-like provider options should fail before secure store lookup");
        assert_eq!(error.code, "native_provider_error");
        assert!(error.message.contains("secret-like"));
    }

    #[test]
    fn native_ai_incomplete_error_returns_only_sanitized_execution_metadata() {
        let request = NativeStructuredJsonRequest {
            provider_id: "openai".to_string(),
            model_id: "gpt-labeler".to_string(),
            prompt: "private novel text".to_string(),
            response_schema: json!({ "type": "object" }),
            json_schema_name: "LabelResult".to_string(),
            schema_version: Some("label-v1".to_string()),
            provider_options: None,
        };
        let error = native_ai_command_error(
            &request,
            "provider_output_incomplete: OpenAI length".to_string(),
            17,
        );
        let serialized = serde_json::to_string(&error).expect("serialize command error");
        assert_eq!(error.code, "provider_output_incomplete");
        assert_eq!(
            error
                .execution_metadata
                .as_ref()
                .and_then(|metadata| metadata.incomplete_reason.as_deref()),
            Some("length")
        );
        assert!(!serialized.contains("private novel text"));
    }
}
