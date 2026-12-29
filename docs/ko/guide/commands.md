# 명령어

<sub>[English](../../guide/commands.md) · **한국어**</sub>

```
mangbo init   [--model=<이름>] [--uninstall] [--github [--hosted]]
mangbo review [--base=<브랜치>] [--model=<이름>] [--keep-model] [--no-cache]
mangbo pr     <번호> [--post] [--model=<이름>]
```

모든 명령은 git 저장소 안에서 실행합니다. 하위 폴더에서 실행해도 저장소 루트를 기준으로 동작합니다.
옵션은 [설정 파일](configuration.md)보다 우선합니다.

---

## `mangbo init`

Ollama와 모델을 확인하고, `git push` 직전에 순찰하는 pre-push 훅을 설치합니다.

```sh
mangbo init
mangbo init --model=qwen3:14b
mangbo init --uninstall
mangbo init --github     # 대신 PR마다 리뷰 (아래)
mangbo init --agent      # 코딩 에이전트가 망보를 돌리게 (코딩 에이전트 참고)
```

| 옵션 | 기본값 | 설명 |
|---|---|---|
| `--model` | `qwen3.5:9b` | 확인할 모델. 기본값이 아니면 훅 명령에도 기록됩니다 |
| `--uninstall` | | 망보가 설치한 훅만 지웁니다 |
| `--github` | | 훅 대신, PR마다 리뷰하는 GitHub Actions 워크플로를 씁니다 |
| `--agent` | | 코딩 에이전트가 끝내기 전에 망보를 돌리고 막는 경보를 고치도록 Claude Code Stop 훅(`.claude/settings.json`)과 스킬(`.claude/skills/mangbo/SKILL.md`)을 씁니다. [코딩 에이전트](agents.md) 참고 |

- 비교 기준은 `origin/HEAD`가 가리키는 브랜치(보통 `origin/main`)로 정해집니다.
- 이미 다른 pre-push 훅이 있거나 `core.hooksPath`를 다른 도구가 관리하면 덮어쓰지 않고, 직접 넣을 명령을 출력합니다.

### `--github`: PR마다 리뷰

`.github/workflows/mangbo.yml`을 씁니다. draft가 아닌 PR을 열거나, 커밋을 올리거나, 다시 열 때마다 `mangbo pr <번호> --post`가 돌아 PR 코멘트로 보고를 남기고, 다음 커밋 때 그 코멘트를 고칩니다. 크리티컬 경보가 있으면 체크가 실패합니다.

- 망보는 로컬 모델이 필요해서 **`mangbo` 라벨의 self-hosted 러너**(Ollama가 있는 머신)에서 돕니다. 러너 등록 순서는 망보가 출력해 줍니다.
- **`--github --hosted`**는 대신 `ubuntu-latest`에서 `--no-model`로 돕니다. 준비할 것이 없고, 흐름 점검과 구조로 확정하는 점검을 모두 하며, 모델이 필요한 지점은 "확인하지 못함"으로 남깁니다.
- 포크에서 온 PR은 토큰이 읽기 전용이라 코멘트를 달 수 없습니다. 보고는 작업 로그에 남고, 체크는 경보대로 정해집니다.
- 타입을 얻으려고 먼저 의존성을 설치합니다. lockfile에 맞는 명령(npm, pnpm, yarn)을 쓰고 설치 스크립트는 돌리지 않습니다.
- 보고 언어는 `init`을 실행한 언어를 따릅니다.
- `.github/workflows/mangbo.yml`이 이미 있고 망보가 쓴 파일이 아니면 건드리지 않습니다.

**종료 코드**: 항상 `0`.

---

## `mangbo review`

지금 작업 폴더를 기준 브랜치와 비교해 순찰합니다. 커밋하지 않은 변경도 포함합니다.

```sh
mangbo review
mangbo review --base=origin/develop
```

