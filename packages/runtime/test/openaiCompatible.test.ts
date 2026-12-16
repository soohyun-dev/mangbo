import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import { chatJson, installedModels, InvalidModelOutputError, serverApi } from "../src/ollama.ts";

const REQUEST = { model: "qwen", system: "s", user: "u", schema: { type: "object" }, temperature: 0.6 };

interface Seen {
  path?: string;
  body?: Record<string, unknown>;
  auth?: string;
}

function body(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => resolve(text));
  });
}

/** 가짜 OpenAI 호환 서버 (LM Studio, llama.cpp server, vLLM) */
function fakeServer(finishReason = "stop"): Promise<{ url: string; server: Server; seen: Seen }> {
  const seen: Seen = {};
  const server = createServer(async (request, response) => {
    seen.path = request.url;
    seen.auth = request.headers.authorization;
    const text = await body(request);
    if (text) seen.body = JSON.parse(text);
    response.writeHead(200, { "content-type": "application/json" });
    if (request.url === "/v1/models") response.end(JSON.stringify({ data: [{ id: "qwen" }, { id: "llama" }] }));
    else response.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: finishReason }] }));
  });
  return new Promise((resolve) =>
    server.listen(0, () => resolve({ url: `http://localhost:${(server.address() as AddressInfo).port}/v1`, server, seen })),
  );
}

describe("OpenAI 호환 서버", () => {
  const servers: Server[] = [];
  after(() => servers.forEach((server) => server.close()));

  it("주소가 /v1로 끝나면 OpenAI 호환, 아니면 Ollama", () => {
    assert.equal(serverApi("http://localhost:1234/v1"), "openai");
    assert.equal(serverApi("http://localhost:8080/v1/"), "openai");
    assert.equal(serverApi("http://localhost:11434"), "ollama");
  });

  it("/chat/completions에 JSON 스키마를 강제해 묻고 답을 읽는다", async () => {
    const fake = await fakeServer();
    servers.push(fake.server);
    const result = await chatJson<{ ok: boolean }>(REQUEST, fake.url);
    assert.deepEqual(result.data, { ok: true });
    assert.equal(fake.seen.path, "/v1/chat/completions");
    assert.equal(fake.seen.body?.model, "qwen");
    assert.equal(fake.seen.body?.temperature, 0.6);
    assert.equal(fake.seen.body?.reasoning_effort, "none");
    assert.deepEqual(fake.seen.body?.chat_template_kwargs, { enable_thinking: false });
    assert.deepEqual(fake.seen.body?.response_format, { type: "json_schema", json_schema: { name: "mangbo", schema: { type: "object" } } });
  });

  it("추론 끄는 필드를 거절하면(400) 빼고 다시 묻는다", async () => {
    const bodies: Record<string, unknown>[] = [];
    const server = createServer(async (request, response) => {
      const parsed = JSON.parse(await body(request));
      bodies.push(parsed);
      const strict = "reasoning_effort" in parsed;
      response.writeHead(strict ? 400 : 200, { "content-type": "application/json" });
      response.end(strict ? '{"error":"unknown field"}' : JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] }));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const url = `http://localhost:${(server.address() as AddressInfo).port}/v1`;
    assert.deepEqual((await chatJson<{ ok: boolean }>(REQUEST, url)).data, { ok: true });
    assert.equal(bodies.length, 2);
    assert.equal("chat_template_kwargs" in bodies[1], false);
  });

  it("잘린 출력은 무효로 본다", async () => {
    const fake = await fakeServer("length");
    servers.push(fake.server);
    await assert.rejects(chatJson(REQUEST, fake.url), InvalidModelOutputError);
  });

  it("모델 목록은 /models, MANGBO_API_KEY가 있으면 Bearer로 보낸다", async () => {
    const fake = await fakeServer();
    servers.push(fake.server);
    process.env.MANGBO_API_KEY = "secret";
    try {
      assert.deepEqual(await installedModels(fake.url), ["qwen", "llama"]);
      assert.equal(fake.seen.auth, "Bearer secret");
    } finally {
      delete process.env.MANGBO_API_KEY;
    }
  });
});
