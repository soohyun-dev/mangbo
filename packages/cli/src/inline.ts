import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import type { Language } from "../../detectors/src/index.ts";
import type { ChangedLines } from "./diff.ts";
import { messages } from "./messages.ts";
import type { PullRequest } from "./pullRequest.ts";
import { alarmLabel, criticalAlarms, decisionBasis, type FileAlarm, type ReviewSummary } from "./report.ts";

/** 망보가 단 줄 코멘트를 알아보는 표시 */
export const INLINE_MARKER = "<!-- mangbo-inline -->";

export interface InlineComment {
  path: string;
  line: number;
  body: string;
}

/**
 * 경보를 달 줄: 지점 범위 안에서 이번 PR이 바꾼 첫 줄.
 * GitHub은 diff에 있는 줄에만 코멘트를 받는다. 바꾼 줄이 지점 안에 없으면 줄 코멘트를 달지 않는다 (요약 코멘트에는 남는다).
 */
export function commentLine(alarm: FileAlarm, changed: ChangedLines): number | undefined {
  const { startLine, endLine } = alarm.assessment.site;
  for (const range of changed.get(alarm.file) ?? []) {
    const line = Math.max(startLine, range.start);
    if (line <= Math.min(endLine, range.end)) return line;
  }
  return undefined;
}

/** 크리티컬 경보만 줄에 단다. 경미한 것은 요약 코멘트에 접어 둔다 */
export function inlineComments(summary: ReviewSummary, changed: ChangedLines, language: Language): InlineComment[] {
  const text = messages(language);
  const comments: InlineComment[] = [];
  for (const alarm of criticalAlarms(summary)) {
    const line = commentLine(alarm, changed);
    if (line === undefined) continue;
    const { icon, label } = alarmLabel(alarm.assessment.alarm, language);
    const ruleId = alarm.assessment.site.ruleId;
    comments.push({
      path: alarm.file,
      line,
      body: [
        INLINE_MARKER,
        `**${icon} ${label}** · \`${ruleId}\` · ${decisionBasis(alarm, language)}`,
        "",
        alarm.assessment.failureScenario,
        "",
        `<sub>${text.inlineSilence(ruleId)}</sub>`,
      ].join("\n"),
    });
  }
  return comments;
}

function run(args: string[], cwd: string): string {
  return execFileSync("gh", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** 이미 같은 줄에 망보가 단 코멘트 (`경로\t줄`). 커밋이 바뀌어 줄이 사라진(outdated) 코멘트는 없는 것으로 본다 */
function existingKeys(pr: PullRequest, cwd: string): Set<string> {
  const lines = run(
    ["api", "--paginate", `repos/{owner}/{repo}/pulls/${pr.number}/comments`, "--jq", `.[] | select(.body | startswith("${INLINE_MARKER}")) | select(.line != null) | "\\(.path)\\t\\(.line)"`],
    cwd,
  );
  return new Set(lines.split("\n").filter(Boolean));
}

/** 줄 코멘트를 리뷰 하나로 단다. 같은 줄에 이미 단 것은 다시 달지 않는다. 단 개수를 돌려준다 */
export function postInlineComments(pr: PullRequest, comments: InlineComment[], language: Language, cwd: string): number {
  if (comments.length === 0) return 0;
  const existing = existingKeys(pr, cwd);
  const fresh = comments.filter((comment) => !existing.has(`${comment.path}\t${comment.line}`));
  if (fresh.length === 0) return 0;
  const dir = mkdtempSync(join(tmpdir(), "mangbo-review-"));
  const payload = join(dir, "review.json");
  writeFileSync(
    payload,
    JSON.stringify({
      commit_id: pr.headCommit,
      event: "COMMENT",
      body: messages(language).inlineReviewBody(fresh.length),
      comments: fresh.map((comment) => ({ ...comment, side: "RIGHT" })),
    }),
  );
  try {
    run(["api", "--method", "POST", `repos/{owner}/{repo}/pulls/${pr.number}/reviews`, "--input", payload], cwd);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return fresh.length;
}
