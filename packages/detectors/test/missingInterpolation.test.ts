import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSource } from "../src/ast.ts";
import { detectMissingInterpolation, findMissingInterpolationSites } from "../src/missingInterpolation.ts";

function alarmLines(code: string): number[] {
  const sourceFile = parseSource(code, "pages/a.tsx");
  const lines = detectMissingInterpolation(sourceFile).map((signal) => signal.line);
  assert.deepEqual(findMissingInterpolationSites(sourceFile).map((site) => site.startLine), lines);
  return lines;
}

function englishMessage(code: string): string {
  const [signal] = detectMissingInterpolation(parseSource(code, "pages/a.tsx"));
  return (signal!.message as { en: string }).en;
}

describe("missing-interpolation: 값 대신 변수 이름이 글자로 남았는가", () => {
  it("쿼리 값 자리에 키를 품은 변수 이름이 그대로 있으면 경보 (documenso 38a82797 이전)", () => {
    const code = `export async function getServerSideProps(context: any) {
  const recipientToken = context.query.token;
  const recipient = await getRecipient(recipientToken);
  return {
    redirect: {
      destination: \`/documents/\${recipient.Document.id}/signed?token=recipientToken\`,
    },
  };
}`;
    assert.deepEqual(alarmLines(code), [6]);
  });

  it("따옴표 속 `${name}`은 백틱으로 바꾸라고 한다", () => {
    const code = `const API_URL = process.env.API_URL;
export async function load() {
  return fetch('\${API_URL}/api/quizzes');
}`;
    assert.deepEqual(alarmLines(code), [3]);
    assert.match(englishMessage(code), /Use backticks/);
  });

  it("따옴표 속 `${this.x}`·`${process.env.X}`도 경보한다", () => {
    const code = `class A { notify() { show({ message: '\${this.changeMessage}' }); } }
const base = '\${process.env.NEXT_PUBLIC_API}/v1';`;
    assert.deepEqual(alarmLines(code), [1, 2]);
  });

  it("템플릿 속 `{name}`·`-$name`·`\\${name}`도 경보하고, 긴 템플릿은 그 글자가 있는 줄을 가리킨다", () => {
    const code = `function render(current, newPhase, tenantId, stats) {
  console.error(\`Invalid transition: \${current} -> {newPhase}\`);
  const dir = \`session-$tenantId\`;
  return \`<div>
    <div class="num">\\\${stats.total}</div>
  </div>\`;
}`;
    assert.deepEqual(alarmLines(code), [2, 3, 5]);
    assert.match(englishMessage(`function f(stats) { return \`<b>\\\${stats.total}</b>\`; }`), /Remove the backslash/);
    assert.match(englishMessage(`function f(a, name) { return \`\${a} {name}\`; }`), /Write `\$\{name\}`/);
  });

  it("보이지 않는 이름, 자리표시자 문법, 바르게 쓴 곳은 조용하다", () => {
    const code = `function a(jobTitle, id) { return fetch(\`/people/\${id}?fields=jobTitle\`); }
function b(id) { return \`/items/\${id}?sort=createdAt\`; }
function c(startDate) { return sql\`select * where d >= {{startDate}} and x = \${1}\`; }
function d(startDate) { return \`where d >= {startDate:DateTime} and x = \${1}\`; }
function e(token) { return \`/x/\${e}?token=\${token}\`; }
function f(name) { return \`\${a}\${name}\`; }
function g(field) { return \`\${a} {fieldName}\`; }
function h(name) { return 'Hello \${userName}'; }
function i(id, skip) { return \`query ($id: ID!) { items(id: $id, skip: $skip) }\`; }
function j(ref) { return \`{"$ref": "#/defs/x"}\`; }
function k(s) { return s.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); }`;
    assert.deepEqual(alarmLines(code), []);
  });

  it("코드를 만드는 문자열은 조용하다: 안쪽 템플릿, JSX, 이름을 선언하는 코드, 경로 토큰", () => {
    const code = `function a(path) { return \`const path = 1; console.warn(\\\`Module "\\\${path}" is external\\\`)\`; }
function b(i) { return \`const i = \${i};\\n<span>{i}</span>\`; }
function c(value) { return \`use \${a}={value} instead\`; }
function d(projectRoot, distDir) { return [\`{projectRoot}/\${distDir}\`]; }
function e(version) { return 'accept((mod) => log.push(\`\${version}\`))'; }`;
    assert.deepEqual(alarmLines(code), []);
  });
});
