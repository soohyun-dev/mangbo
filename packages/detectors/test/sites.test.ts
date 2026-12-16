import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HOLDOUT_CASES } from "../../eval/holdout/cases.ts";
import { CASES } from "../../eval/m0/cases.ts";
import { findSites, parseSource } from "../src/index.ts";

function sitesOf(code: string, ruleId: string) {
  return findSites(parseSource(code)).filter((site) => site.ruleId === ruleId);
}

describe("의심 지점 선정 원칙", () => {
  it("promise를 반환하거나 변수에 담으면 호출부 책임이라 지점이 아니다", () => {
    assert.deepEqual(sitesOf("function load() { return api.get().then(parse); }", "unhandled-promise"), []);
    assert.deepEqual(sitesOf("const request = api.get().then(parse);", "unhandled-promise"), []);
  });

  it("결과를 버리는 then 체인과 void 호출은 지점이다", () => {
    assert.equal(sitesOf("api.get().then(parse);", "unhandled-promise").length, 1);
    assert.equal(sitesOf("void save(text);", "unhandled-promise").length, 1);
  });

  it("같은 파일의 async 함수를 부르고 promise를 버리면 지점, 다른 파일의 함수나 await·return은 아니다", () => {
    const code = `import { remote } from "./api";
async function save(props: object) { await fetch("/x"); }
function onEvent(props: object) {
  save(props);
  remote(props);
}
async function awaited(props: object) { await save(props); }
function returned(props: object) { return save(props); }`;
    assert.deepEqual(sitesOf(code, "unhandled-promise").map((site) => site.startLine), [4]);
  });

  it("handleSubmit으로 감싼 async 핸들러의 try 밖 await도 지점이다 (react-hook-form, dub)", () => {
    const code = `function Form() {
  return <form onSubmit={handleSubmit(async (data) => {
    const res = await fetch("/api/invites", { method: "POST" });
  })} />;
}`;
    assert.equal(sitesOf(code, "unhandled-promise").length, 1);
  });

  it("명령줄 스크립트(scripts/, #!)의 promise는 지점이 아니다: 실패하면 Node가 알리고 끝난다 (documenso)", () => {
    const code = "const generate = async () => { await fetch('/a'); };\nvoid generate();";
    const promiseSites = (fileName: string, text = code) =>
      findSites(parseSource(text, fileName)).filter((site) => site.ruleId === "unhandled-promise");
    assert.deepEqual(promiseSites("packages/app-tests/scripts/generate-pdf.ts"), []);
    assert.deepEqual(promiseSites("bin/run.ts", `#!/usr/bin/env node\n${code}`), []);
    assert.equal(promiseSites("src/app/page.tsx").length, 1);
  });

  it("이벤트 핸들러 async 함수의 try 밖 await는 지점이고, try 안이면 아니다", () => {
    const unguarded = `const save = async () => { await api.save(); };
const view = <button onClick={save}>저장</button>;`;
    const guarded = `const save = async () => { try { await api.save(); } catch { notify(); } };
const view = <button onClick={save}>저장</button>;`;
    assert.equal(sitesOf(unguarded, "unhandled-promise").length, 1);
    assert.deepEqual(sitesOf(guarded, "unhandled-promise"), []);
  });

  it("useEffect 밖의 등록이나 등록 없는 effect는 지점이 아니다", () => {
    assert.deepEqual(sitesOf("function subscribe(fn) { window.addEventListener('x', fn); }", "effect-cleanup"), []);
    assert.deepEqual(sitesOf("useEffect(() => { document.title = title; }, [title]);", "effect-cleanup"), []);
  });

  it("한 번 실행되는 타이머만 있는 effect는 지점이 아니다", () => {
    assert.deepEqual(sitesOf("useEffect(() => { setTimeout(done, 300); }, []);", "effect-cleanup"), []);
  });

  it("문자열 상수, 보간 없는 템플릿, import 값, sanitize 결과는 HTML 지점이 아니다", () => {
    const trusted = `import terms from "./terms.html?raw";
const NOTICE = "<b>점검</b>";
const SCRIPT = \`(function(){})()\`;
const clean = DOMPurify.sanitize(input);
const a = <div dangerouslySetInnerHTML={{ __html: NOTICE }} />;
const b = <div dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
const c = <div dangerouslySetInnerHTML={{ __html: terms }} />;
const d = <div dangerouslySetInnerHTML={{ __html: clean }} />;`;
    assert.deepEqual(sitesOf(trusted, "html-injection"), []);
  });

  it("매개변수나 보간 템플릿이 HTML로 들어가면 지점이다", () => {
    assert.equal(sitesOf("el.innerHTML = `<h2>${query}</h2>`;", "html-injection").length, 1);
    assert.equal(sitesOf("list.insertAdjacentHTML('beforeend', html);", "html-injection").length, 1);
  });
});

describe("버그 케이스는 모두 지점이 잡힌다 (M0 + holdout)", () => {
  for (const evalCase of [...CASES, ...HOLDOUT_CASES].filter((candidate) => candidate.buggy)) {
    it(`${evalCase.id} ${evalCase.note}`, () => {
      assert.ok(sitesOf(evalCase.code, evalCase.ruleId).length > 0);
    });
  }
});

describe("지점 중복", () => {
  it("void와 then 체인으로 두 번 잡히는 같은 줄은 한 번만 묻는다", () => {
    const sites = findSites(parseSource(`function f() { void load().then((x) => use(x)); }`));
    assert.equal(sites.filter((site) => site.ruleId === "unhandled-promise").length, 1);
  });
});
