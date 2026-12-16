/**
 * 경로 패턴 (`.mangbo/config.json`의 `ignore`). 저장소 기준 경로에 맞춘다.
 * - `*`: `/`를 빼고 아무 글자 · `?`: `/`를 빼고 한 글자 · `**`: 폴더 여러 단계(없어도 됨)
 * - `/`로 끝나거나 `*`가 없는 폴더 이름(`generated`)은 그 폴더 아래 전부
 * - `/`가 없는 패턴(`*.gen.ts`)은 어느 폴더에서든 파일 이름에 맞춘다 (.gitignore처럼)
 */
function escapeRegex(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

export function globRegex(pattern: string): RegExp {
  let source = pattern.trim().replace(/^\.\//, "");
  const anywhere = !source.replace(/\/$/, "").includes("/");
  if (source.endsWith("/")) source += "**";
  let body = "";
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === "*" && source[index + 1] === "*") {
      // `**/`는 폴더 0단계 이상, 끝의 `**`는 그 아래 전부
      if (source[index + 2] === "/") {
        body += "(?:.*/)?";
        index += 2;
      } else {
        body += ".*";
        index += 1;
      }
    } else if (char === "*") body += "[^/]*";
    else if (char === "?") body += "[^/]";
    else body += escapeRegex(char);
  }
  // 폴더 이름만 적었으면 그 아래 파일도 포함한다
  return new RegExp(`^${anywhere ? "(?:.*/)?" : ""}${body}(?:/.*)?$`);
}

export function pathMatcher(patterns: string[]): (file: string) => boolean {
  const regexes = patterns.filter((pattern) => pattern.trim()).map(globRegex);
  return (file) => regexes.some((regex) => regex.test(file));
}
