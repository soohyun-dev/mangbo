import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import type { Language } from "../../detectors/src/index.ts";
import type { ChangedLines } from "./diff.ts";
import { messages } from "./messages.ts";
import type { PullRequest } from "./pullRequest.ts";
import type { ReviewComment } from "../../core/src/generalReview.ts";
import { commentLabel } from "./markdown.ts";
import { issueKey, keyComment, readKey } from "./followUp.ts";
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
export function inlineComments(
  summary: ReviewSummary,
  changed: ChangedLines,
  language: Language,
  lineText: (file: string, line: number) => string = () => "",
): InlineComment[] {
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
        keyComment(issueKey(alarm.file, ruleId, lineText(alarm.file, alarm.assessment.site.startLine))),
        `**${icon} ${label}** · \`${ruleId}\` · ${decisionBasis(alarm, language)}`,
        "",
        alarm.assessment.failureScenario,
        "",
        `<sub>${text.inlineSilence(ruleId)}</sub>`,
      ].join("\n"),
    });
  }
  for (const comment of summary.review?.comments ?? []) {
    // 리뷰 의견은 바뀐 줄에만 나오지만, diff 기준이 다른 경우를 대비해 한 번 더 확인한다
    if (!(changed.get(comment.file) ?? []).some((range) => range.start <= comment.line && comment.line <= range.end)) continue;
    comments.push({ path: comment.file, line: comment.line, body: reviewCommentBody(comment, language) });
  }
  return comments;
}

/** 리뷰 의견 줄 코멘트: 분류·중요도, 설명, 작게 고칠 수 있으면 GitHub 제안(한 번에 적용) */
export function reviewCommentBody(comment: ReviewComment, language: Language): string {
  const text = messages(language);
  return [
    INLINE_MARKER,
    `💬 ${commentLabel(comment, language)}`,
    "",
    comment.body,
    ...(comment.suggestion ? ["", "```suggestion", comment.suggestion, "```"] : []),
    "",
    `<sub>${text.reviewInlineFooter}</sub>`,
  ].join("\n");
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

/** "고쳐졌다" 답에 붙이는 표시: 스레드를 닫지 못했을 때 다음 push에서 같은 답을 또 달지 않는다 */
const FIXED_MARKER = "<!-- mangbo-fixed -->";

interface ReviewThread {
  id: string;
  isResolved: boolean;
  first: { nodes: { body: string }[] };
  last: { nodes: { body: string }[] };
}

const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) { nodes { id isResolved first: comments(first: 1) { nodes { body } } last: comments(last: 1) { nodes { body } } } }
    }
  }
}`;

/** 망보 경보 줄 코멘트 가운데, 이번 순찰에서 더는 막지 않는 것 (열려 있고, 아직 "고쳐졌다"고 답하지 않은 스레드만) */
export function fixedThreads(threads: ReviewThread[], currentKeys: Set<string>): string[] {
  return threads
    .filter((thread) => !thread.isResolved)
    .filter((thread) => !(thread.last.nodes[0]?.body ?? "").startsWith(FIXED_MARKER))
    .filter((thread) => {
      const body = thread.first.nodes[0]?.body ?? "";
      const key = body.startsWith(INLINE_MARKER) ? readKey(body) : undefined;
      return key !== undefined && !currentKeys.has(key);
    })
    .map((thread) => thread.id);
}

export interface FollowUpResult {
  /** "고쳐졌다"고 답한 스레드 수 */
  replied: number;
  /** 그중 닫은 수 */
  resolved: number;
  /** 닫지 못한 이유 (토큰 권한 등). 답은 남았다 */
  resolveFailure?: string;
}

/**
 * 고쳐진 경보의 줄 코멘트에 "고쳐졌다"고 답하고 스레드를 닫는다.
 * 닫기는 덤이다: GitHub Actions 토큰은 스레드를 닫지 못할 수 있다. 그래도 답은 남고, 다음 push에서 같은 답을 다시 달지 않는다.
 * 모델 없이 순찰한 때는 부르지 않는다: 모델이 판정하는 경보가 빠져 고쳐진 것처럼 보인다.
 */
export function resolveFixedThreads(pr: PullRequest, currentKeys: string[], language: Language, cwd: string): FollowUpResult {
  const [owner, name] = pr.repositoryUrl.replace(/^https:\/\/[^/]+\//, "").split("/");
  const response = JSON.parse(
    run(["api", "graphql", "-f", `query=${THREADS_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr.number}`], cwd),
  ) as { data: { repository: { pullRequest: { reviewThreads: { nodes: ReviewThread[] } } } } };
  const ids = fixedThreads(response.data.repository.pullRequest.reviewThreads.nodes, new Set(currentKeys));
  const reply = `${FIXED_MARKER}\n${messages(language).threadResolved(pr.headCommit.slice(0, 7))}`;
  const result: FollowUpResult = { replied: 0, resolved: 0 };
  for (const id of ids) {
    run(["api", "graphql", "-f", "query=mutation($id: ID!, $body: String!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $id, body: $body}) { clientMutationId } }", "-f", `id=${id}`, "-f", `body=${reply}`], cwd);
    result.replied++;
    if (result.resolveFailure) continue;
    try {
      run(["api", "graphql", "-f", "query=mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { clientMutationId } }", "-f", `id=${id}`], cwd);
      result.resolved++;
    } catch (error) {
      result.resolveFailure = failureReason(error);
    }
  }
  return result;
}

/** gh가 실패한 이유: 명령줄이 아니라 GitHub이 돌려준 말 */
export function failureReason(error: unknown): string {
  const stderr = (error as { stderr?: string }).stderr?.trim();
  if (stderr) return stderr.split("\n").filter(Boolean).at(-1) ?? stderr;
  return error instanceof Error ? error.message.split("\n")[0] : String(error);
}
