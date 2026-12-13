/**
 * M0 판정 벤치: 작은 로컬 모델이 "좁은 질문 + 만장일치 투표"로 믿을 만한 판정을 하는지 측정한다.
 * 사용: node packages/eval/m0/run.ts [모델...] [--votes=3]
 */
import { judge } from "../../core/src/judge.ts";
import { CASES, RULES, type EvalCase, type Rule } from "./cases.ts";

const DEFAULT_MODELS = ["qwen3.5:9b", "qwen2.5-coder:14b", "qwen3:14b"];
const DEFAULT_VOTES = 3;
const TEMPERATURE = 0.6;

interface CaseOutcome {
  evalCase: EvalCase;
  confirmed: boolean;
  votesCast: number;
  elapsedMs: number;
  invalidOutput?: string;
}

function parseArgs(argv: string[]): { models: string[]; votes: number } {
  const votesArg = argv.find((arg) => arg.startsWith("--votes="));
  const models = argv.filter((arg) => !arg.startsWith("--"));
  return {
    models: models.length > 0 ? models : DEFAULT_MODELS,
    votes: votesArg ? Number(votesArg.split("=")[1]) : DEFAULT_VOTES,
  };
}

function findRule(ruleId: string): Rule {
  const rule = RULES.find((candidate) => candidate.id === ruleId);
  if (!rule) throw new Error(`알 수 없는 룰: ${ruleId}`);
  return rule;
}

async function runCase(evalCase: EvalCase, model: string, votes: number): Promise<CaseOutcome> {
  const rule = findRule(evalCase.ruleId);
  const lineCount = evalCase.code.split("\n").length;
  const result = await judge(
    {
      ruleId: rule.id,
      alarm: rule.alarm,
      location: { file: `${evalCase.id}.tsx`, startLine: 1, endLine: lineCount },
      question: rule.question,
    },
    evalCase.code,
    { model, votes, temperature: TEMPERATURE },
  );
  return { evalCase, ...result };
}

function label(outcome: CaseOutcome): "TP" | "FP" | "FN" | "TN" {
  const { buggy } = outcome.evalCase;
  if (outcome.confirmed) return buggy ? "TP" : "FP";
  return buggy ? "FN" : "TN";
}

function summarize(model: string, outcomes: CaseOutcome[]): string {
  const count = (kind: string) => outcomes.filter((outcome) => label(outcome) === kind).length;
  const tp = count("TP");
  const fp = count("FP");
  const fn = count("FN");
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const totalSeconds = outcomes.reduce((sum, outcome) => sum + outcome.elapsedMs, 0) / 1000;
  const misses = outcomes
    .filter((outcome) => ["FP", "FN"].includes(label(outcome)))
    .map((outcome) => `${label(outcome)} ${outcome.evalCase.id}(${outcome.evalCase.note})`);

  return [
    `## ${model}`,
    `오탐(FP) ${fp} · 놓침(FN) ${fn} · 정밀도 ${(precision * 100).toFixed(0)}% · 재현율 ${(recall * 100).toFixed(0)}%`,
    `무효 출력 ${outcomes.filter((outcome) => outcome.invalidOutput).length}건`,
    `총 ${totalSeconds.toFixed(0)}초 (케이스당 평균 ${(totalSeconds / outcomes.length).toFixed(1)}초)`,
    misses.length > 0 ? `틀린 케이스: ${misses.join(", ")}` : "틀린 케이스 없음",
  ].join("\n");
}

async function main(): Promise<void> {
  const { models, votes } = parseArgs(process.argv.slice(2));
  const reports: string[] = [];

  // 메모리 부담 때문에 모델은 하나씩, 케이스도 순차로 돌린다.
  for (const model of models) {
    const outcomes: CaseOutcome[] = [];
    for (const evalCase of CASES) {
      const outcome = await runCase(evalCase, model, votes);
      const invalid = outcome.invalidOutput ? ` · 무효 출력: ${outcome.invalidOutput}` : "";
      console.log(`[${model}] ${evalCase.id} ${label(outcome)} (표 ${outcome.votesCast})${invalid}`);
      outcomes.push(outcome);
    }
    reports.push(summarize(model, outcomes));
  }

  console.log(`\n# M0 판정 벤치 (투표 ${votes}회 만장일치)\n`);
  console.log(reports.join("\n\n"));
}

await main();
