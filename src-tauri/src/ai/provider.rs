use super::command_contract::{NativeStructuredJsonResponse, ProviderExecutionMetadata};
use super::schema::{schema_hash, standard_json_schema, supports_openai_strict_schema};
use crate::provider_http::{numeric_provider_option, provider_send_error};
use serde_json::{json, Map, Value};
use std::time::Instant;

async fn post_json(
    client: &reqwest::Client,
    provider_name: &str,
    url: String,
    headers: Vec<(&str, String)>,
    body: Value,
) -> Result<Value, String> {
    let mut request = client.post(url).json(&body);
    for (key, value) in headers {
        request = request.header(key, value);
    }
    let response = request
        .send()
        .await
        .map_err(|error| provider_send_error(provider_name, "request", error))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "{} request failed with status {}",
            provider_name,
            status.as_u16()
        ));
    }
    response
        .json::<Value>()
        .await
        .map_err(|_| format!("{} returned invalid JSON", provider_name))
}

pub(super) struct NativeStructuredJsonCall<'a> {
    pub(super) model_id: &'a str,
    pub(super) prompt: &'a str,
    pub(super) response_schema: Value,
    pub(super) json_schema_name: &'a str,
    pub(super) schema_version: Option<&'a str>,
    pub(super) options: &'a Map<String, Value>,
}

pub(super) async fn generate_openai_json(
    client: &reqwest::Client,
    call: NativeStructuredJsonCall<'_>,
    api_key: String,
) -> Result<NativeStructuredJsonResponse, String> {
    let NativeStructuredJsonCall {
        model_id,
        prompt,
        response_schema,
        json_schema_name,
        schema_version,
        options,
    } = call;
    let response_schema = standard_json_schema(response_schema);
    let response_schema_hash = schema_hash(&response_schema);
    let strict = supports_openai_strict_schema(&response_schema);
    let mut body = json!({
        "model": model_id,
        "messages": [
            { "role": "system", "content": "Return only JSON that matches the supplied schema." },
            { "role": "user", "content": prompt }
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": json_schema_name,
                "strict": strict,
                "schema": response_schema
            }
        }
    });
    if let Value::Object(ref mut map) = body {
        if let Some(temperature) = numeric_provider_option(options, "temperature") {
            map.insert("temperature".to_string(), json!(temperature));
        }
        if let Some(top_p) = numeric_provider_option(options, "topP") {
            map.insert("top_p".to_string(), json!(top_p));
        }
        if let Some(max_tokens) = numeric_provider_option(options, "maxOutputTokens") {
            map.insert(
                "max_completion_tokens".to_string(),
                json!(max_tokens as u64),
            );
        }
    }
    let started_at = Instant::now();
    let response = post_json(
        client,
        "OpenAI",
        "https://api.openai.com/v1/chat/completions".to_string(),
        vec![("Authorization", format!("Bearer {}", api_key))],
        body,
    )
    .await?;
    let finish_reason = optional_string(response.pointer("/choices/0/finish_reason"));
    let text = extract_openai_message_text(&response).unwrap_or_default();
    let incomplete_reason = finish_reason
        .clone()
        .filter(|reason| reason != "stop")
        .or_else(|| text.trim().is_empty().then(|| "empty_output".to_string()));
    if let Some(reason) = incomplete_reason {
        return Err(format!("provider_output_incomplete: OpenAI {}", reason));
    }
    Ok(NativeStructuredJsonResponse {
        execution_metadata: ProviderExecutionMetadata {
            provider_id: "openai".to_string(),
            provider_request_id: optional_string(response.get("id")),
            requested_model_id: model_id.to_string(),
            resolved_model_version: optional_string(response.get("model")),
            structured_output_mode: if strict {
                "json_schema_strict".to_string()
            } else {
                "json_schema".to_string()
            },
            schema_version: schema_version.map(str::to_string),
            schema_hash: response_schema_hash,
            finish_reason: finish_reason.clone(),
            incomplete_reason: None,
            input_tokens: optional_u64(response.pointer("/usage/prompt_tokens")),
            output_tokens: optional_u64(response.pointer("/usage/completion_tokens")),
            reasoning_tokens: optional_u64(
                response.pointer("/usage/completion_tokens_details/reasoning_tokens"),
            ),
            input_bytes: prompt.len(),
            output_bytes: text.len(),
            latency_ms: started_at.elapsed().as_millis() as u64,
            retry_count: 0,
            safety_or_refusal_code: finish_reason.filter(|reason| reason == "content_filter"),
        },
        text,
    })
}

