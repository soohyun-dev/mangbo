#!/usr/bin/env node
/**
 * 망보 CLI
 *   mangbo init [--model=qwen3.5:9b] [--uninstall]   Ollama·모델 확인, push 전 훅 설치
 *   mangbo review [--base=main] [--model=qwen3.5:9b] [--keep-model]
 *   mangbo pr <번호> [--post] [--model=qwen3.5:9b]      GitHub PR을 순찰하고, --post면 코멘트로 게시
 * 크리티컬 경보가 있으면 종료 코드 1 (push 전 훅에서 막는다). 경미한 경보는 보여 주기만 한다.
 */
import { fileURLToPath } from "node:url";
import { installedModels, ModelUnavailableError, unloadModel } from "../../runtime/src/ollama.ts";
import type { Rule } from "../../detectors/src/index.ts";
import { repositoryRoot } from "./diff.ts";
import { type MangboConfig, readConfig } from "./config.ts";
import { defaultBase, installHook, uninstallHook } from "./hook.ts";
import { blobLink, formatMarkdown } from "./markdown.ts";
import { activeRules, loadPluginRules, PluginError } from "./plugins.ts";
import { checkoutPullRequest, postReport, pullRequestInfo } from "./pullRequest.ts";
import { blocksPush, formatReport } from "./report.ts";
import { review } from "./review.ts";
import { recordPatrol } from "./streak.ts";

const DEFAULT_BASE = "main";
const DEFAULT_MODEL = "qwen3.5:9b";
const USAGE = `사용:
  mangbo init [--model=${DEFAULT_MODEL}] [--uninstall]
  mangbo review [--base=${DEFAULT_BASE}] [--model=${DEFAULT_MODEL}] [--keep-model]
  mangbo pr <번호> [--post] [--model=${DEFAULT_MODEL}]`;

