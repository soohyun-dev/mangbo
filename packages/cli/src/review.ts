import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { assessSource } from "../../core/src/assess.ts";
import { narrateInKorean } from "../../core/src/narrate.ts";
import { generalReview } from "../../core/src/generalReview.ts";
import type { VerdictCache } from "../../core/src/verdictCache.ts";
import { diskReader, findRouteBreaks } from "../../detectors/src/burrow/routeLinks.ts";
import { type Flow, findFlowBreaks } from "../../detectors/src/burrow/flows.ts";
import { findPairBreaks } from "../../detectors/src/burrow/pairBreaks.ts";
import { findBoundaryBreaks } from "../../detectors/src/burrow/boundaryBreaks.ts";
import { findParamBreaks } from "../../detectors/src/burrow/paramBreaks.ts";
import { findMatcherBreaks } from "../../detectors/src/burrow/middlewareMatcher.ts";
import { buildSnapshots, checkTypeBreaks } from "../../detectors/src/burrow/typeBreaks.ts";
import {
  type ConfigCache,
  configFileFor,
  configProject,
  inLanguage,
  type Language,
  type Message,
  parseSource,
  projectProgram,
  type Rule,
  type Site,
} from "../../detectors/src/index.ts";
import { changedFilesSince, changedLinesSince, fileDiffsSince, fileAtBase, filesAtBase, filesNow, type LineRange } from "./diff.ts";
import type { BurrowBreak, FileAlarm, ReviewSummary } from "./report.ts";
import { BURROW_MAP_RULE_ID, isIgnored } from "./ignore.ts";
import { pathMatcher } from "./glob.ts";

export interface ReviewOptions {
  cwd: string;
  base: string;
  model: string;
  /** 적용할 규칙. 없으면 기본 규칙 */
  rules?: Rule[];
  /** 흐름 점검이 지킬 흐름 */
  flows?: Flow[];
  /** 보고 언어. 기본 한국어 */
  language?: Language;
  /** 순찰하지 않을 경로 패턴 */
  ignore?: string[];
  /** 모델 없이 순찰: 결정론 탐지기와 흐름 점검만. 모델이 필요한 지점은 세기만 한다 */
  offline?: boolean;
  /** 모델 판정 캐시. 없으면 매번 묻는다 */
  cache?: VerdictCache;
  /** 아직 git에 넣지 않은 새 파일도 순찰한다. 커밋 전에 돌리는 에이전트용 */
  untracked?: boolean;
  /** 전반 리뷰(요약·리뷰 의견)도 할지. 모델 없이 순찰할 때는 하지 않는다 */
  generalReview?: { comments: boolean; maxComments: number; model?: string; onProgress?: (done: number, total: number) => void };
}

const REVIEWABLE = /\.(ts|tsx|js|jsx)$/;
const SKIPPED = /(\.d\.ts|\.test\.[jt]sx?|\.spec\.[jt]sx?|\.stories\.[jt]sx?)$/;

const TYPED_SOURCE = /\.(ts|tsx|mts|cts)$/;

/**
 * 바뀐 파일이 속한 프로젝트(tsconfig)마다 지금 시점의 Program을 한 번만 만든다.
 * 모노레포에서는 패키지마다 경로 별칭이 달라서, 저장소 루트의 설정 하나로는 import를 따라가지 못한다.
 * 규칙 판정과 흐름 점검이 같은 Program을 같이 쓴다.
 */
class Projects {
  readonly root: string;
  private readonly filesByConfig = new Map<string | undefined, string[]>();
  private readonly programs = new Map<string | undefined, ts.Program>();
  private readonly configs: ConfigCache = new Map();

  constructor(root: string, files: string[]) {
    this.root = root;
    for (const file of files) {
      const config = configFileFor(file, root, this.configs);
      this.filesByConfig.set(config, [...(this.filesByConfig.get(config) ?? []), file]);
    }
  }

  /** 파일이 속한 tsconfig. 저장소 안에 없으면 undefined */
  configOf(file: string): string | undefined {
    for (const [config, files] of this.filesByConfig) if (files.includes(file)) return config;
    return configFileFor(file, this.root, this.configs);
  }

  /** 바뀐 파일이 속한 프로젝트들 (tsconfig가 없는 파일 묶음은 undefined) */
  projectConfigs(): (string | undefined)[] {
    return [...this.filesByConfig.keys()];
  }