pub(super) async fn generate_anthropic_json(
    client: &reqwest::Client,
    model_id: &str,
    prompt: &str,
    response_schema: Value,
    schema_version: Option<&str>,
    options: &Map<String, Value>,
    api_key: String,
) -> Result<NativeStructuredJsonResponse, String> {
    let max_tokens = numeric_provider_option(options, "maxOutputTokens").unwrap_or(8192.0);
    let response_schema = standard_json_schema(response_schema);
    let response_schema_hash = schema_hash(&response_schema);
    let mut body = json!({
        "model": model_id,
        "max_tokens": max_tokens as u64,
        "messages": [{ "role": "user", "content": prompt }],
        "output_config": {
            "format": {
                "type": "json_schema",
                "schema": response_schema
            }
        }
    });
    if let Value::Object(ref mut map) = body {
        if let Some(temperature) = numeric_provider_option(options, "temperature") {
            map.insert("temperature".to_string(), json!(temperature));
        }
        if let Some(top_p) = numeric_provider_option(options, "topP") {
            map.insert("top_p".to_string(), json!(top_p));
        }
    }
    let started_at = Instant::now();
    let response = post_json(
        client,
        "Anthropic",
        "https://api.anthropic.com/v1/messages".to_string(),
        vec![
            ("x-api-key", api_key),
            ("anthropic-version", "2023-06-01".to_string()),
        ],
        body,
    )
    .await?;
    let finish_reason = optional_string(response.get("stop_reason"));
    let text = extract_anthropic_message_text(&response).unwrap_or_default();
    let incomplete_reason = finish_reason
        .clone()
        .filter(|reason| reason != "end_turn" && reason != "stop_sequence")
        .or_else(|| text.trim().is_empty().then(|| "empty_output".to_string()));
    if let Some(reason) = incomplete_reason {
        return Err(format!("provider_output_incomplete: Anthropic {}", reason));
    }
    Ok(NativeStructuredJsonResponse {
        execution_metadata: ProviderExecutionMetadata {
            provider_id: "anthropic".to_string(),
            provider_request_id: optional_string(response.get("id")),
            requested_model_id: model_id.to_string(),
            resolved_model_version: optional_string(response.get("model")),
            structured_output_mode: "json_schema".to_string(),
            schema_version: schema_version.map(str::to_string),
            schema_hash: response_schema_hash,
            finish_reason,
            incomplete_reason: None,
            input_tokens: optional_u64(response.pointer("/usage/input_tokens")),
            output_tokens: optional_u64(response.pointer("/usage/output_tokens")),
            reasoning_tokens: None,
            input_bytes: prompt.len(),
            output_bytes: text.len(),
            latency_ms: started_at.elapsed().as_millis() as u64,
            retry_count: 0,
            safety_or_refusal_code: None,
        },
        text,
    })
}

pub(super) async fn generate_gemini_ai_studio_json(
    client: &reqwest::Client,
    model_id: &str,
    prompt: &str,
    response_schema: Value,
    schema_version: Option<&str>,
    options: &Map<String, Value>,
    api_key: String,
) -> Result<NativeStructuredJsonResponse, String> {
    let response_schema_hash = schema_hash(&response_schema);
    let body = gemini_generate_content_body(prompt, response_schema, options);
    let started_at = Instant::now();
    let response = post_json(
        client,
        "Gemini AI Studio",
        gemini_ai_studio_generate_content_url(model_id),
        gemini_ai_studio_headers(&api_key),
        body,
    )
    .await?;
    gemini_response(
        "gemini-ai-studio",
        model_id,
        prompt,
        schema_version,
        response_schema_hash,
        response,
        started_at.elapsed().as_millis() as u64,
    )
}

