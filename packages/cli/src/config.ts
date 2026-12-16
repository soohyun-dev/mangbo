import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Flow } from "../../detectors/src/burrow/flows.ts";
import type { Language } from "../../detectors/src/index.ts";

/** 레포의 .mangbo/config.json. 모든 값은 선택이고, 명령줄 옵션이 우선한다. */
export interface MangboConfig {
  /** 망보 말투(아이콘·보초 일지). 끄면 담백한 목록만 출력한다. 기본 true */
  persona: boolean;
  /** 기본 모델 */
  model?: string;
  /** 모델 서버 주소. `/v1`로 끝나면 OpenAI 호환 서버(LM Studio, llama.cpp, vLLM), 아니면 Ollama */
  server?: string;
  /** 비교 기준 브랜치 */
  base?: string;
  /** 불러올 규칙 플러그인: 저장소 기준 경로("./mangbo/rules.js") 또는 설치된 패키지 이름 */
  plugins: string[];
  /** 끌 기본 규칙 id */
  disabledRules: string[];
  /** 순찰하지 않을 경로 패턴 (생성 코드·vendor 등). 그 파일의 경보와 흐름 점검 경보를 모두 뺀다 */
  ignore: string[];
  /** 흐름 점검이 지킬 흐름: 함수 이름의 사슬 */
  flows: Flow[];
  /** 보고 언어. 없으면 시스템 언어(한국어면 ko, 아니면 en) */
  language?: Language;
  /** 전반 리뷰(요약·리뷰 의견) */
  review: ReviewSettings;
}

export interface ReviewSettings {
  /** `mangbo pr`에서 할지. 기본 true */
  pr: boolean;
  /** `mangbo review`에서 할지. 느려서 기본 false. push 전 훅에서는 하지 않는다 (훅은 막을지만 정한다) */
  local: boolean;
  /**
   * 바뀐 줄에 리뷰 의견까지 달지. 기본 false (실험): qwen3.5:9b로는 실행마다 흔들려서,
   * 기본은 요약과 파일별 설명만 한다. 더 큰 모델을 쓸 때 켜 볼 만하다
   */
  comments: boolean;
  /** PR당 리뷰 의견 상한. 기본 10 */
  maxComments: number;
  /** 리뷰에만 다른(보통 더 큰) 모델을 쓸 때 */
  model?: string;
}

const DEFAULT_REVIEW: ReviewSettings = { pr: true, local: false, comments: false, maxComments: 10 };

function reviewSettings(value: unknown): ReviewSettings {
  if (typeof value !== "object" || value === null) return DEFAULT_REVIEW;
  const raw = value as Record<string, unknown>;
  return {
    pr: typeof raw.pr === "boolean" ? raw.pr : DEFAULT_REVIEW.pr,
    local: typeof raw.local === "boolean" ? raw.local : DEFAULT_REVIEW.local,
    comments: typeof raw.comments === "boolean" ? raw.comments : DEFAULT_REVIEW.comments,
    maxComments: typeof raw.maxComments === "number" && raw.maxComments >= 0 ? Math.floor(raw.maxComments) : DEFAULT_REVIEW.maxComments,
    model: typeof raw.model === "string" ? raw.model : undefined,
  };
}

const DEFAULT_CONFIG: MangboConfig = { persona: true, plugins: [], disabledRules: [], ignore: [], flows: [], review: DEFAULT_REVIEW };

function flowList(value: unknown): Flow[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((flow): flow is { name: unknown; steps: unknown } => typeof flow === "object" && flow !== null)
    .map((flow) => ({ name: String(flow.name ?? "이름 없음"), steps: stringList(flow.steps) }))
    .filter((flow) => flow.steps.length >= 2);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function configPath(repoRoot: string): string {
  return join(repoRoot, ".mangbo", "config.json");
}

export function readConfig(repoRoot: string): MangboConfig {
  const path = configPath(repoRoot);
  if (!existsSync(path)) return DEFAULT_CONFIG;
  const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<MangboConfig>;
  return {
    persona: raw.persona ?? DEFAULT_CONFIG.persona,
    model: typeof raw.model === "string" ? raw.model : undefined,
    server: typeof raw.server === "string" ? raw.server : undefined,
    base: typeof raw.base === "string" ? raw.base : undefined,
    plugins: stringList(raw.plugins),
    disabledRules: stringList(raw.disabledRules),
    ignore: stringList(raw.ignore),
    flows: flowList(raw.flows),
    language: raw.language === "ko" || raw.language === "en" ? raw.language : undefined,
    review: reviewSettings((raw as Record<string, unknown>).review),
  };
}
