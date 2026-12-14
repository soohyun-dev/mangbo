import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** 레포의 .mangbo/config.json. 모든 값은 선택이고, 명령줄 옵션이 우선한다. */
export interface MangboConfig {
  /** 망보 말투(아이콘·보초 일지). 끄면 담백한 목록만 출력한다. 기본 true */
  persona: boolean;
  /** 기본 모델 */
  model?: string;
  /** 비교 기준 브랜치 */
  base?: string;
}

const DEFAULT_CONFIG: MangboConfig = { persona: true };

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
    base: typeof raw.base === "string" ? raw.base : undefined,
  };
}
