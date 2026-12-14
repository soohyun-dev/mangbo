import ts from "typescript";
import { projectConfig } from "../program.ts";

/**
 * 굴 지도 1단계: 이번 변경이 diff 밖의 파일을 깨뜨렸는가.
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

/** 기준 시점의 프로젝트: 바뀐 파일만 기준 내용으로 바꿔 끼운다 */
function baseProgram(rootNames: string[], options: ts.CompilerOptions, input: TypeBreakInput): ts.Program {
  const changed = new Set(input.changedFiles);
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (file) => (changed.has(file) ? input.baseContent(file) !== undefined : fileExists(file));
  host.readFile = (file) => (changed.has(file) ? input.baseContent(file) : readFile(file));
  host.getSourceFile = (file, languageVersion, ...rest) => {
    if (!changed.has(file)) return getSourceFile(file, languageVersion, ...rest);
    const content = input.baseContent(file);
    return content === undefined ? undefined : ts.createSourceFile(file, content, languageVersion, true);
  };

  const existedAtBase = (file: string) => !changed.has(file) || input.baseContent(file) !== undefined;
  const baseRoots = [...new Set([...rootNames, ...input.changedFiles])].filter(existedAtBase);
  return ts.createProgram(baseRoots, options, host);
}

function diagnosticKey(diagnostic: ts.Diagnostic): string {
  const line = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line ?? 0;
  return `${diagnostic.file?.fileName}:${line}:${diagnostic.code}:${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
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

/** 변경 전(기준)과 후의 프로젝트. 굴 지도 검사들이 함께 쓴다 */
export interface Snapshots {
  head: ts.Program;
  base: ts.Program;
}

export function buildSnapshots(input: TypeBreakInput): Snapshots {
  const { rootNames, options } = projectConfig(input.projectDir, []);
  return { head: ts.createProgram(rootNames, options), base: baseProgram(rootNames, options, input) };
}

export function findTypeBreaks(input: TypeBreakInput, snapshots: Snapshots = buildSnapshots(input)): TypeBreak[] {
  const changed = new Set(input.changedFiles);
  const { head, base } = snapshots;

  const dependents = dependentsOf(changed, [head, base]);
  const candidates = [...dependents.keys()].filter((file) => head.getSourceFile(file));
  const before = new Set(errorsIn(base, candidates).map(diagnosticKey));

  return errorsIn(head, candidates)
    .filter((diagnostic) => !before.has(diagnosticKey(diagnostic)))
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
}
