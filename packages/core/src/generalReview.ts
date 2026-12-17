import { chatJson, InvalidModelOutputError } from "../../runtime/src/ollama.ts";
import type { Language } from "../../detectors/src/index.ts";
import { cacheKey, type VerdictCache } from "./verdictCache.ts";

/**
 * 전반 리뷰: CodeRabbit처럼 PR을 요약하고 바뀐 줄에 의견을 단다. 언어를 가리지 않는다(파서 없이 diff만 읽는다).
 *
 * 경보(확실한 버그, push를 막음)와 달리 리뷰 의견은 막지 않는다. 그래도 읽히는 리뷰가 되도록:
 * 1. 파일마다 세 번 묻는다: 이 파일의 변경 설명 + 바뀐 줄에 대한 의견 후보. 두 번 이상 같은 줄을 짚은 것만 후보로
 * 2. 바뀐 줄이 아닌 곳, 뻔한 일반론, 낮은 중요도는 버린다
 * 3. 후보마다 다시 묻는다: 이 코드에서 정말 맞고 고칠 가치가 있나 (검증)
 * 4. 중요도 순으로 상한까지만 남긴다
 */

export interface ChangeLine {
  kind: "added" | "removed" | "context";
  text: string;
  newLine?: number;
}

export interface FileChange {
  file: string;
  lines: ChangeLine[];
  added: number;
  removed: number;
  isNew: boolean;
}

export type CommentCategory = "bug" | "security" | "performance" | "maintainability";
export type Importance = "high" | "medium" | "low";

export interface ReviewComment {
  file: string;
  line: number;
  category: CommentCategory;
  importance: Importance;
  /** 문제와 고치는 방법 (2~3문장) */
  body: string;
  /** 그 줄을 바꿀 코드 (있으면). 원래 줄의 들여쓰기를 맞춰 둔다 */
  suggestion?: string;
}

/** 제안 코드의 들여쓰기를 원래 줄에 맞춘다. 원래 줄과 같으면 제안이 아니다 */
export function alignSuggestion(suggestion: string, original: string): string | undefined {
  const trimmed = suggestion.replace(/\s+$/, "");
  if (!trimmed.trim() || trimmed.trim() === original.trim()) return undefined;
  const indent = /^\s*/.exec(original)![0];
  const lines = trimmed.split("\n");
  const own = Math.min(...lines.filter((line) => line.trim()).map((line) => /^\s*/.exec(line)![0].length));
  return lines.map((line) => (line.trim() ? indent + line.slice(own) : "")).join("\n");
}

export interface FileWalkthrough {
  file: string;
  change: string;
  added: number;
  removed: number;
}

export interface GeneralReview {
  /** PR 전체 요약 */
  overview: string;
  files: FileWalkthrough[];
  comments: ReviewComment[];
  /** 검증에서 버린 의견 수 (측정·디버깅용) */
  dropped: number;
  /** 검증에서 버린 의견과 이유 (측정·디버깅용) */
  droppedComments?: { comment: ReviewComment; reason: string }[];
  /** 리뷰 의견을 물었나. 아니면 요약과 파일별 설명만 했다 */
  commented: boolean;
  /** 의견을 물었지만 너무 커서(또는 파일이 많아) 건너뛴 파일 */
  skippedFiles: string[];
  elapsedMs: number;
}

export interface GeneralReviewOptions {
  model: string;
  language: Language;
  /** PR당 남길 의견 상한 */
  maxComments?: number;
  cache?: VerdictCache;
  /** 바뀐 줄에 리뷰 의견까지 달지. 끄면 요약과 파일별 설명만 (파일마다 한 번만 묻는다) */
  comments?: boolean;
  /** 파일 하나를 몇 번 리뷰할지. 여럿이면 quorum번 이상 같은 줄을 짚은 의견만 남긴다 */
  votes?: number;
  quorum?: number;
  /** 남은 의견을 한 번 더 확인할지 */
  verify?: boolean;
  /** 이 중요도 이상만 (기본 low = 모두) */
  minImportance?: Importance;
  /** 진행 상황 (파일 하나 끝날 때마다) */
  onProgress?: (done: number, total: number) => void;
}

