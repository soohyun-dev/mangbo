import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Claude Code가 프로젝트 스킬을 찾는 곳. Codex·Cursor 등은 이 파일을 지침으로 가리키면 된다 */
export const SKILL_PATH = ".claude/skills/mangbo/SKILL.md";
export const SKILL_MARKER = "<!-- written by mangbo init --skill -->";

/** 에이전트가 TypeScript·React 코드를 고친 뒤 망보를 돌리고 결과를 읽는 법 */
export const SKILL_TEXT = `---
name: mangbo
description: Check TypeScript/React changes for likely production bugs with Mangbo, a local, low-false-positive reviewer. Use after editing .ts/.tsx/.js/.jsx files and before saying the work is done, committing, or pushing.
---
${SKILL_MARKER}

# Mangbo patrol

Mangbo reviews only what changed since the base branch and raises an alarm only for likely production bugs: unhandled rejections, effects without cleanup, HTML injection, open redirects, swallowed navigation errors, discarded debounced functions, near-miss keys, inverted guards, and type breaks the change causes outside the diff. Everything runs on this machine; no code leaves it.

## Run

\`\`\`sh
npx --yes mangbo review --json --untracked
\`\`\`

- \`--untracked\` includes new files not yet added to git.
- Add \`--base=<branch>\` if the base branch is not \`main\`.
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

export type SkillPlan = { action: "write"; path: string; updated: boolean } | { action: "skip"; path: string };

/** 망보가 쓴 스킬이면 새로 쓰고, 같은 자리에 다른 누군가 쓴 파일은 건드리지 않는다 */
export function installSkill(repoRoot: string): SkillPlan {
  const path = join(repoRoot, SKILL_PATH);
  const existing = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  if (existing !== undefined && !existing.includes(SKILL_MARKER)) return { action: "skip", path };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, SKILL_TEXT);
  return { action: "write", path, updated: existing !== undefined };
}
