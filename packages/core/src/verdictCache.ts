import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * 모델 판정 캐시. 같은 질문(프롬프트·모델·설정·파일 전체 내용)에는 같은 답을 쓴다.
 * PR에 커밋을 더 올릴 때 바뀌지 않은 파일의 지점을 다시 묻지 않고, 같은 코드의 판정이 실행마다 흔들리지 않는다.
 * 키에 무엇 하나라도 달라지면(파일 한 글자, 프롬프트, 모델) 다른 키라서 다시 묻는다.
 */
export interface VerdictCache {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
}

/** 키 재료를 해시로 */
export function cacheKey(...parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** 이 기간 동안 쓰지 않은 항목은 지운다 */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function defaultCacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "mangbo", "verdicts");
}

/** 항목 하나가 파일 하나인 디스크 캐시. 읽기·쓰기 실패는 캐시가 없는 것으로 본다 */
export function diskCache(dir = defaultCacheDir(), now = Date.now()): VerdictCache {
  prune(dir, now);
  return {
    get<T>(key: string): T | undefined {
      try {
        return JSON.parse(readFileSync(join(dir, `${key}.json`), "utf8")) as T;
      } catch {
        return undefined;
      }
    },
    set(key: string, value: unknown): void {
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${key}.json`), JSON.stringify(value));
      } catch {
        // 캐시는 덤이다
      }
    },
  };
}

function prune(dir: string, now: number): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    try {
      if (now - statSync(path).mtimeMs > MAX_AGE_MS) rmSync(path, { force: true });
    } catch {
      // 다른 실행이 먼저 지웠다
    }
  }
}
