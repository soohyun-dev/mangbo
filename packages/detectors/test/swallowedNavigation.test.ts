import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSource } from "../src/ast.ts";
import { detectSwallowedNavigation, findSwallowedNavigationSites } from "../src/swallowedNavigation.ts";

function signals(code: string) {
  return detectSwallowedNavigation(parseSource(code, "app/page.tsx")).map(({ kind, line }) => ({ kind, line }));
}

describe("swallowed-navigation: try 안의 redirect()를 catch가 삼키는가", () => {
  it("catch가 삼키면 경보 (openstatus onboarding, fc505eca 이전)", () => {
    const code = `import { redirect } from "next/navigation";
function tryRedirectToCallback(callbackUrl: string | null): void {
  if (!callbackUrl) return;
  try {
    const target = new URL(callbackUrl, "http://_");
    if (target.pathname !== "/") {
      redirect(target.pathname);
    }
  } catch {
    // malformed — fall through
  }
}`;
    assert.deepEqual(signals(code), [{ kind: "alarm", line: 7 }]);
  });

  it("서버 액션에서 로그만 남기고 삼켜도 경보, 별칭 import도 따라간다", () => {
    const code = `"use server";
import { redirect as go, notFound } from "next/navigation";
export async function save(form: FormData) {
  try {
    await db.save(form);
    go("/done");
  } catch (error) {
    console.error(error);
    return { error: "failed" };
  }
}`;
    assert.deepEqual(signals(code), [{ kind: "alarm", line: 6 }]);
  });

  it("catch가 다시 던지거나 Next 에러를 가려내면 안전", () => {
    for (const handler of [
      "console.error(error); throw error;",
      "unstable_rethrow(error); return null;",
      "if (isRedirectError(error)) throw error; return null;",
      "if (error.digest?.startsWith('NEXT_REDIRECT')) throw error;",
    ]) {
      const code = `import { redirect } from "next/navigation";
export async function action() {
  try {
    redirect("/x");
  } catch (error) {
    ${handler}
  }
}`;
      assert.deepEqual(signals(code), [{ kind: "safe", line: 4 }], handler);
    }
  });

  it("catch에서 같은 함수를 다시 부르면 흐름은 그대로다 (formbricks signup)", () => {
    const code = `import { notFound } from "next/navigation";
export default async function Page() {
  try {
    const invite = await getInvite();
    if (!invite) notFound();
  } catch {
    notFound();
  }
}`;
    assert.deepEqual(signals(code), [{ kind: "safe", line: 5 }]);
  });

  it("지점이 아닌 것: try 밖, catch 없는 try, 중첩 함수 안, next/navigation이 아닌 redirect", () => {
    const code = `import { redirect } from "next/navigation";
import { redirect as expressRedirect } from "./server";
export async function a() {
  try { await save(); } catch { return; }
  redirect("/done");
}
export async function b() {
  try { redirect("/x"); } finally { cleanup(); }
}
export async function c() {
  try { setTimeout(() => redirect("/later"), 10); } catch {}
}
export async function d() {
  try { expressRedirect("/x"); } catch {}
}`;
    assert.deepEqual(findSwallowedNavigationSites(parseSource(code, "app/page.tsx")), []);
  });
});