const DEFAULT_MAX_COMMENTS = 10;
/**
 * 측정(2026-12-16, qwen3.5:9b): 진짜 버그 8건을 버그로 넣는 변경과 dub 커밋 4개(파일 15개).
 * - 한 번 묻고 확인: 버그 1~2건, 일반 커밋에 추측성 의견 3~7개, 실행마다 흔들림
 * - 세 번 묻고(두 번 이상 같은 줄) 확인 없이: 버그 3건(줄만 맞은 것 포함 6건), 일반 커밋에 의견 13개
 * - 세 번 묻고 확인: 버그 3건(설명까지 맞음), 일반 커밋에 의견 3개
 * 낮은 중요도는 일반 커밋에서만 나왔다.
 */
const DEFAULT_VOTES = 3;
const DEFAULT_MIN_IMPORTANCE: Importance = "medium";
/** 한 번에 보여 줄 diff 줄 수 상한: 넘으면 그 파일은 설명만 하고 의견은 묻지 않는다 (8K 문맥에 들어가는 만큼) */
const MAX_DIFF_LINES = 400;
/** 경보와 같은 8K: 16K로 늘리면 16GB 맥에서 모델 서버가 메모리를 몇 GB 더 잡는다 */
const CONTEXT_TOKENS = 8192;
/** 파일 하나에 세 번 묻는다: 큰 PR은 추가된 줄이 많은 파일부터 이만큼만 의견을 묻는다 */
const MAX_REVIEWED_FILES = 25;
const IMPORTANCE_ORDER: Record<Importance, number> = { high: 0, medium: 1, low: 2 };
const CATEGORY_ORDER: Record<CommentCategory, number> = { security: 0, bug: 1, performance: 2, maintainability: 3 };

/** 리뷰할 파일인가: 잠금 파일·빌드 결과·스냅샷·압축본·데이터 덤프는 사람이 리뷰하지 않는다 */
const NOT_REVIEWED =
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock|go\.sum)$|(^|\/)(dist|build|out|\.next|coverage|node_modules|vendor)\/|\.(min\.(js|css)|map|snap|svg|png|jpe?g|gif|webp|ico|pdf|lock|woff2?|ttf|eot|mp4|zip)$/;

export function isReviewable(file: string): boolean {
  return !NOT_REVIEWED.test(file);
}

const LANGUAGE_NAME: Record<Language, string> = { ko: "Korean", en: "English" };

const FILE_PROMPT = `You are a senior engineer reviewing one file of a pull request.

You get the diff of the file with line numbers of the new version. Lines marked "+" were added or changed, "-" were removed, the rest is unchanged context.

Return:
1. "change": one sentence on what this change does in this file (behavior, not a list of edits).
2. "comments": problems a careful senior reviewer would raise about the "+" lines. Raise only:
   - bugs: wrong logic, wrong condition, off-by-one, null/undefined not handled where it can happen, wrong variable, broken edge case, state not updated, missing await
   - security: injection, unsafe HTML, secrets, missing authorization check, unvalidated input reaching a sensitive place
   - performance: work repeated in a loop or on every render that clearly matters, N+1 requests
   - maintainability: logic duplicated within this diff, a name that says something different from what the code does, dead code left behind
Do NOT comment on: formatting, style preferences, missing tests, missing comments or docs, praise, imports, unchanged lines, things you cannot see, hypothetical future changes ("if this moves", "if someone later"), or general advice ("consider adding error handling") without a concrete problem in this code.
A comment must name the input or situation that goes wrong and what happens then. If you can only say something "might" or "could" happen without showing how, do not write it.
Each comment: "line" is the number of a "+" line it is about; "body" states the concrete problem in this code and how to fix it in at most 3 sentences; "suggestion" is replacement code for that line only when the fix is small and certain, else "".
"importance": high = will break or leak in real use; medium = likely problem or real maintenance cost; low = minor.
Return few comments. Zero is the right answer for most clean changes. A weak comment is worse than none.
Write "change" and "body" in {LANGUAGE}.`;

const VERIFY_PROMPT = `You check another reviewer's comment on a pull request before it is posted.

You get the diff of the file (new line numbers, "+" = changed) and one comment on one line.
Keep the comment only if ALL are true:
- the problem really exists in this code as shown (not already handled nearby, not a misreading, not a guess about code you cannot see)
- it names a concrete input or situation and what goes wrong, not "might", "could", "if later", or a missing test
- it is specific to this code, not generic advice
- fixing it is worth the author's time
Otherwise drop it. When unsure, drop it.`;

