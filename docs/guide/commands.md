# Commands

<sub>**English** · [한국어](../ko/guide/commands.md)</sub>

```
mangbo init   [--model=<name>] [--uninstall] [--github [--hosted]]
mangbo review [--base=<branch>] [--model=<name>] [--keep-model] [--no-cache]
mangbo pr     <number> [--post] [--model=<name>]
mangbo --version
```

Run every command inside a git repository. From a subfolder, Mangbo works from the repository root.
Every command also accepts `--lang=en|ko`. Command-line options take precedence over the [config file](configuration.md).

---

## `mangbo init`

Checks Ollama and the model, and installs a pre-push hook that patrols right before `git push`.

```sh
mangbo init
mangbo init --model=qwen3:14b
mangbo init --uninstall
mangbo init --github     # review every pull request instead (see below)
mangbo init --agent      # make coding agents run Mangbo (see Coding agents)
```

| Option | Default | Description |
|---|---|---|
| `--model` | `qwen3.5:9b` | Model to check. If it is not the default, it is also written into the hook command |
| `--uninstall` | | Removes only the hook Mangbo installed |
| `--github` | | Writes a GitHub Actions workflow that reviews every PR, instead of the hook |
| `--agent` | | Writes a Claude Code Stop hook (`.claude/settings.json`) and a skill (`.claude/skills/mangbo/SKILL.md`) so coding agents run Mangbo and fix blocking alarms before they finish. See [Coding agents](agents.md) |

- The comparison base is the branch `origin/HEAD` points to (usually `origin/main`).
- If a different pre-push hook already exists, or another tool manages `core.hooksPath`, Mangbo does not overwrite it and prints the command to add yourself.

### `--github`: review every pull request

Writes `.github/workflows/mangbo.yml`. On every non-draft PR (opened, new commits, reopened) it runs `mangbo pr <number> --post`, so the report is posted as a PR comment and updated on later pushes. A critical alarm fails the check.

- It runs on a **self-hosted runner labeled `mangbo`**, a machine with Ollama, because Mangbo needs the local model. Mangbo prints the steps to register one.
- **`--github --hosted`** runs on `ubuntu-latest` instead, with `--no-model`: nothing to set up, the Burrow Map and every structure-based check, and spots that need the model listed as not checked.
- A pull request from a fork gets a read-only token, so the comment can't be posted; the report is printed in the job log and the check still follows the alarms.
- Dependencies are installed first for their types, with the command that matches the lockfile (npm, pnpm or yarn) and without install scripts.
- The report uses the language you ran `init` with.
- If `.github/workflows/mangbo.yml` exists and Mangbo did not write it, it is left alone.

**Exit code**: always `0`.

---

## `mangbo review`

Patrols the working tree against a base branch, including uncommitted changes.

```sh
mangbo review
mangbo review --base=origin/develop
```

| Option | Default | Description |
|---|---|---|
| `--base` | `main` | Branch or commit to compare with. Changes since the merge-base of the two are checked |
| `--model` | `qwen3.5:9b` | Ollama model used for verdicts and explanations |
| `--keep-model` | | Keep the model in memory after the patrol. Faster for back-to-back runs |
| `--no-cache` | | Ask the model again even for a spot it has already judged (see below) |
| `--no-model` | | Patrol without a model: structure-based checks and the Burrow Map only (see below) |
| `--server` | local Ollama | Model server address; `…/v1` means OpenAI-compatible. See [Configuration › server](configuration.md#server) |
| `--review` | | Also write a summary and review comments (see [Review](review.md)). Off by default here; never in the hook |
| `--untracked` | | Also patrol new files not yet added to git. For agents that run before committing |
| `--json` | | Print one JSON object on stdout instead of the report. See [Coding agents](agents.md#the-json) |

What gets patrolled:

- **Alarm rules** look only at spots that overlap lines added or changed in this change. Code that was already there is never flagged.
- **Burrow Map** compares the whole project before and after the change to find what this change newly broke. See [Burrow Map](burrow-map.md).

**Without a model.** With `--no-model`, or when Ollama is not running or the model is not pulled, Mangbo does not skip the patrol. It runs everything decided by structure (the Burrow Map, `swallowed-navigation`, `discarded-debounce`, `near-miss-key`, `inverted-guard`, `missing-interpolation`, `invalid-nesting`, spots a detector settles) and reports how many spots needed the model and were not checked. Ollama on another machine: set `OLLAMA_HOST` (`gpu-box:11434`), as for Ollama itself.

**Verdict cache.** A model verdict is kept in `~/.cache/mangbo/verdicts` (or `$XDG_CACHE_HOME/mangbo/verdicts`), keyed by the whole question: the prompts, model, settings, the spot, and the full text of the file. When you push again and a file has not changed, its spots are not asked again, and the same code always gets the same verdict. Change one character of the file, or the model, and it is a new question. Entries unused for 30 days are removed. Turn it off with `--no-cache` or `MANGBO_NO_CACHE=1`.

**Exit codes**

| Code | Meaning |
|---|---|
| `0` | No critical alarms (also `0` when there are only minor alarms) |
| `1` | A critical alarm or a Burrow Map alarm |
| `2` | Ollama stopped answering in the middle of the patrol. When run from the hook this is `0`, so the push is not blocked |

---

## `mangbo pr`

Patrols a GitHub pull request. Requires the [GitHub CLI](https://cli.github.com) (`gh`) to be logged in.

```sh
mangbo pr 42           # print the report as Markdown
mangbo pr 42 --post    # post it as a PR comment
```

| Option | Description |
|---|---|
| `--post` | Post the report as a PR comment. Running it again updates Mangbo's existing comment instead of adding a new one. Critical alarms are also put on the changed lines as review comments. After a new push, the report says how many blocking issues were fixed or added since the last patrol, and the line comments of fixed alarms are answered and resolved. Resolving needs `contents: write` in the workflow; with `read` they are only answered. Not done when patrolling without a model or when a spot could not be judged |
| `--model` | Model to use |
| `--no-cache` | Ask the model again even for a spot it has already judged |
| `--no-model` | Patrol without a model |
| `--no-review` | Skip the summary for this run (on by default here; see [Review](review.md)) |
| `--comments` | Also leave review comments on changed lines (experimental, off by default) |

- The PR branch is checked out into a temporary folder (a git worktree), patrolled, then removed. Your working tree and branch are untouched.
- The base is the PR's target branch. The config and rule plugins come from the PR branch.
- Alarm locations in the comment link to the exact lines of the PR commit. Minor alarms are collapsed.
- With `--post`, each critical alarm whose spot includes a line this PR changed also gets a comment on that line, with how to silence it. Running again does not repeat a comment already on the same line. Burrow Map breaks are outside the diff, so they stay in the report comment.
- The patrol runs locally. The only things sent to GitHub are the report and the line comments, when you use `--post`.

**Exit code**: `1` if there is a critical alarm (so a CI check fails), `0` otherwise, `2` if Ollama stops answering mid-patrol or the number is invalid.
