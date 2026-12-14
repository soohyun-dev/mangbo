#!/usr/bin/env node
/**
 * 망보 CLI
 *   mangbo init [--model=qwen3.5:9b] [--uninstall]   Ollama·모델 확인, push 전 훅 설치
 *   mangbo review [--base=main] [--model=qwen3.5:9b] [--keep-model]
 * 크리티컬 경보가 있으면 종료 코드 1 (push 전 훅에서 막는다). 경미한 경보는 보여 주기만 한다.
 */
import { fileURLToPath } from "node:url";
import { installedModels, ModelUnavailableError, unloadModel } from "../../runtime/src/ollama.ts";
import { repositoryRoot } from "./diff.ts";
import { defaultBase, installHook, uninstallHook } from "./hook.ts";
import { criticalAlarms, formatReport } from "./report.ts";
import { review } from "./review.ts";

const DEFAULT_BASE = "main";
const DEFAULT_MODEL = "qwen3.5:9b";
const USAGE = `사용:
  mangbo init [--model=${DEFAULT_MODEL}] [--uninstall]
  mangbo review [--base=${DEFAULT_BASE}] [--model=${DEFAULT_MODEL}] [--keep-model]`;

function flag(args: string[], name: string): string | undefined {
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

async function runReview(args: string[]): Promise<number> {
  const model = flag(args, "model") ?? DEFAULT_MODEL;
  const fromHook = args.includes("--hook");
  try {
    const summary = await review({
      cwd: repositoryRoot(process.cwd()),
      base: flag(args, "base") ?? DEFAULT_BASE,
      model,
    });
    console.log(formatReport(summary));
    return criticalAlarms(summary).length > 0 ? 1 : 0;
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

/** 훅이 부를 순찰 명령: 지금 실행 중인 망보를 그대로 가리킨다 (npm 배포 전) */
function hookReviewCommand(base: string, model: string): string {
  const entry = fileURLToPath(import.meta.url);
  const modelFlag = model === DEFAULT_MODEL ? "" : ` --model=${model}`;
  return `"${process.execPath}" "${entry}" review --hook --base=${base}${modelFlag}`;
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

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "review") return runReview(args);
  if (command === "init") return runInit(args);
  console.log(USAGE);
  return command === undefined || command === "--help" ? 0 : 2;
}

process.exitCode = await main();
