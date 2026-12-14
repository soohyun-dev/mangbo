import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

/**
 * 무경보 연속 기록: push 전 순찰에서 크리티컬 경보 없이 통과한 연속 횟수.
 * 레포마다 .git 안에 둔다(커밋되지 않는다). 같은 커밋을 다시 push해도 한 번만 센다.
 */
interface StreakState {
  count: number;
  lastHead: string;
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function statePath(repoRoot: string): string {
  const gitDir = git(["rev-parse", "--git-common-dir"], repoRoot);
  return join(isAbsolute(gitDir) ? gitDir : join(repoRoot, gitDir), "mangbo", "streak.json");
}

function readState(path: string): StreakState {
  if (!existsSync(path)) return { count: 0, lastHead: "" };
  return JSON.parse(readFileSync(path, "utf8")) as StreakState;
}

/** 이번 순찰 결과를 기록하고 지금 연속 횟수를 돌려준다. 경보가 있으면 0으로 돌아간다. */
export function recordPatrol(repoRoot: string, clean: boolean): number {
  const path = statePath(repoRoot);
  const head = git(["rev-parse", "HEAD"], repoRoot);
  const state = readState(path);
  const next: StreakState = clean
    ? { count: state.lastHead === head ? state.count : state.count + 1, lastHead: head }
    : { count: 0, lastHead: head };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(next));
  return next.count;
}
