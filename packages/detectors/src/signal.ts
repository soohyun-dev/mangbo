/**
 * 결정론 탐지기가 내는 신호.
 * - alarm: 코드 구조만으로 버그가 확실하다. LLM 판정 없이 경보한다.
 * - safe: 코드 구조만으로 안전이 확실하다. LLM 판정 없이 기각한다.
 * 신호가 없으면 LLM 판정으로 넘어간다.
 */
export type SignalKind = "alarm" | "safe";

export interface Signal {
  detectorId: string;
  /** 이 신호가 답하는 룰 (판정 질문과 같은 단위) */
  ruleId: string;
  kind: SignalKind;
  line: number;
  message: Message;
}

/** 출력 언어 */
export type Language = "en" | "ko";

/** 두 언어로 쓴 문장. 플러그인은 문자열 하나만 줘도 된다 */
export interface Localized {
  en: string;
  ko: string;
}

export type Message = string | Localized;

export function inLanguage(message: Message, language: Language): string {
  return typeof message === "string" ? message : message[language];
}
