/**
 * PR 재현: 레포의 머지된 PR들을 그때 상태로 되돌려 `mangbo review`를 돌린다.
 * 실제 사용 형태(PR 단위 리뷰)에서 PR당 경보·오탐 부담을 잰다. M1 완료 기준: PR당 오탐 0.2 미만.
 *
 * 원본 레포는 건드리지 않는다: 임시 폴더에 로컬 복제본을 만들고 그 안에서 PR 머지 직전 커밋을 꺼낸다.
 * 사용: node packages/eval/pr-replay/run.ts <레포> <작업폴더> [--prs=20] [--branch=main] [--in-place] [--model=qwen3.5:9b] [--out=x.json] [--only=<커밋,…>] [--burrow-only] [--rules=<규칙 id,…>] [--commits]
 *
 * 머지 커밋으로 들어온 PR과 squash 머지된 PR(제목 끝이 "(#123)")을 모두 찾는다.
 * 공개 저장소는 대부분 squash 머지를 쓴다.
 * --commits: PR 없이 기준 브랜치에 바로 올리는 개인 프로젝트용. 기준 브랜치의 커밋 하나하나를 PR 하나로 본다.
 */
import { execFileSync } from "node:child_process";
import { existsSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { review } from "../../cli/src/review.ts";
import { BUILTIN_RULES, type Rule } from "../../detectors/src/index.ts";

const DEFAULT_PR_COUNT = 20;
const DEFAULT_MODEL = "qwen3.5:9b";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function flag(name: string): string | undefined {
  return process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

interface MergedPr {
  title: string;
  base: string;
  head: string;
}

const SQUASHED_PR_TITLE = /\(#\d+\)$/;
/** "Merge branch 'main' of …" 같은 동기화 머지는 PR이 아니다 */
const MERGED_PR_TITLE = /^Merge pull request #\d+/;

/**
 * 기준 브랜치에 들어온 PR, 최근 것부터.
 * - 머지 커밋: 첫 부모가 머지 직전 기준 브랜치, 둘째 부모가 PR 브랜치 끝
 * - squash 머지: 부모가 머지 직전 기준 브랜치, 커밋 자체가 PR의 결과
 */
function mergedPrs(repo: string, branch: string, count: number, eachCommit = false): MergedPr[] {
  const log = git(["log", "--first-parent", branch, `-n${count * 5}`, "--format=%H%x09%P%x09%s"], repo);
  const prs: MergedPr[] = [];
  for (const line of log.split("\n").filter(Boolean)) {
    const [commit, parents, title] = line.split("\t");
    const [base, head] = parents.split(" ");
    if (eachCommit) {
      if (base && !head) prs.push({ title, base, head: commit });
    } else if (head && MERGED_PR_TITLE.test(title)) prs.push({ title, base, head });
    else if (SQUASHED_PR_TITLE.test(title) && base) prs.push({ title, base, head: commit });
    if (prs.length === count) break;
  }
  return prs;
}

/** 원본을 건드리지 않는 로컬 복제본. 타입 정보를 위해 원본의 node_modules를 연결한다. */
function prepareClone(repo: string, workDir: string): string {
  const clone = join(workDir, basename(repo));
  rmSync(clone, { recursive: true, force: true });
  execFileSync("git", ["clone", "-q", "--no-hardlinks", repo, clone]);
  const modules = join(repo, "node_modules");
  if (existsSync(modules)) symlinkSync(modules, join(clone, "node_modules"));
  return clone;
}

/**
 * --burrow-only: 규칙(모델 판정)을 끄고 흐름 점검만 잰다. 모델이 필요 없어 빠르다.
 * --rules=a,b: 그 기본 규칙만 잰다 (새 규칙만 많은 PR에 돌려 볼 때).
 */
function selectedRules(): Rule[] | undefined {
  if (process.argv.includes("--burrow-only")) return [];
  const ids = process.argv.find((arg) => arg.startsWith("--rules="))?.slice("--rules=".length).split(",");
  if (!ids) return undefined;
  const unknown = ids.filter((id) => !BUILTIN_RULES.some((rule) => rule.id === id));
  if (unknown.length > 0) throw new Error(`알 수 없는 규칙: ${unknown.join(", ")}`);
  return BUILTIN_RULES.filter((rule) => ids.includes(rule.id));
}

async function main(): Promise<void> {
  const [repo, workDir] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  if (!repo || !workDir) throw new Error("사용: node packages/eval/pr-replay/run.ts <레포> <작업폴더> [--prs=20]");
  const model = flag("model") ?? DEFAULT_MODEL;
  // --only=abc1234,def5678: 그 머지 커밋의 PR만 (고친 뒤 경보가 났던 PR만 다시 잴 때)
  const only = flag("only")?.split(",").filter(Boolean);
  const prs = mergedPrs(repo, flag("branch") ?? "main", Number(flag("prs") ?? DEFAULT_PR_COUNT), process.argv.includes("--commits")).filter(
    (pr) => !only || only.some((prefix) => pr.head.startsWith(prefix)),
  );
  // --in-place: 측정 전용으로 받아 둔 공개 저장소는 복제 없이 그 자리에서 돈다 (부분 복제본은 다시 복제할 수 없다)
  const clone = process.argv.includes("--in-place") ? repo : prepareClone(repo, workDir);
  const results = [];

  for (const pr of prs) {
    git(["checkout", "-q", "--detach", pr.head], clone);
    let summary;
    try {
      // 측정에는 한국어 다듬기가 필요 없다: 모델의 영어 설명을 그대로 기록한다
      const rules = selectedRules();
      summary = await review({ cwd: clone, base: pr.base, model, language: "en", rules });
    } catch (error) {
      // 한 PR이 실패해도 측정은 이어 간다
      console.log(`## ${pr.title} — 건너뜀: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
      continue;
    }
    const alarms = summary.alarms.map(({ file, assessment }) => ({
      file,
      line: assessment.site.startLine,
      ruleId: assessment.site.ruleId,
      severity: assessment.severity,
      decidedBy: assessment.decidedBy,
      scenario: assessment.failureScenario,
    }));
    const breaks = summary.burrowBreaks;
    for (const notice of summary.notices ?? []) console.log(`  ℹ️ ${notice}`);
    results.push({ title: pr.title, head: pr.head.slice(0, 7), files: summary.fileCount, sites: summary.siteCount, alarms, breaks });
    console.log(
      `## ${pr.title} — 파일 ${summary.fileCount} · 지점 ${summary.siteCount} · 경보 ${alarms.length} · 흐름 점검 ${breaks.length}`,
    );
    for (const item of breaks) console.log(`  🕳️ ${item.file}:${item.line} ← ${item.cause}: ${item.message}`);
    for (const alarm of alarms) {
      const icon = alarm.severity === "minor" ? "📝" : "🚨";
      console.log(`  ${icon} ${alarm.file}:${alarm.line} [${alarm.ruleId}] ${alarm.scenario}`);
    }
  }

  const alarmCount = results.reduce((sum, result) => sum + result.alarms.length, 0);
  console.log(`\n# ${basename(repo)}: PR ${results.length}개 · 경보 ${alarmCount}개 · PR당 ${(alarmCount / results.length).toFixed(2)}`);
  const out = flag("out");
  if (out) writeFileSync(out, JSON.stringify(results, null, 2));
}

await main();
