import { spawnSync } from "node:child_process";
import { totalmem } from "node:os";
import { getHeapStatistics } from "node:v8";

const RELAUNCHED = "MANGBO_HEAP_RAISED";
const MAX_HEAP_MB = 12 * 1024;

/**
 * 큰 Next.js 앱은 타입 정보만 3GB를 넘고, 변경 전·후를 비교하면 Node 기본 한도(약 4GB)를 넘는다.
 * 메모리의 절반(최대 12GB)까지 한도를 올려야 하면 그 한도로 자신을 다시 실행하고 종료 코드를 돌려준다.
 * 올릴 필요가 없거나 이미 다시 실행된 것이면 undefined.
 */
export function relaunchWithLargerHeap(): number | undefined {
  if (process.env[RELAUNCHED]) return undefined;
  const targetMb = Math.min(Math.floor(totalmem() / 1024 / 1024 / 2), MAX_HEAP_MB);
  const currentMb = getHeapStatistics().heap_size_limit / 1024 / 1024;
  if (targetMb <= currentMb * 1.1) return undefined;

  const result = spawnSync(process.execPath, [...process.execArgv, `--max-old-space-size=${targetMb}`, ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, [RELAUNCHED]: "1" },
  });
  if (result.error) return undefined;
  return result.status ?? 1;
}
