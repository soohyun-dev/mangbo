import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assessSource } from "../../core/src/assess.ts";
import { narrateInKorean } from "../../core/src/narrate.ts";
import { parseSource, projectProgram, type Site } from "../../detectors/src/index.ts";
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
  // 바뀐 파일에서 부르는 함수의 정의를 다른 파일까지 따라가기 위한 프로젝트 Program
  const program = projectProgram(options.cwd, files.map(([file]) => join(options.cwd, file)));
  const checker = program.getTypeChecker();

  for (const [file, ranges] of files) {
    const path = join(options.cwd, file);
    const sourceFile = program.getSourceFile(path) ?? parseSource(readFileSync(path, "utf8"), file);
    const assessments = await assessSource(
      sourceFile,
      {
        model: options.model,
        votes: 3,
        challenges: 0,
        temperature: 0.6,
        useDetectors: true,
        siteFilter: (site) => overlapsChange(site, ranges),
      },
      checker,
    );

    siteCount += assessments.length;
    elapsedMs += assessments.reduce((sum, assessment) => sum + assessment.elapsedMs, 0);
    for (const assessment of assessments.filter((candidate) => candidate.confirmed)) {
      const report = await narrateInKorean(assessment.failureScenario, options.model);
      alarms.push({ file, assessment: { ...assessment, failureScenario: report } });
    }
  }

  const changedLineCount = files.reduce(
    (sum, [, ranges]) => sum + ranges.reduce((lines, range) => lines + range.end - range.start + 1, 0),
    0,
  );
  return { fileCount: files.length, changedLineCount, siteCount, alarms, elapsedMs };
}
