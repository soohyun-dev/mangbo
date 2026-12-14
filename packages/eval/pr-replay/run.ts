/**
 * PR 재현: 레포의 머지된 PR들을 그때 상태로 되돌려 `mangbo review`를 돌린다.
 * 실제 사용 형태(PR 단위 리뷰)에서 PR당 경보·오탐 부담을 잰다. M1 완료 기준: PR당 오탐 0.2 미만.
 *
 * 원본 레포는 건드리지 않는다: 임시 폴더에 로컬 복제본을 만들고 그 안에서 PR 머지 직전 커밋을 꺼낸다.
 * 사용: node packages/eval/pr-replay/run.ts <레포> <작업폴더> [--prs=20] [--model=qwen3.5:9b] [--out=x.json]
 */
import { execFileSync } from "node:child_process";
import { existsSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { review } from "../../cli/src/review.ts";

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

/** main에 머지 커밋으로 들어온 PR: 첫 부모가 머지 직전 main, 둘째 부모가 PR 브랜치 끝 */
function mergedPrs(repo: string, count: number): MergedPr[] {
  const log = git(["log", "--merges", "--first-parent", "main", `-n${count}`, "--format=%H%x09%P%x09%s"], repo);
  return log
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [, parents, title] = line.split("\t");
      const [base, head] = parents.split(" ");
      return { title, base, head };
    });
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

async function main(): Promise<void> {
  const [repo, workDir] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  if (!repo || !workDir) throw new Error("사용: node packages/eval/pr-replay/run.ts <레포> <작업폴더> [--prs=20]");
  const model = flag("model") ?? DEFAULT_MODEL;
  const prs = mergedPrs(repo, Number(flag("prs") ?? DEFAULT_PR_COUNT));
  const clone = prepareClone(repo, workDir);
  const results = [];

  for (const pr of prs) {
    git(["checkout", "-q", "--detach", pr.head], clone);
    const summary = await review({ cwd: clone, base: pr.base, model });
    const alarms = summary.alarms.map(({ file, assessment }) => ({
      file,
      line: assessment.site.startLine,
      ruleId: assessment.site.ruleId,
      severity: assessment.severity,
      decidedBy: assessment.decidedBy,
      scenario: assessment.failureScenario,
    }));
    const breaks = summary.burrowBreaks;
    results.push({ title: pr.title, head: pr.head.slice(0, 7), files: summary.fileCount, sites: summary.siteCount, alarms, breaks });
    console.log(
      `## ${pr.title} — 파일 ${summary.fileCount} · 지점 ${summary.siteCount} · 경보 ${alarms.length} · 굴 지도 ${breaks.length}`,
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
