import type { AlarmKind, Language } from "../../detectors/src/index.ts";

/**
 * 망보가 화면에 쓰는 모든 문장. 언어마다 같은 모양을 채운다.
 * 망보의 말투(무전 보고처럼 짧고 건조하게)는 두 언어 모두 지킨다.
 */
export interface Messages {
  alarmLabel: Record<AlarmKind, string>;
  decidedByStructure: string;
  votes: (count: number) => string;
  burrowMap: string;

  patrol: (files: number, lines: number) => string;
  seconds: (seconds: string) => string;
  breakSummary: (files: number, places: number, message: string) => string;
  morePlaces: (count: number) => string;
  minorHeader: (count: number) => string;
  minorSummary: (count: number) => string;
  alarmTotal: (count: number) => string;
  allQuiet: string;
  reviewSummaryTitle: string;
  reviewFiles: (count: number) => string;
  reviewFileHeader: string;
  reviewChangeHeader: string;
  reviewCommentsTitle: (count: number) => string;
  reviewNoComments: string;
  reviewLargeFile: string;
  reviewCategory: Record<"bug" | "security" | "performance" | "maintainability", string>;
  reviewImportance: Record<"high" | "medium" | "low", string>;
  reviewInlineFooter: string;
  reviewProgress: (done: number, total: number) => string;
  streak: (count: number) => string;

  plainChecked: (files: number, lines: number) => string;
  plainNotice: string;
  plainCritical: string;
  plainMinor: string;
  plainBreak: (cause: string, places: number, message: string) => string;
  plainTotal: (count: number) => string;

  markdownTitle: string;
  /** PR 코멘트의 단계별 망보 그림 설명 */
  stateAlt: { alert: string; warning: string; safe: string };

  usage: (base: string, model: string) => string;
  pluginFallback: (reason: string) => string;
  modelUnreachable: (url: string) => string;
  patrolSkipped: string;
  offlineFallback: string;
  offlineModelMissing: (model: string) => string;
  modelTooBig: (model: string, modelGb: number, memoryGb: number) => string;
  patrolFailed: string;
  ollamaInstall: string;
  modelReady: (model: string) => string;
  modelMissing: (model: string) => string;
  hookRemoved: string;
  workflowWritten: (path: string, updated: boolean) => string;
  skillWritten: (path: string, updated: boolean) => string;
  stopHookWritten: (path: string, already: boolean) => string;
  agentFileSkipped: (path: string, reason: "foreign" | "invalid") => string;
  agentNextSteps: string;
  baseMissing: (base: string) => string;
  workflowSkipped: (path: string) => string;
  workflowNextSteps: (label: string) => string;
  hostedNextSteps: string;
  postFailed: (reason: string) => string;
  noHook: string;
  hookInstalled: (path: string) => string;
  hookScope: (base: string) => string;
  hookSkippedHooksPath: (setting: string) => string;
  hookSkippedExisting: string;
  hookManual: (command: string) => string;
  modelNotReady: string;
  posted: (pr: number, created: boolean) => string;
  inlinePosted: (count: number) => string;
  inlineFailed: (reason: string) => string;
  threadResolved: (commit: string) => string;
  threadsResolved: (replied: number, resolved: number) => string;
  threadsNotClosed: (reason: string) => string;
  followUpFailed: (reason: string) => string;
  sinceLastPatrol: (commit: string, resolved: number, added: number) => string;
  inlineReviewBody: (count: number) => string;
  inlineSilence: (ruleId: string) => string;
}

