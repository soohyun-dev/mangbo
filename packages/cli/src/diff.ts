import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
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
 * 새로 만든(추적하지 않는) 파일은 git diff에 나오지 않으므로 포함하지 않는다.
 */
export function changedLinesSince(base: string, cwd: string): ChangedLines {
  const diff = git(["diff", "--unified=0", "--no-color", "--diff-filter=AM", mergeBase(base, cwd)], cwd);
  return parseUnifiedDiff(diff);
}

export function repositoryRoot(cwd: string): string {
  return git(["rev-parse", "--show-toplevel"], cwd);
}

/** 기준 브랜치 이후 추가·수정·삭제된 파일 (이름 바꾸기는 삭제+추가로 본다) */
export function changedFilesSince(base: string, cwd: string): string[] {
  const output = git(["diff", "--name-only", "--no-renames", "--diff-filter=AMD", mergeBase(base, cwd)], cwd);
  return output.split("\n").filter(Boolean);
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
