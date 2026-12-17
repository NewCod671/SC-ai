const DEFAULT_BASE_URL = "http://127.0.0.1:1234";
const DEFAULT_CHAT_MODEL = "qwen3.5-9b";
const DEFAULT_COLAB_MODEL = "Qwen/Qwen3.5-9B";
const DEFAULT_EMBED_MODEL = "text-embedding-bge-m3";
const DEFAULT_COLAB_EMBED_MODEL = "BAAI/bge-m3";
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_COLAB_TIMEOUT_MS = 180_000;

function isLoopbackHostname(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "::1" || host === "0:0:0:0:0:0:0:1" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

export function resolveLLMConfig(env = process.env) {
  const provider = String(env.LLM_PROVIDER || "local").trim().toLowerCase();
  const isColab = provider === "colab";
  const rawBaseUrl = env.LLM_BASE_URL !== undefined ? env.LLM_BASE_URL : (isColab ? "" : DEFAULT_BASE_URL);
  const baseUrl = String(rawBaseUrl || "").trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
  const apiKey = String(env.LLM_API_KEY || "").trim();
  const model = String(env.LLM_MODEL || (isColab ? DEFAULT_COLAB_MODEL : DEFAULT_CHAT_MODEL)).trim();
  const embeddingModel = String(env.LLM_EMBED_MODEL || (isColab ? DEFAULT_COLAB_EMBED_MODEL : DEFAULT_EMBED_MODEL)).trim();
  const defaultTimeout = isColab ? DEFAULT_COLAB_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(1_000, Number(env.LLM_TIMEOUT_MS) || defaultTimeout);
  return { provider, baseUrl, apiKey, model, embeddingModel, timeoutMs };
}

export function assertLocalLLMUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("LLM_BASE_URL must be a valid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("LLM_BASE_URL must use HTTP or HTTPS");
  }
  if (!isLoopbackHostname(parsed.hostname)) {
    throw new Error("Remote AI endpoints are disabled. LLM_BASE_URL must resolve to loopback.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials must not be embedded in LLM_BASE_URL");
  }
  return parsed;
}

export function assertColabLLMUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    throw new Error("LLM_BASE_URL must be a valid HTTPS Colab tunnel URL");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials must not be embedded in LLM_BASE_URL");
  }
  if (parsed.protocol === "https:") return parsed;
  if (parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname)) return parsed;
  throw new Error("Colab LLM_BASE_URL must use HTTPS (or loopback HTTP for testing)");
}

