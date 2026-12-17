import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Language } from "../../detectors/src/index.ts";

/** 망보가 쓴 워크플로인지 알아보는 표시 */
export const WORKFLOW_MARKER = "# mangbo pull request review";
export const WORKFLOW_PATH = ".github/workflows/mangbo.yml";
/** 러너를 고르는 라벨: Ollama가 있는 머신에만 붙인다 */
export const RUNNER_LABEL = "mangbo";

/** 타입을 얻으려고 의존성을 설치하는 명령. 설치 스크립트는 리뷰에 필요 없어 돌리지 않는다 */
export function installCommand(repoRoot: string): string | undefined {
  if (existsSync(join(repoRoot, "pnpm-lock.yaml"))) return "corepack pnpm install --frozen-lockfile --ignore-scripts";
  if (existsSync(join(repoRoot, "yarn.lock"))) return "corepack yarn install --frozen-lockfile --ignore-scripts";
  if (existsSync(join(repoRoot, "package-lock.json"))) return "npm ci --ignore-scripts --no-audit --no-fund";
  if (existsSync(join(repoRoot, "package.json"))) return "npm install --ignore-scripts --no-audit --no-fund";
  return undefined;
}

/**
 * PR마다 망보를 돌리는 GitHub Actions 워크플로.
 * - 기본: `mangbo` 라벨의 self-hosted 러너(Ollama가 있는 머신)에서 모델까지 쓴다
 * - hosted: GitHub 기본 러너에서 모델 없이 돈다. 러너를 준비할 필요가 없다
 */
export function workflowYaml(install: string | undefined, language: Language, hosted = false): string {
  const installStep = install
    ? `
      # Types come from the dependencies; install scripts are not needed for the review.
      - run: ${install}
`
    : "";
  const header = hosted
    ? `# Runs on a GitHub-hosted runner without a model: the Burrow Map and every structure-based check.
# Spots that need the model are listed as not checked. For those, use \`mangbo init --github\` with a self-hosted runner.`
    : `# Runs on a self-hosted runner labeled \`${RUNNER_LABEL}\`: a machine with Ollama, because Mangbo uses a local model.
# The code stays on that machine; only the report is posted as a PR comment.`;
  const runner = hosted ? "ubuntu-latest" : `[self-hosted, ${RUNNER_LABEL}]`;
  const timeout = hosted ? 15 : 30;
  const setupNode = hosted
    ? `
      - uses: actions/setup-node@v4
        with:
          node-version: 22
`
    : "";
  const modelFlag = hosted ? " --no-model" : "";
  return `${WORKFLOW_MARKER}
${header}
name: mangbo

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  # With contents: write, Mangbo also resolves the line comments of alarms fixed by a later push.
  # With read it only answers them.
  contents: read
  pull-requests: write

concurrency:
  group: mangbo-\${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    if: github.event.pull_request.draft == false
    runs-on: ${runner}
    timeout-minutes: ${timeout}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
${setupNode}${installStep}
      # Fails the check on a critical alarm. Minor alarms are only shown.
      - run: npx --yes mangbo@latest pr \${{ github.event.pull_request.number }} --post --lang=${language}${modelFlag}
        env:
          GH_TOKEN: \${{ github.token }}
`;
}

export type WorkflowPlan = { action: "write"; path: string; updated: boolean } | { action: "skip"; path: string };

/** 망보가 쓴 파일이면 새로 쓰고, 다른 누군가 쓴 같은 이름의 파일은 건드리지 않는다 */
export function planWorkflow(path: string, existing: string | undefined): WorkflowPlan {
  if (existing !== undefined && !existing.includes(WORKFLOW_MARKER)) return { action: "skip", path };
  return { action: "write", path, updated: existing !== undefined };
}

export function installWorkflow(repoRoot: string, language: Language, hosted = false): WorkflowPlan {
  const path = join(repoRoot, WORKFLOW_PATH);
  const existing = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  const plan = planWorkflow(path, existing);
  if (plan.action === "write") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, workflowYaml(installCommand(repoRoot), language, hosted));
  }
  return plan;
}
