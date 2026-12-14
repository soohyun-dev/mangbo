import { dirname, join, resolve } from "node:path";
import ts from "typescript";

export interface TypedSource {
  sourceFile: ts.SourceFile;
  checker: ts.TypeChecker;
}

const SNIPPET_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  jsx: ts.JsxEmit.Preserve,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
};

/** 파일 하나짜리 코드를 타입 정보와 함께 분석한다. 실제 프로젝트에서는 프로젝트 전체 Program을 쓴다. */
export function typedSnippet(code: string, fileName = "snippet.tsx"): TypedSource {
  const host = ts.createCompilerHost(SNIPPET_OPTIONS);
  const readFromDisk = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name === fileName
      ? ts.createSourceFile(fileName, code, languageVersion, true, ts.ScriptKind.TSX)
      : readFromDisk(name, languageVersion, ...rest);

  const program = ts.createProgram([fileName], SNIPPET_OPTIONS, host);
  const sourceFile = program.getSourceFile(fileName);
  if (!sourceFile) throw new Error(`분석할 파일을 만들지 못했습니다: ${fileName}`);
  return { sourceFile, checker: program.getTypeChecker() };
}

const PROJECT_FALLBACK_OPTIONS: ts.CompilerOptions = {
  ...SNIPPET_OPTIONS,
  allowJs: true,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  types: [],
};

export interface ProjectConfig {
  rootNames: string[];
  options: ts.CompilerOptions;
}

/**
 * 읽은 tsconfig. 한 번의 순찰 안에서만 같이 쓴다:
 * 파일이 생기고 지워지면 include 결과가 달라지므로 순찰마다 새로 만든다.
 */
export type ConfigCache = Map<string, ts.ParsedCommandLine>;

function parseConfig(configPath: string, cache: ConfigCache): ts.ParsedCommandLine {
  let parsed = cache.get(configPath);
  if (!parsed) {
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath));
    cache.set(configPath, parsed);
  }
  return parsed;
}

/** 설정 파일 하나의 프로젝트. 주어진 파일이 include 밖이어도 넣는다 */
export function configProject(configPath: string, files: string[], cache: ConfigCache = new Map()): ProjectConfig {
  const parsed = parseConfig(configPath, cache);
  return {
    rootNames: [...new Set([...parsed.fileNames, ...files])],
    options: { ...parsed.options, noEmit: true, skipLibCheck: true },
  };
}

/**
 * 폴더가 속한 프로젝트의 설정: 가장 가까운 tsconfig.json(경로 별칭 포함).
 * tsconfig가 없으면 주어진 파일들만으로 기본 설정을 쓴다.
 */
export function projectConfig(dir: string, files: string[]): ProjectConfig {
  const configPath = ts.findConfigFile(dir, ts.sys.fileExists);
  if (!configPath) return { rootNames: files, options: PROJECT_FALLBACK_OPTIONS };
  return configProject(configPath, files);
}

/**
 * 파일이 속한 tsconfig. 모노레포에서는 패키지마다 설정(경로 별칭)이 다르다.
 * - 파일에서 저장소 루트(stopDir)까지 올라가며 가장 가까운 tsconfig.json을 찾는다
 * - 그 설정이 파일을 직접 담지 않고 references로 나눠 두었으면(Vite의 tsconfig.app.json 등) 파일을 담은 쪽을 고른다
 */
export function configFileFor(file: string, stopDir: string, cache: ConfigCache = new Map()): string | undefined {
  const stop = resolve(stopDir);
  for (let dir = dirname(resolve(file)); ; dir = dirname(dir)) {
    const candidate = join(dir, "tsconfig.json");
    if (ts.sys.fileExists(candidate)) return withFile(candidate, resolve(file), cache);
    if (dir === stop || dir === dirname(dir) || !dir.startsWith(stop)) return undefined;
  }
}

function withFile(configPath: string, file: string, cache: ConfigCache): string {
  const parsed = parseConfig(configPath, cache);
  if (parsed.fileNames.includes(file)) return configPath;
  for (const reference of parsed.projectReferences ?? []) {
    const referenced = ts.resolveProjectReferencePath(reference);
    if (ts.sys.fileExists(referenced) && parseConfig(referenced, cache).fileNames.includes(file)) return referenced;
  }
  return configPath;
}

/** 프로젝트 전체 Program. 다른 파일의 정의를 따라가는 데 쓴다. */
export function projectProgram(dir: string, files: string[]): ts.Program {
  const { rootNames, options } = projectConfig(dir, files);
  return ts.createProgram(rootNames, options);
}
