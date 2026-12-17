/**
 * 리뷰 의견 재현 측정: 버그 수정 커밋을 거꾸로 적용한 diff(버그가 "+" 줄)를 리뷰에 보여 주고, 버그 줄 근처에 의견을 다는지 본다.
 * 고친 코드("-" 줄)는 답을 알려 주므로 뺀다. 판정 캐시는 쓰지 않는다 (실행마다 흔들림을 보려고).
 *
 * 사용: node packages/eval/review-replay/run.ts <작업폴더> [--model=qwen3.5:9b] [--server=<url>] [--only=R1,R2]
 * 작업폴더에 저장소가 없으면 부분 복제(blob:none)로 받는다.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseFileDiffs } from "../../cli/src/diff.ts";
import { generalReview } from "../../core/src/generalReview.ts";
import { setModelServer, unloadModel } from "../../runtime/src/ollama.ts";
import { REVIEW_CASES, type ReviewCase } from "./cases.ts";

/** 버그 줄 앞뒤로 이만큼까지는 같은 곳으로 본다 */
const NEAR = 2;

function flag(name: string): string | undefined {
  return process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
}

function ensureClone(reviewCase: ReviewCase, workDir: string): string {
  const dir = join(workDir, reviewCase.repo.replace("/", "__"));
  if (!existsSync(dir)) {
    execFileSync("git", ["clone", "-q", "--filter=blob:none", `https://github.com/${reviewCase.repo}.git`, dir], { stdio: "inherit" });
  }
  return dir;
}

const workDir = process.argv[2];
if (!workDir || workDir.startsWith("--")) {
  console.error("usage: node packages/eval/review-replay/run.ts <work folder> [--model=…] [--server=…] [--only=R1,R2]");
  process.exit(2);
}
const model = flag("model") ?? "qwen3.5:9b";
setModelServer(flag("server"));
const only = flag("only")?.split(",");
const cases = REVIEW_CASES.filter((reviewCase) => !only || only.includes(reviewCase.id));

let hits = 0;
let noise = 0;
for (const reviewCase of cases) {
  const dir = ensureClone(reviewCase, workDir);
  const diff = execFileSync("git", ["diff", "--unified=10", "--no-color", reviewCase.commit, `${reviewCase.commit}^`], { cwd: dir, encoding: "utf8" });
  const changes = parseFileDiffs(diff).map((change) => ({ ...change, lines: change.lines.filter((line) => line.kind !== "removed"), removed: 0 }));
  const buggy = new Set(changes.flatMap((change) => change.lines.filter((line) => line.kind === "added").map((line) => `${change.file}:${line.newLine}`)));
  const result = await generalReview(changes, { model, language: "en", comments: true });
  const onBug = (comment: { file: string; line: number }) =>
    Array.from({ length: NEAR * 2 + 1 }, (_, index) => index - NEAR).some((offset) => buggy.has(`${comment.file}:${comment.line + offset}`));
  const hit = result.comments.some(onBug);
  if (hit) hits++;
  noise += result.comments.filter((comment) => !onBug(comment)).length;
  console.log(`${hit ? "✅" : "❌"} ${reviewCase.id} ${reviewCase.repo} — ${reviewCase.note} (${(result.elapsedMs / 1000).toFixed(0)}s)`);
  for (const comment of result.comments) console.log(`   💬 ${comment.file}:${comment.line} [${comment.importance}/${comment.category}] ${comment.body.slice(0, 200)}`);
}
console.log(`\nfound ${hits}/${cases.length} · comments elsewhere ${noise} · ${model}`);
await unloadModel(model).catch(() => {});