const ko: Messages = {
  alarmLabel: { sky: "하늘 경보", ground: "땅 경보", latent: "잠복 경보" },
  decidedByStructure: "구조 확인",
  votes: (count) => `${count}표 일치`,
  burrowMap: "흐름 점검",

  patrol: (files, lines) => `🌅 교대 완료. 파일 ${files}개, 변경 ${lines}줄 순찰.`,
  seconds: (seconds) => `(${seconds}초)`,
  breakSummary: (files, places, message) => `이번 변경으로 파일 ${files}개, ${places}곳이 깨진다: ${message}`,
  morePlaces: (count) => `외 ${count}곳`,
  minorHeader: (count) => `📝 경미 ${count}건 — 알아 두면 좋은 곳. push는 막지 않는다.`,
  minorSummary: (count) => `📝 경미 ${count}건 — 알아 두면 좋은 곳`,
  alarmTotal: (count) => `🚨 경보 ${count}건. 그 외 이상 없음.`,
  allQuiet: "🌙 망보 근무 이상 무. 굴은 안전하다.",
  reviewSummaryTitle: "📋 요약",
  reviewFiles: (count) => `바뀐 파일 ${count}개`,
  reviewFileHeader: "파일",
  reviewChangeHeader: "변경",
  reviewCommentsTitle: (count) => `💬 리뷰 의견 ${count}건`,
  reviewNoComments: "💬 따로 남길 리뷰 의견은 없다.",
  reviewLargeFile: "(커서 의견은 생략)",
  reviewCategory: { bug: "버그", security: "보안", performance: "성능", maintainability: "유지보수" },
  reviewImportance: { high: "높음", medium: "보통", low: "낮음" },
  reviewInlineFooter: "망보 리뷰 의견 · push를 막지 않는다",
  reviewProgress: (done, total) => `💬 리뷰 중… 파일 ${done}/${total}`,
  streak: (count) => `(무경보 ${count}번째 순찰)`,

  plainChecked: (files, lines) => `파일 ${files}개, 변경 ${lines}줄 검사.`,
  plainNotice: "안내",
  plainCritical: "크리티컬",
  plainMinor: "경미",
  plainBreak: (cause, places, message) => `${cause} 변경으로 다른 파일 ${places}곳이 깨짐: ${message}`,
  plainTotal: (count) => (count > 0 ? `크리티컬 ${count}건.` : "크리티컬 없음."),

  markdownTitle: "### 망보 순찰 보고",
  stateAlt: { alert: "경보를 외치는 망보", warning: "쌍안경으로 살피는 망보", safe: "엄지를 든 망보" },

  usage: (base, model) => `사용:
  mangbo init [--model=${model}] [--uninstall] [--github [--hosted]] [--agent]
  mangbo review [--base=${base}] [--model=${model}] [--server=<url>] [--keep-model] [--no-cache] [--no-model] [--review|--no-review] [--comments] [--untracked] [--json]
  mangbo pr <번호> [--post] [--model=${model}] [--server=<url>] [--no-cache] [--no-model] [--review|--no-review] [--comments]`,
  pluginFallback: (reason) => `⚠️  규칙 플러그인: ${reason}. 기본 규칙으로 순찰한다.`,
  modelUnreachable: (url) => `모델 서버(${url})에 연결할 수 없다`,
  patrolSkipped: "이번 순찰은 건너뛴다. (ollama serve 또는 Ollama 앱 실행)",
  offlineFallback: "모델 없이, 구조로 확정하는 점검과 흐름 점검만 한다. (ollama serve 또는 Ollama 앱 실행)",
  modelTooBig: (model, modelGb, memoryGb) => `모델 ${model}(${modelGb.toFixed(1)}GB)은 이 머신 메모리(${memoryGb.toFixed(0)}GB)의 절반을 넘는다. 리뷰하는 동안 화면이 멈출 수 있다. 더 작은 모델(qwen3.5:9b 등)을 권한다`,
  offlineModelMissing: (model) => `⚠️  모델 ${model}이 없어 모델 없이 순찰한다. 받기: ollama pull ${model}`,
  patrolFailed: "순찰하지 못했다.",
  ollamaInstall: "설치: https://ollama.com (설치 후 Ollama 앱 실행)",
  modelReady: (model) => `✅ Ollama 연결, 모델 ${model} 준비됨`,
  modelMissing: (model) => `⚠️  모델 ${model}이 없다. 받기: ollama pull ${model}`,
  hookRemoved: "🗑️  망보 pre-push 훅을 지웠다.",
  skillWritten: (path, updated) => `✅ 에이전트 스킬을 ${updated ? "새로 썼다" : "만들었다"}: ${path}`,
  stopHookWritten: (path, already) => `✅ Claude Code Stop 훅${already ? "이 이미 있다" : "을 넣었다"}: ${path}`,
  agentFileSkipped: (path, reason) => `⚠️  ${path}${reason === "invalid" ? "를 JSON으로 읽지 못해" : "가 이미 있고 망보가 쓴 파일이 아니라서"} 건드리지 않았다.`,
  agentNextSteps: `   Claude Code가 일을 끝내려 할 때마다 망보가 바뀐 코드를 순찰하고, 막는 경보가 있으면 고치게 한다. 커밋해 두면 팀 모두에게 적용된다.
   Codex·Cursor 등 다른 에이전트는 AGENTS.md나 규칙 파일에서 스킬 파일을 읽으라고 적어 두면 된다.`,
  baseMissing: (base) => `비교 기준 \`${base}\`도 \`origin/${base}\`도 찾지 못했다. --base=<브랜치>로 정하거나 .mangbo/config.json의 base를 고쳐라.`,
  workflowWritten: (path, updated) => `✅ PR 순찰 워크플로를 ${updated ? "새로 썼다" : "만들었다"}: ${path}`,
  workflowSkipped: (path) => `⚠️  ${path}가 이미 있고 망보가 쓴 파일이 아니라서 건드리지 않았다.`,
  workflowNextSteps: (label) => `   남은 준비:
   1. 이 파일을 커밋해서 기본 브랜치에 올린다.
   2. Ollama가 있는 머신을 저장소의 self-hosted 러너로 등록하고 라벨 \`${label}\`를 붙인다.
      저장소 Settings → Actions → Runners → New self-hosted runner의 안내대로 받은 뒤
      ./config.sh --url <저장소 주소> --token <토큰> --labels ${label}
      ./svc.sh install && ./svc.sh start   (로그인하면 러너가 저절로 켜진다)
   3. 그 머신에서 Ollama를 켜 둔다. 로그인 항목에 넣어 두면 편하다.
   그 뒤로 PR을 열거나 커밋을 올릴 때마다 망보가 PR에 보초 일지를 남긴다. 크리티컬 경보가 있으면 체크가 실패한다.`,
  hostedNextSteps: `   남은 준비: 이 파일을 커밋해서 기본 브랜치에 올리면 끝이다.
   GitHub 기본 러너에서 모델 없이 돈다: 흐름 점검과 구조로 확정하는 점검은 모두 하고, 모델이 필요한 지점은 "확인하지 못함"으로 남긴다.
   모델까지 쓰려면 Ollama가 있는 머신을 러너로 두고 mangbo init --github를 쓴다.`,
  postFailed: (reason) => `⚠️  PR에 코멘트를 남기지 못했다 (${reason}). 포크에서 온 PR은 토큰이 읽기 전용이다. 보고는 위에 있다.`,
  noHook: "망보가 설치한 훅이 없다.",
  hookInstalled: (path) => `✅ push 전 순찰 훅 설치: ${path}`,
  hookScope: (base) => `   기준 브랜치 ${base}에서 바뀐 줄만 본다. 한 번 건너뛰기: MANGBO_SKIP=1 git push`,
  hookSkippedHooksPath: (setting) => `⚠️  훅을 설치하지 않았다: 훅 폴더를 다른 도구가 관리한다 (core.hooksPath=${setting})`,
  hookSkippedExisting: "⚠️  훅을 설치하지 않았다: 이미 다른 pre-push 훅이 있다",
  hookManual: (command) => `   그 훅에 직접 한 줄 추가: ${command}`,
  modelNotReady: "   모델이 준비되기 전에는 순찰을 건너뛰고 push는 막지 않는다.",
  posted: (pr, created) => `📮 PR #${pr}에 보초 일지를 ${created ? "남겼다" : "갱신했다"}.`,
  inlinePosted: (count) => `📌 코멘트 ${count}건을 해당 줄에 달았다.`,
  threadResolved: (commit) => `✅ ${commit}에서 고쳐졌다. 이번 순찰에서는 이 경보가 나오지 않는다.`,
  threadsResolved: (replied, resolved) => `✅ 고쳐진 경보 ${replied}건의 줄 코멘트에 답했다${resolved === replied ? "고 닫았다" : resolved > 0 ? ` (${resolved}건은 닫음)` : ""}.`,
  threadsNotClosed: (reason) => `✅ 스레드는 닫지 못했다 (${reason}). 답은 남았고, 다음 push에서 다시 달지 않는다.`,
  followUpFailed: (reason) => `🔁 고쳐진 경보의 줄 코멘트를 확인하지 못했다 (${reason}). 보고 코멘트에는 변화가 적혀 있다.`,
  sinceLastPatrol: (commit, resolved, added) => `🔁 지난 순찰(${commit}) 이후: ${[resolved > 0 ? `✅ ${resolved}건 고쳐짐` : "", added > 0 ? `🆕 ${added}건 새로 생김` : ""].filter(Boolean).join(", ") || "막는 문제 변화 없음"}`,
  inlineFailed: (reason) => `📌 줄 코멘트는 달지 못했다 (${reason}). 보고 코멘트에는 모두 있다.`,
  inlineReviewBody: (count) => `망보: 바뀐 줄에 코멘트 ${count}건 (경보·리뷰 의견). 전체 보고는 PR 코멘트에 있다.`,
  inlineSilence: (ruleId) => `틀린 경보면 이 줄에 \`// mangbo-ignore ${ruleId}\`를 달아 끌 수 있다.`,
};