const DESCRIBE_PROMPT = `You describe one file of a pull request for the reviewer.
You get the beginning of the file's diff ("+" added, "-" removed). It may be cut off.
Write "change": one sentence on what this change does in this file (behavior, not a list of edits), in {LANGUAGE}.`;

const DESCRIBE_SCHEMA = {
  type: "object",
  properties: { change: { type: "string" } },
  required: ["change"],
};

const OVERVIEW_PROMPT = `You write the summary at the top of a pull request review.
You get the list of changed files, each with one sentence on what changed.
Write "overview": 2 to 3 sentences on what this pull request does as a whole and why it matters to a reviewer. No file list, no praise.
Write in {LANGUAGE}.`;

const FILE_SCHEMA = {
  type: "object",
  properties: {
    change: { type: "string" },
    comments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          line: { type: "integer" },
          category: { type: "string", enum: ["bug", "security", "performance", "maintainability"] },
          importance: { type: "string", enum: ["high", "medium", "low"] },
          body: { type: "string" },
          suggestion: { type: "string" },
        },
        required: ["line", "category", "importance", "body", "suggestion"],
      },
    },
  },
  required: ["change", "comments"],
};

const VERIFY_SCHEMA = {
  type: "object",
  properties: { reason: { type: "string" }, verdict: { type: "string", enum: ["keep", "drop"] } },
  required: ["reason", "verdict"],
};

const OVERVIEW_SCHEMA = {
  type: "object",
  properties: { overview: { type: "string" } },
  required: ["overview"],
};

interface FileResponse {
  change: string;
  comments: { line: number; category: CommentCategory; importance: Importance; body: string; suggestion: string }[];
}

/** diff를 모델이 읽을 글로: 새 파일 줄 번호 + 표시 + 코드 */
export function renderDiff(change: FileChange): string {
  const width = String(Math.max(1, ...change.lines.map((line) => line.newLine ?? 0))).length;
  let previous: number | undefined;
  const out: string[] = [];
  for (const line of change.lines) {
    // 문맥이 끊긴 곳(다음 hunk)은 구분해 보여 준다
    if (line.newLine !== undefined && previous !== undefined && line.newLine > previous + 1) out.push("...");
    if (line.newLine !== undefined) previous = line.newLine;
    const number = line.newLine === undefined ? " ".repeat(width) : String(line.newLine).padStart(width);
    const mark = line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ";
    out.push(`${number} ${mark} ${line.text}`);
  }
  return out.join("\n");
}

/** 뜻 없는 일반론: 구체적인 문제를 말하지 않는 의견 */
const GENERIC = [
  /\b(should|needs? to) (have|add|include) (a |an )?(unit |integration )?tests?\b/i,
  /\b(if|when) (this|the) (logic|code|component|hook|function) (is )?(moves?|changes?|is refactored|later)/i,
  /\bmight (cause|lead|trigger|result)|could potentially|may potentially\b/i,
  /(테스트를? (추가|작성)해야|테스트 케이스가 있어야|나중에 .*바뀌면)/,
  /^(consider|you (may|might) (want|consider)|it (is|would be) (good|better|recommended)|make sure|ensure that|please (add|consider))/i,
  /(add|adding) (a |more )?(comments?|documentation|docs|jsdoc|logging)\b/i,
  /(고려해 ?보세요|고려하는 것이 좋|확인해 ?보세요|주석을 추가|문서화를|로그를 추가)/,
];

export function isGeneric(body: string): boolean {
  const text = body.trim();
  return text.length < 25 || GENERIC.some((pattern) => pattern.test(text));
}

async function ask<T>(
  options: GeneralReviewOptions,
  system: string,
  user: string,
  schema: object,
  temperature: number,
  maxTokens: number,
  attempt = 0,
): Promise<T | undefined> {
  const key = options.cache ? cacheKey("general-review", system, user, options.model, temperature, attempt) : undefined;
  if (key) {
    const cached = options.cache!.get<T>(key);
    if (cached) return cached;
  }
  try {
    const { data } = await chatJson<T>({
      model: options.model,
      system,
      user,
      schema,
      temperature,
      contextTokens: CONTEXT_TOKENS,
      maxTokens,
    });
    if (key) options.cache!.set(key, data);
    return data;
  } catch (error) {
    // 쓸 만한 답을 못 받으면 그 부분은 비운다 (리뷰 전체를 멈추지 않는다)
    if (error instanceof InvalidModelOutputError) return undefined;
    throw error;
  }
}

