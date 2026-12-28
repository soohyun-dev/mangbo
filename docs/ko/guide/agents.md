# 코딩 에이전트

Claude Code, Codex, Cursor 같은 코딩 에이전트는 사람이 리뷰하는 것보다 빨리 코드를 씁니다. 망보는 에이전트가 "다 됐다"고 하기 전에 돌릴 점검을 줍니다. 실제로 터질 만한 버그만, 이 머신 안에서 판정하고, 에이전트가 읽을 수 있는 결과로 돌려줍니다.

## 설정

```sh
npx mangbo init --agent
```

파일 두 개를 씁니다. 둘 다 커밋하면 팀 모두에게 적용됩니다.

- **`.claude/settings.json`**: Claude Code [Stop 훅](https://docs.claude.com/en/docs/claude-code/hooks). 에이전트가 일을 끝내려 할 때마다 `npx --yes mangbo stop-hook`을 돌립니다. 바뀐 코드(새 파일 포함)에 막는 경보가 있으면 경보를 돌려주고, Claude Code는 고칠 때까지 이어서 일합니다. 막을 것이 없거나 망보가 돌지 못하면 끼어들지 않습니다. 한 답변에 한 번만 돌려보내므로 경보가 틀려도 에이전트가 갇히지 않고, 그럴 때는 사용자에게 알리라고 스킬이 시킵니다. 다른 설정과 훅은 그대로 둡니다.
- **`.claude/skills/mangbo/SKILL.md`**: 망보를 돌리고 결과를 읽는 법. 더 일찍 확인할 때, 그리고 훅이 없는 에이전트를 위해서입니다. 같은 자리에 직접 쓴 파일이 있으면 건드리지 않습니다.

스킬만이 아니라 훅도 쓰는 이유: 시험해 보니 처리 안 된 `fetch()`가 있는 파일의 작은 TODO를 맡은 Claude Code는, 스킬을 깔아 두어도, `CLAUDE.md`에 돌리라고 한 줄 적어 두어도 망보를 돌리지 않고 끝냈습니다. Stop 훅을 넣자 한 번 돌려보내졌고, 빠진 에러 처리를 넣은 뒤 보고에 그 사실을 적었습니다.

다른 에이전트는 `AGENTS.md`, `.cursor/rules` 등 그 에이전트의 지침에 한 줄을 넣습니다:

```md
After editing TypeScript or React code, follow .claude/skills/mangbo/SKILL.md before finishing.
```

## 에이전트가 돌리는 명령

```sh
npx --yes mangbo review --json --untracked
```

- `--json`: 표준 출력에 JSON 하나만 씁니다. 진행 안내와 경고는 표준 에러로 갑니다.
- `--untracked`: 아직 git에 넣지 않은 새 파일도 순찰합니다. 에이전트는 보통 커밋 전에 돌리기 때문입니다. push 전 훅은 push되지 않는 파일이라 넣지 않습니다.
- 기준은 `--base`나 `.mangbo/config.json`의 `"base"`가 없으면 `main`이고, 로컬에 `main`이 없으면 `origin/main`을 씁니다.
- `--no-model`: 코드 구조로 정하는 점검만 몇 초 안에 합니다. 없으면 나머지 지점을 이 머신의 Ollama 모델이 판정하며 몇 분 걸릴 수 있습니다. Ollama가 꺼져 있으면 알아서 `--no-model`로 돕니다.

종료 코드: `0` 막을 것 없음, `1` 막는 경보 있음, `2` 망보가 돌지 못함.

## JSON

```json
{
  "schema": 1,
  "blocked": true,
  "files": 1,
  "changedLines": 8,
  "alarms": [
    {
      "file": "src/load.tsx",
      "line": 5,
      "endLine": 5,
      "rule": "unhandled-promise",
      "kind": "ground",
      "severity": "critical",
      "decidedBy": "model",
      "message": "/draws.json을 못 받으면 reject를 아무도 받지 않아 목록이 빈 채로 남는다…"
    }
  ],
  "breaks": [],
  "notices": [],
  "unchecked": 0,
  "unjudged": 0,
  "elapsedMs": 27412
}
```

| 필드 | 뜻 |
|---|---|
| `blocked` | 크리티컬 경보나 흐름 점검 경보가 있다. 종료 코드 `1`과 같다 |
| `alarms[].severity` | `critical`은 막고, `minor`는 알리기만 한다 |
| `alarms[].decidedBy` | `structure`: 코드 구조로 확정. `model`: 로컬 모델 세 번 투표가 모두 경보 |
| `alarms[].message` | 무엇이 실패하는지, 대개 어떻게 고치는지. 보고 언어(`--lang`)를 따른다 |
| `breaks[]` | 이번 변경 때문에 diff 밖에서 타입 검사가 깨진 파일([흐름 점검](burrow-map.md)). `cause`는 바뀐 파일, `via`는 거쳐 온 파일 |
| `unchecked` | 모델이 필요했지만 모델 없이 순찰해 확인하지 못한 지점 수 |
| `unjudged` | 모델 답이 깨져 판정하지 못한 지점 수. 다시 돌린다 |
| `review` | `--review`일 때만: 요약, 파일별 설명, 리뷰 의견 |

필드를 지우거나 뜻을 바꾸면 `schema`를 올립니다. 필드를 더하는 것은 올리지 않습니다.

## 스킬이 에이전트에게 시키는 것

- 크리티컬 경보와 흐름 점검 경보를 모두 고치고, `blocked`가 false가 될 때까지 다시 돌린다.
- 경미한 경보는 사용자에게 알린다.
- 경보를 혼자 끄지 않는다. 경보가 틀렸다고 보면 파일, 줄, 이유를 사용자에게 말하고, 동의를 받았을 때만 `// mangbo-ignore <rule> -- <이유>`를 단다.
- 마지막 보고에 망보가 막을 것을 찾지 못했다는 것, 또는 망보 때문에 무엇을 고쳤는지를 적는다.
