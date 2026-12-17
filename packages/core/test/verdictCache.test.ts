import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { judge } from "../src/judge.ts";
import { cacheKey, diskCache, type VerdictCache } from "../src/verdictCache.ts";

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
function freshDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mangbo-cache-"));
  dirs.push(dir);
  return join(dir, "verdicts");
}

describe("판정 캐시", () => {
  it("같은 키는 같은 값, 재료가 하나라도 다르면 다른 키", () => {
    const cache = diskCache(freshDir());
    cache.set(cacheKey("a", 1), { confirmed: true });
    assert.deepEqual(cache.get(cacheKey("a", 1)), { confirmed: true });
    assert.equal(cache.get(cacheKey("a", 2)), undefined);
  });

  it("30일 넘게 쓰지 않은 항목은 지운다", () => {
    const dir = freshDir();
    diskCache(dir).set("old", 1);
    diskCache(dir).set("new", 2);
    const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    utimesSync(join(dir, "old.json"), longAgo, longAgo);
    const reopened = diskCache(dir);
    assert.equal(reopened.get("old"), undefined);
    assert.equal(reopened.get("new"), 2);
  });

  it("캐시에 있으면 모델에 묻지 않는다", async () => {
    let asked = 0;
    const cache: VerdictCache = {
      get: <T>() => ({ confirmed: true, votesCast: 3, failureScenario: "cached", elapsedMs: 900 }) as T,
      set: () => asked++,
    };
    const candidate = { ruleId: "r", alarm: "ground" as const, location: { file: "a.ts", startLine: 1, endLine: 1 }, question: "q" };
    // 모델 주소가 없는 곳을 가리켜도 캐시가 답하면 묻지 않는다
    const result = await judge(candidate, "x", { model: "none", votes: 3, challenges: 0, temperature: 0.6, cache });
    assert.equal(result.failureScenario, "cached");
    assert.equal(result.elapsedMs, 0);
    assert.equal(asked, 0);
  });

  it("같은 코드면 꺼낸 폴더가 달라도 같은 판정을 쓴다 (mangbo pr은 매번 새 임시 폴더)", async () => {
    const keys: string[] = [];
    const cache: VerdictCache = {
      get: <T>(key: string) => {
        keys.push(key);
        return { confirmed: true, votesCast: 3, failureScenario: "cached", elapsedMs: 0 } as T;
      },
      set: () => {},
    };
    const at = (file: string) => ({ ruleId: "r", alarm: "ground" as const, location: { file, startLine: 1, endLine: 1 }, question: "q" });
    const options = { model: "none", votes: 3, challenges: 0, temperature: 0.6, cache };
    await judge(at("/tmp/mangbo-pr-aaa/repo/src/a.ts"), "x", options);
    await judge(at("/tmp/mangbo-pr-bbb/repo/src/a.ts"), "x", options);
    assert.equal(keys[0], keys[1]);
  });
});
