import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface LineRange {
  start: number;
  end: number;
}

/** 파일별로 바뀐(추가·수정된) 줄 범위. 삭제만 된 곳은 지금 코드에 줄이 없으므로 담지 않는다. */
export type ChangedLines = Map<string, LineRange[]>;

const FILE_HEADER = /^\+\+\+ b\/(.+)$/;
/** `@@ -a,b +c,d @@`에서 새 파일 쪽 시작 줄(c)과 줄 수(d, 생략 시 1) */
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/** `git diff --unified=0` 출력을 파일별 바뀐 줄 범위로 바꾼다. */
export function parseUnifiedDiff(diff: string): ChangedLines {
  const changed: ChangedLines = new Map();
  let currentFile: string | undefined;

  for (const line of diff.split("\n")) {
    const file = FILE_HEADER.exec(line);
    if (file) {
      currentFile = file[1];
      continue;
    }
    const hunk = HUNK_HEADER.exec(line);
    if (!hunk || !currentFile) continue;

    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count === 0) continue;
    const ranges = changed.get(currentFile) ?? [];
    ranges.push({ start, end: start + count - 1 });
    changed.set(currentFile, ranges);
  }

  return changed;
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
}

/**
 * 비교 기준으로 쓸 수 있는 이름. 로컬에 `main`이 없고 `origin/main`만 있는 클론(기능 브랜치만 받은 경우 등)이 흔하다.
 * 둘 다 없으면 undefined.
 */
export function resolveBase(base: string, cwd: string): string | undefined {
  for (const candidate of [base, `origin/${base}`]) {
    try {
      execFileSync("git", ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], { cwd, stdio: "ignore" });
      return candidate;
    } catch {
      // 다음 후보
    }
  }
  return undefined;
}

/** 기준 브랜치와 갈라진 지점. 기준이 없으면(새 레포 등) 그대로 기준을 쓴다. */
function mergeBase(base: string, cwd: string): string {
  try {
    return git(["merge-base", base, "HEAD"], cwd);
  } catch {
    return base;
  }
}

/**
 * 기준 브랜치에서 갈라진 뒤 바뀐 줄: 커밋한 변경과 아직 커밋하지 않은 변경을 모두 포함한다.
 * 새로 만든(추적하지 않는) 파일은 git diff에 나오지 않는다. untracked면 그 파일들도 통째로 바뀐 것으로 넣는다:
 * push 전 훅에서는 push되지 않는 파일이라 빼고, 커밋 전에 돌리는 에이전트는 넣는다.
 */
export function changedLinesSince(base: string, cwd: string, untracked = false): ChangedLines {
  const diff = git(["diff", "--unified=0", "--no-color", "--diff-filter=AM", mergeBase(base, cwd)], cwd);
  const changed = parseUnifiedDiff(diff);
  if (untracked) {
    for (const file of untrackedFiles(cwd)) {
      const lines = lineCount(join(cwd, file));
      if (lines > 0) changed.set(file, [{ start: 1, end: lines }]);
    }
  }
  return changed;
}

/** 아직 git에 넣지 않은 새 파일 (무시 파일 제외) */
export function untrackedFiles(cwd: string): string[] {
  return git(["ls-files", "--others", "--exclude-standard"], cwd).split("\n").filter(Boolean);
}

function lineCount(path: string): number {
  try {
    const text = readFileSync(path, "utf8");
    return text === "" ? 0 : text.replace(/\n$/, "").split("\n").length;
  } catch {
    return 0;
  }
}

export function repositoryRoot(cwd: string): string {
  return git(["rev-parse", "--show-toplevel"], cwd);
}

/** 기준 브랜치 이후 추가·수정·삭제된 파일 (이름 바꾸기는 삭제+추가로 본다) */
export function changedFilesSince(base: string, cwd: string, untracked = false): string[] {
  const output = git(["diff", "--name-only", "--no-renames", "--diff-filter=AMD", mergeBase(base, cwd)], cwd);
  return [...output.split("\n").filter(Boolean), ...(untracked ? untrackedFiles(cwd) : [])];
}

