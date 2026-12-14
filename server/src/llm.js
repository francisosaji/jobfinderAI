'use strict';
/**
 * Optional OpenAI-compatible chat completion.
 *
 * There is no vendor SDK: one HTTPS call, used only when a key is set.
 * Supported env (first match wins for the key):
 *   LLM_API_KEY or OPENAI_API_KEY or XAI_API_KEY
 *   LLM_BASE_URL or OPENAI_BASE_URL (default https://api.openai.com/v1,
 *   or https://api.x.ai/v1 when only XAI_API_KEY is set)
 *   LLM_MODEL or OPENAI_MODEL
 * With no key, callers must use their own fallback. This module never
 * throws just because the integration is unconfigured.
 */
function llmConfig() {
  const apiKey = (process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || process.env.XAI_API_KEY || '').trim();
  let baseUrl = (process.env.LLM_BASE_URL || process.env.OPENAI_BASE_URL || '').trim();
  if (!baseUrl) {
    const xaiOnly = process.env.XAI_API_KEY && !process.env.OPENAI_API_KEY && !process.env.LLM_API_KEY;
    baseUrl = xaiOnly ? 'https://api.x.ai/v1' : 'https://api.openai.com/v1';
  }
  baseUrl = baseUrl.replace(/\/$/, '');
  const model = process.env.LLM_MODEL || process.env.OPENAI_MODEL
    || (baseUrl.includes('api.x.ai') ? 'grok-2-latest' : 'gpt-4o-mini');
  return { apiKey, baseUrl, model };
}

function llmEnabled() {
  return !!llmConfig().apiKey;
}

function parseJsonContent(content) {
  const text = String(content || '').trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { /* model wrapped the JSON */ }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

/** Returns a parsed JSON object, or null when no key is configured or the call fails. */
async function completeJson(system, user) {
  const { apiKey, baseUrl, model } = llmConfig();
  if (!apiKey) return null;
  const body = {
    model,
    temperature: 0,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  let response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    console.error('[llm] request failed:', err && err.message ? err.message : err);
    return null;
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('[llm] HTTP', response.status, detail.slice(0, 240));
    return null;
  }
  const data = await response.json().catch(() => null);
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return parseJsonContent(content);
}

module.exports = { llmConfig, llmEnabled, completeJson };
