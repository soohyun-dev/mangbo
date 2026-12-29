<p align="center">
  <img src="assets/mangbo-logo.png" alt="Mangbo: a meerkat sentry in a night-vision helmet and tactical vest, holding binoculars" width="260" />
</p>

<h1 align="center">Mangbo</h1>

<p align="center">
  <strong>The code reviewer that only cries wolf when there is a wolf.</strong><br />
  Runs on your machine. Raises few false alarms. Built for TypeScript, React and Next.js.
</p>

<p align="center">
  <a href="https://github.com/soohyun-dev/mangbo/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/soohyun-dev/mangbo/ci.yml?branch=main&style=flat&colorA=000000&colorB=000000&label=build" alt="Build status" /></a>
  <a href="https://www.npmjs.com/package/mangbo"><img src="https://img.shields.io/npm/v/mangbo?style=flat&colorA=000000&colorB=000000" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/mangbo"><img src="https://img.shields.io/npm/dm/mangbo?style=flat&colorA=000000&colorB=000000" alt="npm downloads" /></a>
  <a href="https://ollama.com"><img src="https://img.shields.io/badge/runs%20on-Ollama-000000?style=flat&colorA=000000" alt="Runs on Ollama" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/mangbo?style=flat&colorA=000000&colorB=000000" alt="MIT license" /></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <a href="docs/guide/getting-started.md">Getting started</a> ·
  <a href="docs/guide/commands.md">Commands</a> ·
  <a href="docs/guide/alarms.md">Alarms</a> ·
  <a href="docs/guide/burrow-map.md">Burrow Map</a> ·
  <a href="docs/guide/review.md">Review</a> ·
  <a href="docs/guide/agents.md">Coding agents</a> ·
  <a href="docs/guide/how-it-works.md">How it works</a> ·
  <a href="docs/ACCURACY.md">Accuracy</a>
</p>

---

A meerkat colony posts a sentry, and the sentry only calls when a real predator shows up.
*Mangbo* (망보, Korean for "keeping watch") works the same way: no style nits, no taste comments, only the bugs that will actually break in production.

```sh
npx mangbo init    # once per project: checks the setup and installs a pre-push hook
git push           # Mangbo now patrols every push
```

```
$ git push
🌅 Shift started. Patrolled 1 file, 1 changed line. (5s)

🐍 Ground alarm — src/lib/lotto/types.ts  (Burrow Map)
   This change breaks 25 places in 16 files: Property 'bonus' does not exist on type 'Draw'.
   · src/lib/lotto/validate.ts:41
   · src/lib/lotto/validate.ts:52
   · src/lib/lotto/data.ts:5
   · src/lib/lotto/stats.ts:24
   · src/lib/lotto/stats.ts:197
   · 20 more

🚨 1 alarm. All else quiet.
error: failed to push some refs
```

## Why Mangbo?

|  | Linters | Cloud AI reviewers | **Mangbo** |
|---|---|---|---|
| Where your code goes | stays local | sent to a third-party server | **stays local** |
| Cost | free | per seat or per token | **free** (a local model) |
| What they flag | style and known patterns | anything the model notices | **alarms** for provable bugs (block) + a pull request **summary**; review comments are experimental |
| Breaks outside the diff | — | varies | **Burrow Map**: types, links, events, server/client boundary |
| Decides with | fixed rules | a large model | structure first, then a small model, **3 votes, unanimous** |

## Features

