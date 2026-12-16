import { chatJson, InvalidModelOutputError } from "../../runtime/src/ollama.ts";
import { cacheKey, type VerdictCache } from "./verdictCache.ts";

/**
 * 망보의 무전 보고: 확정된 경보 설명(모델이 영어로 쓴 실패 시나리오)을 짧은 한국어 한 문장으로 다듬는다.
 * 판정과 분리된 호출이라 판정 결과에는 영향이 없다. 실패하면 원문을 그대로 쓴다.
 */
const NARRATE_PROMPT = `You are Mangbo, a meerkat sentry who reports code alarms over the radio.
Rewrite the given failure scenario as ONE short, natural Korean sentence, like a Korean senior engineer
writing a terse incident note. End with "-다".
- Keep code identifiers and API names in backticks exactly as written.
- Use common Korean developer terms as-is: "reject", "처리되지 않은 reject", "언마운트", "cleanup",
  "로딩 상태", "메모리 누수", "sanitize", "XSS". Do not invent Korean words for them.
- Never use abbreviations that are not in the input (no "UPR", "NPE", "UB"). Spell the idea out in Korean.
- Say the trigger and what breaks for the user. Drop "e.g." details, speculation and advice.
- Translate the meaning, not word by word. At most 70 Korean characters.

Examples:
IN: If fetchUser rejects, the error is unhandled and the profile stays in the loading state forever.
OUT: \`fetchUser\`가 실패하면 처리되지 않은 reject가 되고 프로필이 로딩 상태에 멈춘다.
IN: If the dynamic import fails, the rejection is unhandled and escapes as an unhandled promise rejection.
OUT: 동적 \`import()\`가 실패하면 처리되지 않은 reject가 된다.
IN: The resize listener added to window is never removed on unmount, so handlers keep running after the component is gone.
OUT: 언마운트 뒤에도 \`window\`의 resize 리스너가 남아 핸들러가 계속 실행된다.`;

const NARRATE_SCHEMA = {
  type: "object",
  properties: { report: { type: "string", maxLength: 160 } },
  required: ["report"],
};

const HANGUL = /[가-힣]/;
/** 코드·영단어 뒤에 붙는 조사 앞의 띄어쓰기: "`x` 가" → "`x`가" */
const SPACED_PARTICLE = /([A-Za-z0-9_`)\]])\s+(이나|이|가|을|를|은|는|에서|에게|에|의|으로|로|와|과|도|만)(?=[\s.,]|$)/g;

/** 백틱 밖의 대문자 약어 */
const ACRONYM = /\b[A-Z]{2,6}\b/g;

/** 원문에 없는 약어를 지어냈는가: "UPR 오류"처럼 읽는 사람이 알 수 없는 말 */
export function inventsAcronym(report: string, source: string): boolean {
  const outsideCode = report.replace(/`[^`]*`/g, "");
  return (outsideCode.match(ACRONYM) ?? []).some((acronym) => !source.includes(acronym));
}

/** 작은 모델이 자주 틀리는 한국어 표기를 다듬는다 */
export function tidyKorean(text: string): string {
  return text.replace(SPACED_PARTICLE, "$1$2").replace(/\s{2,}/g, " ").trim();
}

/** 시도마다 온도를 올린다: 같은 온도로 다시 물으면 같은 실수를 되풀이한다 */
const ATTEMPT_TEMPERATURES = [0.2, 0.7, 0.9];

async function narrateOnce(scenario: string, model: string, temperature: number): Promise<string | undefined> {
  const { data } = await chatJson<{ report: string }>({
    model,
    system: NARRATE_PROMPT,
    user: scenario,
    schema: NARRATE_SCHEMA,
    temperature,
    contextTokens: 2048,
  });
  const report = tidyKorean(data.report);
  return HANGUL.test(report) && !inventsAcronym(report, scenario) ? report : undefined;
}

/** 한국어 한 문장으로. 쓸 만한 문장이 안 나오면 다시 묻고, 끝내 안 되면 원문을 쓴다 */
export async function narrateInKorean(scenario: string, model: string, cache?: VerdictCache): Promise<string> {
  if (HANGUL.test(scenario)) return scenario;
  if (!cache) return narrateNow(scenario, model);
  const key = cacheKey("narrate", model, scenario);
  const cached = cache.get<string>(key);
  if (cached) return cached;
  const report = await narrateNow(scenario, model);
  if (report !== scenario) cache.set(key, report);
  return report;
}

async function narrateNow(scenario: string, model: string): Promise<string> {
  try {
    for (const temperature of ATTEMPT_TEMPERATURES) {
      const report = await narrateOnce(scenario, model, temperature);
      if (report) return report;
    }
    return scenario;
  } catch (error) {
    if (error instanceof InvalidModelOutputError) return scenario;
    throw error;
  }
}
