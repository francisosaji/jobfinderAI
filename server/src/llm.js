'use strict';
/**
 * Optional OpenAI-compatible Chat Completions, including tool calling.
 *
 * There is no vendor SDK: one HTTPS call, used only when a key is set.
 * Supported env (first match wins for the key):
 *   LLM_API_KEY or MODEL_API_KEY or OPENAI_API_KEY or XAI_API_KEY
 *   Muse Spark keys look like LLM_<digits>_<secret> and are sent as-is.
 *   LLM_BASE_URL or OPENAI_BASE_URL
 *     default https://api.openai.com/v1
 *     https://api.x.ai/v1 when only XAI_API_KEY is set
 *     https://api.meta.ai/v1 for Meta Muse Spark (set LLM_BASE_URL)
 *   LLM_MODEL or OPENAI_MODEL
 *     default grok-4 on api.x.ai
 *     default muse-spark-1.3 on api.meta.ai
 *     default gpt-4o-mini otherwise
 * With no key, callers must use their own fallback. This module never
 * throws just because the integration is unconfigured.
 *
 * Muse Spark (muse-spark-1.3) is a reasoning model. A small max_tokens
 * leaves the answer empty: a call with max_tokens=200 used 196 reasoning
 * tokens and returned content null. This client never sends a max_tokens
 * below 4000 (it omits the field unless a caller sets a larger one).
 * Chat requests wait up to 45s. Empty content with no tool call is a
 * failure so the agent can use its rules fallback.
 */
const CHAT_TIMEOUT_MS = 45000;
const MIN_MAX_TOKENS = 4000;
function llmConfig() {
  const apiKey = (
    process.env.LLM_API_KEY
    || process.env.MODEL_API_KEY
    || process.env.OPENAI_API_KEY
    || process.env.XAI_API_KEY
    || ''
  ).trim();
  let baseUrl = (process.env.LLM_BASE_URL || process.env.OPENAI_BASE_URL || '').trim();
  if (!baseUrl) {
    const named = process.env.LLM_API_KEY || process.env.MODEL_API_KEY || process.env.OPENAI_API_KEY;
    const xaiOnly = process.env.XAI_API_KEY && !named;
    baseUrl = xaiOnly ? 'https://api.x.ai/v1' : 'https://api.openai.com/v1';
  }
  baseUrl = baseUrl.replace(/\/$/, '');
  let model = (process.env.LLM_MODEL || process.env.OPENAI_MODEL || '').trim();
  if (!model) {
    if (/api\.x\.ai/i.test(baseUrl)) model = 'grok-4';
    else if (/api\.meta\.ai/i.test(baseUrl)) model = 'muse-spark-1.3';
    else model = 'gpt-4o-mini';
  }
  return { apiKey, baseUrl, model };
}

function llmEnabled() {
  return !!llmConfig().apiKey;
}

function parseJsonContent(content) {
  const text = messageText({ content });
  if (!text) return null;
  try { return JSON.parse(text); } catch { /* model wrapped the JSON */ }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

function messageText(message) {
  const content = message && message.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (!part) return '';
      if (typeof part === 'string') return part;
      return part.text || part.content || '';
    }).join('').trim();
  }
  return '';
}

function chatBody(body) {
  const payload = { ...body };
  // Never cap a reasoning model at a few hundred tokens. Omit max_tokens
  // unless the caller already asked for at least 4000.
  if (payload.max_tokens == null) {
    delete payload.max_tokens;
  } else if (Number(payload.max_tokens) < MIN_MAX_TOKENS) {
    payload.max_tokens = MIN_MAX_TOKENS;
  }
  return payload;
}

/** A reasoning model can return content: null after spending the budget.
 *  That is a failed turn unless it also called a tool. */
function usableMessage(message) {
  if (!message) return null;
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (!messageText(message) && calls.length === 0) {
    console.error('[llm] null content and no tool calls; treating as failure');
    return null;
  }
  return message;
}

async function postChat(body) {
  const { apiKey, baseUrl, model } = llmConfig();
  if (!apiKey) return null;
  const payload = chatBody({ model, ...body });
  let response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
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
  const message = data && data.choices && data.choices[0] && data.choices[0].message;
  return usableMessage(message);
}

/** Returns a parsed JSON object, or null when no key is configured or the call fails. */
async function completeJson(system, user) {
  const message = await postChat({
    temperature: 0,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  });
  if (!message) return null;
  return parseJsonContent(message.content);
}

/**
 * One Chat Completions turn with optional tools.
 * Returns the assistant message ({ content, tool_calls }) or null on
 * any failure, including a missing key.
 */
async function completeChat({ messages, tools, temperature = 0.4 }) {
  const body = { temperature, messages };
  if (tools && tools.length) body.tools = tools;
  return postChat(body);
}

module.exports = { llmConfig, llmEnabled, completeJson, completeChat, messageText, CHAT_TIMEOUT_MS, MIN_MAX_TOKENS };