function withLanguage(prompt: string, language: Language): string {
  return prompt.replaceAll("{LANGUAGE}", LANGUAGE_NAME[language]);
}

/** 바뀐 줄 번호 */
function addedLines(change: FileChange): Set<number> {
  return new Set(change.lines.filter((line) => line.kind === "added").map((line) => line.newLine!));
}

async function reviewOnce(change: FileChange, options: GeneralReviewOptions, temperature: number, attempt: number): Promise<{ change: string; candidates: ReviewComment[] } | undefined> {
  const diff = renderDiff(change);
  const response = await ask<FileResponse>(
    options,
    withLanguage(FILE_PROMPT, options.language),
    `File: ${change.file}${change.isNew ? " (new file)" : ""}\n\n${diff}`,
    FILE_SCHEMA,
    temperature,
    2048,
    attempt,
  );
  if (!response) return undefined;
  const added = addedLines(change);
  const textOf = (line: number) => change.lines.find((candidate) => candidate.newLine === line)?.text ?? "";
  const candidates = response.comments
    .filter((comment) => added.has(comment.line) && !isGeneric(comment.body))
    .filter((comment) => IMPORTANCE_ORDER[comment.importance] <= IMPORTANCE_ORDER[options.minImportance ?? DEFAULT_MIN_IMPORTANCE])
    .map((comment) => ({
      file: change.file,
      line: comment.line,
      category: comment.category,
      importance: comment.importance,
      body: comment.body.trim(),
      suggestion: comment.suggestion ? alignSuggestion(comment.suggestion, textOf(comment.line)) : undefined,
    }));
  return { change: response.change.trim(), candidates };
}