  /**
   * 다 쓴 프로젝트의 Program을 놓는다.
   * 여러 패키지를 함께 바꾼 PR에서 모든 패키지의 Program을 한꺼번에 들고 있으면 메모리가 모자란다.
   */
  release(config: string | undefined): void {
    this.programs.delete(config);
  }

  program(config: string | undefined): ts.Program {
    let program = this.programs.get(config);
    if (!program) {
      const files = (this.filesByConfig.get(config) ?? []).filter((file) => existsSync(file));
      if (config) {
        const { rootNames, options } = configProject(config, files, this.configs);
        program = ts.createProgram(rootNames, options);
      } else {
        program = projectProgram(this.root, files);
      }
      this.programs.set(config, program);
    }
    return program;
  }
}

/** 흐름의 첫 단계 파일 (저장소 기준 경로) */
function flowStart(flow: Flow): string {
  return flow.steps[0].split("#")[0];
}

/**
 * 흐름 점검 ①: 이번 변경으로 diff 밖의 파일에 새로 생긴 타입 에러, 그리고 끊긴 짝(이벤트·Context).
 * 둘 다 변경 전·후 프로젝트를 타입 검사기로 비교하므로 tsconfig가 있는 TypeScript 프로젝트에서만 본다.
 */
function typedBreaks(
  projects: Projects,
  config: string | undefined,
  base: string,
  changed: string[],
  flows: Flow[],
  language: Language,
): BurrowFindings {
  const root = projects.root;
  const changedFiles = changed
    .filter((file) => TYPED_SOURCE.test(file))
    .map((file) => join(root, file))
    .filter((file) => projects.configOf(file) === config);
  if (!config || changedFiles.length === 0) return { breaks: [], notices: [] };

  const projectFlows = flows.filter((flow) => projects.configOf(join(root, flowStart(flow))) === config);
  return projectBreaks(projects.program(config), dirname(config), changedFiles, base, root, projectFlows, language);
}

/** tsconfig 하나 안에서 변경 전·후를 비교한다 */
function projectBreaks(
  head: ts.Program,
  projectDir: string,
  changedFiles: string[],
  base: string,
  root: string,
  flows: Flow[],
  language: Language,
): BurrowFindings {
  const input = {
    projectDir,
    changedFiles,
    baseContent: (file: string) => fileAtBase(base, relative(root, file), root),
  };
  const snapshots = buildSnapshots(input, head);
  const toBreak = (item: { file: string; line: number; message: Message; cause: string; path?: string[] }): BurrowBreak => ({
    file: relative(root, item.file),
    line: item.line,
    message: inLanguage(item.message, language),
    cause: relative(root, item.cause),
    via: item.path?.slice(1, -1).map((file) => relative(root, file)),
  });
  const flowCheck = findFlowBreaks(snapshots, root, flows, new Set(input.changedFiles));
  const flowBreaks = flowCheck.breaks.map((item) => ({ ...toBreak(item), via: undefined }));
  const typeCheck = checkTypeBreaks(input, snapshots);
  const notices = flowCheck.problems.map((problem) => inLanguage(problem, language));
  if (typeCheck.unreliable) {
    const project = relative(root, projectDir) || ".";
    const { files, candidates } = typeCheck.unreliable;
    notices.push(
      inLanguage(
        {
          en: `Skipped type breaks in \`${project}\`: ${files} of ${candidates} files already fail to find dependency types (not installed or generated yet, e.g. \`prisma generate\`).`,
          ko: `\`${project}\`의 타입 끊김 검사를 건너뛰었다: 파일 ${candidates}개 중 ${files}개가 이미 의존성 타입을 찾지 못한다 (설치·생성 전일 수 있다. 예: \`prisma generate\`).`,
        },
        language,
      ),
    );
  }
  return {
    breaks: [
      ...[
        ...typeCheck.breaks,
        ...findPairBreaks(snapshots),
        ...findBoundaryBreaks(snapshots, new Set(input.changedFiles)),
        ...findParamBreaks(snapshots, new Set(input.changedFiles)),
      ].map(toBreak),
      ...flowBreaks,
    ],
    notices,
  };
}

/**
 * 흐름 점검 ②: 이번에 사라진 페이지·API·public 파일을 아직 가리키는 링크.
 * 지워진 파일이 있을 때만 본다.
 */
