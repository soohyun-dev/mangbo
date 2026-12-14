import ts from "typescript";
import { projectProgram } from "../program.ts";

/**
 * 흐름 점검 1단계: 이번 변경이 diff 밖의 파일을 깨뜨렸는가.
 *
 * 변경 전(기준)과 후의 프로젝트를 각각 타입 검사해, 이번에 바뀌지 않은 파일에 새로 생긴 타입 에러를 찾는다.
 * "A를 고쳤더니 A를 쓰는 B가 깨졌다"를 LLM 없이 컴파일러로 확정한다.
 * 바뀐 파일을 (직접·간접) import하는 파일만 검사한다: 그 밖의 파일은 이번 변경으로 깨질 수 없다.
 */
export interface TypeBreak {
  /** 깨진 파일 (절대 경로) */
  file: string;
  line: number;
  message: string;
  /** 이 파일까지 이어지는 import 경로의 출발점인 바뀐 파일 (절대 경로) */
  cause: string;
  /** 바뀐 파일에서 이 파일까지의 import 경로 (양 끝 포함, 절대 경로) */
  path: string[];
}

export interface TypeBreakInput {
  projectDir: string;
  /** 이번에 바뀐 파일 (절대 경로): 추가·수정·삭제 */
  changedFiles: string[];
  /** 기준 시점의 파일 내용. 그때 없던 파일이면 undefined */
  baseContent: (file: string) => string | undefined;
}

/**
 * 테스트·스토리는 앱이 아니다.
 * - 끊긴 짝: 거기서 Provider를 감싸거나 이벤트를 직접 보내도 앱의 짝이 아니다
 * - 타입 끊김: 테스트가 깨져도 배포된 앱은 깨지지 않고, 테스트 실행이 잡는다.
 *   테스트 환경 설정(전역 describe·expect 타입)이 바뀌면 수천 곳이 한꺼번에 "깨져" 보이기도 한다
 */
const NOT_APP =
  /(\.(test|spec|stories)\.[cm]?[jt]sx?$)|(\/(__tests__|__mocks__|e2e|tests?)\/)|(\/(test-?utils|test-?helpers|setupTests|vitest\.setup|jest\.setup)\.[cm]?[jt]sx?$)/i;

export function isNotApp(fileName: string): boolean {
  return NOT_APP.test(fileName);
}

export function isProjectSource(sourceFile: ts.SourceFile): boolean {
  return !sourceFile.isDeclarationFile && !sourceFile.fileName.includes("/node_modules/");
}

/** 파일이 import하는 프로젝트 파일들 */
function importedFiles(sourceFile: ts.SourceFile, program: ts.Program): string[] {
  const imported: string[] = [];
  for (const statement of sourceFile.statements) {
    const specifier =
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier;
    if (!specifier || !ts.isStringLiteral(specifier)) continue;
    const resolved = ts.resolveModuleName(
      specifier.text,
      sourceFile.fileName,
      program.getCompilerOptions(),
      ts.sys,
    ).resolvedModule;
    if (resolved && !resolved.isExternalLibraryImport) imported.push(resolved.resolvedFileName);
  }
  return imported;
}

/** 바뀐 파일에서 출발해 import를 거꾸로 따라간다: 영향을 받을 수 있는 파일 → 바뀐 파일에서 그 파일까지의 경로 */
function dependentsOf(changed: Set<string>, programs: ts.Program[]): Map<string, string[]> {
  const importers = new Map<string, Set<string>>();
  for (const program of programs) {
    for (const sourceFile of program.getSourceFiles().filter(isProjectSource)) {
      for (const imported of importedFiles(sourceFile, program)) {
        const set = importers.get(imported) ?? new Set();
        set.add(sourceFile.fileName);
        importers.set(imported, set);
      }
    }
  }

  // 너비 우선이라 처음 닿은 경로가 가장 짧다
  const paths = new Map<string, string[]>();
  const queue = [...changed].map((file) => [file]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    for (const importer of importers.get(path.at(-1)!) ?? []) {
      if (paths.has(importer) || changed.has(importer)) continue;
      paths.set(importer, [...path, importer]);
      queue.push([...path, importer]);
    }
  }
  return paths;
}

/**
 * 기준 시점의 프로젝트: 바뀐 파일만 기준 내용으로 바꿔 끼운다.
 * 바뀌지 않은 파일은 지금 프로젝트의 구문 트리를 그대로 같이 쓴다 (큰 저장소에서 메모리를 절반 가까이 아낀다).
 */
