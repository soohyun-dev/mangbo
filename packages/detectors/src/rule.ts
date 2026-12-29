import ts from "typescript";
import { detectContainedPromises } from "./containedPromise.ts";
import { detectEffectCleanupPairs } from "./effectCleanupPairs.ts";
import { detectEffectReturnsSubscription } from "./effectReturnsSubscription.ts";
import { detectInlineListenerRemoval } from "./inlineListenerRemoval.ts";
import { detectMissingRejectionPaths, promiseSiteSeverity, type Severity } from "./rejectionPath.ts";
import { detectEscapedHtml } from "./escapedHtml.ts";
import { detectHandledByReceiver } from "./handledByReceiver.ts";
import { detectSerializedDomHtml } from "./serializedDomHtml.ts";
import type { Message, Signal, SignalKind } from "./signal.ts";
import { findEffectSites } from "./sites/effectSites.ts";
import { findHtmlSinkSites } from "./sites/htmlSinkSites.ts";
import { findPromiseSites } from "./sites/promiseSites.ts";
import { findRedirectSites } from "./sites/redirectSites.ts";
import type { Site } from "./sites/site.ts";
import { detectSwallowedNavigation, findSwallowedNavigationSites } from "./swallowedNavigation.ts";
import { detectDiscardedDebounce, findDiscardedDebounceSites } from "./discardedDebounce.ts";
import { detectNearMissKeys, findNearMissKeySites } from "./nearMissKey.ts";
import { detectInvertedGuards, findInvertedGuardSites } from "./invertedGuard.ts";
import { detectMissingInterpolation, findMissingInterpolationSites } from "./missingInterpolation.ts";
import { detectInvalidNesting, findInvalidNestingSites } from "./invalidNesting.ts";
import { detectUnawaitedPromiseInTry } from "./unawaitedPromiseInTry.ts";

/** 🦅 보안·유출 / 🐍 크래시·손상 / 🦂 잠복(레이스·누수) */
export type AlarmKind = "sky" | "ground" | "latent";

/**
 * 규칙이 받는 도구. 플러그인은 자기 typescript를 import하지 말고 이 `ts`를 쓴다:
 * 망보가 만든 AST와 같은 판이어야 노드 판별이 맞는다.
 */
export interface RuleContext {
  ts: typeof ts;
  /** 프로젝트 타입 정보. tsconfig가 없으면 undefined */
  checker?: ts.TypeChecker;
}

/** 규칙이 돌려주는 의심 지점: ruleId는 망보가 채운다 */
export type RuleSite = Omit<Site, "ruleId">;

/** 규칙이 돌려주는 구조 신호: ruleId·detectorId는 망보가 채운다 */
export interface RuleSignal {
  kind: SignalKind;
  line: number;
  /** 문자열 하나, 또는 { en, ko } */
  message: Message;
}

/**
 * 망보 규칙 하나. 기본 규칙과 플러그인 규칙이 같은 모양이다.
 * 1. sites: 모델에게 물을 위치와 그 위치에 맞춘 좁은 질문. 지점이 없으면 묻지 않는다.
 * 2. detect: 구조만으로 확실할 때 내는 신호. alarm이면 모델 없이 경보, safe면 모델 없이 기각.
 * 3. severity: minor면 따로 보여 주고 push를 막지 않는다. 기본 critical.
 */
export interface Rule {
  id: string;
  alarm: AlarmKind;
  sites(sourceFile: ts.SourceFile, context: RuleContext): RuleSite[];
  detect?(sourceFile: ts.SourceFile, context: RuleContext): RuleSignal[];
  severity?(sourceFile: ts.SourceFile, site: RuleSite, context: RuleContext): Severity;
}

type Detector = (sourceFile: ts.SourceFile, checker?: ts.TypeChecker) => Signal[];

/** 기본 규칙의 탐지기 묶음을 규칙의 detect로 */
function detectWith(...detectors: Detector[]): NonNullable<Rule["detect"]> {
  return (sourceFile, { checker }) => detectors.flatMap((detector) => detector(sourceFile, checker));
}

