#!/usr/bin/env node
/**
 * 망보 CLI
 *   mangbo review [--base=main] [--model=qwen3.5:9b] [--keep-model]
 * 크리티컬 경보가 있으면 종료 코드 1 (push 전 훅에서 막을 수 있다). 경미한 경보는 보여 주기만 한다.
 */
import { unloadModel } from "../../runtime/src/ollama.ts";
import { repositoryRoot } from "./diff.ts";
import { criticalAlarms, formatReport } from "./report.ts";
import { review } from "./review.ts";

const DEFAULT_BASE = "main";
const DEFAULT_MODEL = "qwen3.5:9b";
const USAGE = "사용: mangbo review [--base=main] [--model=qwen3.5:9b] [--keep-model]";

function flag(args: string[], name: string): string | undefined {
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

async function runReview(args: string[]): Promise<number> {
  const model = flag(args, "model") ?? DEFAULT_MODEL;
  try {
    const summary = await review({
      cwd: repositoryRoot(process.cwd()),
      base: flag(args, "base") ?? DEFAULT_BASE,
      model,
    });
    console.log(formatReport(summary));
    return criticalAlarms(summary).length > 0 ? 1 : 0;
  } finally {
    // 16GB 맥에서 다른 작업과 같이 쓰도록, 리뷰가 끝나면 모델을 바로 내린다.
    if (!args.includes("--keep-model")) await unloadModel(model).catch(() => {});
  }
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "review") return runReview(args);
  console.log(USAGE);
  return command === undefined || command === "--help" ? 0 : 2;
}

process.exitCode = await main();
