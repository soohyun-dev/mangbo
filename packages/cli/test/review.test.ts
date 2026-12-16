import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { review } from "../src/review.ts";
import { BUILTIN_RULES } from "../../detectors/src/index.ts";

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function write(dir: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
}

function git(dir: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir, stdio: "ignore" });
}

/** 기준 커밋(main)을 만들고, 그 위에 바뀐 파일을 커밋하지 않은 채로 둔다 */
function repo(baseFiles: Record<string, string>, changes: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-review-")));
  dirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  write(dir, baseFiles);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  write(dir, changes);
  return dir;
}

const DRAW_BEFORE = "export interface Draw { round: number }\nexport const latest: Draw = { round: 1 };\n";
const DRAW_AFTER = "export interface Draw { drawNo: number }\nexport const latest: Draw = { drawNo: 1 };\n";
const PAGE = 'import { latest } from "@/draws";\nexport const title = `${latest.round}`;\n';
const APP_OPTIONS = { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler", baseUrl: ".", paths: { "@/*": ["./src/*"] } };

async function breaksIn(dir: string): Promise<string[]> {
  const summary = await review({ cwd: dir, base: "main", model: "unused", language: "en" });
  return summary.burrowBreaks.map((item) => `${item.file} ← ${item.cause}`);
}

describe("review: 프로젝트마다 자기 tsconfig로", () => {
  it("모노레포: 패키지의 경로 별칭으로 import를 따라간다 (루트 tsconfig가 따로 있어도)", async () => {
    const dir = repo(
      {
        "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
        "packages/app/tsconfig.json": JSON.stringify({ compilerOptions: APP_OPTIONS, include: ["src"] }),
        "packages/app/src/draws.ts": DRAW_BEFORE,
        "packages/app/src/page.ts": PAGE,
      },
      { "packages/app/src/draws.ts": DRAW_AFTER },
    );
    assert.deepEqual(await breaksIn(dir), ["packages/app/src/page.ts ← packages/app/src/draws.ts"]);
  });

  it("references로 나눈 설정(Vite): 파일을 담은 tsconfig.app.json을 쓴다", async () => {
    const dir = repo(
      {
        "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./tsconfig.app.json" }] }),
        "tsconfig.app.json": JSON.stringify({ compilerOptions: { ...APP_OPTIONS, composite: true }, include: ["src"] }),
        "src/draws.ts": DRAW_BEFORE,
        "src/page.ts": PAGE,
      },
      { "src/draws.ts": DRAW_AFTER },
    );
    assert.deepEqual(await breaksIn(dir), ["src/page.ts ← src/draws.ts"]);
  });
});

describe("review: 경보 끄기 주석", () => {
  const ACTION = (comment: string) => `import { redirect } from "next/navigation";
export async function save() {
  try {
    await fetch("/api/save");
    redirect("/done");${comment}
  } catch {
    return { error: "failed" };
  }
}
`;
  const rules = BUILTIN_RULES.filter((rule) => rule.id === "swallowed-navigation");

  it("주석이 없으면 경보, mangbo-ignore를 달면 그 경보만 빠진다", async () => {
    const plain = repo({ "app/actions.ts": "export {};\n" }, { "app/actions.ts": ACTION("") });
    const before = await review({ cwd: plain, base: "main", model: "unused", language: "en", rules });
    assert.equal(before.alarms.length, 1);

    const ignored = repo({ "app/actions.ts": "export {};\n" }, { "app/actions.ts": ACTION(" // mangbo-ignore swallowed-navigation -- the catch shows the error") });
    const after = await review({ cwd: ignored, base: "main", model: "unused", language: "en", rules });
    assert.equal(after.alarms.length, 0);
    assert.equal(after.siteCount, 0);
  });

  it("흐름 점검: 깨진 곳에 mangbo-ignore burrow-map", async () => {
    const page = 'import { latest } from "@/draws";\nexport const title = `${latest.round}`; // mangbo-ignore burrow-map\n';
    const dir = repo(
      {
        "tsconfig.json": JSON.stringify({ compilerOptions: APP_OPTIONS }),
        "src/draws.ts": DRAW_BEFORE,
        "src/page.ts": page,
      },
      { "src/draws.ts": DRAW_AFTER },
    );
    assert.deepEqual(await breaksIn(dir), []);
  });
});

describe("review: middleware matcher", () => {
  it("matcher가 좁아져 빠진 라우트는 막지 않는 안내로 보여 준다", async () => {
    const files = { "next.config.js": "module.exports = {};\n", "app/page.tsx": "export default function P() { return null; }\n", "app/chat/[id]/page.tsx": "export default function C() { return null; }\n" };
    const dir = repo(
      { ...files, "middleware.ts": "export function middleware() {}\nexport const config = { matcher: ['/((?!_next).*)'] };\n" },
      { "middleware.ts": "export function middleware() {}\nexport const config = { matcher: ['/'] };\n" },
    );
    const summary = await review({ cwd: dir, base: "main", model: "unused", language: "en" });
    assert.deepEqual(summary.burrowBreaks, []);
    assert.equal(summary.notices?.length, 1);
    assert.match(summary.notices![0], /middleware\.ts:2.*\/chat\/\[id\]/);
  });
});

describe("review: ignore 경로", () => {
  it("ignore에 맞는 파일은 규칙도 흐름 점검도 보지 않는다", async () => {
    const generated = 'import { latest } from "@/draws";\nexport const title = `${latest.round}`;\n';
    const dir = repo(
      { "tsconfig.json": JSON.stringify({ compilerOptions: APP_OPTIONS }), "src/draws.ts": DRAW_BEFORE, "src/generated/page.ts": generated, "src/page.ts": PAGE.replace("@/draws", "@/draws") },
      { "src/draws.ts": DRAW_AFTER },
    );
    assert.deepEqual((await breaksIn(dir)).sort(), ["src/generated/page.ts ← src/draws.ts", "src/page.ts ← src/draws.ts"]);
    const summary = await review({ cwd: dir, base: "main", model: "unused", language: "en", ignore: ["src/generated/"] });
    assert.deepEqual(summary.burrowBreaks.map((item) => item.file), ["src/page.ts"]);
  });
});

describe("review: 모델 없이 순찰", () => {
  const LOADER = `async function loadUser(id: string) {
  const response = await fetch("/api/users/" + id);
  return response.json();
}
export function show(id: string, render: (user: unknown) => void) {
  loadUser(id).then((user) => render(user));
}
`;
  const NAVIGATION = `import { redirect } from "next/navigation";
export async function save() {
  try {
    await fetch("/api/save");
    redirect("/done");
  } catch {
    return { error: "failed" };
  }
}
`;

  it("모델이 필요한 지점은 묻지 않고 세어 알리고, 구조로 확정하는 경보는 그대로 낸다", async () => {
    const dir = repo(
      { "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, lib: ["dom", "esnext"] } }), "src/user.ts": "export {};\n", "app/actions.ts": "export {};\n" },
      { "src/user.ts": LOADER, "app/actions.ts": NAVIGATION },
    );
    // 모델 주소가 닿지 않는 곳이어도 묻지 않으니 실패하지 않는다
    const summary = await review({ cwd: dir, base: "main", model: "unused", language: "en", offline: true });
    assert.deepEqual(summary.alarms.map((alarm) => alarm.assessment.site.ruleId), ["swallowed-navigation"]);
    assert.equal(summary.notices?.length, 1);
    assert.match(summary.notices![0], /Patrolled without a model: 1 spot needs/);
  });
});
