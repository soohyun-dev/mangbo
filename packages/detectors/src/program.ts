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
