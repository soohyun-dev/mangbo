/**
 * 의심 지점: 룰 질문을 던질 정확한 위치와, 그 위치에 맞춘 좁은 질문.
 * 지점이 없으면 그 룰은 묻지 않는다. 엉뚱한 곳에 질문을 던져 생기는 오탐을 막는다.
 */
export interface Site {
  ruleId: string;
  startLine: number;
  endLine: number;
  question: string;
}
