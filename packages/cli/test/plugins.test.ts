import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { assessSource } from "../../core/src/assess.ts";
import { parseSource } from "../../detectors/src/index.ts";
import { activeRules, loadPluginRules, PluginError } from "../src/plugins.ts";

/** JSON.parse를 try 밖에서 부르는 곳: try 안이면 구조로 안전, 아니면 모델에게 묻는다 */
const RULE_PACK = `
const isParse = (ts, node) =>
  ts.isCallExpression(node) && node.expression.getText() === "JSON.parse";
const insideTry = (ts, node) => {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isTryStatement(current)) return true;
    if (ts.isFunctionLike(current)) return false;
  }
  return false;
};
const lineOf = (file, node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
const calls = (ts, file) => {
  const found = [];
  const visit = (node) => { if (isParse(ts, node)) found.push(node); ts.forEachChild(node, visit); };
  visit(file);
  return found;
};

export default [
  {
    id: "unguarded-json-parse",
    alarm: "ground",
    sites: (file, { ts }) => calls(ts, file).map((node) => ({
      startLine: lineOf(file, node),
      endLine: lineOf(file, node),
      question: "Can this JSON.parse receive malformed input and crash the caller?",
    })),
    detect: (file, { ts }) => calls(ts, file).map((node) => insideTry(ts, node)
      ? { kind: "safe", line: lineOf(file, node), message: "try 안에서 파싱한다." }
      : { kind: "alarm", line: lineOf(file, node), message: "깨진 JSON이 오면 예외가 그대로 올라간다." }),
  },
];
`;

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function repo(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-plugins-")));
  dirs.push(dir);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

describe("규칙 플러그인", () => {
  it("저장소 기준 경로의 룰 팩을 불러와 기본 규칙과 함께 돈다", async () => {
    const dir = repo({ "mangbo/rules.mjs": RULE_PACK });
    const plugins = await loadPluginRules(dir, ["./mangbo/rules.mjs"]);
    assert.deepEqual(plugins.map((rule) => rule.id), ["unguarded-json-parse"]);
    const rules = activeRules(plugins, []);
    assert.deepEqual(rules.map((rule) => rule.id), ["effect-cleanup", "unhandled-promise", "html-injection", "open-redirect", "swallowed-navigation", "discarded-debounce", "near-miss-key", "inverted-guard", "missing-interpolation", "invalid-nesting", "unguarded-json-parse"]);
  });

  it("플러그인 규칙의 구조 신호로 모델 없이 경보하고, 경보 종류는 규칙이 정한다", async () => {
    const dir = repo({ "mangbo/rules.mjs": RULE_PACK });
    const rules = activeRules(await loadPluginRules(dir, ["./mangbo/rules.mjs"]), []);
    const code = `export function read(text: string) {\n  return JSON.parse(text);\n}\nexport function safe(text: string) {\n  try { return JSON.parse(text); } catch { return null; }\n}\n`;
    const assessments = await assessSource(parseSource(code, "read.ts"), {
      model: "unused",
      votes: 3,
      challenges: 0,
      temperature: 0.6,
      useDetectors: true,
      rules,
    });
    assert.deepEqual(
      assessments.map((item) => [item.site.startLine, item.confirmed, item.decidedBy, item.alarm]),
      [
        [2, true, "detector", "ground"],
        [5, false, "detector", "ground"],
      ],
    );
  });

  it("기본 규칙을 끌 수 있고, id가 겹치면 거부한다", () => {
    assert.deepEqual(activeRules([], ["html-injection"]).map((rule) => rule.id), ["effect-cleanup", "unhandled-promise", "open-redirect", "swallowed-navigation", "discarded-debounce", "near-miss-key", "inverted-guard", "missing-interpolation", "invalid-nesting"]);
    const clash = { id: "html-injection", alarm: "sky" as const, sites: () => [] };
    assert.throws(() => activeRules([clash], []), PluginError);
  });

  it("잘못된 플러그인은 무엇이 틀렸는지 알려 준다", async () => {
    const dir = repo({
      "bad-alarm.mjs": `export default { id: "x", alarm: "loud", sites: () => [] };`,
      "no-export.mjs": `export const nothing = 1;`,
    });
    await assert.rejects(loadPluginRules(dir, ["./bad-alarm.mjs"]), /alarm은 sky·ground·latent/);
    await assert.rejects(loadPluginRules(dir, ["./no-export.mjs"]), /default export/);
    await assert.rejects(loadPluginRules(dir, ["./missing.mjs"]), /불러오지 못했다/);
    await assert.rejects(loadPluginRules(dir, ["mangbo-rules-nope"]), /설치된 패키지를 찾지 못했다/);
  });
});
