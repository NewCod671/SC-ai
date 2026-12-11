import test from "node:test";
import assert from "node:assert/strict";
import { assertLocalLLMUrl, resolveLLMConfig, llmStatus, chat, embed } from "../server/llm/index.js";

 test("local gateway defaults to loopback LM Studio", () => {
  const config = resolveLLMConfig({});
  assert.equal(config.provider, "local");
  assert.equal(config.baseUrl, "http://127.0.0.1:1234");
  assert.equal(config.model, "qwen3.5-9b");
  assert.equal(config.embeddingModel, "text-embedding-bge-m3");
  assert.equal(resolveLLMConfig({ LLM_BASE_URL: "http://127.0.0.1:1234/v1" }).baseUrl, "http://127.0.0.1:1234");
});

test("loopback guard accepts localhost and rejects remote hosts", () => {
  assert.equal(assertLocalLLMUrl("http://localhost:1234/v1").hostname, "localhost");
  assert.equal(assertLocalLLMUrl("http://127.0.0.1:1234/v1").hostname, "127.0.0.1");
  assert.throws(() => assertLocalLLMUrl("https://api.example.com/v1"), /loopback/);
  assert.throws(() => assertLocalLLMUrl("file:///tmp/model"), /HTTP or HTTPS/);
  assert.throws(() => assertLocalLLMUrl("http://user:pass@127.0.0.1:1234/v1"), /Credentials/);
});

test("chat sends requests only to the configured local endpoint", async () => {
  let calledUrl = "";
  const fetchImpl = async (url, options) => {
    calledUrl = url;
    const body = JSON.parse(options.body);
    assert.equal(body.model, "qwen3.5-9b");
    assert.equal(body.reasoning, "off");
    assert.equal(body.store, false);
    assert.equal(body.system_prompt, "Keep answers concise");
    assert.match(body.input, /User: hello/);
    return { ok: true, json: async () => ({ model_instance_id: body.model, output: [{ type: "reasoning", content: "hidden reasoning" }, { type: "message", content: "synthetic response" }], stats: { total_output_tokens: 4 } }) };
  };
  const result = await chat({ system: "Keep answers concise", messages: [{ role: "user", content: "hello" }], env: { LLM_MODEL: "qwen3.5-9b" }, fetchImpl });
  assert.equal(calledUrl, "http://127.0.0.1:1234/api/v1/chat");
  assert.equal(result.text, "synthetic response");
});

test("chat refuses a remote endpoint before making a request", async () => {
  let called = false;
  await assert.rejects(() => chat({ messages: [{ role: "user", content: "hello" }], env: { LLM_BASE_URL: "https://api.example.com/v1", LLM_MODEL: "test" }, fetchImpl: async () => { called = true; } }), /loopback/);
  assert.equal(called, false);
});

test("embedding returns vectors and validates input", async () => {
  const fetchImpl = async (url, options) => {
    assert.equal(url, "http://127.0.0.1:1234/v1/embeddings");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "bge-m3");
    assert.deepEqual(body.input, ["synthetic text"]);
    return { ok: true, json: async () => ({ model: body.model, data: [{ embedding: [0.1, 0.2] }] }) };
  };
  const result = await embed({ texts: ["synthetic text"], env: { LLM_EMBED_MODEL: "bge-m3" }, fetchImpl });
  assert.deepEqual(result.vectors, [[0.1, 0.2]]);
  await assert.rejects(() => embed({ texts: [" "], env: { LLM_EMBED_MODEL: "bge-m3" } }), /non-empty strings/);
});


test("status reports whether configured local models are loaded", async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ data: [{ id: "qwen3.5-9b" }, { id: "bge-m3" }] }) });
  const status = await llmStatus({ env: { LLM_MODEL: "qwen3.5-9b", LLM_EMBED_MODEL: "bge-m3" }, fetchImpl });
  assert.equal(status.reachable, true);
  assert.equal(status.configured, true);
  assert.equal(status.embeddingLoaded, true);
  assert.equal(status.loopbackOnly, true);
});

test("chat reports a useful timeout error instead of a generic aborted operation", async () => {
  const fetchImpl = async () => {
    const error = new Error("This operation was aborted");
    error.name = "AbortError";
    throw error;
  };
  await assert.rejects(
    () => chat({ messages: [{ role: "user", content: "generate proposal" }], timeoutMs: 300_000, fetchImpl }),
    /timed out after 300 seconds/
  );
});

test("local chat forwards Authorization header when LLM_API_KEY is configured", async () => {
  let seenAuth = "";
  const fetchImpl = async (_url, options) => {
    seenAuth = options.headers.Authorization;
    return { ok: true, json: async () => ({ output: [{ type: "message", content: "ok" }] }) };
  };
  const res = await chat({
    messages: [{ role: "user", content: "ping" }],
    env: { LLM_PROVIDER: "local", LLM_API_KEY: "secret-key", LLM_MODEL: "qwen3.5-9b" },
    fetchImpl,
  });
  assert.equal(seenAuth, "Bearer secret-key");
  assert.equal(res.text, "ok");
});

test("colab SSE streaming parses usage, skips malformed lines, strips unclosed <think>, and propagates stream errors", async () => {
  const makeStream = (chunks) => {
    const enc = new TextEncoder();
    return new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
        controller.close();
      }
    });
  };
  const okFetch = async () => ({
    ok: true,
    headers: new Headers({ "content-type": "text/event-stream" }),
    body: makeStream([
      "data: {malformed json\n\n",
      `data: ${JSON.stringify({ model: "Qwen/Qwen3.5-9B", choices: [{ delta: { content: "<think>hidden" } }] })}\n\n`,
      `data: ${JSON.stringify({ model: "Qwen/Qwen3.5-9B", choices: [{ delta: { content: "</think>\n\nFinal answer" } }] })}\n\n`,
      `data: ${JSON.stringify({ model: "Qwen/Qwen3.5-9B", choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`,
      "data: [DONE]\n\n"
    ])
  });
  const ok = await chat({
    messages: [{ role: "user", content: "hello" }],
    env: { LLM_PROVIDER: "colab", LLM_BASE_URL: "https://test.trycloudflare.com", LLM_API_KEY: "tok" },
    fetchImpl: okFetch,
  });
  assert.equal(ok.text, "Final answer");
  assert.equal(ok.usage.total_tokens, 15);
  assert.equal(ok.usage.input_tokens, 10);

  const errFetch = async () => ({
    ok: true,
    headers: new Headers({ "content-type": "text/event-stream" }),
    body: makeStream([`data: ${JSON.stringify({ error: { message: "CUDA out of memory" } })}\n\n`])
  });
  await assert.rejects(
    () => chat({ messages: [{ role: "user", content: "hello" }], env: { LLM_PROVIDER: "colab", LLM_BASE_URL: "https://test.trycloudflare.com" }, fetchImpl: errFetch }),
    /CUDA out of memory/
  );
});
