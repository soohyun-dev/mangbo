/**
 * 코드베이스 스캔: 폴더 안의 모든 TS/TSX 파일을 지점 단위로 판정하고 경보를 모은다.
 * 성숙한 코드(대부분 정상)에서 경보가 얼마나 울리는지 = 실제 사용에서의 오탐 부담.
 * 사용: node packages/eval/scan/run.ts <폴더> [모델] [--out=결과.json]
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { assessSource, type SiteAssessment } from "../../core/src/assess.ts";
import { parseSource, projectProgram } from "../../detectors/src/index.ts";

const DEFAULT_MODEL = "qwen3.5:9b";
const SOURCE_FILE = /\.(ts|tsx)$/;
const SKIPPED = /(\.d\.ts|\.test\.tsx?|\.spec\.tsx?|\.story\.tsx?|\.stories\.tsx?|\.demo\.tsx?)$/;
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", ".next", "__tests__"]);

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIPPED_DIRS.has(name) ? [] : listSourceFiles(path);
    return SOURCE_FILE.test(name) && !SKIPPED.test(name) ? [path] : [];
  });
}

interface ScanAlarm {
  file: string;
  line: number;
  ruleId: string;
  decidedBy: SiteAssessment["decidedBy"];
  severity: SiteAssessment["severity"];
  scenario: string;
}

async function main(): Promise<void> {
  const [root, modelArg] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  if (!root) throw new Error("사용: node packages/eval/scan/run.ts <폴더> [모델] [--out=결과.json]");
  const outFlag = process.argv.find((arg) => arg.startsWith("--out="));
  const model = modelArg ?? DEFAULT_MODEL;

  const files = listSourceFiles(root);
  // 다른 파일의 정의를 따라가고 타입을 확인하기 위한 프로젝트 전체 Program
  const program = projectProgram(root, files);
  const checker = program.getTypeChecker();
  const alarms: ScanAlarm[] = [];
  let siteCount = 0;
  let judgedByModel = 0;
  let elapsedMs = 0;

  for (const file of files) {
    const sourceFile = program.getSourceFile(file) ?? parseSource(readFileSync(file, "utf8"), file);
    const assessments = await assessSource(
      sourceFile,
      { model, votes: 3, challenges: 0, temperature: 0.6, useDetectors: true },
      checker,
    );
    siteCount += assessments.length;
    judgedByModel += assessments.filter((assessment) => assessment.decidedBy === "model").length;
    elapsedMs += assessments.reduce((sum, assessment) => sum + assessment.elapsedMs, 0);

    for (const assessment of assessments.filter((candidate) => candidate.confirmed)) {
      const alarm = {
        file: relative(root, file),
        line: assessment.site.startLine,
        ruleId: assessment.site.ruleId,
        decidedBy: assessment.decidedBy,
        severity: assessment.severity,
        scenario: assessment.failureScenario,
      };
      alarms.push(alarm);
      const icon = alarm.severity === "minor" ? "📝" : "🚨";
      console.log(`${icon} ${alarm.file}:${alarm.line} [${alarm.ruleId}] ${alarm.scenario}`);
    }
  }

  console.log(`\n# 스캔: ${root}`);
  const minorCount = alarms.filter((alarm) => alarm.severity === "minor").length;
  console.log(
    `파일 ${files.length}개 · 의심 지점 ${siteCount}개 (LLM 판정 ${judgedByModel}개) · 경보 ${alarms.length - minorCount}개 · 경미 ${minorCount}개`,
  );
  console.log(`LLM 판정 시간 ${(elapsedMs / 1000).toFixed(0)}초`);

  if (outFlag) writeFileSync(outFlag.slice("--out=".length), JSON.stringify(alarms, null, 2));
}

await main();