function endpoint(baseUrl, path) {
  return `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

function buildHeaders(config) {
  const headers = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  if (config.provider === "colab") {
    headers["ngrok-skip-browser-warning"] = "true";
    headers["X-Pinggy-No-Screen"] = "1";
  }
  return headers;
}

function stripThinkingTags(text) {
  return String(text ?? "")
    .replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, "")
    .replace(/^\s*<think>[\s\S]*$/i, "")
    .trim();
}

async function requestJson(url, body, { fetchImpl, timeoutMs, headers = { "Content-Type": "application/json" } }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload?.error?.message || payload?.detail || payload?.message || `HTTP ${response.status}`;
      throw new Error(`AI request failed: ${detail}`);
    }
    return payload;
  } catch (error) {
    if (error?.name === "AbortError" || error?.name === "TimeoutError") {
      throw new Error(`AI request timed out after ${Math.round(timeoutMs / 1000)} seconds. Please retry.`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeOpenAiUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  return {
    ...usage,
    ...(Number.isFinite(usage.prompt_tokens) && !Number.isFinite(usage.input_tokens) ? { input_tokens: usage.prompt_tokens } : {}),
    ...(Number.isFinite(usage.completion_tokens) && !Number.isFinite(usage.total_output_tokens) ? { total_output_tokens: usage.completion_tokens } : {}),
  };
}

async function requestColabChat(url, body, { fetchImpl, timeoutMs, headers }) {
  const controller = new AbortController();
  let idleTimer = null;
  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), timeoutMs);
  };
  const maxTotalMs = Math.max(timeoutMs * 4, 600_000);
  const hardTimer = setTimeout(() => controller.abort(), maxTotalMs);
  resetIdleTimer();
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { ...headers, Accept: "text/event-stream, application/json", "X-Async-Job": "1" },
      body: JSON.stringify({ ...body, stream: true, async_job: true }),
      signal: controller.signal,
    });
    const contentType = String(response.headers?.get("content-type") || "").toLowerCase();
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const detail = payload?.error?.message || payload?.detail || payload?.message || `HTTP ${response.status}`;
      const hint = (response.status === 504 || response.status === 524 || /proxy read timeout/i.test(String(detail)))
        ? " (Ensure the latest SC_Colab_LLM_Server.ipynb is running on Colab and the app server was restarted.)"
        : "";
      throw new Error(`AI request failed: ${detail}${hint}`);
    }
    if (response.status === 202) {
      const accepted = await response.json().catch(() => ({}));
      const jobId = String(accepted?.job_id || "").trim();
      if (!jobId) throw new Error("AI request failed: Colab server returned 202 without job_id.");
      const baseOrigin = url.replace(/\/v1\/chat\/completions(?:\?.*)?$/i, "");
      const jobUrl = endpoint(baseOrigin, `/v1/chat/jobs/${encodeURIComponent(jobId)}`);
      const startedAt = Date.now();
      while (Date.now() - startedAt < maxTotalMs) {
        resetIdleTimer();
        await new Promise(resolve => setTimeout(resolve, 2000));
        const pollController = new AbortController();
        const pollTimer = setTimeout(() => pollController.abort(), 30_000);
        let pollRes;
        try {
          pollRes = await fetchImpl(jobUrl, { method: "GET", headers, signal: pollController.signal });
        } finally {
          clearTimeout(pollTimer);
        }
        const pollPayload = await pollRes.json().catch(() => ({}));
        if (!pollRes.ok) {
          const detail = pollPayload?.error?.message || pollPayload?.detail || pollPayload?.message || `HTTP ${pollRes.status}`;
          throw new Error(`AI request failed: ${detail}`);
        }
        if (pollPayload?.status === "done") {
          const result = pollPayload.result || {};
          return { ...result, usage: normalizeOpenAiUsage(result?.usage) };
        }
        if (pollPayload?.status === "error") {
          throw new Error(`AI request failed: ${pollPayload?.error || "Colab job failed"}`);
        }
      }
      throw new Error(`AI request timed out after ${Math.round(maxTotalMs / 1000)} seconds. Please retry.`);
    }
    if (contentType.includes("text/event-stream") && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let content = "";
      let model = "";
      let usage = null;
      try {
        while (true) {
          const { value, done } = await reader.read();
          resetIdleTimer();
          buffer += decoder.decode(value, { stream: !done });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          if (done && buffer.trim()) lines.push(buffer);
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;
            let chunk;
            try { chunk = JSON.parse(dataStr); } catch { continue; }
            if (chunk?.error) {
              throw new Error(`AI request failed: ${chunk.error?.message || String(chunk.error)}`);
            }
            if (chunk.model) model = chunk.model;
            if (chunk.usage) usage = normalizeOpenAiUsage(chunk.usage);
            const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
            if (typeof delta === "string") content += delta;
          }
          if (done) break;
        }
      } finally {
        reader.releaseLock();
      }
      return { choices: [{ message: { content } }], model, usage };
    }
    const payload = await response.json().catch(() => ({}));
    return { ...payload, usage: normalizeOpenAiUsage(payload?.usage) };
  } catch (error) {
    if (error?.name === "AbortError" || error?.name === "TimeoutError") {
      throw new Error(`AI request timed out after ${Math.round(timeoutMs / 1000)} seconds. Please retry.`);
    }
    throw error;
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    clearTimeout(hardTimer);
  }
}

export async function llmStatus({ env = process.env, fetchImpl = fetch } = {}) {
  const config = resolveLLMConfig(env);
  if (config.provider !== "local" && config.provider !== "colab") {
    return { provider: config.provider, configured: false, reachable: false, loopbackOnly: false, model: config.model || null, embeddingModel: config.embeddingModel || null, reason: "Only local or colab providers are enabled in this gateway." };
  }
  const isColab = config.provider === "colab";
  try {
    if (isColab) assertColabLLMUrl(config.baseUrl);
    else assertLocalLLMUrl(config.baseUrl);
  } catch (error) {
    return { provider: config.provider, configured: false, reachable: false, loopbackOnly: !isColab, model: config.model || null, embeddingModel: config.embeddingModel || null, reason: error.message };
  }
  let reachable = false;
  let models = [];
  let reason = null;
  try {
    const reqHeaders = {};
    if (config.apiKey) reqHeaders.Authorization = `Bearer ${config.apiKey}`;
    if (isColab) {
      reqHeaders["ngrok-skip-browser-warning"] = "true";
      reqHeaders["X-Pinggy-No-Screen"] = "1";
    }
    const response = await fetchImpl(endpoint(config.baseUrl, "/v1/models"), { method: "GET", headers: reqHeaders, signal: AbortSignal.timeout(isColab ? 5_000 : 3_000) });
    reachable = response.ok;
    if (reachable) {
      const payload = await response.json().catch(() => ({}));
      models = Array.isArray(payload.data) ? payload.data.map((item) => item.id).filter(Boolean) : [];
    } else {
      reason = `${isColab ? "Colab server" : "LM Studio"} returned HTTP ${response.status}`;
    }
  } catch (error) {
    reason = error.name === "TimeoutError" ? "Model server timed out" : "Model server is not reachable";
  }
  const modelLoaded = Boolean(config.model && models.includes(config.model));
  const embeddingLoaded = Boolean(config.embeddingModel && models.includes(config.embeddingModel));
  const configured = isColab ? Boolean(reachable && config.model) : modelLoaded;
  return {
    provider: config.provider,
    providerLabel: isColab ? "Colab (Remote GPU)" : "LM Studio (Local)",
    configured,
    modelConfigured: Boolean(config.model),
    modelLoaded,
    embeddingConfigured: Boolean(config.embeddingModel),
    embeddingLoaded,
    reachable,
    loopbackOnly: !isColab,
    baseUrl: config.baseUrl,
    model: config.model || null,
    embeddingModel: config.embeddingModel || null,
    availableModels: models,
    reason,
  };
}

export function planningChat(options = {}) {
  const env = options.env || process.env;
  if (!env.LLM_BASE_URL?.trim() || !env.LLM_API_KEY?.trim()) {
    throw new Error("Configure the Colab URL and API key before generating planning documents.");
  }
  return chat({ ...options, env: { ...env, LLM_PROVIDER: "colab" } });
}

export async function chat({ messages, system, model, temperature = 0.2, maxTokens = 2_000, timeoutMs, env = process.env, fetchImpl = fetch } = {}) {
  const config = resolveLLMConfig(env);
  if (config.provider !== "local" && config.provider !== "colab") {
    throw new Error("Only the local or colab AI provider is enabled");
  }
  const isColab = config.provider === "colab";
  if (isColab) assertColabLLMUrl(config.baseUrl);
  else assertLocalLLMUrl(config.baseUrl);

  const selectedModel = String(model || config.model).trim();
  if (!selectedModel) throw new Error("LLM_MODEL is not configured");
  const normalizedMessages = Array.isArray(messages) ? messages.filter((message) => message && ["user", "assistant"].includes(message.role) && typeof message.content === "string" && message.content.trim()) : [];
  if (!normalizedMessages.length) throw new Error("At least one chat message is required");

  if (isColab) {
    const chatMessages = system
      ? [{ role: "system", content: system }, ...normalizedMessages]
      : normalizedMessages;
    const payload = await requestColabChat(endpoint(config.baseUrl, "/v1/chat/completions"), {
      model: selectedModel,
      messages: chatMessages,
      temperature,
      max_tokens: maxTokens,
    }, { fetchImpl, timeoutMs: Math.max(1_000, Number(timeoutMs) || config.timeoutMs), headers: buildHeaders(config) });
    const content = stripThinkingTags(payload?.choices?.[0]?.message?.content || "");
    if (!content) throw new Error("Colab AI returned no final message. Check the model response and output-token limit.");
    return { text: content, model: payload.model || selectedModel, usage: payload.usage || null };
  }

  const conversation = normalizedMessages.map((message) => `${message.role === "assistant" ? "Assistant" : "User"}: ${message.content}`).join("\n\n") + "\n\nAssistant:";
  const payload = await requestJson(endpoint(config.baseUrl, "/api/v1/chat"), {
    model: selectedModel,
    system_prompt: system || undefined,
    input: conversation,
    temperature,
    max_output_tokens: maxTokens,
    reasoning: "off",
    store: false,
  }, { fetchImpl, timeoutMs: Math.max(1_000, Number(timeoutMs) || config.timeoutMs), headers: buildHeaders(config) });
  const content = Array.isArray(payload.output) ? payload.output.filter((item) => item?.type === "message" && typeof item.content === "string").map((item) => item.content).join("\n").trim() : "";
  if (!content) throw new Error("Local AI returned no final message. Check the model response and output-token limit.");
  return { text: content, model: payload.model_instance_id || selectedModel, usage: payload.stats || null };
}

export async function embed({ texts, model, env = process.env, fetchImpl = fetch } = {}) {
  const config = resolveLLMConfig(env);
  if (config.provider !== "local" && config.provider !== "colab") {
    throw new Error("Only the local or colab AI provider is enabled");
  }
  const isColab = config.provider === "colab";
  if (isColab) assertColabLLMUrl(config.baseUrl);
  else assertLocalLLMUrl(config.baseUrl);

  const selectedModel = String(model || config.embeddingModel).trim();
  if (!selectedModel) throw new Error("LLM_EMBED_MODEL is not configured");
  if (!Array.isArray(texts) || texts.length === 0 || texts.some((item) => typeof item !== "string" || !item.trim())) {
    throw new Error("texts must be a non-empty array of non-empty strings");
  }
  const payload = await requestJson(
    endpoint(config.baseUrl, "/v1/embeddings"),
    { model: selectedModel, input: texts },
    { fetchImpl, timeoutMs: config.timeoutMs, headers: buildHeaders(config) }
  );
  const vectors = Array.isArray(payload.data) ? payload.data.map((item) => item.embedding) : [];
  if (vectors.length !== texts.length || vectors.some((vector) => !Array.isArray(vector))) {
    throw new Error("AI returned an invalid embedding response");
  }
  return { vectors, model: payload.model || selectedModel, usage: payload.usage || null };
}