function flag(args: string[], name: string): string | undefined {
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

/** 설정대로 규칙을 고른다. 플러그인을 불러오지 못하면 경고하고 기본 규칙으로 순찰한다 */
async function rulesFor(repoRoot: string, config: MangboConfig): Promise<Rule[] | undefined> {
  try {
    return activeRules(await loadPluginRules(repoRoot, config.plugins), config.disabledRules);
  } catch (error) {
    if (!(error instanceof PluginError)) throw error;
    console.log(`⚠️  규칙 플러그인: ${error.message}. 기본 규칙으로 순찰한다.`);
    return undefined;
  }
}

async function runReview(args: string[]): Promise<number> {
  const repoRoot = repositoryRoot(process.cwd());
  const config = readConfig(repoRoot);
  const model = flag(args, "model") ?? config.model ?? DEFAULT_MODEL;
  const fromHook = args.includes("--hook");
  try {
    const base = flag(args, "base") ?? config.base ?? DEFAULT_BASE;
    const rules = await rulesFor(repoRoot, config);
    const summary = await review({ cwd: repoRoot, base, model, rules, flows: config.flows });
    const blocked = blocksPush(summary);
    // 무경보 연속 기록은 실제 push 전 순찰만 센다
    const streak = fromHook ? recordPatrol(repoRoot, !blocked) : undefined;
    console.log(formatReport(summary, { persona: config.persona, streak }));
    return blocked ? 1 : 0;
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    // 보초가 자리를 비웠다고 push까지 막지는 않는다
    console.log(`📡 ${error.message}. 이번 순찰은 건너뛴다. (ollama serve 또는 Ollama 앱 실행)`);
    return fromHook ? 0 : 2;
  } finally {
    // 16GB 맥에서 다른 작업과 같이 쓰도록, 리뷰가 끝나면 모델을 바로 내린다.
    if (!args.includes("--keep-model")) await unloadModel(model).catch(() => {});
  }
}

/** npm 패키지로 빌드할 때 채워진다. 소스에서 실행하면 비어 있다 */
const VERSION = process.env.MANGBO_VERSION;

/** npx가 임시로 받아 둔 망보인가: 이 경로는 캐시 정리로 사라질 수 있다 */
function isTemporaryInstall(entry: string): boolean {
  return entry.includes("/_npx/");
}

/**
 * 훅이 부를 순찰 명령.
 * npx로 실행했다면 같은 버전을 npx로 부르고, 설치된 망보(소스·전역·프로젝트 의존성)라면 그 파일을 그대로 가리킨다.
 */
function hookReviewCommand(base: string, model: string): string {
  const entry = fileURLToPath(import.meta.url);
  const modelFlag = model === DEFAULT_MODEL ? "" : ` --model=${model}`;
  const args = `review --hook --base=${base}${modelFlag}`;
  if (VERSION && isTemporaryInstall(entry)) return `npx --yes mangbo@${VERSION} ${args}`;
  return `"${process.execPath}" "${entry}" ${args}`;
}

async function checkModel(model: string): Promise<boolean> {
  try {
    const models = await installedModels();
    if (models.includes(model)) {
      console.log(`✅ Ollama 연결, 모델 ${model} 준비됨`);
      return true;
    }
    console.log(`⚠️  모델 ${model}이 없다. 받기: ollama pull ${model}`);
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    console.log(`⚠️  ${error.message}. 설치: https://ollama.com (설치 후 Ollama 앱 실행)`);
  }
  return false;
}

async function runInit(args: string[]): Promise<number> {
  const repoRoot = repositoryRoot(process.cwd());
  if (args.includes("--uninstall")) {
    console.log(uninstallHook(repoRoot) ? "🗑️  망보 pre-push 훅을 지웠다." : "망보가 설치한 훅이 없다.");
    return 0;
  }

  const model = flag(args, "model") ?? DEFAULT_MODEL;
  const ready = await checkModel(model);
  const base = defaultBase(repoRoot);
  const command = hookReviewCommand(base, model);
  const plan = installHook(repoRoot, command);

  if (plan.action === "write") {
    console.log(`✅ push 전 순찰 훅 설치: ${plan.path}`);
    console.log(`   기준 브랜치 ${base}에서 바뀐 줄만 본다. 한 번 건너뛰기: MANGBO_SKIP=1 git push`);
  } else {
    console.log(`⚠️  훅을 설치하지 않았다: ${plan.reason}`);
    console.log(`   그 훅에 직접 한 줄 추가: ${command}`);
  }
  if (!ready) console.log("   모델이 준비되기 전에는 순찰을 건너뛰고 push는 막지 않는다.");
  return 0;
}

/**
 * GitHub PR 순찰: PR 브랜치를 임시 폴더에 꺼내 머지 대상 브랜치와 비교한다.
 * 기본은 마크다운 보고를 출력만 한다. --post면 PR 코멘트로 게시한다(이미 있으면 갱신).
 */
async function runPullRequest(args: string[]): Promise<number> {
  const number = Number(args.find((arg) => !arg.startsWith("--")));
  if (!Number.isInteger(number) || number <= 0) {
    console.log(USAGE);
    return 2;
  }
  const repoRoot = repositoryRoot(process.cwd());
  const model = flag(args, "model") ?? readConfig(repoRoot).model ?? DEFAULT_MODEL;
  const pr = pullRequestInfo(number, repoRoot);
  const checkout = checkoutPullRequest(pr, repoRoot);
  try {
    const prConfig = readConfig(checkout.dir);
    const rules = await rulesFor(checkout.dir, prConfig);
    const summary = await review({ cwd: checkout.dir, base: checkout.base, model, rules, flows: prConfig.flows });
    const body = formatMarkdown(summary, blobLink(pr.repositoryUrl, pr.headCommit));
    if (!args.includes("--post")) {
      console.log(body);
      return 0;
    }
    const result = postReport(pr, body, repoRoot);
    console.log(`📮 PR #${number}에 보초 일지를 ${result === "created" ? "남겼다" : "갱신했다"}.`);
    return 0;
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    console.log(`📡 ${error.message}. 순찰하지 못했다.`);
    return 2;
  } finally {
    checkout.remove();
    await unloadModel(model).catch(() => {});
  }
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "review") return runReview(args);
  if (command === "--version" || command === "-v") {
    console.log(VERSION ?? "source");
    return 0;
  }
  if (command === "init") return runInit(args);
  if (command === "pr") return runPullRequest(args);
  console.log(USAGE);
  return command === undefined || command === "--help" ? 0 : 2;
}

process.exitCode = await main();
