import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ollamaBaseUrl } from "../src/ollama.ts";

describe("OLLAMA_HOST", () => {
  const cases: [string | undefined, string][] = [
    [undefined, "http://localhost:11434"],
    ["", "http://localhost:11434"],
    ["127.0.0.1:11434", "http://127.0.0.1:11434"],
    ["0.0.0.0", "http://localhost:11434"],
    ["gpu-box", "http://gpu-box:11434"],
    ["http://gpu-box:8080", "http://gpu-box:8080"],
    ["https://ollama.example.com", "https://ollama.example.com"],
    ["gpu-box:1234/", "http://gpu-box:1234"],
  ];
  for (const [host, expected] of cases) {
    it(`${JSON.stringify(host)} → ${expected}`, () => assert.equal(ollamaBaseUrl(host), expected));
  }
});
