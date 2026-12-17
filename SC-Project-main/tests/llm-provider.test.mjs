import test from "node:test";
import assert from "node:assert/strict";
import { assertColabLLMUrl, chat, embed, llmStatus, planningChat, resolveLLMConfig } from "../server/llm/index.js";

test("planning uses authenticated Colab even when the default provider is local", async () => {
  const env = { LLM_PROVIDER: "local", LLM_BASE_URL: "https://planning.example.org", LLM_API_KEY: "test-key" };
  const result = await planningChat({
    env, messages: [{ role: "user", content: "Test" }],
    fetchImpl: async (url, init) => {
      assert.equal(url, env.LLM_BASE_URL + "/v1/chat/completions");
      assert.equal(init.headers.Authorization, "Bearer test-key");
      assert.equal(JSON.parse(init.body).async_job, true);
      return Response.json({ choices: [{ message: { content: "OK" } }] });
    }
  });
  assert.equal(result.text, "OK");
  assert.throws(() => planningChat({ env: { ...env, LLM_API_KEY: "" } }), /Colab/);
});

test("resolveLLMConfig handles local LM Studio and Colab defaults", () => {
  const localCfg = resolveLLMConfig({
    LLM_PROVIDER: "local",
    LLM_BASE_URL: "http://127.0.0.1:1234/v1/",
    LLM_MODEL: "qwen3.5-9b",
    LLM_EMBED_MODEL: "text-embedding-bge-m3",
    LLM_TIMEOUT_MS: "120000"
  });
  assert.equal(localCfg.provider, "local");
  assert.equal(localCfg.baseUrl, "http://127.0.0.1:1234");
  assert.equal(localCfg.model, "qwen3.5-9b");
  assert.equal(localCfg.embeddingModel, "text-embedding-bge-m3");
  assert.equal(localCfg.timeoutMs, 120000);

  const colabCfg = resolveLLMConfig({
    LLM_PROVIDER: "colab",
    LLM_BASE_URL: "https://demo-tunnel.trycloudflare.com/v1/",
    LLM_API_KEY: "colab-token-123"
  });
  assert.equal(colabCfg.provider, "colab");
  assert.equal(colabCfg.baseUrl, "https://demo-tunnel.trycloudflare.com");
  assert.equal(colabCfg.apiKey, "colab-token-123");
  assert.equal(colabCfg.model, "Qwen/Qwen3.5-9B");
  assert.equal(colabCfg.embeddingModel, "BAAI/bge-m3");
  assert.equal(colabCfg.timeoutMs, 180000);
});

test("assertColabLLMUrl enforces HTTPS for remote hosts and allows loopback HTTP", () => {
  assert.equal(assertColabLLMUrl("https://demo-tunnel.trycloudflare.com").protocol, "https:");
  assert.equal(assertColabLLMUrl("http://127.0.0.1:8000").hostname, "127.0.0.1");
  assert.throws(() => assertColabLLMUrl("http://demo-tunnel.trycloudflare.com"), /HTTPS/);
  assert.throws(() => assertColabLLMUrl("https://user:pass@example.com"), /Credentials/);
});

test("llmStatus, chat, and embed support Colab tunnel with Bearer auth and strip <think> tags", async () => {
  const calls = [];
  const mockFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith("/v1/models")) {
      return new Response(JSON.stringify({ data: [{ id: "Qwen/Qwen3.5-9B" }, { id: "BAAI/bge-m3" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url.endsWith("/v1/embeddings")) {
      return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }], model: "BAAI/bge-m3" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "<think>reasoning</think>\nColab chat reply" } }], model: "Qwen/Qwen3.5-9B" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const env = {
    LLM_PROVIDER: "colab",
    LLM_BASE_URL: "https://demo-tunnel.trycloudflare.com",
    LLM_API_KEY: "secret-colab-key",
    LLM_MODEL: "Qwen/Qwen3.5-9B",
    LLM_EMBED_MODEL: "BAAI/bge-m3"
  };

  const status = await llmStatus({ env, fetchImpl: mockFetch });
  assert.equal(status.configured, true);
  assert.equal(status.reachable, true);
  assert.equal(status.providerLabel, "Colab (Remote GPU)");
  assert.equal(calls[0].headers.Authorization, "Bearer secret-colab-key");

  const reply = await chat({ system: "Sys prompt", messages: [{ role: "user", content: "Hello" }], env, fetchImpl: mockFetch });
  assert.equal(reply.text, "Colab chat reply");
  assert.equal(calls[1].url, "https://demo-tunnel.trycloudflare.com/v1/chat/completions");
  assert.equal(calls[1].headers.Authorization, "Bearer secret-colab-key");
  assert.equal(calls[1].headers["ngrok-skip-browser-warning"], "true");
  assert.deepEqual(calls[1].body.messages, [
    { role: "system", content: "Sys prompt" },
    { role: "user", content: "Hello" }
  ]);

  const emb = await embed({ texts: ["Clause A"], env, fetchImpl: mockFetch });
  assert.deepEqual(emb.vectors, [[0.1, 0.2]]);
  assert.equal(calls[2].url, "https://demo-tunnel.trycloudflare.com/v1/embeddings");
  assert.equal(calls[2].headers.Authorization, "Bearer secret-colab-key");
});

