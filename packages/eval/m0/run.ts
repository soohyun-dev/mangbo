/**
 * 판정 벤치: 작은 로컬 모델이 "좁은 질문 + 만장일치 투표"로 믿을 만한 판정을 하는지 측정한다.
 * 사용: node packages/eval/m0/run.ts [모델...] [--votes=3] [--challenges=0] [--runs=1]
 *        [--no-detectors] [--set=m0|holdout|real] [--mode=site|whole]
 * - site(기본): 결정론으로 의심 지점을 고르고 지점별 좁은 질문으로 판정한다 (실제 파이프라인).
 * - whole: 스니펫 전체에 룰 질문을 던진다 (M0 방식, 비교 기준).
 * 샘플링 결과가 실행마다 흔들리므로, 비교할 때는 --runs를 3 이상으로 둔다.
 */
import { assessSource, type SiteAssessment } from "../../core/src/assess.ts";
import { judge, type JudgeOptions } from "../../core/src/judge.ts";
import { parseSource } from "../../detectors/src/index.ts";
import { HOLDOUT_CASES } from "../holdout/cases.ts";
import { REAL_CASES } from "../real/cases.ts";
import { CASES, RULES, type EvalCase, type Rule } from "./cases.ts";

/**
 * m0: 탐지기 설계에 쓴 케이스, holdout: 탐지기를 만든 뒤 작성한 검증 케이스,
 * real: 지점 규칙을 만든 뒤 고른 실제 오픈소스 버그 수정 커밋
 */
const CASE_SETS: Record<string, EvalCase[]> = { m0: CASES, holdout: HOLDOUT_CASES, real: REAL_CASES };

const DEFAULT_MODELS = ["qwen3.5:9b", "qwen2.5-coder:14b", "qwen3:14b"];
const DEFAULT_VOTES = 3;
/** 9B 측정에서 반박 단계가 재현율을 89% → 44%로 떨어뜨려 기본은 끈다. 더 큰 모델에서 다시 측정한다. */
const DEFAULT_CHALLENGES = 0;
const DEFAULT_RUNS = 1;
const TEMPERATURE = 0.6;

interface CaseOutcome {
  evalCase: EvalCase;
  confirmed: boolean;
  votesCast: number;
  elapsedMs: number;
  invalidOutput?: string;
  refutation?: string;
  /** no-site: 의심 지점이 없어 묻지 않음 */
  decidedBy: "detector" | "model" | "no-site";
}

interface BenchArgs {
  models: string[];
  votes: number;
  challenges: number;
  runs: number;
  /** 결정론 탐지기를 먼저 적용할지. 끄면 LLM 판정만으로 측정한다. */
  detectors: boolean;
  caseSet: string;
  mode: "site" | "whole";
}

function stringFlag(argv: string[], name: string, fallback: string): string {
  const flag = argv.find((arg) => arg.startsWith(`--${name}=`));
  return flag ? flag.slice(name.length + 3) : fallback;
}

function numberFlag(argv: string[], name: string, fallback: number): number {
  const flag = argv.find((arg) => arg.startsWith(`--${name}=`));
  return flag ? Number(flag.split("=")[1]) : fallback;
}

function parseArgs(argv: string[]): BenchArgs {
  const models = argv.filter((arg) => !arg.startsWith("--"));
  return {
    models: models.length > 0 ? models : DEFAULT_MODELS,
    votes: numberFlag(argv, "votes", DEFAULT_VOTES),
    challenges: numberFlag(argv, "challenges", DEFAULT_CHALLENGES),
    runs: numberFlag(argv, "runs", DEFAULT_RUNS),
    detectors: !argv.includes("--no-detectors"),
    caseSet: stringFlag(argv, "set", "m0"),
    mode: stringFlag(argv, "mode", "site") === "whole" ? "whole" : "site",
  };
}

function findRule(ruleId: string): Rule {
  const rule = RULES.find((candidate) => candidate.id === ruleId);
  if (!rule) throw new Error(`알 수 없는 룰: ${ruleId}`);
  return rule;
}

/** M0 방식: 스니펫 전체에 룰 질문을 던진다. */
async function judgeWholeSnippet(evalCase: EvalCase, options: JudgeOptions): Promise<CaseOutcome> {
  const rule = findRule(evalCase.ruleId);
  const lineCount = evalCase.code.split("\n").length;
  const candidate = {
    ruleId: rule.id,
    alarm: rule.alarm,
    location: { file: `${evalCase.id}.tsx`, startLine: 1, endLine: lineCount },
    question: rule.question,
  };
  return { evalCase, ...(await judge(candidate, evalCase.code, options)), decidedBy: "model" };
}

/** 지점 판정 결과를 케이스 하나로 합친다: 지점 하나라도 경보면 경보다. */
function combineSites(evalCase: EvalCase, assessments: SiteAssessment[]): CaseOutcome {
  const allByDetector = assessments.every((assessment) => assessment.decidedBy === "detector");
  return {
    evalCase,
    confirmed: assessments.some((assessment) => assessment.confirmed),
    votesCast: assessments.reduce((sum, assessment) => sum + assessment.votesCast, 0),
    elapsedMs: assessments.reduce((sum, assessment) => sum + assessment.elapsedMs, 0),
    invalidOutput: assessments.find((assessment) => assessment.invalidOutput)?.invalidOutput,
    refutation: assessments.find((assessment) => assessment.refutation)?.refutation,
    decidedBy: assessments.length === 0 ? "no-site" : allByDetector ? "detector" : "model",
  };
}