function routeBreaks(root: string, base: string, changed: string[], language: Language): BurrowBreak[] {
  if (!changed.some((file) => !existsSync(join(root, file)))) return [];
  return findRouteBreaks({ baseFiles: filesAtBase(base, root), headFiles: filesNow(root), read: diskReader(root) }).map(
    (routeBreak) => ({
      file: routeBreak.file,
      line: routeBreak.line,
      message: inLanguage(
        {
          en: `The page \`${routeBreak.link}\` points to is gone`,
          ko: `\`${routeBreak.link}\` 링크가 가리키던 곳이 사라졌다`,
        },
        language,
      ),
      cause: routeBreak.cause,
    }),
  );
}

const MIDDLEWARE_FILE = /(^|\/)(src\/)?(middleware|proxy)\.(ts|js|mjs|mts)$/;

/**
 * 흐름 점검 ③: middleware matcher가 바뀌어 원래 middleware를 거치던 라우트가 빠졌다.
 * 일부러 빼는 변경(공개 페이지, cron)이 많아 push를 막지 않고 안내로만 보여 준다.
 */
function matcherNotices(root: string, base: string, changed: string[], language: Language): string[] {
  if (!changed.some((file) => MIDDLEWARE_FILE.test(file))) return [];
  return findMatcherBreaks({
    baseFiles: filesAtBase(base, root),
    headFiles: filesNow(root),
    readBase: (file) => fileAtBase(base, file, root),
    readHead: diskReader(root),
  }).map((found) =>
    inLanguage(
      {
        en: `\`${found.file}:${found.line}\`: these routes no longer go through middleware after the matcher change: ${found.routes.join(", ")}. If middleware guards them (auth, redirects), check that this is intended.`,
        ko: `\`${found.file}:${found.line}\`: matcher가 바뀌어 이 라우트들이 이제 middleware를 거치지 않는다: ${found.routes.join(", ")}. middleware가 인증·리디렉션을 맡고 있다면 의도한 것인지 확인하자.`,
      },
      language,
    ),
  );
}

/** 흐름 점검: 이번 변경이 다른 곳에서 끊어 놓은 연결 */
interface BurrowFindings {
  breaks: BurrowBreak[];
  /** 경보가 아닌 안내 (예: 흐름 설정이 코드와 맞지 않음) */
  notices: string[];
}


function overlapsChange(site: Site, ranges: LineRange[]): boolean {
  return ranges.some((range) => site.startLine <= range.end && range.start <= site.endLine);
}

/**
 * 기준 브랜치 이후 바뀐 파일에서, 바뀐 줄과 겹치는 의심 지점만 판정한다.
 * 이번 변경과 무관한 기존 코드에는 경보하지 않는다.
 */
export async function review(options: ReviewOptions): Promise<ReviewSummary> {
  const language = options.language ?? "ko";
  const root = realpathSync(options.cwd);
  const changed = changedLinesSince(options.base, root, options.untracked);
  const ignored = pathMatcher(options.ignore ?? []);
  const files = [...changed].filter(([file]) => REVIEWABLE.test(file) && !SKIPPED.test(file) && !ignored(file));
  const changedFiles = changedFilesSince(options.base, root, options.untracked);
  const projects = new Projects(root, [...new Set([...files.map(([file]) => file), ...changedFiles])].map((file) => join(root, file)));
  const alarms: FileAlarm[] = [];
  let siteCount = 0;
  let elapsedMs = 0;
  let unasked = 0;
  let unjudged = 0;

  const burrow: BurrowFindings = { breaks: [], notices: [] };
  const flows = options.flows ?? [];

  // 프로젝트(tsconfig)를 하나씩: 규칙 판정과 흐름 점검을 마치면 그 Program을 놓는다
  for (const config of projects.projectConfigs()) {
    const projectFiles = files.filter(([file]) => projects.configOf(join(root, file)) === config);
    const found = await reviewProject(projects, config, projectFiles, options, language);
    alarms.push(...found.alarms);
    siteCount += found.siteCount;
    unasked += found.unasked;
    unjudged += found.unjudged;
    elapsedMs += found.elapsedMs;
    const breaks = typedBreaks(projects, config, options.base, changedFiles, flows, language);
    burrow.breaks.push(...breaks.breaks);
    burrow.notices.push(...breaks.notices);
    projects.release(config);
  }
  if (changedFiles.length > 0) burrow.breaks.push(...routeBreaks(root, options.base, changedFiles, language));
  burrow.notices.push(...matcherNotices(root, options.base, changedFiles, language));
  if (unasked > 0) {
    burrow.notices.push(
      inLanguage(
        {
          en: `Patrolled without a model: ${unasked} ${unasked === 1 ? "spot needs" : "spots need"} the model's verdict and ${unasked === 1 ? "was" : "were"} not checked. Structure-based checks and the Burrow Map ran as usual.`,
          ko: `모델 없이 순찰했다: 모델 판정이 필요한 지점 ${unasked}곳은 확인하지 못했다. 구조로 확정하는 점검과 흐름 점검은 그대로 했다.`,
        },
        language,
      ),
    );
  }
  if (unjudged > 0) {
    burrow.notices.push(
      inLanguage(
        {
          en: `The model's answer was unusable (a timeout or cut-off output) for ${unjudged} ${unjudged === 1 ? "spot" : "spots"}, so ${unjudged === 1 ? "it was" : "they were"} not judged. Run again to check ${unjudged === 1 ? "it" : "them"}.`,
          ko: `모델 답이 깨져(시간 초과, 잘린 출력) 지점 ${unjudged}곳은 판정하지 못했다. 다시 돌리면 확인한다.`,
        },
        language,
      ),
    );
  }
  const burrowBreaks = burrow.breaks.filter((item) => !ignored(item.file) && !breakIgnored(root, item));

  const general =
    options.generalReview && !options.offline
      ? await generalReview(
          fileDiffsSince(options.base, root, 10, options.untracked).filter((change) => !ignored(change.file)),
          {
            model: options.generalReview.model ?? options.model,
            language,
            comments: options.generalReview.comments,
            maxComments: options.generalReview.maxComments,
            cache: options.cache,
            onProgress: options.generalReview.onProgress,
          },
        )
      : undefined;

  const changedLineCount = files.reduce(
    (sum, [, ranges]) => sum + ranges.reduce((lines, range) => lines + range.end - range.start + 1, 0),
    0,
  );
  return {
    fileCount: files.length,
    changedLineCount,
    siteCount,
    alarms,
    burrowBreaks,
    notices: burrow.notices,
    unjudged,
    unasked,
    review: general,
    elapsedMs: elapsedMs + (general?.elapsedMs ?? 0),
  };
}

