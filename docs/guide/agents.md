# Coding agents

Claude Code, Codex, Cursor and other coding agents write code faster than anyone reviews it. Mangbo gives them a check to run before they say "done": only likely production bugs, decided on your machine, with a result they can read.

## Set up

```sh
npx mangbo init --agent
```

This writes two files. Commit both to give them to everyone on the team.

- **`.claude/settings.json`**: a Claude Code [Stop hook](https://docs.claude.com/en/docs/claude-code/hooks) that runs `npx --yes mangbo stop-hook` whenever the agent is about to finish. If the changes (new files included) have a blocking alarm, the hook hands the alarms back and Claude Code keeps working until they are fixed. If nothing blocks, or Mangbo cannot run, it stays out of the way. It sends the agent back once per answer, so a wrong alarm can never trap it; the skill tells it to report one to you instead. Your other settings and hooks are kept.
- **`.claude/skills/mangbo/SKILL.md`**: how to run Mangbo and read its result, for checking earlier, and for agents without the hook. A file of your own at that path is left alone.

Why a hook and not only the skill: in our test, Claude Code given a small TODO in a file with an unhandled `fetch()` finished without running Mangbo, with the skill installed and even with a line in `CLAUDE.md` asking it to. With the Stop hook it was sent back once, added the missing error handling and said so in its report.

Other agents: add one line to `AGENTS.md`, `.cursor/rules` or the agent's own instructions:

```md
After editing TypeScript or React code, follow .claude/skills/mangbo/SKILL.md before finishing.
```

## What the agent runs

```sh
npx --yes mangbo review --json --untracked
```

- `--json` prints one JSON object on stdout. Progress and warnings go to stderr.
- `--untracked` also patrols new files not yet added to git. Agents usually run before committing; the pre-push hook leaves this off because untracked files are not pushed.
- The base is `main` unless `--base` or `"base"` in `.mangbo/config.json` says otherwise; with no local `main`, `origin/main` is used.
- `--no-model` gives a pass of a few seconds with only the checks decided by code structure. Without it, a local Ollama model judges the remaining spots, which can take minutes. If Ollama is not running, Mangbo falls back to `--no-model` by itself.

Exit code: `0` nothing blocking, `1` blocking alarms, `2` Mangbo could not run.

## The JSON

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
      "message": "If /draws.json fails to load, the rejection is never handled and the list stays empty…"
    }
  ],
  "breaks": [],
  "notices": [],
  "unchecked": 0,
  "unjudged": 0,
  "elapsedMs": 27412
}
```

| Field | Meaning |
|---|---|
| `blocked` | A critical alarm or a break exists; the same as exit code `1` |
| `alarms[].severity` | `critical` blocks; `minor` is only reported |
| `alarms[].decidedBy` | `structure`: certain from the code. `model`: three unanimous votes of the local model |
| `alarms[].message` | What fails and usually how to fix it, in the report language (`--lang`) |
| `breaks[]` | Files outside the diff that no longer type-check because of this change ([Burrow Map](burrow-map.md)); `cause` is the changed file and `via` the files in between |
| `unchecked` | Spots that needed the model but were patrolled without one |
| `unjudged` | Spots whose model answer was unusable; run again |
| `review` | Only with `--review`: the summary, per-file descriptions and review comments |

`schema` goes up if a field is removed or changes meaning; new fields may be added without it.

## What the skill tells the agent

- Fix every critical alarm and every break, and run again until `blocked` is false.
- Mention minor alarms to the user.
- Do not silence an alarm on its own. If it thinks an alarm is wrong, it tells you the file, line and reason, and adds `// mangbo-ignore <rule> -- <reason>` only with your agreement.
- Say in its final report that Mangbo found nothing blocking, or what it fixed because of it.