function baseProgram(head: ts.Program, input: TypeBreakInput): ts.Program {
  const rootNames = head.getRootFileNames();
  const options = head.getCompilerOptions();
  const changed = new Set(input.changedFiles);
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (file) => (changed.has(file) ? input.baseContent(file) !== undefined : fileExists(file));
  host.readFile = (file) => (changed.has(file) ? input.baseContent(file) : readFile(file));
  host.getSourceFile = (file, languageVersion, ...rest) => {
    if (!changed.has(file)) return head.getSourceFile(file) ?? getSourceFile(file, languageVersion, ...rest);
    const content = input.baseContent(file);
    return content === undefined ? undefined : ts.createSourceFile(file, content, languageVersion, true);
  };

  const existedAtBase = (file: string) => !changed.has(file) || input.baseContent(file) !== undefined;
  const baseRoots = [...new Set([...rootNames, ...input.changedFiles])].filter(existedAtBase);
  return ts.createProgram(baseRoots, options, host);
}

/**
 * 변경 전후에 "같은 에러"인지 가리는 열쇠.
 * 바뀐 파일은 줄이 밀리므로 메시지까지 본다. 바뀌지 않은 파일은 같은 줄·같은 코드면 같은 에러다:
 * 메시지에는 상대 타입이 통째로 들어가서, 원래 깨져 있던 곳(타입을 못 찾아 any로 풀린 곳 등)도
 * 가져다 쓰는 타입이 조금만 바뀌면 문구가 달라진다.
 */
function diagnosticKey(diagnostic: ts.Diagnostic, changed: Set<string>): string {
  const file = diagnostic.file?.fileName ?? "";
  const line = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line ?? 0;
  const location = `${file}:${line}:${diagnostic.code}`;
  return changed.has(file) ? `${location}:${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}` : location;
}

function errorsIn(program: ts.Program, files: string[]): ts.Diagnostic[] {
  return files.flatMap((file) => {
    const sourceFile = program.getSourceFile(file);
    if (!sourceFile) return [];
    return [...program.getSyntacticDiagnostics(sourceFile), ...program.getSemanticDiagnostics(sourceFile)].filter(
      (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
    );
  });
}

/** 변경 전(기준)과 후의 프로젝트. 흐름 점검 검사들이 함께 쓴다 */
export interface Snapshots {
  head: ts.Program;
  base: ts.Program;
}

/** head를 주면 그 Program(지금 프로젝트)을 그대로 쓴다: 규칙 판정과 같은 Program을 한 번만 만든다 */
export function buildSnapshots(input: TypeBreakInput, head?: ts.Program): Snapshots {
  const current = head ?? projectProgram(input.projectDir, []);
  return { head: current, base: baseProgram(current, input) };
}

/** 모듈을 찾지 못함 · 내보낸 이름이 없음: 의존성이 설치·생성되지 않았을 때 나는 에러 */
const MISSING_DEPENDENCY_CODES = new Set([2307, 2305, 2694]);
const BROKEN_ENVIRONMENT_SHARE = 0.1;
const BROKEN_ENVIRONMENT_MIN_FILES = 5;

export interface TypeBreakCheck {
  breaks: TypeBreak[];
  /**
   * 변경 전부터 의존성 타입을 찾지 못하는 파일이 많아 타입 비교를 믿을 수 없을 때 (예: prisma generate를 안 함).
   * 이때는 끊김을 보고하지 않는다: 타입이 any로 풀린 곳은 작은 변경에도 엉뚱하게 "새로" 깨진다.
   */
  unreliable?: { files: number; candidates: number };
}

export function checkTypeBreaks(input: TypeBreakInput, snapshots: Snapshots = buildSnapshots(input)): TypeBreakCheck {
  const changed = new Set(input.changedFiles);
  const { head, base } = snapshots;

  const dependents = dependentsOf(changed, [head, base]);
  const candidates = [...dependents.keys()].filter((file) => head.getSourceFile(file) && !isNotApp(file));
  const baseErrors = errorsIn(base, candidates);
  const missingDependencyFiles = new Set(
    baseErrors.filter((diagnostic) => MISSING_DEPENDENCY_CODES.has(diagnostic.code)).map((diagnostic) => diagnostic.file?.fileName),
  ).size;
  if (missingDependencyFiles >= BROKEN_ENVIRONMENT_MIN_FILES && missingDependencyFiles >= candidates.length * BROKEN_ENVIRONMENT_SHARE) {
    return { breaks: [], unreliable: { files: missingDependencyFiles, candidates: candidates.length } };
  }
  const before = new Set(baseErrors.map((diagnostic) => diagnosticKey(diagnostic, changed)));

  const breaks = errorsIn(head, candidates)
    .filter((diagnostic) => !before.has(diagnosticKey(diagnostic, changed)))
    .map((diagnostic) => {
      const file = diagnostic.file!.fileName;
      return {
        file,
        line: diagnostic.file!.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
        cause: dependents.get(file)![0],
        path: dependents.get(file)!,
      };
    });
  return { breaks };
}

export function findTypeBreaks(input: TypeBreakInput, snapshots: Snapshots = buildSnapshots(input)): TypeBreak[] {
  return checkTypeBreaks(input, snapshots).breaks;
}