async function runCase(evalCase: EvalCase, model: string, args: BenchArgs): Promise<CaseOutcome> {
  const options = { model, votes: args.votes, challenges: args.challenges, temperature: TEMPERATURE };
  if (args.mode === "whole") return judgeWholeSnippet(evalCase, options);

  const sourceFile = parseSource(evalCase.code, `${evalCase.id}.tsx`);
  const assessments = await assessSource(sourceFile, {
    ...options,
    useDetectors: args.detectors,
    ruleIds: [evalCase.ruleId],
  });
  return combineSites(evalCase, assessments);
}

function label(outcome: CaseOutcome): "TP" | "FP" | "FN" | "TN" {
  const { buggy } = outcome.evalCase;
  if (outcome.confirmed) return buggy ? "TP" : "FP";
  return buggy ? "FN" : "TN";
}

/** 여러 회차의 결과를 합산한다. 오탐·놓침은 회차당 평균으로, 틀린 케이스는 틀린 횟수와 함께 보여준다. */
function summarize(model: string, outcomes: CaseOutcome[], runs: number): string {
  const count = (kind: string) => outcomes.filter((outcome) => label(outcome) === kind).length;
  const tp = count("TP");
  const fp = count("FP");
  const fn = count("FN");
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const totalSeconds = outcomes.reduce((sum, outcome) => sum + outcome.elapsedMs, 0) / 1000;
  const invalidCount = outcomes.filter((outcome) => outcome.invalidOutput).length;
  const refuted = outcomes.filter((outcome) => outcome.refutation);
  const savedFalseAlarms = refuted.filter((outcome) => !outcome.evalCase.buggy).length;
  const lostTrueAlarms = refuted.length - savedFalseAlarms;
  const byDetector = outcomes.filter((outcome) => outcome.decidedBy === "detector").length;
  const noSite = outcomes.filter((outcome) => outcome.decidedBy === "no-site").length;

  const missCounts = new Map<string, number>();
  for (const outcome of outcomes) {
    const kind = label(outcome);
    if (kind !== "FP" && kind !== "FN") continue;
    const key = `${kind} ${outcome.evalCase.id}(${outcome.evalCase.note})`;
    missCounts.set(key, (missCounts.get(key) ?? 0) + 1);
  }
  const misses = [...missCounts].map(([key, times]) => `${key} ${times}/${runs}회`);

  return [
    `## ${model} (${runs}회 실행)`,
    `회차당 평균: 오탐(FP) ${(fp / runs).toFixed(1)} · 놓침(FN) ${(fn / runs).toFixed(1)}`,
    `정밀도 ${(precision * 100).toFixed(0)}% · 재현율 ${(recall * 100).toFixed(0)}% · 무효 출력 ${invalidCount}건`,
    `반박 단계: 오탐 ${savedFalseAlarms}건 막음 · 진짜 버그 ${lostTrueAlarms}건 잘못 기각`,
    `LLM 호출 없이 결정: 탐지기 ${byDetector / runs}건/회 · 지점 없음 ${noSite / runs}건/회`,
    `케이스당 평균 ${(totalSeconds / outcomes.length).toFixed(1)}초`,
    misses.length > 0 ? `틀린 케이스: ${misses.join(", ")}` : "틀린 케이스 없음",
  ].join("\n");
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const { models, votes, challenges, runs, detectors, caseSet, mode } = args;
  const cases = CASE_SETS[caseSet];
  if (!cases) throw new Error(`알 수 없는 케이스 묶음: ${caseSet} (${Object.keys(CASE_SETS).join(" | ")})`);
  const reports: string[] = [];

  // 메모리 부담 때문에 모델은 하나씩, 케이스도 순차로 돌린다.
  for (const model of models) {
    const outcomes: CaseOutcome[] = [];
    for (let run = 1; run <= runs; run++) {
      for (const evalCase of cases) {
        const outcome = await runCase(evalCase, model, args);
        const invalid = outcome.invalidOutput ? ` · 무효 출력: ${outcome.invalidOutput}` : "";
        const refuted = outcome.refutation ? ` · 반박: ${outcome.refutation}` : "";
        console.log(
          `[${model} #${run}] ${evalCase.id} ${label(outcome)} (표 ${outcome.votesCast})${invalid}${refuted}`,
        );
        outcomes.push(outcome);
      }
    }
    reports.push(summarize(model, outcomes, runs));
  }

  const detectorLabel = detectors ? "탐지기 켬" : "탐지기 끔";
  console.log(
    `\n# 판정 벤치 [${caseSet} · ${mode}] (${detectorLabel} · 투표 ${votes}회 만장일치 + 반박 ${challenges}회)\n`,
  );
  console.log(reports.join("\n\n"));
}

await main();
