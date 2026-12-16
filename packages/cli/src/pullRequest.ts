import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMENT_MARKER } from "./markdown.ts";

export interface PullRequest {
  number: number;
  /** 머지 대상 브랜치 (main 등) */
  baseRef: string;
  /** PR 브랜치 끝 커밋 */
  headCommit: string;
  /** https://github.com/owner/repo */
  repositoryUrl: string;
}

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function pullRequestInfo(number: number, cwd: string): PullRequest {
  const info = JSON.parse(run("gh", ["pr", "view", String(number), "--json", "baseRefName,headRefOid,url"], cwd)) as {
    baseRefName: string;
    headRefOid: string;
    url: string;
  };
  return {
    number,
    baseRef: info.baseRefName,
    headCommit: info.headRefOid,
    repositoryUrl: info.url.replace(/\/pull\/\d+$/, ""),
  };
}

export interface PullRequestCheckout {
  dir: string;
  /** 비교 기준: 머지 대상 브랜치의 원격 최신 */
  base: string;
  remove: () => void;
}

/**
 * PR 브랜치를 임시 폴더에 꺼낸다. 사용자의 작업 폴더와 브랜치는 건드리지 않는다.
 * 타입 정보를 위해 레포의 node_modules를 연결한다. 끝나면 remove()로 치운다.
 */
export function checkoutPullRequest(pr: PullRequest, repoRoot: string): PullRequestCheckout {
  run("git", ["fetch", "--quiet", "origin", pr.baseRef, `pull/${pr.number}/head`], repoRoot);
  const dir = join(mkdtempSync(join(tmpdir(), "mangbo-pr-")), "repo");
  run("git", ["worktree", "add", "--quiet", "--detach", dir, pr.headCommit], repoRoot);

  const modules = join(repoRoot, "node_modules");
  if (existsSync(modules)) symlinkSync(modules, join(dir, "node_modules"));

  return {
    dir,
    base: `origin/${pr.baseRef}`,
    remove: () => {
      run("git", ["worktree", "remove", "--force", dir], repoRoot);
      rmSync(join(dir, ".."), { recursive: true, force: true });
    },
  };
}

export interface PreviousReport {
  id: string;
  body: string;
}

/** 망보가 이미 남긴 요약 코멘트. 없으면 undefined */
export function previousReport(pr: PullRequest, cwd: string): PreviousReport | undefined {
  const found = run(
    "gh",
    [
      "api",
      "--paginate",
      `repos/{owner}/{repo}/issues/${pr.number}/comments`,
      "--jq",
      `[.[] | select(.body | startswith("${COMMENT_MARKER}")) | {id: (.id | tostring), body}] | first // empty`,
    ],
    cwd,
  );
  return found ? (JSON.parse(found.split("\n")[0]) as PreviousReport) : undefined;
}

/** PR에 보초 일지를 게시한다. 이미 남긴 코멘트가 있으면 그 코멘트를 갱신해 PR이 코멘트로 덮이지 않게 한다. */
export function postReport(pr: PullRequest, body: string, cwd: string, previous: PreviousReport | undefined = previousReport(pr, cwd)): "created" | "updated" {
  const bodyFile = join(mkdtempSync(join(tmpdir(), "mangbo-comment-")), "body.md");
  writeFileSync(bodyFile, body);
  try {
    if (previous) {
      run("gh", ["api", "--method", "PATCH", `repos/{owner}/{repo}/issues/comments/${previous.id}`, "-F", `body=@${bodyFile}`], cwd);
      return "updated";
    }
    run("gh", ["pr", "comment", String(pr.number), "--body-file", bodyFile], cwd);
    return "created";
  } finally {
    rmSync(join(bodyFile, ".."), { recursive: true, force: true });
  }
}

/** 꺼낸 PR의 파일 줄을 읽는다 (파일마다 한 번). 없는 파일·줄은 빈 문자열 */
export function sourceLines(dir: string): (file: string, line: number) => string {
  const files = new Map<string, string[]>();
  return (file, line) => {
    if (!files.has(file)) {
      const path = join(dir, file);
      files.set(file, existsSync(path) ? readFileSync(path, "utf8").split("\n") : []);
    }
    return files.get(file)?.[line - 1] ?? "";
  };
}
