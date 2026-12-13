import { detect, type Signal } from "../../detectors/src/index.ts";
import type { Candidate } from "./finding.ts";
import { judge, type JudgeOptions, type JudgeResult } from "./judge.ts";

export interface Assessment extends JudgeResult {
  decidedBy: "detector" | "model";
  signal?: Signal;
}

/** 같은 룰에 대한 신호 중 경보를 우선한다: 버그가 확실한 구조가 하나라도 있으면 경보다. */
function decisiveSignal(signals: Signal[], ruleId: string): Signal | undefined {
  const forRule = signals.filter((signal) => signal.ruleId === ruleId);
  return forRule.find((signal) => signal.kind === "alarm") ?? forRule.find((signal) => signal.kind === "safe");
}

/**
 * 결정론 탐지기가 확실하게 답할 수 있으면 그 답을 쓰고, 아니면 LLM 판정으로 넘긴다.
 * 탐지기는 작은 모델이 약한 "겉보기엔 처리된 것 같은" 함정을 맡는다.
 */
export async function assess(
  candidate: Candidate,
  code: string,
  options: JudgeOptions,
): Promise<Assessment> {
  const signal = decisiveSignal(detect(code, candidate.location.file), candidate.ruleId);
  if (signal) {
    const confirmed = signal.kind === "alarm";
    return {
      confirmed,
      votesCast: 0,
      failureScenario: confirmed ? signal.message : "",
      elapsedMs: 0,
      decidedBy: "detector",
      signal,
    };
  }

  return { ...(await judge(candidate, code, options)), decidedBy: "model" };
}