/** 깨진 곳에 `mangbo-ignore burrow-map`을 달아 두었는가 */
function breakIgnored(root: string, item: BurrowBreak): boolean {
  const path = join(root, item.file);
  if (!existsSync(path)) return false;
  return isIgnored(readFileSync(path, "utf8"), item.line, BURROW_MAP_RULE_ID);
}

interface ProjectReview {
  unasked: number;
  /** 모델 답이 깨져(시간 초과 등) 판정하지 못한 지점 */
  unjudged: number;
  alarms: FileAlarm[];
  siteCount: number;
  elapsedMs: number;
}

/** 프로젝트 하나에서 바뀐 파일들의 의심 지점을 판정한다 */
async function reviewProject(
  projects: Projects,
  config: string | undefined,
  files: [string, LineRange[]][],
  options: ReviewOptions,
  language: Language,
): Promise<ProjectReview> {
  const root = projects.root;
  const alarms: FileAlarm[] = [];
  let siteCount = 0;
  let elapsedMs = 0;
  let unasked = 0;
  let unjudged = 0;
  for (const [file, ranges] of files) {
    const path = join(root, file);
    // 바뀐 파일에서 부르는 함수의 정의를 다른 파일까지 따라가기 위한 프로젝트 Program
    const program = projects.program(config);
    const checker = program.getTypeChecker();
    const sourceFile = program.getSourceFile(path) ?? parseSource(readFileSync(path, "utf8"), file);
    const assessments = await assessSource(
      sourceFile,
      {
        model: options.model,
        votes: 3,
        challenges: 0,
        temperature: 0.6,
        cache: options.cache,
        askModel: !options.offline,
        onUnasked: () => unasked++,
        rules: options.rules,
        language,
        useDetectors: true,
        siteFilter: (site) => overlapsChange(site, ranges) && !isIgnored(sourceFile.text, site.startLine, site.ruleId),
      },
      checker,
    );

    siteCount += assessments.length;
    unjudged += assessments.filter((assessment) => assessment.invalidOutput).length;
    elapsedMs += assessments.reduce((sum, assessment) => sum + assessment.elapsedMs, 0);
    for (const assessment of assessments.filter((candidate) => candidate.confirmed)) {
      // 모델은 영어로 설명한다. 한국어 보고일 때만 다듬는다
      const report = language === "ko" && !options.offline ? await narrateInKorean(assessment.failureScenario, options.model, options.cache) : assessment.failureScenario;
      alarms.push({ file, assessment: { ...assessment, failureScenario: report } });
    }
  }
  return { alarms, siteCount, elapsedMs, unasked, unjudged };
}