/** 코드로 짚은 이름들 (`input`, `send`) */
function codeTokens(body: string): Set<string> {
  return new Set([...body.matchAll(/`([^`]{1,80})`/g)].map((match) => match[1].trim()));
}

/** 다른 실행의 의견이 같은 문제를 짚었나: 옆줄 이내이고, 종류가 같거나 같은 코드를 짚었다 */
export function sameConcern(a: ReviewComment, b: ReviewComment): boolean {
  if (Math.abs(a.line - b.line) > 1) return false;
  if (a.category === b.category) return true;
  const tokens = codeTokens(a.body);
  return [...codeTokens(b.body)].some((token) => tokens.has(token));
}

/**
 * 같은 파일을 여러 번 리뷰해 quorum번 이상 같은 줄(±1)을 짚은 의견만 남긴다.
 * 진짜 문제는 다시 물어도 다시 나오고, 추측은 물을 때마다 달라진다.
 */
async function reviewFile(change: FileChange, options: GeneralReviewOptions): Promise<{ change: string; candidates: ReviewComment[] }> {
  const votes = Math.max(1, options.votes ?? DEFAULT_VOTES);
  const quorum = Math.min(votes, options.quorum ?? Math.ceil((votes + 1) / 2));
  const runs: { change: string; candidates: ReviewComment[] }[] = [];
  for (let attempt = 0; attempt < votes; attempt++) {
    const run = await reviewOnce(change, options, votes === 1 ? 0.2 : 0.6, attempt);
    if (run) runs.push(run);
  }
  if (runs.length === 0) return { change: "", candidates: [] };
  if (votes === 1) return runs[0];
  const near = (a: ReviewComment, b: ReviewComment) => Math.abs(a.line - b.line) <= 1;
  const agreed: ReviewComment[] = [];
  for (const [index, run] of runs.entries()) {
    for (const comment of run.candidates) {
      // 줄 번호는 실행마다 한 줄쯤 흔들린다: 같은 종류의 의견이 옆줄에 이미 있으면 같은 의견이다
      if (agreed.some((kept) => kept.line === comment.line || (near(kept, comment) && kept.category === comment.category))) continue;
      const supporters = runs.filter((other, otherIndex) => otherIndex === index || other.candidates.some((candidate) => sameConcern(candidate, comment)));
      if (supporters.length >= quorum) agreed.push(comment);
    }
  }
  return { change: runs[0].change, candidates: agreed };
}

async function verify(comment: ReviewComment, change: FileChange, options: GeneralReviewOptions): Promise<{ keep: boolean; reason: string }> {
  const response = await ask<{ verdict: "keep" | "drop"; reason: string }>(
    options,
    VERIFY_PROMPT,
    `File: ${change.file}\n\n${renderDiff(change)}\n\nComment on line ${comment.line} (${comment.category}):\n${comment.body}${comment.suggestion ? `\nSuggested code: ${comment.suggestion}` : ""}`,
    VERIFY_SCHEMA,
    0,
    512,
  );
  return { keep: response?.verdict === "keep", reason: response?.reason ?? "no answer" };
}

/** 의견을 묻지 않는 큰 파일도 요약에는 넣는다: diff 앞부분만 보고 한 문장 */
async function describeFile(change: FileChange, options: GeneralReviewOptions): Promise<string> {
  const head = { ...change, lines: change.lines.slice(0, MAX_DIFF_LINES) };
  const response = await ask<{ change: string }>(
    options,
    withLanguage(DESCRIBE_PROMPT, options.language),
    `File: ${change.file}${change.isNew ? " (new file)" : ""}\n\n${renderDiff(head)}${change.lines.length > MAX_DIFF_LINES ? "\n... (cut)" : ""}`,
    DESCRIBE_SCHEMA,
    0.2,
    512,
  );
  return response?.change.trim() ?? "";
}

/** 같은 줄에 같은 분류 의견이 여럿이면 하나만 */
function dedupe(comments: ReviewComment[]): ReviewComment[] {
  const seen = new Set<string>();
  return comments.filter((comment) => {
    const key = `${comment.file}:${comment.line}:${comment.category}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function rankComments(comments: ReviewComment[], max: number): ReviewComment[] {
  return [...comments]
    .sort(
      (a, b) =>
        IMPORTANCE_ORDER[a.importance] - IMPORTANCE_ORDER[b.importance] ||
        CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] ||
        a.file.localeCompare(b.file) ||
        a.line - b.line,
    )
    .slice(0, max);
}

export async function generalReview(changes: FileChange[], options: GeneralReviewOptions): Promise<GeneralReview> {
  const startedAt = performance.now();
  const reviewable = changes.filter((change) => isReviewable(change.file));
  const files: FileWalkthrough[] = [];
  const candidates: { comment: ReviewComment; change: FileChange }[] = [];
  const skippedFiles: string[] = [];

  const reviewed = new Set(
    [...reviewable]
      .filter(() => options.comments !== false)
      .filter((change) => change.lines.length <= MAX_DIFF_LINES)
      .sort((a, b) => b.added - a.added)
      .slice(0, MAX_REVIEWED_FILES),
  );
  for (const [index, change] of reviewable.entries()) {
    if (!reviewed.has(change)) {
      if (options.comments !== false) skippedFiles.push(change.file);
      files.push({ file: change.file, change: await describeFile(change, options), added: change.added, removed: change.removed });
    } else {
      const found = await reviewFile(change, options);
      files.push({ file: change.file, change: found.change, added: change.added, removed: change.removed });
      for (const comment of found.candidates) candidates.push({ comment, change });
    }
    options.onProgress?.(index + 1, reviewable.length);
  }

  // 중요한 후보부터 검증한다: 상한을 채우면 나머지는 묻지 않는다
  const max = options.maxComments ?? DEFAULT_MAX_COMMENTS;
  // 검증은 비싸다: 중요한 후보부터 상한의 두 배까지만 묻는다
  const ordered = rankComments(dedupe(candidates.map((candidate) => candidate.comment)), max * 2);
  const kept: ReviewComment[] = [];
  let dropped = 0;
  const droppedComments: { comment: ReviewComment; reason: string }[] = [];
  for (const comment of ordered) {
    if (kept.length >= max) break;
    const change = candidates.find((candidate) => candidate.comment === comment)!.change;
    const verdict = options.verify === false ? { keep: true, reason: "" } : await verify(comment, change, options);
    if (verdict.keep) kept.push(comment);
    else {
      dropped++;
      droppedComments.push({ comment, reason: verdict.reason });
    }
  }

  const described = files.filter((file) => file.change);
  const overview =
    described.length === 0
      ? ""
      : ((
          await ask<{ overview: string }>(
            options,
            withLanguage(OVERVIEW_PROMPT, options.language),
            described.map((file) => `- ${file.file} (+${file.added} -${file.removed}): ${file.change}`).join("\n"),
            OVERVIEW_SCHEMA,
            0.2,
            512,
          )
        )?.overview.trim() ?? "");

  return {
    overview,
    files,
    comments: rankComments(kept, max),
    dropped,
    droppedComments,
    commented: options.comments !== false,
    skippedFiles,
    elapsedMs: performance.now() - startedAt,
  };
}
