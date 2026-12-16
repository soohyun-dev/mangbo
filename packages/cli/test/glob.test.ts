import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pathMatcher } from "../src/glob.ts";

describe("ignore 경로 패턴", () => {
  const cases: [string, string, boolean][] = [
    ["src/generated/**", "src/generated/api.ts", true],
    ["src/generated/**", "src/generated/deep/x.ts", true],
    ["src/generated/**", "src/gen.ts", false],
    ["src/generated/", "src/generated/api.ts", true],
    ["src/generated", "src/generated/api.ts", true],
    ["generated", "packages/app/generated/a.ts", true],
    ["generated", "src/generated-ui/a.ts", false],
    ["*.gen.ts", "src/api/client.gen.ts", true],
    ["*.gen.ts", "src/api/client.ts", false],
    ["src/*.ts", "src/a.ts", true],
    ["src/*.ts", "src/a/b.ts", false],
    ["**/legacy/*.tsx", "app/legacy/Old.tsx", true],
    ["**/legacy/*.tsx", "legacy/Old.tsx", true],
    ["./vendor/**", "vendor/lib.js", true],
    ["src/file?.ts", "src/file1.ts", true],
  ];
  for (const [pattern, file, expected] of cases) {
    it(`${pattern} ${expected ? "⊇" : "∌"} ${file}`, () => assert.equal(pathMatcher([pattern])(file), expected));
  }

  it("패턴이 없으면 아무것도 빼지 않는다", () => assert.equal(pathMatcher([])("a.ts"), false));
});
