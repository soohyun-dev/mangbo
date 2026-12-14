/**
 * 버그 수정 재현: 공개 저장소의 버그 수정 커밋 바로 앞 코드를 망보에 보여 주고, 고친 줄에서 경보하는지 본다.
 * PR 재현은 "틀리게 울었나"만 보여 준다. 이것은 "놓쳤나"(재현율)를 잰다.
 * 남의 코드를 이 저장소에 복사하지 않도록 케이스는 저장소·커밋만 적고, 측정할 때 받아 온다.
 *
 * 사용: node packages/eval/fix-replay/run.ts <작업폴더> [--model=qwen3.5:9b] [--only=id,…]
 * 작업폴더에 저장소가 없으면 부분 복제(blob:none)로 받는다. 의존성은 설치하지 않는다 (타입을 모르면 망보는 조용해진다).
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { assessSource } from "../../core/src/assess.ts";
import { configFileFor, configProject, type ConfigCache, parseSource } from "../../detectors/src/index.ts";
import { FIX_CASES, type FixCase } from "./cases.ts";

const DEFAULT_MODEL = "qwen3.5:9b";
const SOURCE = /\.(ts|tsx|js|jsx)$/;
const NOT_APP = /(\.(test|spec|stories)\.[cm]?[jt]sx?$)|(\/(__tests__|__mocks__|e2e|tests?)\/)/;
/** 고친 줄 앞뒤로 이만큼까지는 같은 곳으로 본다 (경보는 문장 첫 줄에 붙는다) */
const NEAR = 3;

function flag(name: string): string | undefined {
  return process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
}

function ensureClone(fixCase: FixCase, workDir: string): string {
  const dir = join(workDir, fixCase.repo.replace("/", "__"));
  if (!existsSync(dir)) {
    execFileSync("git", ["clone", "-q", "--filter=blob:none", `https://github.com/${fixCase.repo}.git`, dir], { stdio: "inherit" });
  }
  return dir;
}

/** 수정 커밋이 바꾼 앱 소스 파일과, 수정 전 파일에서 바뀐 줄 범위 */
function changedRanges(dir: string, commit: string): Map<string, [number, number][]> {
  const ranges = new Map<string, [number, number][]>();
  let file: string | undefined;
  for (const line of git(["diff", "-U0", `${commit}^`, commit], dir).split("\n")) {
    if (line.startsWith("--- ")) {
      const path = line.slice(4).replace(/^a\//, "");
      file = SOURCE.test(path) && !NOT_APP.test(path) && path !== "/dev/null" ? path : undefined;
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? /.exec(line);
    if (hunk && file) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      // 줄을 더하기만 한 수정(catch 추가 등)은 그 자리 앞 줄을 가리킨다
      const range: [number, number] = count === 0 ? [start, start] : [start, start + count - 1];
      ranges.set(file, [...(ranges.get(file) ?? []), range]);
    }
  }
  return ranges;
}

/** 지점 범위(effect 지점은 useEffect 전체)가 고친 줄과 겹치는가 */
function overlaps(siteStart: number, siteEnd: number, ranges: [number, number][]): boolean {
  return ranges.some(([start, end]) => siteStart <= end + NEAR && siteEnd >= start - NEAR);
}

interface CaseResult {
  id: string;
  caught: boolean;
  /** 고친 줄 근처의 의심 지점과 그 판정 */
  spots: string[];
}

async function replay(fixCase: FixCase, workDir: string, model: string): Promise<CaseResult> {
  const dir = ensureClone(fixCase, workDir);
  git(["checkout", "-q", "--detach", `${fixCase.commit}^`], dir);
  const cache: ConfigCache = new Map();
  const spots: string[] = [];
  let caught = false;

  for (const [file, ranges] of changedRanges(dir, fixCase.commit)) {
    const path = join(dir, file);
    if (!existsSync(path)) continue;
    const config = configFileFor(path, dir, cache);
    let sourceFile: ts.SourceFile | undefined;
    let checker: ts.TypeChecker | undefined;
    if (config) {
      const { rootNames, options } = configProject(config, [path], cache);
      const program = ts.createProgram(rootNames, options);
      sourceFile = program.getSourceFile(path);
      checker = program.getTypeChecker();
    }
    sourceFile ??= parseSource(ts.sys.readFile(path) ?? "", path);

    const assessments = await assessSource(
      sourceFile,
      { model, votes: 3, challenges: 0, temperature: 0.6, useDetectors: true, language: "en", ruleIds: [fixCase.ruleId] },
      checker,
    );
    for (const assessment of assessments.filter((item) => overlaps(item.site.startLine, item.site.endLine, ranges))) {
      const verdict = assessment.confirmed ? `alarm (${assessment.severity})` : "quiet";
      spots.push(`${file}:${assessment.site.startLine} ${verdict} by ${assessment.decidedBy}`);
      if (assessment.confirmed) caught = true;
    }
  }
  return { id: fixCase.id, caught, spots };
}

async function main(): Promise<void> {
  const [workDir] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  if (!workDir) throw new Error("사용: node packages/eval/fix-replay/run.ts <작업폴더> [--model=…] [--only=id,…]");
  const model = flag("model") ?? DEFAULT_MODEL;
  const only = flag("only")?.split(",");
  const cases = FIX_CASES.filter((fixCase) => !only || only.includes(fixCase.id));

  const results: CaseResult[] = [];
  for (const fixCase of cases) {
    const result = await replay(fixCase, workDir, model);
    results.push(result);
    console.log(`${result.caught ? "✅ caught" : "❌ missed"} ${fixCase.id} [${fixCase.ruleId}] ${fixCase.repo}@${fixCase.commit.slice(0, 9)} — ${fixCase.note}`);
    for (const spot of result.spots) console.log(`   · ${spot}`);
    if (result.spots.length === 0) console.log("   · no spot near the fixed lines");
  }
  const caught = results.filter((result) => result.caught).length;
  console.log(`\n# recall: ${caught}/${results.length}`);
}

await main();
