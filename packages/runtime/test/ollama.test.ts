import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import { chatJson, InvalidModelOutputError, tooBigForMemory } from "../src/ollama.ts";

const REQUEST = { model: "m", system: "", user: "", schema: {}, temperature: 0 };

/** 정해진 상태 코드를 차례로 돌려주는 가짜 Ollama */
function fakeOllama(statuses: number[]): Promise<{ url: string; server: Server; calls: () => number }> {
  let calls = 0;
  const server = createServer((_request, response) => {
    const status = statuses[Math.min(calls, statuses.length - 1)];
    calls++;
    response.writeHead(status, { "content-type": "application/json" });
    response.end(status === 200 ? JSON.stringify({ message: { content: '{"ok":true}' }, done_reason: "stop" }) : '{"error":"x"}');
  });
  return new Promise((resolve) =>
    server.listen(0, () =>
      resolve({ url: `http://localhost:${(server.address() as AddressInfo).port}`, server, calls: () => calls }),
    ),
  );
}

describe("모델 서버 오류", { timeout: 20_000 }, () => {
  const servers: Server[] = [];
  after(() => servers.forEach((server) => server.close()));

  it("서버 내부 오류는 한 번 다시 시도해 성공하면 그 답을 쓴다", async () => {
    const fake = await fakeOllama([500, 200]);
    servers.push(fake.server);
    const result = await chatJson<{ ok: boolean }>(REQUEST, fake.url);
    assert.deepEqual(result.data, { ok: true });
    assert.equal(fake.calls(), 2);
  });

  it("다시 시도해도 실패하면 무효 출력으로 본다", async () => {
    const fake = await fakeOllama([500]);
    servers.push(fake.server);
    await assert.rejects(chatJson(REQUEST, fake.url), InvalidModelOutputError);
  });

  it("모델이 없는 오류(4xx)는 설정 문제라 그대로 던진다", async () => {
    const fake = await fakeOllama([404]);
    servers.push(fake.server);
    await assert.rejects(chatJson(REQUEST, fake.url), (error) => !(error instanceof InvalidModelOutputError));
    assert.equal(fake.calls(), 1);
  });
});

describe("tooBigForMemory", () => {
  const GB = 1024 ** 3;
  it("16GB 머신에서 9.3GB 모델은 경고하고 7.6GB는 넘어간다", () => {
    assert.equal(tooBigForMemory(9.3 * GB, 16 * GB), true);
    assert.equal(tooBigForMemory(7.6 * GB, 16 * GB), false);
  });
  it("크기를 모르면(OpenAI 호환 서버) 경고하지 않는다", () => {
    assert.equal(tooBigForMemory(0, 16 * GB), false);
  });
});