| 옵션 | 기본값 | 설명 |
|---|---|---|
| `--base` | `main` | 비교할 브랜치나 커밋. 두 지점의 공통 조상(merge-base)부터의 변경을 봅니다 |
| `--model` | `qwen3.5:9b` | 판정·설명에 쓸 Ollama 모델 |
| `--keep-model` | | 순찰이 끝나도 모델을 메모리에 남겨 둡니다. 연달아 돌릴 때 빠릅니다 |
| `--no-cache` | | 이미 판정한 지점도 모델에 다시 묻습니다 (아래 참고) |
| `--no-model` | | 모델 없이 순찰합니다: 구조로 확정하는 점검과 흐름 점검만 (아래 참고) |
| `--server` | 이 머신의 Ollama | 모델 서버 주소. `…/v1`이면 OpenAI 호환. [설정 › server](configuration.md#server) 참고 |
| `--review` | | 요약과 리뷰 의견도 씁니다([리뷰](review.md) 참고). 여기서는 기본 꺼짐, 훅에서는 하지 않습니다 |
| `--untracked` | | 아직 git에 넣지 않은 새 파일도 순찰합니다. 커밋 전에 돌리는 에이전트용 |
| `--json` | | 보고 대신 표준 출력에 JSON 하나를 씁니다. [코딩 에이전트](agents.md#json) 참고 |

순찰 범위:

- **경보 규칙**: 이번에 추가·수정된 줄에 걸친 지점만 봅니다. 원래 있던 코드는 경보하지 않습니다.
- **흐름 점검**: 변경 전과 후의 프로젝트 전체를 비교해, 이번 변경 때문에 새로 끊긴 곳을 찾습니다. [흐름 점검](burrow-map.md)을 보세요.

**모델 없이.** `--no-model`이거나 Ollama가 꺼져 있거나 모델을 받지 않았으면, 순찰을 건너뛰지 않고 구조로 정하는 것(흐름 점검, `swallowed-navigation`, `discarded-debounce`, `near-miss-key`, `inverted-guard`, `missing-interpolation`, `invalid-nesting`, 탐지기가 판정하는 지점)을 모두 하고, 모델이 필요해서 확인하지 못한 지점 수를 알립니다. 다른 머신의 Ollama는 Ollama와 같은 `OLLAMA_HOST`(`gpu-box:11434`)로 가리킵니다.

**판정 캐시.** 모델 판정은 `~/.cache/mangbo/verdicts`(또는 `$XDG_CACHE_HOME/mangbo/verdicts`)에 남겨 둡니다. 키는 질문 전체입니다: 프롬프트, 모델, 설정, 지점, 파일 전체 내용. 다시 push했을 때 바뀌지 않은 파일의 지점은 다시 묻지 않고, 같은 코드는 언제나 같은 판정을 받습니다. 파일 한 글자나 모델이 바뀌면 새 질문입니다. 30일 동안 쓰지 않은 항목은 지웁니다. `--no-cache`나 `MANGBO_NO_CACHE=1`로 끕니다.

**종료 코드**

| 코드 | 의미 |
|---|---|
| `0` | 크리티컬 경보 없음 (경미한 경보만 있어도 0) |
| `1` | 크리티컬 경보 또는 흐름 점검 경보 있음 |
| `2` | 순찰 도중 Ollama가 응답하지 않음. 훅에서 실행될 때는 push를 막지 않도록 `0` |

---

## `mangbo pr`

GitHub PR을 순찰합니다. [GitHub CLI](https://cli.github.com)(`gh`)가 로그인되어 있어야 합니다.

```sh
mangbo pr 42           # 결과를 마크다운으로 출력
mangbo pr 42 --post    # PR에 코멘트로 게시
```

| 옵션 | 설명 |
|---|---|
| `--post` | 결과를 PR 코멘트로 남깁니다. 다시 실행하면 새 코멘트를 달지 않고 망보가 남긴 코멘트를 갱신합니다. 크리티컬 경보는 바뀐 줄에 리뷰 코멘트로도 답니다. 새로 push한 뒤에는 지난 순찰 이후 고쳐진 문제와 새로 생긴 문제 수를 보고에 적고, 고쳐진 경보의 줄 코멘트에는 해결됐다고 답한 뒤 닫습니다. 닫으려면 워크플로에 `contents: write`가 필요하고, `read`면 답만 합니다. 모델 없이 순찰하거나 판정하지 못한 지점이 있을 때는 하지 않습니다 |
| `--model` | 사용할 모델 |
| `--no-cache` | 이미 판정한 지점도 모델에 다시 묻습니다 |
| `--no-model` | 모델 없이 순찰합니다 |
| `--no-review` | 이번에는 요약을 건너뜁니다 (여기서는 기본 켜짐, [리뷰](review.md) 참고) |
| `--comments` | 바뀐 줄에 리뷰 의견도 답니다 (실험 기능, 기본 꺼짐) |

- PR 브랜치는 임시 폴더(git worktree)에 꺼내서 순찰하고 끝나면 지웁니다. 지금 작업 폴더와 브랜치는 건드리지 않습니다.
- 비교 기준은 PR의 머지 대상 브랜치입니다.
- 코멘트의 경보 위치는 PR 커밋의 해당 코드 줄로 링크됩니다. 경미한 경보는 접혀 있습니다.
- `--post`면 크리티컬 경보 가운데 이번 PR이 바꾼 줄이 지점에 들어 있는 것은 그 줄에도 코멘트를 답니다. 끄는 방법도 함께 적습니다. 다시 실행해도 같은 줄에 이미 단 코멘트는 다시 달지 않습니다. 흐름 점검 경보는 diff 밖이라 결과 코멘트에만 남습니다.
- 순찰은 로컬에서 합니다. GitHub로 나가는 것은 `--post`로 게시하는 결과 코멘트와 줄 코멘트뿐입니다.

**종료 코드**: 크리티컬 경보가 있으면 `1`(CI 체크가 실패), 없으면 `0`, 순찰 도중 Ollama가 응답하지 않거나 번호가 잘못되면 `2`.