export const BUILTIN_RULES: Rule[] = [
  {
    id: "effect-cleanup",
    alarm: "latent",
    sites: (sourceFile) => findEffectSites(sourceFile),
    detect: detectWith(detectInlineListenerRemoval, detectEffectReturnsSubscription, detectEffectCleanupPairs),
  },
  {
    id: "unhandled-promise",
    alarm: "ground",
    sites: (sourceFile) => findPromiseSites(sourceFile),
    detect: detectWith(detectUnawaitedPromiseInTry, detectContainedPromises, detectHandledByReceiver, detectMissingRejectionPaths),
    severity: (sourceFile, site, { checker }) => promiseSiteSeverity(sourceFile, site.startLine, checker),
  },
  {
    id: "html-injection",
    alarm: "sky",
    sites: (sourceFile) => findHtmlSinkSites(sourceFile),
    detect: detectWith(detectSerializedDomHtml, detectEscapedHtml),
  },
  {
    id: "open-redirect",
    alarm: "sky",
    sites: (sourceFile) => findRedirectSites(sourceFile),
  },
  {
    id: "swallowed-navigation",
    alarm: "ground",
    sites: (sourceFile) => findSwallowedNavigationSites(sourceFile),
    detect: detectWith(detectSwallowedNavigation),
  },
  {
    id: "discarded-debounce",
    alarm: "ground",
    sites: (sourceFile) => findDiscardedDebounceSites(sourceFile),
    detect: detectWith(detectDiscardedDebounce),
  },
  {
    id: "near-miss-key",
    alarm: "ground",
    sites: (sourceFile, { checker }) => findNearMissKeySites(sourceFile, checker),
    detect: detectWith(detectNearMissKeys),
  },
  {
    id: "inverted-guard",
    alarm: "ground",
    sites: (sourceFile) => findInvertedGuardSites(sourceFile),
    detect: detectWith(detectInvertedGuards),
  },
  {
    id: "missing-interpolation",
    alarm: "ground",
    sites: (sourceFile) => findMissingInterpolationSites(sourceFile),
    detect: detectWith(detectMissingInterpolation),
  },
  {
    id: "invalid-nesting",
    alarm: "ground",
    sites: (sourceFile, { checker }) => findInvalidNestingSites(sourceFile, checker),
    detect: detectWith(detectInvalidNesting),
    // 화면은 대개 그대로 나온다: 하이드레이션을 다시 하거나 콘솔 오류로 끝난다
    severity: () => "minor",
  },
];

/** 같은 룰·같은 범위의 지점은 하나만 묻는다. `void p.then(...)`은 void와 then 체인 양쪽에서 잡힌다. */
function uniqueSites(sites: Site[]): Site[] {
  const seen = new Set<string>();
  return sites.filter((site) => {
    const key = `${site.ruleId}:${site.startLine}:${site.endLine}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function ruleContext(checker?: ts.TypeChecker): RuleContext {
  return { ts, checker };
}

export function sitesOf(rules: Rule[], sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Site[] {
  const context = ruleContext(checker);
  return uniqueSites(rules.flatMap((rule) => rule.sites(sourceFile, context).map((site) => ({ ...site, ruleId: rule.id }))));
}

export function signalsOf(rules: Rule[], sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  const context = ruleContext(checker);
  return rules.flatMap((rule) =>
    (rule.detect?.(sourceFile, context) ?? []).map((signal) => ({
      detectorId: (signal as Partial<Signal>).detectorId ?? rule.id,
      ...signal,
      ruleId: rule.id,
    })),
  );
}

export function severityOfSite(rule: Rule | undefined, sourceFile: ts.SourceFile, site: Site, checker?: ts.TypeChecker): Severity {
  return rule?.severity?.(sourceFile, site, ruleContext(checker)) ?? "critical";
}

const ALARM_KINDS = new Set<string>(["sky", "ground", "latent"]);

/** 플러그인이 내보낸 값이 규칙인지 확인한다. 아니면 무엇이 틀렸는지 알려 준다. */
export function ruleProblem(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return "규칙은 객체여야 한다";
  const rule = value as Partial<Rule>;
  if (typeof rule.id !== "string" || !/^[a-z0-9][a-z0-9-/]*$/.test(rule.id)) return "id는 소문자·숫자·하이픈 문자열이어야 한다";
  if (!ALARM_KINDS.has(rule.alarm as string)) return `${rule.id}: alarm은 sky·ground·latent 중 하나여야 한다`;
  if (typeof rule.sites !== "function") return `${rule.id}: sites 함수가 없다`;
  if (rule.detect !== undefined && typeof rule.detect !== "function") return `${rule.id}: detect는 함수여야 한다`;
  if (rule.severity !== undefined && typeof rule.severity !== "function") return `${rule.id}: severity는 함수여야 한다`;
  return undefined;
}