fn optional_string(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn optional_u64(value: Option<&Value>) -> Option<u64> {
    value.and_then(Value::as_u64)
}

fn extract_openai_message_text(value: &Value) -> Result<String, String> {
    let choices = value
        .get("choices")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let message = choices
        .first()
        .and_then(|choice| choice.get("message"))
        .ok_or_else(|| "OpenAI returned no message".to_string())?;
    if let Some(refusal) = message.get("refusal").and_then(Value::as_str) {
        if !refusal.trim().is_empty() {
            return Err("OpenAI refused the request".to_string());
        }
    }
    if let Some(content) = message.get("content").and_then(Value::as_str) {
        if !content.trim().is_empty() {
            return Ok(content.to_string());
        }
    }
    if let Some(parts) = message.get("content").and_then(Value::as_array) {
        let text = parts
            .iter()
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<String>();
        if !text.trim().is_empty() {
            return Ok(text);
        }
    }
    Err("OpenAI returned no message content".to_string())
}

fn extract_anthropic_message_text(value: &Value) -> Result<String, String> {
    let text = value
        .get("content")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect::<String>();
    if text.trim().is_empty() {
        Err("Anthropic returned no text content".to_string())
    } else {
        Ok(text)
    }
}

fn extract_gemini_message_text(value: &Value) -> Result<String, String> {
    let text = value
        .get("candidates")
        .and_then(Value::as_array)
        .and_then(|candidates| candidates.first())
        .and_then(|candidate| candidate.get("content"))
        .and_then(|content| content.get("parts"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect::<String>();
    if text.trim().is_empty() {
        Err("Gemini returned no text content".to_string())
    } else {
        Ok(text)
    }
}

fn gemini_response(
    provider_id: &str,
    model_id: &str,
    prompt: &str,
    schema_version: Option<&str>,
    response_schema_hash: String,
    response: Value,
    latency_ms: u64,
) -> Result<NativeStructuredJsonResponse, String> {
    let finish_reason = optional_string(response.pointer("/candidates/0/finishReason"));
    let block_reason = optional_string(response.pointer("/promptFeedback/blockReason"));
    let incomplete_reason = block_reason
        .clone()
        .or_else(|| finish_reason.clone().filter(|reason| reason != "STOP"));
    if let Some(reason) = incomplete_reason {
        return Err(format!("provider_output_incomplete: Gemini {}", reason));
    }
    let text = extract_gemini_message_text(&response).unwrap_or_default();
    if text.trim().is_empty() {
        return Err("provider_output_incomplete: Gemini empty_output".to_string());
    }
    Ok(NativeStructuredJsonResponse {
        execution_metadata: ProviderExecutionMetadata {
            provider_id: provider_id.to_string(),
            provider_request_id: optional_string(response.get("responseId")),
            requested_model_id: model_id.to_string(),
            resolved_model_version: optional_string(response.get("modelVersion")),
            structured_output_mode: "json_schema".to_string(),
            schema_version: schema_version.map(str::to_string),
            schema_hash: response_schema_hash,
            finish_reason,
            incomplete_reason: None,
            input_tokens: optional_u64(response.pointer("/usageMetadata/promptTokenCount")),
            output_tokens: optional_u64(response.pointer("/usageMetadata/candidatesTokenCount")),
            reasoning_tokens: optional_u64(response.pointer("/usageMetadata/thoughtsTokenCount")),
            input_bytes: prompt.len(),
            output_bytes: text.len(),
            latency_ms,
            retry_count: 0,
            safety_or_refusal_code: block_reason,
        },
        text,
    })
}

fn gemini_generate_content_body(
    prompt: &str,
    response_schema: Value,
    options: &Map<String, Value>,
) -> Value {
    let mut body = json!({
        "contents": [{
            "role": "user",
            "parts": [{ "text": prompt }]
        }],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": response_schema
        }
    });
    if let Some(config) = body
        .get_mut("generationConfig")
        .and_then(Value::as_object_mut)
    {
        if let Some(temperature) = numeric_provider_option(options, "temperature") {
            config.insert("temperature".to_string(), json!(temperature));
        }
        if let Some(top_p) = numeric_provider_option(options, "topP") {
            config.insert("topP".to_string(), json!(top_p));
        }
        if let Some(max_tokens) = numeric_provider_option(options, "maxOutputTokens") {
            config.insert("maxOutputTokens".to_string(), json!(max_tokens as u64));
        }
        if let Some(source) = options.get("thinkingConfig").and_then(Value::as_object) {
            let mut thinking_config = Map::new();
            if let Some(level) = source.get("thinkingLevel").and_then(Value::as_str) {
                if ["minimal", "low", "medium", "high"].contains(&level) {
                    thinking_config.insert("thinkingLevel".to_string(), json!(level));
                }
            }
            if let Some(budget) = source.get("thinkingBudget").and_then(Value::as_u64) {
                thinking_config.insert("thinkingBudget".to_string(), json!(budget));
            }
            if !thinking_config.is_empty() {
                config.insert("thinkingConfig".to_string(), Value::Object(thinking_config));
            }
        }
    }
    body
}
fn gemini_ai_studio_generate_content_url(model_id: &str) -> String {
    let normalized_model_id = model_id.strip_prefix("models/").unwrap_or(model_id);
    format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        normalized_model_id
    )
}

fn gemini_ai_studio_headers(api_key: &str) -> Vec<(&'static str, String)> {
    vec![("x-goog-api-key", api_key.to_string())]
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_gemini_ai_studio_request_without_key_in_url() {
        let url = gemini_ai_studio_generate_content_url("models/gemini-3.1-flash-lite");
        let headers = gemini_ai_studio_headers("gemini-secret");

        assert_eq!(
            url,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent"
        );
        assert!(!url.contains("key="));
        assert_eq!(
            headers,
            vec![("x-goog-api-key", "gemini-secret".to_string())]
        );
    }

    #[test]
    fn forwards_only_supported_gemini_thinking_policy_fields() {
        let mut options = Map::new();
        options.insert(
            "thinkingConfig".to_string(),
            json!({ "thinkingLevel": "minimal", "ignored": "value" }),
        );
        let body = gemini_generate_content_body("label", json!({ "type": "OBJECT" }), &options);

        assert_eq!(
            body.pointer("/generationConfig/thinkingConfig"),
            Some(&json!({ "thinkingLevel": "minimal" })),
        );
        assert!(body.pointer("/generationConfig/temperature").is_none());
    }

    #[test]
    fn rejects_incomplete_gemini_output_before_json_parsing() {
        let error = gemini_response(
            "gemini-ai-studio",
            "gemini-flash",
            "label",
            Some("chapter-labeling-result-v1"),
            "sha256:test".to_string(),
            json!({
                "candidates": [{
                    "finishReason": "MAX_TOKENS",
                    "content": { "parts": [{ "text": "{\"partial\":true" }] }
                }]
            }),
            3,
        )
        .expect_err("truncated Gemini output must fail before parsing");

        assert!(error.contains("provider_output_incomplete"));
        assert!(error.contains("MAX_TOKENS"));
    }

    #[test]
    fn returns_native_provider_execution_metadata_for_complete_gemini_output() {
        let response = gemini_response(
            "gemini-ai-studio",
            "gemini-flash",
            "label",
            Some("chapter-labeling-result-v1"),
            "sha256:test".to_string(),
            json!({
                "responseId": "request-1",
                "modelVersion": "gemini-flash-2026-07-11",
                "candidates": [{
                    "finishReason": "STOP",
                    "content": { "parts": [{ "text": "{\"ok\":true}" }] }
                }],
                "usageMetadata": {
                    "promptTokenCount": 7,
                    "candidatesTokenCount": 5,
                    "thoughtsTokenCount": 2
                }
            }),
            4,
        )
        .expect("complete Gemini output should return metadata");

        assert_eq!(response.text, "{\"ok\":true}");
        assert_eq!(
            response.execution_metadata.finish_reason.as_deref(),
            Some("STOP")
        );
        assert_eq!(response.execution_metadata.input_tokens, Some(7));
        assert_eq!(response.execution_metadata.output_tokens, Some(5));
        assert_eq!(response.execution_metadata.reasoning_tokens, Some(2));
    }
}