- **🔒 Local only.** Runs on a local LLM through [Ollama](https://ollama.com). Your code never leaves your machine, and there is no API bill.
- **🎯 Few false alarms, by design.** Suspicious spots are picked deterministically. When the code structure settles the question, the model is never asked. When it is asked, it gets one narrow question three times, and Mangbo only raises an alarm if all three answers agree.
- **🕳️ Burrow Map.** Finds what your change breaks *outside the diff*: types, page links, event and Context pairs, the Next.js server/client boundary, route params, middleware matcher coverage, and flows you declare.
- **📝 Critical vs. minor.** Critical alarms block the push. Minor ones are shown, folded away, and never block.
- **💬 Review, in any language.** A summary of the pull request, one line per changed file, and, as an experiment you turn on, comments on the changed lines (bug, security, performance, maintainability), each checked a second time before it is posted. Small fixes come as one-click GitHub suggestions. Works on any language. See [Review](docs/guide/review.md).
- **🤖 Pull request comments.** `mangbo pr 42 --post` posts the report on the PR and updates it on every new push.
- **🧩 Rule plugins.** Turn the bug your team keeps reintroducing into a rule.
- **🪶 Small model.** The default `qwen3.5:9b` uses about 8 GB while it runs, fits a 16 GB Mac, and is unloaded as soon as the patrol ends. With `--no-model` the structural checks need no model at all.

## Quick start

You need **Node.js 20+**, **Git** and **[Ollama](https://ollama.com)**.

```sh
ollama pull qwen3.5:9b     # get the model (once)

cd your-project
npx mangbo init            # check the setup and install the pre-push hook
git push                   # patrolled
```

In a hurry? `MANGBO_SKIP=1 git push` skips one patrol.
Mangbo answers in your system language (English or Korean). Pass `--lang=en` or set `"language": "en"` in `.mangbo/config.json` to choose.

## What it catches

| Alarm | Rule | Example |
|---|---|---|
| 🦅 Sky | [`html-injection`](docs/guide/alarms.md#html-injection) | A URL value flowing into `dangerouslySetInnerHTML` or `innerHTML` |
| 🦅 Sky | [`open-redirect`](docs/guide/alarms.md#open-redirect) | `redirect(searchParams.get("next"))` with no check |
| 🐍 Ground | [`unhandled-promise`](docs/guide/alarms.md#unhandled-promise) | A request that can fail, with nobody handling it, so the screen stays loading |
| 🐍 Ground | [`swallowed-navigation`](docs/guide/alarms.md#swallowed-navigation) | `redirect()` inside a `try` whose `catch` swallows it, so the page never moves |
| 🐍 Ground | [`discarded-debounce`](docs/guide/alarms.md#discarded-debounce) | a `debounce()`d function created and thrown away, so the wrapped code never runs |
| 🐍 Ground | [`near-miss-key`](docs/guide/alarms.md#near-miss-key) | a key one letter away from the one the object defines (`'artifacts-model'` for `'artifact-model'`) |
| 🐍 Ground | [`inverted-guard`](docs/guide/alarms.md#inverted-guard) | a bad-value check negated the wrong way (`if (!isInvalidDate(date)) return null`) |
| 🐍 Ground (minor) | [`invalid-nesting`](docs/guide/alarms.md#invalid-nesting) | HTML the browser rebuilds, a hydration error (`<div>` inside `<p>` or shadcn's `<DialogDescription>`) |
| 🐍 Ground | [`missing-interpolation`](docs/guide/alarms.md#missing-interpolation) | a variable left as text instead of its value (`fetch('${API_URL}/login')` in quotes) |
| 🦂 Lurking | [`effect-cleanup`](docs/guide/alarms.md#effect-cleanup) | A listener, subscription or interval set in `useEffect` and never removed |
| 🐍 Ground | [Burrow Map](docs/guide/burrow-map.md) | A renamed field breaks 16 other files · a deleted page is still linked · a function passed from a server to a client component |

Every rule, with what makes it stay quiet, is in [Alarms](docs/guide/alarms.md).

## Review every pull request

```sh
npx mangbo init --github --hosted   # no setup: GitHub-hosted runner, no model
npx mangbo init --github            # full review: your machine with Ollama as the runner
```

**`--hosted`** runs on GitHub's own runners without a model. Commit the file and you are done: the Burrow Map and every structure-based check run on each PR, and spots that need the model are listed as not checked.

For the full review, the workflow runs on a machine that has Ollama, registered as a [self-hosted GitHub Actions runner](https://docs.github.com/actions/hosting-your-own-runners) with the label `mangbo`. The workflow it writes looks like this:

```yaml
# .github/workflows/mangbo.yml
name: mangbo
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    if: github.event.pull_request.draft == false
    runs-on: [self-hosted, mangbo]
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - run: npm ci --ignore-scripts      # types for the review
      - run: npx --yes mangbo@latest pr ${{ github.event.pull_request.number }} --post
        env:
          GH_TOKEN: ${{ github.token }}
```

Each PR gets one report comment, updated on every push, and critical alarms are also put right on the changed lines. The check fails only on a critical alarm.
Mangbo's face at the top of the comment tells you the result at a glance:

<table>
  <tr>
    <td align="center"><img src="assets/states/alert.png" alt="Mangbo sounding the alarm" width="140" /></td>
    <td align="center"><img src="assets/states/warning.png" alt="Mangbo looking closer through binoculars" width="140" /></td>
    <td align="center"><img src="assets/states/safe.png" alt="Mangbo giving a thumbs up" width="140" /></td>
  </tr>
  <tr>
    <td align="center">🚨 <strong>Alarm</strong><br /><sub>a critical alarm; the check fails</sub></td>
    <td align="center">📝 <strong>Minor</strong><br /><sub>only minor alarms; shown, not blocking</sub></td>
    <td align="center">🌙 <strong>All quiet</strong><br /><sub>nothing found</sub></td>
  </tr>
</table>

Set `"persona": false` in the config file for a plain report without the pictures.

## Use it from your coding agent

```sh
npx mangbo init --agent
```

Adds a Claude Code Stop hook and a [skill](docs/guide/agents.md). When the agent is about to finish, Mangbo patrols what it changed, new files included; if there is a blocking alarm, the agent is sent back to fix it. Codex, Cursor and other agents can follow the skill file, and `mangbo review --json --untracked` gives any script one JSON object with each alarm's file, line, rule, severity and whether the code structure or the model decided it.

## How accurate is it?

Mangbo is measured on **real code**, not on examples written to pass. Every alarm below was opened and classified by hand.

| Check | Result |
|---|---|
| 24 merged PRs of two personal Next.js projects | 2 alarms, **both real bugs**, 0 false |
| 750 merged PRs of 15 open-source repositories | measured as found, then the causes of false alarms were fixed, and the fixes were checked on repositories Mangbo had never seen |
| Burrow Map alone on 550 PRs of 11 apps | 8 false at first, **0** after fixes |
| `near-miss-key` and `inverted-guard` on the current code of 20 repositories (about 37,000 files) | **0** false alarms; each catches the real bug fix it was built from |
| The code just before 7 real bug fixes (recall) | **3 of 7** caught. Of the 4 misses, 2 need installed types and 2 are left alone on purpose |

The full numbers, the method and its limits are in [Accuracy](docs/ACCURACY.md). Every measurement, including failed experiments, is logged (in Korean) in [M0-RESULTS](docs/M0-RESULTS.md).

## Commands

```sh
mangbo init         # check the setup and install the pre-push hook (--uninstall to remove)
mangbo review       # patrol the current branch against main
mangbo pr 42        # patrol GitHub PR #42 (--post: comment on the PR)
```

Options are in [Commands](docs/guide/commands.md). Settings such as the model, the base branch or rules to turn off go in [`.mangbo/config.json`](docs/guide/configuration.md).

## FAQ

<details>
<summary><strong>Does any code leave my machine?</strong></summary>

No. The model runs in Ollama on your machine. The only thing ever sent anywhere is the report, and only when you ask for a PR comment with `--post`.
</details>

<details>
<summary><strong>Why so few rules?</strong></summary>

A reviewer that is often wrong teaches people to ignore it. Mangbo adds a rule only when it can show a real commit that introduced the bug and real code where the rule stays quiet. It would rather miss a bug than raise a false alarm.
</details>

<details>
<summary><strong>What if an alarm is wrong?</strong></summary>

Silence it where it is: `// mangbo-ignore` at the end of the line, or `// mangbo-ignore unhandled-promise -- why` on the line above. See [Turning one alarm off](docs/guide/alarms.md#turning-one-alarm-off). Please also [open an issue](https://github.com/soohyun-dev/mangbo/issues) with the code: false alarms are the bugs Mangbo cares about most.
</details>

<details>
<summary><strong>What if I don't have Ollama, or a GPU?</strong></summary>

Mangbo still patrols. Without a model (`--no-model`, Ollama not running, or the model not pulled) it runs everything that is decided by structure: the Burrow Map, `swallowed-navigation`, `discarded-debounce`, `near-miss-key`, `inverted-guard`, `missing-interpolation`, `invalid-nesting`, and every spot a detector can settle. Spots that need the model's verdict are counted and listed as not checked, never guessed. Point at Ollama on another machine with `OLLAMA_HOST`, as with Ollama itself.
</details>

<details>
<summary><strong>Can I use a different model?</strong></summary>

Yes, any Ollama model: `--model=<name>` or `"model"` in the config file. LM Studio, the llama.cpp server and vLLM work too: point [`server`](docs/guide/configuration.md#server) at their OpenAI-compatible `/v1` address. Bigger models catch a little more and raise more false alarms. The comparison is in [Accuracy](docs/ACCURACY.md#model-comparison).
</details>

<details>
<summary><strong>What about Vue, Svelte or the backend?</strong></summary>

Not yet. Mangbo starts with TypeScript, React and Next.js. What comes next is in the [roadmap](docs/PLAN.md) (Korean).
</details>

## Contributing

Issues and pull requests are welcome. When you propose a new rule, include **a real commit that introduced the bug** and **real code where it must stay quiet**. Mangbo is more embarrassed by a false alarm than by a miss.

```sh
npm install
npm test
npm run typecheck
```

## License

[MIT](LICENSE) · Meet the mascot in [CHARACTER.md](docs/CHARACTER.md) (Korean)
