import type { AlarmKind } from "../../detectors/src/rule.ts";

export type { AlarmKind } from "../../detectors/src/rule.ts";

export type Verdict = "confirmed" | "rejected";

export interface CodeLocation {
  file: string;
  startLine: number;
  endLine: number;
}

/** 후보 단계: 결정론 룰 또는 LLM 스윕이 만든 의심 지점 */
export interface Candidate {
  ruleId: string;
  alarm: AlarmKind;
  location: CodeLocation;
  question: string;
}

/** 판정·근거 대조를 모두 통과해 게시되는 경보 */
export interface Alarm {
  ruleId: string;
  alarm: AlarmKind;
  location: CodeLocation;
  claim: string;
  failureScenario: string;
  evidenceLines: number[];
  votes: { confirmed: number; total: number };
}
