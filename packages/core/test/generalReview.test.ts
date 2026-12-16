import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { setModelServer } from "../../runtime/src/ollama.ts";
import { parseFileDiffs } from "../../cli/src/diff.ts";
import { alignSuggestion, generalReview, isGeneric, isReviewable, rankComments, renderDiff, type ReviewComment } from "../src/generalReview.ts";

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@
 export function f(input: string) {
-  if (input === "x") return;
+  if (input === "") return;
+  send(input);
   done();
 }
`;

describe("diff 읽기", () => {
  it("새 파일 줄 번호와 표시를 붙인다", () => {
    const [change] = parseFileDiffs(DIFF);
    assert.equal(change.file, "src/a.ts");
    assert.equal(change.added, 2);
    assert.equal(change.removed, 1);
    assert.equal(renderDiff(change), ["1   export function f(input: string) {", "  -   if (input === \"x\") return;", "2 +   if (input === \"\") return;", "3 +   send(input);", "4     done();", "5   }"].join("\n"));
  });

  it("잠금 파일·빌드 결과·이미지는 리뷰하지 않는다", () => {
    for (const file of ["package-lock.json", "web/pnpm-lock.yaml", "dist/a.js", "a.min.js", "logo.svg", "__snapshots__/x.snap"]) assert.equal(isReviewable(file), false, file);
    for (const file of ["src/App.vue", "Main.java", "app/page.tsx", "styles.css"]) assert.equal(isReviewable(file), true, file);
  });
});

describe("의견 거르기", () => {
  it("구체적인 문제가 없는 일반론은 버린다", () => {
    assert.equal(isGeneric("Consider adding error handling here."), true);
    assert.equal(isGeneric("This new branch should have a unit test to cover it."), true);
    assert.equal(isGeneric("If this logic moves to the parent, the effect will break."), true);
    assert.equal(isGeneric("This might cause unnecessary re-renders."), true);
    assert.equal(isGeneric("`input === \"\"` lets a whitespace-only message through, so `send` posts an empty message. Use `!input.trim()`."), false);
  });

  it("제안 코드는 원래 줄의 들여쓰기를 따르고, 원래와 같으면 버린다", () => {
    assert.equal(alignSuggestion('if (!input.trim()) return;', '  if (input === "") return;'), "  if (!input.trim()) return;");
    assert.equal(alignSuggestion("if (a) {\n  b();\n}", "    x"), "    if (a) {\n      b();\n    }");
    assert.equal(alignSuggestion('  if (input === "") return;', '  if (input === "") return;'), undefined);
  });

  it("중요도, 분류 순으로 상한까지", () => {
    const comment = (importance: ReviewComment["importance"], category: ReviewComment["category"], line: number): ReviewComment => ({ file: "a.ts", line, importance, category, body: "x" });
    const ranked = rankComments([comment("low", "bug", 1), comment("high", "maintainability", 2), comment("high", "security", 3), comment("medium", "bug", 4)], 3);
    assert.deepEqual(ranked.map((item) => item.line), [3, 2, 4]);
  });
});

/** 가짜 OpenAI 호환 모델: 시스템 프롬프트를 보고 파일 리뷰·검증·요약에 맞는 답을 준다 */
describe("전반 리뷰 흐름", () => {
  let server: Server;
  const verified: string[] = [];
  before(async () => {
    server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => (text += chunk));
      request.on("end", () => {
        const body = JSON.parse(text);
        const system: string = body.messages[0].content;
        const user: string = body.messages[1].content;
        let answer: object;
        if (system.startsWith("You check")) {
          verified.push(user);
          answer = { reason: "", verdict: user.includes("whitespace") ? "keep" : "drop" };
        } else if (system.startsWith("You write the summary")) {
          answer = { overview: "Sends the input unless it is empty." };
        } else {
          answer = {
            change: "Sends the input after an empty check.",
            comments: [
              { line: 2, category: "bug", importance: "high", body: "`input === \"\"` lets a whitespace-only message through, so `send` posts an empty message.", suggestion: "if (!input.trim()) return;" },
              { line: 3, category: "maintainability", importance: "medium", body: "The call to `send` duplicates the call in `g`, and the two will drift apart when one changes.", suggestion: "" },
              { line: 3, category: "performance", importance: "low", body: "Calling `send` here on every input re-sends the same payload when the user types quickly twice.", suggestion: "" },
              { line: 4, category: "bug", importance: "high", body: "Line 4 is unchanged, so this comment is not about this change at all, really.", suggestion: "" },
              { line: 3, category: "bug", importance: "medium", body: "Consider adding error handling.", suggestion: "" },
            ],
          };
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    setModelServer(`http://localhost:${(server.address() as AddressInfo).port}/v1`);
  });
  after(() => {
    setModelServer(undefined);
    server.close();
  });

  it("세 번 묻고, 바뀐 줄이 아닌 의견·일반론·낮은 중요도는 버리고, 검증을 통과한 것만 남긴다", async () => {
    const review = await generalReview(parseFileDiffs(DIFF), { model: "m", language: "en" });
    assert.equal(review.overview, "Sends the input unless it is empty.");
    assert.deepEqual(review.files.map((file) => file.change), ["Sends the input after an empty check."]);
    assert.equal(verified.length, 2);
    assert.equal(review.dropped, 1);
    assert.equal(review.comments.length, 1);
    assert.equal(review.comments[0].line, 2);
    assert.equal(review.comments[0].suggestion, "  if (!input.trim()) return;");
  });
});

describe("세 번 묻기", () => {
  let server: Server;
  let fileCalls = 0;
  before(async () => {
    server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => (text += chunk));
      request.on("end", () => {
        const system: string = JSON.parse(text).messages[0].content;
        let answer: object;
        if (system.startsWith("You check")) answer = { reason: "", verdict: "keep" };
        else if (system.startsWith("You write the summary")) answer = { overview: "o" };
        else {
          fileCalls++;
          // 한 번만 나오는 추측과, 매번(줄 번호가 한 줄 흔들려도) 나오는 지적
          const steady = { line: fileCalls === 2 ? 3 : 2, category: "bug", importance: "high", body: "`input === \"\"` lets a whitespace-only message through, so `send` posts it.", suggestion: "" };
          const once = { line: 3, category: "security", importance: "high", body: "An attacker could send a crafted string that reaches the server without any validation at all.", suggestion: "" };
          answer = { change: "c", comments: fileCalls === 1 ? [steady, once] : [steady] };
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    setModelServer(`http://localhost:${(server.address() as AddressInfo).port}/v1`);
  });
  after(() => {
    setModelServer(undefined);
    server.close();
  });

  it("두 번 이상 같은 줄(±1)을 짚은 의견만 남는다", async () => {
    const review = await generalReview(parseFileDiffs(DIFF), { model: "m", language: "en" });
    assert.equal(fileCalls, 3);
    assert.deepEqual(review.comments.map((comment) => `${comment.line} ${comment.category}`), ["2 bug"]);
  });
});
