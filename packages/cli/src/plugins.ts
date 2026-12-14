import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BUILTIN_RULES, type Rule, ruleProblem } from "../../detectors/src/index.ts";

/** 플러그인을 불러오지 못함: 망보는 경고하고 기본 규칙으로 순찰을 이어 간다 */
export class PluginError extends Error {}

/** 설정의 플러그인 이름을 불러올 주소로: 경로("./rules/x.js")는 저장소 기준, 아니면 저장소에 설치된 패키지 */
function moduleUrl(repoRoot: string, spec: string): string {
  if (spec.startsWith(".") || isAbsolute(spec)) return pathToFileURL(resolve(repoRoot, spec)).href;
  try {
    return pathToFileURL(createRequire(join(repoRoot, "package.json")).resolve(spec)).href;
  } catch {
    throw new PluginError(`${spec}: 저장소에 설치된 패키지를 찾지 못했다 (npm install -D ${spec})`);
  }
}

/** 모듈이 내보낸 규칙: default 또는 rules, 규칙 하나 또는 배열(룰 팩) */
function exportedRules(module: Record<string, unknown>, spec: string): unknown[] {
  const exported = module.default ?? module.rules;
  if (exported === undefined) throw new PluginError(`${spec}: default export(규칙 또는 규칙 배열)가 없다`);
  return Array.isArray(exported) ? exported : [exported];
}

export async function loadPluginRules(repoRoot: string, specs: string[]): Promise<Rule[]> {
  const rules: Rule[] = [];
  for (const spec of specs) {
    let module: Record<string, unknown>;
    try {
      module = (await import(moduleUrl(repoRoot, spec))) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof PluginError) throw error;
      throw new PluginError(`${spec}: 불러오지 못했다 (${(error as Error).message})`);
    }
    for (const candidate of exportedRules(module, spec)) {
      const problem = ruleProblem(candidate);
      if (problem) throw new PluginError(`${spec}: ${problem}`);
      rules.push(candidate as Rule);
    }
  }
  return rules;
}

/** 순찰할 규칙: 끈 기본 규칙을 빼고 플러그인 규칙을 더한다. id가 겹치면 거부한다 */
export function activeRules(plugins: Rule[], disabled: string[]): Rule[] {
  const rules = [...BUILTIN_RULES.filter((rule) => !disabled.includes(rule.id)), ...plugins];
  const seen = new Set<string>();
  for (const rule of rules) {
    if (seen.has(rule.id)) throw new PluginError(`규칙 id가 겹친다: ${rule.id}`);
    seen.add(rule.id);
  }
  return rules;
}
