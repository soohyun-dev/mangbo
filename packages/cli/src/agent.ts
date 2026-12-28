import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Language } from "../../detectors/src/index.ts";
import { blocksPush, criticalAlarms, type ReviewSummary } from "./report.ts";

/** Claude Code가 프로젝트 스킬을 찾는 곳. Codex·Cursor 등은 이 파일을 지침으로 가리키면 된다 */
export const SKILL_PATH = ".claude/skills/mangbo/SKILL.md";
export const SKILL_MARKER = "<!-- written by mangbo init --agent -->";
/** Claude Code 프로젝트 설정: 여기에 Stop 훅을 넣는다 */
export const SETTINGS_PATH = ".claude/settings.json";
export const STOP_HOOK_COMMAND = "npx --yes mangbo stop-hook";
/** 모델 판정까지 기다린다. 판정 캐시가 있으면 대개 몇 초다 */
const STOP_HOOK_TIMEOUT_SECONDS = 300;

/** 에이전트가 TypeScript·React 코드를 고친 뒤 망보를 돌리고 결과를 읽는 법 */
export const SKILL_TEXT = `---
name: mangbo
description: Check TypeScript/React changes for likely production bugs with Mangbo, a local, low-false-positive reviewer. Use after editing .ts/.tsx/.js/.jsx files and before saying the work is done, committing, or pushing.
---
${SKILL_MARKER}

# Mangbo patrol

Mangbo reviews only what changed since the base branch and raises an alarm only for likely production bugs: unhandled rejections, effects without cleanup, HTML injection, open redirects, swallowed navigation errors, discarded debounced functions, near-miss keys, inverted guards, and type breaks the change causes outside the diff. Everything runs on this machine; no code leaves it.

In Claude Code a Stop hook (\`${STOP_HOOK_COMMAND}\` in \`${SETTINGS_PATH}\`) already runs Mangbo when you finish and hands you any blocking alarm. Run it yourself to check earlier, or in agents without that hook.

## Run

\`\`\`sh
npx --yes mangbo review --json --untracked
\`\`\`

- \`--untracked\` includes new files not yet added to git.
- Add \`--base=<branch>\` if the base branch is not \`main\` (\`origin/main\` is used when there is no local \`main\`).
- Add \`--no-model\` for a fast pass (a few seconds) that runs only the checks decided by code structure. Without it Mangbo asks a local Ollama model about the remaining spots, which can take minutes; if Ollama is not running it falls back to \`--no-model\` by itself.

Exit code: \`0\` nothing blocking, \`1\` blocking alarms, \`2\` Mangbo could not run (the reason is on stderr).

## Read the result

stdout is one JSON object:

- \`blocked\`: true when there is a critical alarm or a break. Fix these before finishing.
- \`alarms[]\`: \`file\`, \`line\`, \`rule\`, \`severity\` (\`critical\` or \`minor\`), \`decidedBy\` (\`structure\`: certain from the code; \`model\`: three unanimous model votes), and \`message\`, which explains the failure and usually the fix.
- \`breaks[]\`: places outside the diff that no longer type-check because of this change (\`cause\` is the changed file).
- \`unchecked\`: spots that needed the model and were not checked (no model). \`unjudged\`: spots whose model answer was unusable; run again.
- \`notices[]\`: informational, not blocking.

## What to do

1. Fix every critical alarm and every break, then run Mangbo again until \`blocked\` is false.
2. Mention minor alarms to the user; fixing them is optional.
3. If you believe an alarm is wrong, do not silence it on your own. Tell the user the file, line and why. Only with their agreement add \`// mangbo-ignore <rule> -- <reason>\` on the line above.
4. When you report the work as done, say that Mangbo found nothing blocking, or what you fixed because of it.
`;

export type FilePlan = { action: "write"; path: string; updated: boolean } | { action: "skip"; path: string; reason: "foreign" | "invalid" };

/** 망보가 쓴 스킬이면 새로 쓰고, 같은 자리에 다른 누군가 쓴 파일은 건드리지 않는다 */
export function installSkill(repoRoot: string): FilePlan {
  const path = join(repoRoot, SKILL_PATH);
  const existing = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  if (existing !== undefined && !existing.includes("<!-- written by mangbo init")) return { action: "skip", path, reason: "foreign" };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, SKILL_TEXT);
  return { action: "write", path, updated: existing !== undefined };
}

interface HookCommand {
  type: string;
  command?: string;
  timeout?: number;
}
interface HookGroup {
  matcher?: string;
  hooks?: HookCommand[];
}

/**
 * Claude Code 설정에 망보 Stop 훅을 더한 결과. 다른 설정과 다른 훅은 그대로 둔다.
 * 이미 망보 훅이 있으면 그대로(undefined), 설정이 JSON이 아니면 "invalid".
 */
export function withStopHook(existing: string | undefined): string | undefined | "invalid" {
  let settings: Record<string, unknown>;
  try {
    settings = existing === undefined || existing.trim() === "" ? {} : JSON.parse(existing);
  } catch {
    return "invalid";
  }
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return "invalid";
  const hooks = (settings.hooks ?? {}) as Record<string, HookGroup[]>;
  const stop = Array.isArray(hooks.Stop) ? hooks.Stop : [];
  if (stop.some((group) => group.hooks?.some((hook) => hook.command?.includes("mangbo stop-hook")))) return undefined;
  const group: HookGroup = { hooks: [{ type: "command", command: STOP_HOOK_COMMAND, timeout: STOP_HOOK_TIMEOUT_SECONDS }] };
  return `${JSON.stringify({ ...settings, hooks: { ...hooks, Stop: [...stop, group] } }, null, 2)}\n`;
}

export function installStopHook(repoRoot: string): FilePlan {
  const path = join(repoRoot, SETTINGS_PATH);
  const existing = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  const next = withStopHook(existing);
  if (next === "invalid") return { action: "skip", path, reason: "invalid" };
  if (next !== undefined) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, next);
  }
  return { action: "write", path, updated: next === undefined };
}

/** Claude Code가 Stop 훅에 넘기는 입력 중 망보가 보는 것 */
export interface StopHookInput {
  cwd?: string;
  /** 이미 Stop 훅 때문에 이어서 일하는 중이면 true: 같은 경보로 다시 붙잡지 않는다 */
  stop_hook_active?: boolean;
}

export function parseStopHookInput(text: string): StopHookInput {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value !== null ? (value as StopHookInput) : {};
  } catch {
    return {};
  }
}

/** 막는 경보가 있으면 에이전트에게 돌려줄 문장. 없으면 undefined */
export function stopHookFeedback(summary: ReviewSummary, language: Language): string | undefined {
  if (!blocksPush(summary)) return undefined;
  const lines = [
    ...criticalAlarms(summary).map(({ file, assessment }) => `- ${file}:${assessment.site.startLine} [${assessment.site.ruleId}] ${assessment.failureScenario}`),
    ...summary.burrowBreaks.map((item) => `- ${item.file}:${item.line} [burrow-map] ${item.message} (← ${item.cause})`),
  ];
  return language === "ko"
    ? [`망보가 이번 변경에서 막아야 할 문제를 찾았다. 고친 뒤에 끝내라:`, ...lines, `경보가 틀렸다고 보면 혼자 끄지 말고, 파일·줄·이유를 사용자에게 말하라.`].join("\n")
    : [`Mangbo found blocking problems in your changes. Fix them, then finish:`, ...lines, `If you think one is wrong, do not silence it; tell the user the file, line and why.`].join("\n");
}
