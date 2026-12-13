import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assessSource } from "../../core/src/assess.ts";
import { parseSource, type Site } from "../../detectors/src/index.ts";
import { changedLinesSince, type LineRange } from "./diff.ts";
import type { FileAlarm, ReviewSummary } from "./report.ts";

export interface ReviewOptions {
  cwd: string;
  base: string;
  model: string;
}

const REVIEWABLE = /\.(ts|tsx|js|jsx)$/;
const SKIPPED = /(\.d\.ts|\.test\.[jt]sx?|\.spec\.[jt]sx?|\.stories\.[jt]sx?)$/;

function overlapsChange(site: Site, ranges: LineRange[]): boolean {
  return ranges.some((range) => site.startLine <= range.end && range.start <= site.endLine);
}

/**
 * 기준 브랜치 이후 바뀐 파일에서, 바뀐 줄과 겹치는 의심 지점만 판정한다.
 * 이번 변경과 무관한 기존 코드에는 경보하지 않는다.
 */
export async function review(options: ReviewOptions): Promise<ReviewSummary> {
  const changed = changedLinesSince(options.base, options.cwd);
  const files = [...changed].filter(([file]) => REVIEWABLE.test(file) && !SKIPPED.test(file));
  const alarms: FileAlarm[] = [];
  let siteCount = 0;
  let elapsedMs = 0;

  for (const [file, ranges] of files) {
    const code = readFileSync(join(options.cwd, file), "utf8");
    const assessments = await assessSource(parseSource(code, file), {
      model: options.model,
      votes: 3,
      challenges: 0,
      temperature: 0.6,
      useDetectors: true,
      siteFilter: (site) => overlapsChange(site, ranges),
    });

    siteCount += assessments.length;
    elapsedMs += assessments.reduce((sum, assessment) => sum + assessment.elapsedMs, 0);
    for (const assessment of assessments.filter((candidate) => candidate.confirmed)) {
      alarms.push({ file, assessment });
    }
  }

  return { fileCount: files.length, siteCount, alarms, elapsedMs };
}
