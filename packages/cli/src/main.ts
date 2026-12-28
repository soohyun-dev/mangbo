#!/usr/bin/env node
/**
 * 망보 CLI
 *   mangbo init [--model=qwen3.5:9b] [--uninstall]   Ollama·모델 확인, push 전 훅 설치
 *   mangbo init --github                              PR마다 망보를 돌리는 GitHub Actions 워크플로 작성
 *   mangbo init --agent                               코딩 에이전트용 스킬과 Claude Code Stop 훅 설치
 *   mangbo stop-hook                                  (Claude Code가 부른다) 막는 경보가 있으면 에이전트가 끝내지 못하게
 *   mangbo review --json --untracked                  에이전트용: 새 파일까지, 결과는 JSON 하나
 *   mangbo review [--base=main] [--model=qwen3.5:9b] [--keep-model]
 *   mangbo pr <번호> [--post] [--model=qwen3.5:9b]      GitHub PR을 순찰하고, --post면 코멘트로 게시
 * 모든 명령은 --lang=en|ko 로 보고 언어를 고를 수 있다 (기본: 설정 → 시스템 언어)
 * 크리티컬 경보가 있으면 종료 코드 1 (push 전 훅에서 막는다). 경미한 경보는 보여 주기만 한다.
 */
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { installedModels, installedModelSizes, ModelUnavailableError, setModelServer, tooBigForMemory, unloadModel } from "../../runtime/src/ollama.ts";
import type { Language, Rule } from "../../detectors/src/index.ts";
import { changedLinesSince, repositoryRoot, resolveBase } from "./diff.ts";
import { diskCache, type VerdictCache } from "../../core/src/verdictCache.ts";
import { type MangboConfig, readConfig, type ReviewSettings } from "./config.ts";
import { type Messages, messages, systemLanguage } from "./messages.ts";
import { defaultBase, installHook, uninstallHook } from "./hook.ts";
import { installWorkflow, RUNNER_LABEL, WORKFLOW_PATH } from "./workflow.ts";
import { installSkill, installStopHook, parseStopHookInput, SETTINGS_PATH, SKILL_PATH, stopHookFeedback } from "./agent.ts";
import { relaunchWithLargerHeap } from "./heap.ts";
import { blobLink, formatMarkdown } from "./markdown.ts";
import { failureReason, inlineComments, postInlineComments, resolveFixedThreads } from "./inline.ts";
import { blockingKeys, comparePatrols, readState } from "./followUp.ts";
import { activeRules, loadPluginRules, PluginError } from "./plugins.ts";
import { checkoutPullRequest, postReport, previousReport, pullRequestInfo, sourceLines } from "./pullRequest.ts";
import { JSON_SCHEMA, jsonReport } from "./json.ts";
import { blocksPush, formatReport } from "./report.ts";
import { review } from "./review.ts";
import { recordPatrol } from "./streak.ts";

