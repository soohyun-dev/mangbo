import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ts from "typescript";
import { detectNearMissKeys, findNearMissKeySites, oneEditApart } from "../src/nearMissKey.ts";

const OPTIONS: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, types: [] };

/** 메모리 속 파일 여러 개로 Program을 만들어 main.ts의 경보 줄을 돌려준다 */
function alarmLines(files: Record<string, string>, main = "/p/main.ts"): number[] {
  const host = ts.createCompilerHost(OPTIONS);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) =>
    name in files ? ts.createSourceFile(name, files[name]!, version, true) : read(name, version, ...rest);
  host.fileExists = (name) => name in files || ts.sys.fileExists(name);
  host.readFile = (name) => files[name] ?? ts.sys.readFile(name);
  host.directoryExists = (name) => name === "/p" || ts.sys.directoryExists(name);
  const program = ts.createProgram(Object.keys(files), OPTIONS, host);
  const sourceFile = program.getSourceFile(main)!;
  const checker = program.getTypeChecker();
  const lines = detectNearMissKeys(sourceFile, checker).map((signal) => signal.line);
  assert.deepEqual(findNearMissKeySites(sourceFile, checker).map((site) => site.startLine), lines);
  return lines;
}

const PROVIDER = `declare function customProvider(o: { languageModels: Record<string, string> }): { languageModel(id: string): string };
export const myProvider = customProvider({
  languageModels: {
    'chat-model-small': 'gpt-4o-mini',
    'title-model': 'gpt-4-turbo',
    'artifact-model': 'gpt-4o-mini',
  },
});`;

describe("near-miss-key: 정의된 키와 한 글자만 다른 키로 부르는가", () => {
  it("다른 파일에 정의된 키와 한 글자 다르면 경보 (ai-chatbot 95a2af2535 이전)", () => {
    const lines = alarmLines({
      "/p/providers.ts": PROVIDER,
      "/p/main.ts": `import { myProvider } from "./providers";
const ok = myProvider.languageModel('artifact-model');
const model = myProvider.languageModel('artifacts-model');`,
    });
    assert.deepEqual(lines, [3]);
  });

  it("경보 문장은 고칠 키를 알려 준다", () => {
    const files = { "/p/main.ts": `${PROVIDER}\nmyProvider.languageModel('title-modle');` };
    const host = ts.createCompilerHost(OPTIONS);
    const read = host.getSourceFile.bind(host);
    host.getSourceFile = (name, version, ...rest) =>
      name in files ? ts.createSourceFile(name, files[name as keyof typeof files], version, true) : read(name, version, ...rest);
    const program = ts.createProgram(Object.keys(files), OPTIONS, host);
    const [signal] = detectNearMissKeys(program.getSourceFile("/p/main.ts")!, program.getTypeChecker());
    assert.match((signal!.message as { en: string }).en, /'title-model'/);
  });

  it("정의된 키, 멀리 다른 키, 숫자만 다른 키, 대소문자만 다른 키는 조용하다", () => {
    const lines = alarmLines({
      "/p/main.ts": `${PROVIDER}
const models = { 'dall-e-2': 1, 'Document': 2 };
declare function get(o: object, k: string): void;
myProvider.languageModel('chat-model-small');
myProvider.languageModel('completely-different');
const lookup = { 'gpt-model-2': 1, get(key: string) { return key; } };
lookup.get('gpt-model-3');
const kinds = { 'document': 1, get(key: string) { return key; } };
kinds.get('Document');`,
    });
    assert.deepEqual(lines, []);
  });

  it("식별자로 적은 옵션 키와는 견주지 않는다 (useForm의 defaultValues)", () => {
    const lines = alarmLines({
      "/p/main.ts": `declare function useForm(o: { defaultValues: object }): { getValues(name: string): unknown };
const form = useForm({ defaultValues: { name: "" } });
form.getValues('defaultValue');`,
    });
    assert.deepEqual(lines, []);
  });

  it("타입 정보가 없으면 묻지도 않는다", () => {
    const sourceFile = ts.createSourceFile("/p/main.ts", `${PROVIDER}\nmyProvider.languageModel('artifacts-model');`, ts.ScriptTarget.Latest, true);
    assert.deepEqual(detectNearMissKeys(sourceFile), []);
    assert.deepEqual(findNearMissKeySites(sourceFile), []);
  });

  it("한 글자 편집 거리", () => {
    assert.equal(oneEditApart("artifacts-model", "artifact-model"), true);
    assert.equal(oneEditApart("accesories", "accessories"), true);
    assert.equal(oneEditApart("title-modle", "title-model"), true);
    assert.equal(oneEditApart("chat-model", "chat-model"), false);
    assert.equal(oneEditApart("chat-model", "chat-modal-x"), false);
  });
});