test("chat in colab mode parses SSE text/event-stream responses and normalizes usage", async () => {
  const sseChunks = [
    'data: {"id":"1","model":"Qwen/Qwen3.5-9B","choices":[{"delta":{"content":"<think>check</think>\\n"}}]}\n\n',
    'data: {"id":"1","model":"Qwen/Qwen3.5-9B","choices":[{"delta":{"content":"Streamed "}}]}\n\n',
    'data: {"id":"1","model":"Qwen/Qwen3.5-9B","choices":[{"delta":{"content":"OK"}}],"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\n',
    'data: [DONE]\n\n'
  ];
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of sseChunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    }
  });
  let sentBody = null;
  const mockFetch = async (_url, init) => {
    sentBody = JSON.parse(init.body);
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
  };
  const reply = await chat({
    system: "Sys",
    messages: [{ role: "user", content: "Ping" }],
    env: { LLM_PROVIDER: "colab", LLM_BASE_URL: "https://demo-tunnel.trycloudflare.com", LLM_API_KEY: "k" },
    fetchImpl: mockFetch
  });
  assert.equal(sentBody.stream, true);
  assert.equal(reply.text, "Streamed OK");
  assert.equal(reply.usage.input_tokens, 12);
  assert.equal(reply.usage.total_output_tokens, 4);
});

test("chat in colab mode handles 202 async job polling (running -> done and error)", async () => {
  const calls = [];
  let pollCount = 0;
  const okFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", headers: init.headers || {} });
    if (url.endsWith("/v1/chat/completions")) {
      return new Response(JSON.stringify({ job_id: "job-abc", status: "running" }), {
        status: 202,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url.endsWith("/v1/chat/jobs/job-abc")) {
      pollCount += 1;
      if (pollCount === 1) {
        return new Response(JSON.stringify({ job_id: "job-abc", status: "running" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
      return new Response(JSON.stringify({
        job_id: "job-abc",
        status: "done",
        result: {
          model: "Qwen/Qwen3.5-9B",
          choices: [{ message: { content: "<think>ok</think>\nAsync Colab reply" } }],
          usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 }
        }
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const reply = await chat({
    messages: [{ role: "user", content: "Summarize CAR" }],
    env: { LLM_PROVIDER: "colab", LLM_BASE_URL: "https://demo-tunnel.trycloudflare.com", LLM_API_KEY: "k" },
    fetchImpl: okFetch
  });
  assert.equal(calls[0].headers["X-Async-Job"], "1");
  assert.equal(calls[1].url, "https://demo-tunnel.trycloudflare.com/v1/chat/jobs/job-abc");
  assert.equal(reply.text, "Async Colab reply");
  assert.equal(reply.usage.input_tokens, 12);

  const errFetch = async (url) => {
    if (url.endsWith("/v1/chat/completions")) {
      return new Response(JSON.stringify({ job_id: "job-err", status: "running" }), {
        status: 202,
        headers: { "Content-Type": "application/json" }
      });
    }
    return new Response(JSON.stringify({ job_id: "job-err", status: "error", error: "CUDA OOM" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };

  await assert.rejects(
    () => chat({
      messages: [{ role: "user", content: "hi" }],
      env: { LLM_PROVIDER: "colab", LLM_BASE_URL: "https://demo-tunnel.trycloudflare.com", LLM_API_KEY: "k" },
      fetchImpl: errFetch
    }),
    /CUDA OOM/
  );
});