const DEFAULT_BASE = "main";
const DEFAULT_MODEL = "qwen3.5:9b";
function flag(args: string[], name: string): string | undefined {
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

/** 보고 언어: --lang > 설정 > 시스템 언어 */
function languageFor(args: string[], config?: MangboConfig): Language {
  const requested = flag(args, "lang");
  if (requested === "ko" || requested === "en") return requested;
  return config?.language ?? systemLanguage();
}

/** 저장소 밖에서도 쓸 수 있게: 설정을 못 읽으면 없는 것으로 본다 */
function configHere(): MangboConfig | undefined {
  try {
    return readConfig(repositoryRoot(process.cwd()));
  } catch {
    return undefined;
  }
}

/** 설정대로 규칙을 고른다. 플러그인을 불러오지 못하면 경고하고 기본 규칙으로 순찰한다 */
async function rulesFor(repoRoot: string, config: MangboConfig, language: Language): Promise<Rule[] | undefined> {
  try {
    return activeRules(await loadPluginRules(repoRoot, config.plugins), config.disabledRules);
  } catch (error) {
    if (!(error instanceof PluginError)) throw error;
    console.log(messages(language).pluginFallback(error.message));
    return undefined;
  }
}

/** 판정 캐시: `--no-cache`나 MANGBO_NO_CACHE=1이면 끈다 */
function verdictCache(args: string[]): VerdictCache | undefined {
  if (args.includes("--no-cache") || process.env.MANGBO_NO_CACHE === "1") return undefined;
  return diskCache();
}

/**
 * 모델 없이 순찰할지. `--no-model`이면 바로, 아니면 Ollama와 모델이 준비됐는지 보고 정한다.
 * 모델이 없어도 구조로 확정하는 점검과 흐름 점검은 돈다: 순찰 전체를 건너뛰지 않는다.
 */
async function patrolsOffline(args: string[], model: string, text: Messages, reviewModel?: string): Promise<boolean> {
  if (args.includes("--no-model")) return true;
  try {
    const sizes = await installedModelSizes();
    const sizeOf = (name: string) => sizes.get(name) ?? sizes.get(`${name}:latest`);
    for (const name of new Set([model, reviewModel ?? model])) {
      const bytes = sizeOf(name) ?? 0;
      if (tooBigForMemory(bytes, totalmem())) console.log(`⚠️  ${text.modelTooBig(name, bytes / 1024 ** 3, totalmem() / 1024 ** 3)}`);
    }
    if (sizeOf(model) !== undefined) return false;
    console.log(text.offlineModelMissing(model));
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    console.log(`📡 ${text.modelUnreachable(error.baseUrl)}. ${text.offlineFallback}`);
  }
  return true;
}

/** 전반 리뷰를 할지: --review·--no-review가 설정보다 우선한다 */
function generalReviewFor(args: string[], enabled: boolean, settings: ReviewSettings, text: Messages) {
  if (args.includes("--no-review")) return undefined;
  if (!enabled && !args.includes("--review")) return undefined;
  const interactive = process.stderr.isTTY;
  return {
    comments: settings.comments || args.includes("--comments"),
    maxComments: settings.maxComments,
    model: settings.model,
    onProgress: interactive ? (done: number, total: number) => process.stderr.write(`\r${text.reviewProgress(done, total)}${done === total ? "\n" : ""}`) : undefined,
  };
}

async function runReview(args: string[]): Promise<number> {
  const repoRoot = repositoryRoot(process.cwd());
  const config = readConfig(repoRoot);
  const language = languageFor(args, config);
  const text = messages(language);
  const model = flag(args, "model") ?? config.model ?? DEFAULT_MODEL;
  const fromHook = args.includes("--hook");
  // --json: 표준 출력에는 JSON 하나만. 진행 안내·경고는 표준 에러로 보낸다
  const json = args.includes("--json");
  const print = console.log;
  if (json) console.log = console.error;
  try {
    const requested = flag(args, "base") ?? config.base ?? DEFAULT_BASE;
    const base = resolveBase(requested, repoRoot);
    if (!base) {
      console.log(`⚠️  ${text.baseMissing(requested)}`);
      if (json) print(JSON.stringify({ schema: JSON_SCHEMA, error: text.baseMissing(requested) }, null, 2));
      return fromHook ? 0 : 2;
    }
    const rules = await rulesFor(repoRoot, config, language);
    const offline = await patrolsOffline(args, model, text, config.review.model);
    const summary = await review({ cwd: repoRoot, base, model, rules, flows: config.flows, ignore: config.ignore, language, cache: verdictCache(args), offline, untracked: args.includes("--untracked"), generalReview: generalReviewFor(args, config.review.local && !fromHook, config.review, text) });
    const blocked = blocksPush(summary);
    // 무경보 연속 기록은 실제 push 전 순찰만 센다
    const streak = fromHook ? recordPatrol(repoRoot, !blocked) : undefined;
    if (json) print(JSON.stringify(jsonReport(summary), null, 2));
    else console.log(formatReport(summary, { persona: config.persona, streak, language }));
    return blocked ? 1 : 0;
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    // 보초가 자리를 비웠다고 push까지 막지는 않는다
    console.log(`📡 ${text.modelUnreachable(error.baseUrl)}. ${text.patrolSkipped}`);
    if (json) print(JSON.stringify({ schema: JSON_SCHEMA, error: text.modelUnreachable(error.baseUrl) }, null, 2));
    return fromHook ? 0 : 2;
  } finally {
    console.log = print;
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

async function checkModel(model: string, text: Messages): Promise<boolean> {
  try {
    const models = await installedModels();
    if (models.includes(model)) {
      console.log(text.modelReady(model));
      return true;
    }
    console.log(text.modelMissing(model));
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    console.log(`⚠️  ${text.modelUnreachable(error.baseUrl)}. ${text.ollamaInstall}`);
  }
  return false;
}

async function runInit(args: string[]): Promise<number> {
  const repoRoot = repositoryRoot(process.cwd());
  const language = languageFor(args, readConfig(repoRoot));
  const text = messages(language);
  if (args.includes("--github")) return initGitHub(repoRoot, args, language);
  if (args.includes("--agent")) {
    // 에이전트용 스킬과 Claude Code Stop 훅만 쓴다: push 전 훅·모델은 건드리지 않는다
    const skill = installSkill(repoRoot);
    console.log(skill.action === "skip" ? text.agentFileSkipped(SKILL_PATH, skill.reason) : text.skillWritten(SKILL_PATH, skill.updated));
    const hook = installStopHook(repoRoot);
    console.log(hook.action === "skip" ? text.agentFileSkipped(SETTINGS_PATH, hook.reason) : text.stopHookWritten(SETTINGS_PATH, hook.updated));
    console.log(text.agentNextSteps);
    return 0;
  }
  if (args.includes("--uninstall")) {
    console.log(uninstallHook(repoRoot) ? text.hookRemoved : text.noHook);
    return 0;
  }

  const model = flag(args, "model") ?? DEFAULT_MODEL;
  const ready = await checkModel(model, text);
  const base = defaultBase(repoRoot);
  const command = hookReviewCommand(base, model);
  const plan = installHook(repoRoot, command);

  if (plan.action === "write") {
    console.log(text.hookInstalled(plan.path));
    console.log(text.hookScope(base));
  } else {
    console.log(plan.reason === "hooks-path" ? text.hookSkippedHooksPath(plan.hooksPath) : text.hookSkippedExisting);
    console.log(text.hookManual(command));
  }
  if (!ready) console.log(text.modelNotReady);
  return 0;
}

/** mangbo init --github: PR마다 망보를 돌리는 워크플로를 쓰고, 러너 준비를 안내한다. 훅은 설치하지 않는다 */
async function initGitHub(repoRoot: string, args: string[], language: Language): Promise<number> {
  const text = messages(language);
  const hosted = args.includes("--hosted");
  // GitHub 기본 러너는 모델 없이 돈다: 이 머신의 모델은 확인할 필요가 없다
  const ready = hosted || (await checkModel(flag(args, "model") ?? DEFAULT_MODEL, text));
  const plan = installWorkflow(repoRoot, language, hosted);
  if (plan.action === "skip") {
    console.log(text.workflowSkipped(WORKFLOW_PATH));
    return 0;
  }
  console.log(text.workflowWritten(WORKFLOW_PATH, plan.updated));
  console.log(hosted ? text.hostedNextSteps : text.workflowNextSteps(RUNNER_LABEL));
  if (!ready) console.log(text.modelNotReady);
  return 0;
}

/**
 * GitHub PR 순찰: PR 브랜치를 임시 폴더에 꺼내 머지 대상 브랜치와 비교한다.
 * 기본은 마크다운 보고를 출력만 한다. --post면 PR 코멘트로 게시하고(이미 있으면 갱신), 크리티컬 경보는 바뀐 줄에 줄 코멘트로도 단다.
 * 크리티컬 경보가 있으면 1로 끝난다.
 */
async function runPullRequest(args: string[]): Promise<number> {
  const number = Number(args.find((arg) => !arg.startsWith("--")));
  const repoRoot = repositoryRoot(process.cwd());
  const config = readConfig(repoRoot);
  const language = languageFor(args, config);
  const text = messages(language);
  if (!Number.isInteger(number) || number <= 0) {
    console.log(text.usage(DEFAULT_BASE, DEFAULT_MODEL));
    return 2;
  }
  const model = flag(args, "model") ?? config.model ?? DEFAULT_MODEL;
  const pr = pullRequestInfo(number, repoRoot);
  const checkout = checkoutPullRequest(pr, repoRoot);
  try {
    const prConfig = readConfig(checkout.dir);
    const rules = await rulesFor(checkout.dir, prConfig, language);
    const offline = await patrolsOffline(args, model, text, config.review.model);
    const summary = await review({ cwd: checkout.dir, base: checkout.base, model, rules, flows: prConfig.flows, ignore: prConfig.ignore, language, cache: verdictCache(args), offline, generalReview: generalReviewFor(args, config.review.pr, config.review, text) });
    const lineText = sourceLines(checkout.dir);
    const previous = args.includes("--post") ? previousReport(pr, repoRoot) : undefined;
    const previousState = previous ? readState(previous.body) : undefined;
    const keys = blockingKeys(summary, lineText);
    // 모델 없이 순찰했거나 판정하지 못한 지점이 있으면 경보가 빠졌을 수 있다: 고쳐진 것으로 세지 않고 지난 상태를 그대로 넘긴다
    const complete = !offline && !summary.unjudged;
    const state = complete ? { head: pr.headCommit, keys } : previousState;
    const change = complete && state ? comparePatrols(previousState, state) : undefined;
    const body = formatMarkdown(summary, blobLink(pr.repositoryUrl, pr.headCommit), { language, persona: config.persona, change, state });
    // 크리티컬 경보가 있으면 1: CI에서 PR 체크가 실패한다 (push 전 훅과 같은 기준)
    const exitCode = blocksPush(summary) ? 1 : 0;
    if (!args.includes("--post")) {
      console.log(body);
      return exitCode;
    }
    let result: "created" | "updated";
    try {
      result = postReport(pr, body, repoRoot, previous);
    } catch (error) {
      // 포크 PR의 읽기 전용 토큰 등: 보고는 로그에 남기고, 체크 결과는 경보대로 둔다
      console.log(body);
      console.error(text.postFailed(error instanceof Error ? error.message.split("\n")[0] : String(error)));
      return exitCode;
    }
    console.log(text.posted(number, result === "created"));
    // 줄 코멘트는 덤이다: 권한이 없는 토큰(포크 PR 등)이라 실패해도 보고 코멘트는 이미 남았다
    try {
      const inline = postInlineComments(pr, inlineComments(summary, changedLinesSince(checkout.base, checkout.dir), language, lineText), language, repoRoot);
      if (inline > 0) console.log(text.inlinePosted(inline));
    } catch (error) {
      console.error(text.inlineFailed(failureReason(error)));
    }
    if (complete) {
      try {
        const followUp = resolveFixedThreads(pr, keys, language, repoRoot);
        if (followUp.replied > 0) console.log(text.threadsResolved(followUp.replied, followUp.resolved));
        if (followUp.resolveFailure) console.error(text.threadsNotClosed(followUp.resolveFailure));
      } catch (error) {
        console.error(text.followUpFailed(failureReason(error)));
      }
    }
    return exitCode;
  } catch (error) {
    if (!(error instanceof ModelUnavailableError)) throw error;
    console.log(`📡 ${text.modelUnreachable(error.baseUrl)}. ${text.patrolFailed}`);
    return 2;
  } finally {
    checkout.remove();
    await unloadModel(model).catch(() => {});
  }
}

/**
 * Claude Code Stop 훅: 에이전트가 끝내려 할 때 바뀐 코드(새 파일 포함)를 순찰하고,
 * 막는 경보가 있으면 종료 코드 2와 표준 에러로 돌려줘 에이전트가 이어서 고치게 한다.
 * 망보가 돌지 못하면(모델 서버 없음, 기준 없음 등) 에이전트를 붙잡지 않는다.
 */
async function runStopHook(args: string[]): Promise<number> {
  const input = parseStopHookInput(readFileSync(0, "utf8"));
  // 한 번 돌려보낸 뒤에는 다시 붙잡지 않는다: 경보가 틀렸을 때 에이전트가 갇히지 않게
  if (input.stop_hook_active) return 0;
  const print = console.log;
  console.log = () => {};
  try {
    const repoRoot = repositoryRoot(input.cwd ?? process.cwd());
    const config = readConfig(repoRoot);
    const language = languageFor(args, config);
    const base = resolveBase(flag(args, "base") ?? config.base ?? DEFAULT_BASE, repoRoot);
    if (!base) return 0;
    const model = flag(args, "model") ?? config.model ?? DEFAULT_MODEL;
    const rules = await rulesFor(repoRoot, config, language);
    const offline = await patrolsOffline(args, model, messages(language), config.review.model);
    const summary = await review({ cwd: repoRoot, base, model, rules, flows: config.flows, ignore: config.ignore, language, cache: verdictCache(args), offline, untracked: true });
    await unloadModel(model).catch(() => {});
    const feedback = stopHookFeedback(summary, language);
    if (!feedback) return 0;
    process.stderr.write(`${feedback}\n`);
    return 2;
  } catch {
    return 0;
  } finally {
    console.log = print;
  }
}

async function main(): Promise<number> {
  const relaunched = relaunchWithLargerHeap();
  if (relaunched !== undefined) return relaunched;
  const [command, ...args] = process.argv.slice(2);
  // 모델 서버: --server → 설정의 server → MANGBO_SERVER → OLLAMA_HOST → 이 머신의 Ollama
  setModelServer(flag(args, "server") ?? configHere()?.server);
  if (command === "review") return runReview(args);
  if (command === "--version" || command === "-v") {
    console.log(VERSION ?? "source");
    return 0;
  }
  if (command === "init") return runInit(args);
  if (command === "pr") return runPullRequest(args);
  if (command === "stop-hook") return runStopHook(args);
  console.log(messages(languageFor(args, configHere())).usage(DEFAULT_BASE, DEFAULT_MODEL));
  return command === undefined || command === "--help" ? 0 : 2;
}

process.exitCode = await main();
