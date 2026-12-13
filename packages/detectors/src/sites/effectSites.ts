import ts from "typescript";
import { calleeName, isFunctionLiteral, lineOf, visitDescendants } from "../ast.ts";
import type { Site } from "./site.ts";

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect"]);
/**
 * 정리가 필요한 등록. 한 번 실행하고 끝나는 타이머(setTimeout, requestAnimationFrame)는
 * 스스로 끝나므로 넣지 않는다.
 */
const REGISTRATION_NAMES = /^(addEventListener|setInterval|subscribe|listen|watch|observe|on[A-Z]\w*)$/;

/** useEffect 안에서 리스너·인터벌·구독을 등록하는 곳마다 지점 하나. 등록이 없는 effect는 묻지 않는다. */
export function findEffectSites(sourceFile: ts.SourceFile): Site[] {
  const sites: Site[] = [];

  visitDescendants(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !EFFECT_HOOKS.has(calleeName(node) ?? "")) return;
    const callback = node.arguments[0];
    if (!isFunctionLiteral(callback)) return;

    const registrations: string[] = [];
    visitDescendants(callback.body, (child) => {
      if (ts.isCallExpression(child) && REGISTRATION_NAMES.test(calleeName(child) ?? "")) {
        registrations.push(`line ${lineOf(sourceFile, child)}: ${child.getText(sourceFile)}`);
      }
    });
    if (registrations.length === 0) return;

    sites.push({
      ruleId: "effect-cleanup",
      startLine: lineOf(sourceFile, node),
      endLine: sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
      question: `This useEffect registers:
${registrations.map((registration) => `- ${registration}`).join("\n")}
When the component unmounts or the effect re-runs, is at least one of these registrations
NOT removed on some path (missing cleanup, cleanup only on some branches, or cleanup that
passes a different function/object than the one registered)?`,
    });
  });

  return sites;
}
