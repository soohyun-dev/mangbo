import { join } from "node:path";
import ts from "typescript";
import type { Localized } from "../signal.ts";
import { isProjectSource, type Snapshots } from "./typeBreaks.ts";

/**
 * 흐름 점검 3단계: 사람이 적어 둔 흐름이 이번 변경으로 끊겼는가.
 *
 * 흐름은 함수 이름의 사슬이다 (예: login → saveToken → authorizedFetch). 앞 단계 함수의 본문이
 * 다음 단계에 닿으면(호출·콜백으로 넘김·JSX 렌더) 이어져 있다고 본다. 다른 함수를 거쳐도 되며,
 * 거치는 함수는 MAX_HOPS개까지 따라간다.
 * 변경 전에는 이어져 있었는데 지금은 끊긴 연결만 경보한다.
 */
export interface Flow {
  name: string;
  /** "저장소 기준 경로#export 이름" */
  steps: string[];
}

export interface FlowBreak {
  /** 끊긴 연결의 앞 단계 선언 위치 (절대 경로) */
  file: string;
  line: number;
  message: Localized;
  /** 변경 전 경로에서 이번에 바뀐 첫 파일 (없으면 앞 단계 파일) */
  cause: string;
  /** 변경 전에 이어지던 경로 (앞 단계 → 거친 함수들 → 다음 단계, 절대 경로) */
  route: string[];
}

export interface FlowCheck {
  breaks: FlowBreak[];
  /** 흐름 설정 자체의 문제: 변경 전에도 없던 단계 등. 경보가 아니라 안내다 */
  problems: Localized[];
}

/** 거쳐 갈 함수 수: login → (handleSubmit → persist → writeStorage) → saveToken */
const MAX_HOPS = 3;

type Body = ts.Node;

interface Step {
  declaration: ts.Declaration;
  name: string;
}

function parseStep(step: string): { path: string; name: string } | undefined {
  const [path, name] = step.split("#");
  return path && name ? { path, name } : undefined;
}

function aliased(symbol: ts.Symbol | undefined, checker: ts.TypeChecker): ts.Symbol | undefined {
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

/** 단계를 선언으로: 그 파일이 export하는 이름 */
function resolveStep(program: ts.Program, projectDir: string, step: string): Step | undefined {
  const parsed = parseStep(step);
  if (!parsed) return undefined;
  const sourceFile = program.getSourceFile(join(projectDir, parsed.path));
  if (!sourceFile) return undefined;
  const checker = program.getTypeChecker();
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
  if (!moduleSymbol) return undefined;
  const exported = checker.getExportsOfModule(moduleSymbol).find((symbol) => symbol.name === parsed.name);
  const declaration = aliased(exported, checker)?.declarations?.[0];
  return declaration ? { declaration, name: parsed.name } : undefined;
}

/** 선언의 실행 본문: 함수 선언, 함수를 담은 const, 메서드, 클래스 */
function bodyOf(declaration: ts.Declaration): Body | undefined {
  if (ts.isFunctionLike(declaration) && "body" in declaration && declaration.body) return declaration.body;
  if (ts.isVariableDeclaration(declaration) && declaration.initializer) return declaration.initializer;
  if (ts.isClassDeclaration(declaration)) return declaration;
  return undefined;
}

function isProjectDeclaration(declaration: ts.Declaration): boolean {
  return isProjectSource(declaration.getSourceFile());
}

/**
 * from의 본문에서 to까지 닿는 가장 짧은 경로. 닿지 않으면 undefined.
 * 본문 안의 이름이 가리키는 프로젝트 함수를 너비 우선으로 따라간다.
 */
function reach(from: ts.Declaration, to: ts.Declaration, checker: ts.TypeChecker): ts.Declaration[] | undefined {
  const queue: ts.Declaration[][] = [[from]];
  const visited = new Set<ts.Declaration>([from]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    const body = bodyOf(path.at(-1)!);
    if (!body) continue;
    const next: ts.Declaration[] = [];
    let found = false;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isIdentifier(node)) {
        const declaration = aliased(checker.getSymbolAtLocation(node), checker)?.declarations?.[0];
        if (declaration === to) found = true;
        else if (declaration && !visited.has(declaration) && isProjectDeclaration(declaration) && bodyOf(declaration)) {
          visited.add(declaration);
          next.push(declaration);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(body);
    if (found) return [...path, to];
    if (path.length <= MAX_HOPS) for (const declaration of next) queue.push([...path, declaration]);
  }
  return undefined;
}

function lineOf(declaration: ts.Declaration): number {
  const sourceFile = declaration.getSourceFile();
  return sourceFile.getLineAndCharacterOfPosition(declaration.getStart(sourceFile)).line + 1;
}

export function findFlowBreaks(
  snapshots: Snapshots,
  projectDir: string,
  flows: Flow[],
  changedFiles: Set<string>,
): FlowCheck {
  const breaks: FlowBreak[] = [];
  const problems: Localized[] = [];
  const baseChecker = snapshots.base.getTypeChecker();
  const headChecker = snapshots.head.getTypeChecker();

  for (const flow of flows) {
    for (let index = 0; index + 1 < flow.steps.length; index++) {
      const [fromStep, toStep] = [flow.steps[index], flow.steps[index + 1]];
      const before = { from: resolveStep(snapshots.base, projectDir, fromStep), to: resolveStep(snapshots.base, projectDir, toStep) };
      if (!before.from || !before.to) {
        const step = !before.from ? fromStep : toStep;
        problems.push({
          en: `Flow \`${flow.name}\`: could not find ${step}`,
          ko: `흐름 \`${flow.name}\`: ${step}을(를) 찾지 못했다`,
        });
        continue;
      }
      const basePath = reach(before.from.declaration, before.to.declaration, baseChecker);
      if (!basePath) {
        problems.push({
          en: `Flow \`${flow.name}\`: \`${before.from.name}\` does not reach \`${before.to.name}\``,
          ko: `흐름 \`${flow.name}\`: \`${before.from.name}\`에서 \`${before.to.name}\`까지 이어지지 않는다`,
        });
        continue;
      }

      const files = basePath.map((declaration) => declaration.getSourceFile().fileName);
      const cause = files.find((file) => changedFiles.has(file)) ?? files[0];
      const now = { from: resolveStep(snapshots.head, projectDir, fromStep), to: resolveStep(snapshots.head, projectDir, toStep) };
      const missing = !now.from ? before.from : !now.to ? before.to : undefined;
      if (missing) {
        breaks.push({
          file: missing.declaration.getSourceFile().fileName,
          line: lineOf(missing.declaration),
          message: {
            en: `Step \`${missing.name}\` of flow \`${flow.name}\` is gone`,
            ko: `흐름 \`${flow.name}\`의 단계 \`${missing.name}\`이(가) 사라졌다`,
          },
          cause,
          route: files,
        });
        continue;
      }
      if (reach(now.from!.declaration, now.to!.declaration, headChecker)) continue;
      breaks.push({
        file: now.from!.declaration.getSourceFile().fileName,
        line: lineOf(now.from!.declaration),
        message: {
          en: `Flow \`${flow.name}\` is broken: \`${now.from!.name}\` no longer reaches \`${now.to!.name}\``,
          ko: `흐름 \`${flow.name}\`이 끊겼다: \`${now.from!.name}\`이(가) 더 이상 \`${now.to!.name}\`까지 이어지지 않는다`,
        },
        cause,
        route: files,
      });
    }
  }
  return { breaks, problems };
}