/** 기준 브랜치와 갈라진 시점의 파일 내용. 그때 없던 파일이면 undefined */
export function fileAtBase(base: string, file: string, cwd: string): string | undefined {
  try {
    return execFileSync("git", ["show", `${mergeBase(base, cwd)}:${file}`], {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
}

/** 기준 시점(머지 베이스)의 저장소 파일 목록 */
export function filesAtBase(base: string, cwd: string): string[] {
  return git(["ls-tree", "-r", "--name-only", mergeBase(base, cwd)], cwd).split("\n").filter(Boolean);
}

/** 지금 작업 폴더의 저장소 파일 목록 (무시 파일 제외, 지운 파일 제외) */
export function filesNow(cwd: string): string[] {
  return git(["ls-files", "--cached", "--others", "--exclude-standard"], cwd)
    .split("\n")
    .filter((file) => file && existsSync(join(cwd, file)));
}

/** 파일 하나의 변경: 리뷰에 보여 줄 diff 줄들과 바뀐 줄 수 */
export interface FileDiff {
  file: string;
  /** 새 파일 기준 줄 번호가 붙은 diff 줄 (삭제된 줄은 newLine이 없다) */
  lines: DiffLine[];
  added: number;
  removed: number;
  /** 새로 생긴 파일인가 */
  isNew: boolean;
}

export interface DiffLine {
  kind: "added" | "removed" | "context";
  text: string;
  /** 새 파일에서의 줄 번호 (삭제된 줄은 없음) */
  newLine?: number;
}

/** `git diff -U<n>` 출력을 파일별 diff 줄로 나눈다. 바이너리·이름만 바뀐 파일은 줄이 없어 빠진다 */
export function parseFileDiffs(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let pendingNew = false;
  let current: FileDiff | undefined;
  let newLine = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = undefined;
      continue;
    }
    if (line.startsWith("new file mode")) {
      pendingNew = true;
      continue;
    }
    const header = FILE_HEADER.exec(line);
    if (header) {
      current = { file: header[1], lines: [], added: 0, removed: 0, isNew: pendingNew };
      pendingNew = false;
      files.push(current);
      continue;
    }
    if (!current || line.startsWith("--- ")) continue;
    const hunk = HUNK_HEADER.exec(line);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (line.startsWith("+")) {
      current.lines.push({ kind: "added", text: line.slice(1), newLine: newLine++ });
      current.added++;
    } else if (line.startsWith("-")) {
      current.lines.push({ kind: "removed", text: line.slice(1) });
      current.removed++;
    } else if (line.startsWith(" ")) {
      current.lines.push({ kind: "context", text: line.slice(1), newLine: newLine++ });
    }
  }
  return files.filter((file) => file.lines.length > 0);
}

/** 기준 브랜치에서 갈라진 뒤의 파일별 변경 (앞뒤 문맥 context줄) */
export function fileDiffsSince(base: string, cwd: string, context = 10, untracked = false): FileDiff[] {
  const diff = git(["diff", `--unified=${context}`, "--no-color", "--diff-filter=AM", "--no-ext-diff", mergeBase(base, cwd)], cwd);
  const diffs = parseFileDiffs(diff);
  if (!untracked) return diffs;
  return [...diffs, ...untrackedFiles(cwd).flatMap((file) => newFileDiff(file, cwd))];
}

/** 추적하지 않는 새 파일을 모두 추가된 줄인 diff로 */
function newFileDiff(file: string, cwd: string): FileDiff[] {
  let text: string;
  try {
    text = readFileSync(join(cwd, file), "utf8");
  } catch {
    return [];
  }
  if (text === "" || text.includes("\0")) return [];
  const lines = text.replace(/\n$/, "").split("\n").map((line, index) => ({ kind: "added" as const, text: line, newLine: index + 1 }));
  return [{ file, lines, added: lines.length, removed: 0, isNew: true }];
}
