import type ts from "typescript";
import {
  detectInSource,
  findSites,
  type Severity,
  type Signal,
  type Site,
  siteSeverity,
} from "../../detectors/src/index.ts";
import type { AlarmKind } from "./finding.ts";
import { judge, type JudgeOptions, type JudgeResult } from "./judge.ts";

export interface SiteAssessment extends JudgeResult {
  site: Site;
  /** 경미한 경보는 따로 보여 주고 push를 막지 않는다 */
  severity: Severity;
  decidedBy: "detector" | "model";
  signal?: Signal;
}

export interface AssessOptions extends JudgeOptions {
  /** 결정론 탐지기 신호를 먼저 적용할지. 끄면 모든 지점을 LLM이 판정한다. */
  useDetectors: boolean;
  /** 이 룰들의 지점만 판정한다. 없으면 모든 룰. */
  ruleIds?: string[];
  /** 이 조건을 만족하는 지점만 판정한다 (예: 이번 변경과 겹치는 지점). */
  siteFilter?: (site: Site) => boolean;
}

const RULE_ALARMS: Record<string, AlarmKind> = {
  "effect-cleanup": "latent",
  "html-injection": "sky",
  "unhandled-promise": "ground",
};

/** 지점 안에 있는 같은 룰의 신호 중 경보를 우선한다: 버그가 확실한 구조가 하나라도 있으면 경보다. */
function decisiveSignal(signals: Signal[], site: Site): Signal | undefined {
  const inSite = signals.filter(
    (signal) => signal.ruleId === site.ruleId && site.startLine <= signal.line && signal.line <= site.endLine,
  );
  return inSite.find((signal) => signal.kind === "alarm") ?? inSite.find((signal) => signal.kind === "safe");
}

function fromSignal(site: Site, signal: Signal, severity: Severity): SiteAssessment {
  const confirmed = signal.kind === "alarm";
  return {
    site,
    confirmed,
    votesCast: 0,
    failureScenario: confirmed ? signal.message : "",
    elapsedMs: 0,
    decidedBy: "detector",
    signal,
    severity,
  };
}

/**
 * 파일 하나를 판정한다.
 * 1. 결정론으로 의심 지점을 고른다. 지점이 없으면 묻지 않는다.
 * 2. 지점에 탐지기 신호가 있으면 그대로 쓴다.
 * 3. 나머지 지점만 LLM에게 그 지점에 맞춘 좁은 질문으로 묻는다.
 */
export async function assessSource(
  sourceFile: ts.SourceFile,
  options: AssessOptions,
  checker?: ts.TypeChecker,
): Promise<SiteAssessment[]> {
  const signals = options.useDetectors ? detectInSource(sourceFile, checker) : [];
  const code = sourceFile.getFullText();
  const assessments: SiteAssessment[] = [];

  const sites = findSites(sourceFile)
    .filter((site) => !options.ruleIds || options.ruleIds.includes(site.ruleId))
    .filter((site) => !options.siteFilter || options.siteFilter(site));
  for (const site of sites) {
    const severity = siteSeverity(sourceFile, site, checker);
    const signal = decisiveSignal(signals, site);
    if (signal) {
      assessments.push(fromSignal(site, signal, severity));
      continue;
    }
    const candidate = {
      ruleId: site.ruleId,
      alarm: RULE_ALARMS[site.ruleId] ?? "ground",
      location: { file: sourceFile.fileName, startLine: site.startLine, endLine: site.endLine },
      question: site.question,
    };
    const result = await judge(candidate, code, options);
    assessments.push({ site, ...result, decidedBy: "model", severity });
  }

  return assessments;
}