const en: Messages = {
  alarmLabel: { sky: "Sky alarm", ground: "Ground alarm", latent: "Lurking alarm" },
  decidedByStructure: "structural",
  votes: (count) => `${count}/${count} votes`,
  burrowMap: "Burrow Map",

  patrol: (files, lines) => `🌅 Shift started. Patrolled ${files} ${files === 1 ? "file" : "files"}, ${lines} changed ${lines === 1 ? "line" : "lines"}.`,
  seconds: (seconds) => `(${seconds}s)`,
  breakSummary: (files, places, message) =>
    `This change breaks ${places} ${places === 1 ? "place" : "places"} in ${files} ${files === 1 ? "file" : "files"}: ${message}`,
  morePlaces: (count) => `${count} more`,
  minorHeader: (count) => `📝 ${count} minor — worth knowing, not blocking the push.`,
  minorSummary: (count) => `📝 ${count} minor — worth knowing, not blocking`,
  alarmTotal: (count) => `🚨 ${count} ${count === 1 ? "alarm" : "alarms"}. All else quiet.`,
  allQuiet: "🌙 All quiet on watch. The burrow is safe.",
  reviewSummaryTitle: "📋 Summary",
  reviewFiles: (count) => `${count} changed ${count === 1 ? "file" : "files"}`,
  reviewFileHeader: "File",
  reviewChangeHeader: "Change",
  reviewCommentsTitle: (count) => `💬 ${count} review ${count === 1 ? "comment" : "comments"}`,
  reviewNoComments: "💬 No review comments.",
  reviewLargeFile: "(too large for comments)",
  reviewCategory: { bug: "Bug", security: "Security", performance: "Performance", maintainability: "Maintainability" },
  reviewImportance: { high: "high", medium: "medium", low: "low" },
  reviewInlineFooter: "Mangbo review comment · does not block",
  reviewProgress: (done, total) => `💬 Reviewing… file ${done}/${total}`,
  streak: (count) => `(${count} quiet ${count === 1 ? "patrol" : "patrols"} in a row)`,

  plainChecked: (files, lines) => `Checked ${files} files, ${lines} changed lines.`,
  plainNotice: "notice",
  plainCritical: "critical",
  plainMinor: "minor",
  plainBreak: (cause, places, message) => `changing ${cause} breaks ${places} places elsewhere: ${message}`,
  plainTotal: (count) => (count > 0 ? `${count} critical.` : "No critical issues."),

  markdownTitle: "### Mangbo patrol report",
  stateAlt: { alert: "Mangbo sounding the alarm", warning: "Mangbo looking closer through binoculars", safe: "Mangbo giving a thumbs up" },

  usage: (base, model) => `Usage:
  mangbo init [--model=${model}] [--uninstall] [--github [--hosted]] [--agent]
  mangbo review [--base=${base}] [--model=${model}] [--server=<url>] [--keep-model] [--no-cache] [--no-model] [--review|--no-review] [--comments] [--untracked] [--json]
  mangbo pr <number> [--post] [--model=${model}] [--server=<url>] [--no-cache] [--no-model] [--review|--no-review] [--comments]`,
  pluginFallback: (reason) => `⚠️  Rule plugin: ${reason}. Patrolling with the built-in rules.`,
  modelUnreachable: (url) => `Cannot reach the model server at ${url}`,
  patrolSkipped: "Skipping this patrol. (Run `ollama serve` or open the Ollama app.)",
  offlineFallback: "Patrolling without a model: structure-based checks and the Burrow Map only. (Run `ollama serve` or open the Ollama app.)",
  modelTooBig: (model, modelGb, memoryGb) => `Model ${model} (${modelGb.toFixed(1)} GB) is over half of this machine's memory (${memoryGb.toFixed(0)} GB). The screen may freeze while it reviews. A smaller model (such as qwen3.5:9b) is recommended`,
  offlineModelMissing: (model) => `⚠️  Model ${model} is not installed, so patrolling without a model. Get it: ollama pull ${model}`,
  patrolFailed: "Patrol failed.",
  ollamaInstall: "Install: https://ollama.com (then open the Ollama app)",
  modelReady: (model) => `✅ Ollama connected, model ${model} ready`,
  modelMissing: (model) => `⚠️  Model ${model} is not installed. Get it: ollama pull ${model}`,
  hookRemoved: "🗑️  Removed the Mangbo pre-push hook.",
  skillWritten: (path, updated) => `✅ ${updated ? "Rewrote" : "Wrote"} the agent skill: ${path}`,
  stopHookWritten: (path, already) => `✅ ${already ? "The Claude Code Stop hook is already in" : "Added the Claude Code Stop hook to"} ${path}`,
  agentFileSkipped: (path, reason) => `⚠️  ${path} ${reason === "invalid" ? "is not valid JSON" : "already exists and was not written by Mangbo"}, so it was left alone.`,
  agentNextSteps: `   Whenever Claude Code is about to finish, Mangbo patrols the changed code and has it fix any blocking alarm. Commit both files to share them with your team.
   For Codex, Cursor and other agents, point AGENTS.md or their rules file at the skill file.`,
  baseMissing: (base) => `Could not find the base \`${base}\` or \`origin/${base}\`. Pass --base=<branch> or fix "base" in .mangbo/config.json.`,
  workflowWritten: (path, updated) => `✅ ${updated ? "Rewrote" : "Wrote"} the PR patrol workflow: ${path}`,
  workflowSkipped: (path) => `⚠️  ${path} already exists and was not written by Mangbo, so it was left alone.`,
  workflowNextSteps: (label) => `   What's left:
   1. Commit this file to the default branch.
   2. Register a machine that has Ollama as a self-hosted runner of the repository, with the label \`${label}\`.
      Follow Settings → Actions → Runners → New self-hosted runner, then
      ./config.sh --url <repository URL> --token <token> --labels ${label}
      ./svc.sh install && ./svc.sh start   (the runner starts on login)
   3. Keep Ollama running on that machine. Adding it to the login items helps.
   From then on, every PR you open or push to gets Mangbo's report as a comment. A critical alarm fails the check.`,
  hostedNextSteps: `   What's left: commit this file to the default branch. That's it.
   It runs on a GitHub-hosted runner without a model: the Burrow Map and every structure-based check run, and spots that need the model are listed as not checked.
   To use the model too, keep a machine with Ollama as a runner and use mangbo init --github.`,
  postFailed: (reason) => `⚠️  Could not post to the PR (${reason}). Pull requests from forks get a read-only token. The report is above.`,
  noHook: "No hook installed by Mangbo.",
  hookInstalled: (path) => `✅ Installed the pre-push patrol hook: ${path}`,
  hookScope: (base) => `   Only lines changed since ${base} are checked. Skip once: MANGBO_SKIP=1 git push`,
  hookSkippedHooksPath: (setting) => `⚠️  Hook not installed: another tool manages the hooks folder (core.hooksPath=${setting})`,
  hookSkippedExisting: "⚠️  Hook not installed: a different pre-push hook already exists",
  hookManual: (command) => `   Add this line to that hook yourself: ${command}`,
  modelNotReady: "   Until the model is ready, patrols are skipped and pushes are not blocked.",
  posted: (pr, created) => `📮 ${created ? "Posted" : "Updated"} the patrol report on PR #${pr}.`,
  inlinePosted: (count) => `📌 Put ${count} ${count === 1 ? "comment" : "comments"} on the lines.`,
  threadResolved: (commit) => `✅ Fixed in ${commit}. This patrol no longer raises this alarm.`,
  threadsResolved: (replied, resolved) => `✅ Answered the line comments of ${replied} fixed ${replied === 1 ? "alarm" : "alarms"}${resolved === replied ? " and resolved them" : resolved > 0 ? ` (${resolved} resolved)` : ""}.`,
  threadsNotClosed: (reason) => `✅ Could not resolve the threads (${reason}). The answers are posted and won't be repeated on the next push.`,
  followUpFailed: (reason) => `🔁 Could not check the line comments of fixed alarms (${reason}). The report comment still shows what changed.`,
  sinceLastPatrol: (commit, resolved, added) => `🔁 Since the last patrol (${commit}): ${[resolved > 0 ? `✅ ${resolved} fixed` : "", added > 0 ? `🆕 ${added} new` : ""].filter(Boolean).join(", ") || "no change in blocking issues"}`,
  inlineFailed: (reason) => `📌 Could not put comments on the lines (${reason}). The report comment has everything.`,
  inlineReviewBody: (count) => `Mangbo: ${count} ${count === 1 ? "comment" : "comments"} on changed lines (alarms and review comments). The full report is in the PR comment.`,
  inlineSilence: (ruleId) => `If this alarm is wrong, add \`// mangbo-ignore ${ruleId}\` on this line to silence it.`,
};

const MESSAGES: Record<Language, Messages> = { ko, en };

export function messages(language: Language): Messages {
  return MESSAGES[language];
}

/** 설정이 없을 때의 언어: 시스템 언어가 한국어면 한국어, 아니면 영어 */
export function systemLanguage(env: NodeJS.ProcessEnv = process.env): Language {
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
  return locale.toLowerCase().startsWith("ko") ? "ko" : "en";
}
