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
 * 폴더가 속한 프로젝트의 설정: 가장 가까운 tsconfig.json(경로 별칭 포함).
 * tsconfig가 없으면 주어진 파일들만으로 기본 설정을 쓴다.
 */
export function projectConfig(dir: string, files: string[]): ProjectConfig {
  const configPath = ts.findConfigFile(dir, ts.sys.fileExists);
  if (!configPath) return { rootNames: files, options: PROJECT_FALLBACK_OPTIONS };

  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, configPath.replace(/[/\\][^/\\]+$/, ""));
  return {
    rootNames: [...new Set([...parsed.fileNames, ...files])],
    options: { ...parsed.options, noEmit: true, skipLibCheck: true },
  };
}

/** 프로젝트 전체 Program. 다른 파일의 정의를 따라가는 데 쓴다. */
export function projectProgram(dir: string, files: string[]): ts.Program {
  const { rootNames, options } = projectConfig(dir, files);
  return ts.createProgram(rootNames, options);
}
