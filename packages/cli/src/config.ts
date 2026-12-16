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
}

const DEFAULT_CONFIG: MangboConfig = { persona: true, plugins: [], disabledRules: [], ignore: [], flows: [] };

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
  };
}
