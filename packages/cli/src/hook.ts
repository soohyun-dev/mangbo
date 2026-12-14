import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

/** 망보가 설치한 훅인지 알아보는 표시 */
export const HOOK_MARKER = "# mangbo pre-push hook";

export type HookPlan =
  | { action: "write"; path: string }
  | { action: "skip"; reason: "hooks-path"; hooksPath: string }
  | { action: "skip"; reason: "existing-hook" };

/** 실패는 호출한 쪽이 처리한다: git의 오류 문구가 사용자 화면에 새지 않게 stderr를 받아 둔다 */
function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** push 직전에 바뀐 줄만 순찰한다. MANGBO_SKIP=1이면 건너뛴다. reviewCommand는 `mangbo review --hook ...` 전체. */
export function hookScript(reviewCommand: string): string {
  return `#!/bin/sh
${HOOK_MARKER}
# 크리티컬 경보가 있으면 push를 멈춘다. 한 번 건너뛰기: MANGBO_SKIP=1 git push
[ "$MANGBO_SKIP" = "1" ] && exit 0
${reviewCommand}
`;
}

/**
 * 훅을 어디에 쓸지 정한다. 다른 훅을 덮어쓰지 않는다.
 * - core.hooksPath(husky 등)를 쓰는 레포는 그 도구의 설정을 건드리지 않고 안내만 한다
 * - 이미 다른 pre-push 훅이 있으면 안내만 한다
 */
export function planHook(path: string, hooksPathSetting: string, existing: string | undefined): HookPlan {
  if (hooksPathSetting) {
    return { action: "skip", reason: "hooks-path", hooksPath: hooksPathSetting };
  }
  if (existing !== undefined && !existing.includes(HOOK_MARKER)) {
    return { action: "skip", reason: "existing-hook" };
  }
  return { action: "write", path };
}

function hooksPathSetting(repoRoot: string): string {
  try {
    return git(["config", "--get", "core.hooksPath"], repoRoot);
  } catch {
    return "";
  }
}

function prePushPath(repoRoot: string): string {
  return join(repoRoot, git(["rev-parse", "--git-path", "hooks/pre-push"], repoRoot));
}

export function installHook(repoRoot: string, reviewCommand: string): HookPlan {
  const path = prePushPath(repoRoot);
  const existing = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  const plan = planHook(path, hooksPathSetting(repoRoot), existing);
  if (plan.action === "write") writeFileSync(path, hookScript(reviewCommand), { mode: 0o755 });
  return plan;
}

/** 망보가 설치한 훅만 지운다 */
export function uninstallHook(repoRoot: string): boolean {
  const path = prePushPath(repoRoot);
  if (!existsSync(path) || !readFileSync(path, "utf8").includes(HOOK_MARKER)) return false;
  rmSync(path);
  return true;
}

/** origin의 기본 브랜치(origin/main 등). 없으면 main */
export function defaultBase(repoRoot: string): string {
  try {
    return git(["rev-parse", "--abbrev-ref", "origin/HEAD"], repoRoot);
  } catch {
    return "main";
  }
}
