# Accuracy

<sub>**English** · [한국어](ko/ACCURACY.md)</sub>

Mangbo's goal is **never to cry wolf**. This page explains how we measure that, where we stand, and what we don't know yet.

All numbers use the default setup (`qwen3.5:9b`, unanimous 3 votes, detectors on) on an M2 Pro Mac with 16 GB. The full process, including failed experiments, is logged by date in the [measurement log](M0-RESULTS.md) (Korean).

## Summary

| Metric | Result | Method |
|---|---|---|
| False positives on real PRs | **0 across 24 PRs** | replay merged PRs as they were just before merging |
| Alarms on real PRs | 2, **both real bugs** | every alarm opened and classified by hand |
| Burrow Map false positives | **0 across 24 PRs** · 11 apps, 550 PRs: 8 false at first (all fixed since), then 0 | same replay · Burrow Map alone (`--burrow-only`) |
| Public repositories (250 PRs) | first pass: 5 alarms (0 real, 1 debatable, 4 false) and a Burrow Map flood in 2 PRs · after fixes: 6 alarms (0 real, 3 debatable, 2 false, 1 fixed since), Burrow Map 0 | replay 50 PRs each of 5 open-source repositories |
| Unseen repositories (250 PRs) | first pass, nothing changed while measuring: 10 alarms (**0 real**, 2 debatable, 8 false) | replay 50 PRs each of 5 more repositories |
| Unseen repositories, third set (250 PRs) | first pass: 28 alarms (**5 real**, 4 debatable, 19 false; 18 of the false from four libraries) | replay 50 PRs each of 5 more apps |
| Real bug fixes (recall) | caught 1 of 7 at first, **3 of 7** after fixes; 2 missed for lack of installed types, 2 left alone on purpose | show the code just before 7 real fixes |
| Unseen open source | excalidraw: 47 of 54 spots settled without the model, 6 alarms (0 real, 2 debatable, 4 false) | scan code the rules were never tuned on |

## How we measure

We **don't advertise numbers from hand-written examples.** Examples are written by the person who wrote the rules, so they lean toward shapes the rules handle well. In fact, a setup with zero false positives on our examples flagged 22% of the suspicious spots in Mantine, a codebase it had never seen.

So we look at three things.

### 1. PR replay: the cost of everyday use

Each merged PR is rolled back to its state just before merging and patrolled with `mangbo review` against its base branch, the same scope a person sees when pushing (the lines this change touched).

| Repository | PRs | PRs with suspicious spots | Alarms | Real | False |
|---|---|---|---|---|---|
| Personal Next.js project A | 4 | 1 | 1 (critical) | 1 | 0 |
| Personal Next.js project B | 20 | 7 | 1 (minor) | 1 | 0 |
| **Total** | **24** | 8 | **2** | **2** | **0** |

- Critical: when a dynamic `import()` fails, the screen stays in its loading state. **Caught in the very PR that introduced it.**
- Minor: a failed clipboard copy gives the user no feedback.

#### Public repositories (2026-12-14)

The same replay on the last 50 merged PRs of five open-source projects. Dependencies were installed once at the latest commit (`--ignore-scripts`).

| Repository | PRs | PRs with suspicious spots | Spots | Alarms (after fixes) | Burrow Map |
|---|---|---|---|---|---|
| vercel/ai-chatbot | 50 | 5 | 10 | 1 debatable | 0 |
| vercel/commerce | 50 | 2 | 3 | 1 debatable | 0 |
| excalidraw | 50 | 7 | 22 | 2 false | 0 |
| react-hook-form | 50 | 0 | 0 | 0 | 0 |
| shadcn-ui/ui | 50 | 1 | 7 | 1 debatable, 1 false (fixed since) | 0 |
| **Total** | **250** | **15** | **42** | **6** | **0** |

**The first pass found real problems in Mangbo, not in the code**:

- **Burrow Map flood**: two excalidraw PRs changed the test setup, and test files "broke" in 11,897 places. Type breaks in test and story files (including `tests/` folders and `test-utils`) are no longer reported: they don't break the shipped app, and the test run catches them.
- **Monorepos**: the type checker used the repository's root `tsconfig.json`, which in shadcn-ui/ui covers every package (out of memory) and knows none of the packages' path aliases. Mangbo now uses each changed file's nearest `tsconfig.json` (following `references`, as in Vite apps) and shares one program between the rules and the Burrow Map.
- **HTML from trusted sources**: shiki output (through `then` and `useState`) and SVG strings fixed in a constant array were flagged. Both are now settled as safe by structure.
- **Code without semicolons**: the cleanup check compared positions that include leading whitespace, so in semicolon-free code a `return () => observer.disconnect()` did not count as cleanup. Fixed.

The rules were fixed on this data, so the "after fixes" column is **not** an unseen measurement. The next check is a fresh set of repositories.

What remains:

- **Debatable (3)**: components that take HTML or CSS through a prop (`<Prose html>` in commerce, the shadcn chart's color `config`). The values in these projects come from the store admin or the developer, but the component alone can't show that. And a code-highlighting promise without `catch` in ai-chatbot, which only fails if a module chunk fails to load.
- **False (2)**: excalidraw's font loading catches its own errors deep inside a custom `PromisePool`, four calls away. Mangbo doesn't follow it that far. How many of these alarms appear varies between runs (3, 0, 2), because the model decides them.

#### Unseen repositories (2026-12-14)

To check the fixes above, the same replay on five more projects. Mangbo was **not changed while measuring**, so the first-pass column is what it does on code it has never seen.

| Repository | PRs | PRs with suspicious spots | Alarms (first pass) | Burrow Map |
|---|---|---|---|---|
| TanStack/query | 50 | 0 | 0 | 0 |
| pmndrs/zustand | 50 | 0 | 0 | 0 |
| mckaywrigley/chatbot-ui | 50 | 0 | 0 | 0 |
| dubinc/dub | 50 | 4 | 3 false | 117 places (environment, see below) |
| openstatusHQ/openstatus | 50 | 5 | 2 debatable, 5 false | 0 |
| **Total** | **250** | **9** | **10: 0 real, 2 debatable, 8 false** | |

- **Callbacks the receiving component handles (4)**: `<Form onSubmit={async (values) => { await save(values) }} />`, where `Form` awaits the promise inside its own `try`/`catch`. Mangbo looked only at the callback. It now follows the prop into the component, and settles the spot when every call of the prop is handled.
- **Library calls that never reject (3)**: SWR's `mutate()` with no arguments (a refetch; SWR keeps fetcher errors as state) and react-hook-form's `trigger()` (returns `false`). Now known by package and signature, including renamed ones.
- **A hook typed with an interface (1)**: `const { makeRequest: update } = useApiMutation()` stopped at the interface, which has no body. Mangbo now follows the object the hook returns.
- **Debatable (2)**: a theme `<style>` built from validated values, and a search result that wraps unescaped matches of the site's own docs in `<mark>`.
- **Burrow Map in dub**: dependencies were installed without scripts, so `prisma generate` never ran and hundreds of files already lacked types before any change. Comparing types in that state is meaningless, so Mangbo now skips the Burrow Map's type check and says why when many files already fail to find dependency types.
- **Out of memory**: an openstatus PR that changed five packages at once ran out of memory. Mangbo now patrols one package at a time and releases it (peak 3.45 GB).

After these fixes, dub and openstatus were replayed again: **2 alarms, both the debatable ones above; 0 false**, and the Burrow Map reported 0 places in dub (it explained the skip instead). These numbers come from data the fixes were made on, so they are not an unseen measurement.

#### Unseen repositories, third set (2026-12-14)

After those fixes, five more apps, again **not changed while measuring**.

| Repository | PRs | PRs with suspicious spots | Alarms (first pass) | Burrow Map |
|---|---|---|---|---|
| umami-software/umami | 50 | 9 | 5 real (4 critical, 1 minor) | 0 |
| documenso/documenso | 50 | 10 | 3 debatable, 15 false | 0 |
| mfts/papermark | 50 | 4 | 1 false | 0 |
| elie222/inbox-zero | 50 | 2 | 1 false | 0 |
| formbricks/formbricks | 50 | 7 | 1 debatable, 2 false | 0 |
| **Total** | **250** | **32** | **28: 5 real, 4 debatable, 19 false** | **0** |

- **Real (5)**: in umami, an export button that stays loading forever when the request fails, two board saves whose failure is silently lost, a session-replay player that never appears when its chunk fails to load, and (minor) a copy button with no feedback when the clipboard refuses.
- **Libraries that never reject (18 of the 19 false)**: nuqs URL-state setters (10), react-call dialogs' `.call()` (5), TanStack Query's `refetch()` (2) and the Pages Router's `router.push` (1). Mangbo only knew they return promises. Each is now known by package and signature.
- **An unsubscribe through optional calls (1)**: `return app?.onInboxShown?.(listener)` in an effect is `(() => void) | undefined`, and was not accepted as cleanup.
- **Debatable (4)**: three in documenso that tell the user about the failure (a toast, then rethrow; a mutation with `onError`) but still leave a rejection — these are now **minor** instead of critical — and an email footer HTML that is sanitized on the server.
- **Out of memory**: formbricks' web app is 14.5k files with types, 3.1 GB for one program, which exceeds Node's default heap once before and after are compared. Mangbo now raises its own heap limit to half the machine's memory (up to 12 GB).

After these fixes, the 32 PRs with suspicious spots were replayed again: **10 alarms — 6 real, 3 debatable, 1 false** (19 false before). The real ones are the five in umami plus one in documenso: a search callback that fails while the receiving multi-select awaits it without `catch`, leaving it loading forever. It was not raised in the first pass, because the model decides these. The one false alarm, `void generate()` in a command-line script, is fixed since: files under `scripts/` or starting with `#!` are not app code, and a crash is what they should do. These numbers come from data the fixes were made on, so they are not an unseen measurement.

### 2. Scanning unseen code: the false-positive burden

We patrol entire mature open-source codebases that the rules were never tuned on. Mature code is mostly healthy, so nearly every alarm is a false-positive candidate. Every alarm is opened by hand and classified as **real / debatable / false**.

| Codebase | Files | Suspicious spots | Settled without model | Alarms | Real | Debatable | False |
|---|---|---|---|---|---|---|---|
| excalidraw | 557 | 54 | 47 | 6 | 0 | 2 | 4 |
| chakra-ui | 743 | 3 | 1 | 0 | 0 | 0 | 0 |

We know the causes of the remaining four false positives. Two come from types read as `any` because the downloaded sources had no dependencies installed. Two come from code that writes self-generated SVG into HTML, and one of those has since been fixed by the [DOM serialization rule](guide/alarms.md#html-injection).

### 3. The Burrow Map on 550 PRs

`--burrow-only` replays just the Burrow Map, with no model, so it runs over many PRs quickly. We ran it on 50 PRs each of 11 apps (ai-chatbot, commerce, ui, umami, chatbot-ui, dub, openstatus, documenso, formbricks, inbox-zero, papermark), including the new server/client boundary and route param checks. Dependencies were not installed.

- 8 places were reported, all false, in 3 PRs. Both causes are fixed:
  - ai-chatbot (2): a server file imported only a constant from a module, and that module's JSX was taken as server-rendered. The boundary check now follows what renders what.
  - inbox-zero (6): lines already broken before the change, read as `any` without installed types, looked new because the error text embeds the changed type. Unchanged files now match errors by location.
- Rerunning the 3 PRs gives 0. In 236 PRs the type comparison was skipped with a notice, because most dependency types were missing.

### 4. Breaking things on purpose: the Burrow Map

In a scratch clone of a personal project, we make realistic changes and check that the Burrow Map finds every broken connection.

| Change | Result | Time |
|---|---|---|
| Rename one type field (1 line) | 25 places in 16 files outside the diff (test files excluded) | 4.7s |
| Delete one page | 6 links that pointed to it | 2.4s |
| Remove one `dispatchEvent` line | 1 listener that will never run | 3.8s |

### 5. Bug-fix replay: what Mangbo misses

PR replay shows whether Mangbo cried wolf, not whether it missed something. So we picked real bug-fix commits from public repositories, by commit message and then by reading the diff, keeping only bugs inside Mangbo's rules. We show Mangbo the code just before each fix and check whether it raises an alarm on the lines the fix changed. The cases list only the repository and commit; the code is fetched when measuring.

| Case | Bug | First pass | After fixes |
|---|---|---|---|
| TanStack/query db79da70e | a save promise called without catching its rejection | missed | missed: the return type is unknown without installed dependencies |
| TanStack/query 3c79861ab | rejected `postMessage` promises | missed | missed: same reason |
| TanStack/query 4e1c4338a | `then()` on a pending promise, rejection unhandled | **caught** | **caught** |
| dub 73c6137bc | invite form stuck loading when the request fails | missed | **caught**: handlers wrapped by react-hook-form's `handleSubmit` now count |
| openstatus 43d9b2b9 | onboarding pushes a URL query value unchecked | missed | **caught**: nuqs `useQueryState(s)` values now count as user input |
| formbricks 6d0884439 | effects schedule `setTimeout` without clearing it | missed | missed on purpose: one-shot timers end by themselves |
| papermark e5f8742d | carousel never removes one `api.on` listener | missed | missed on purpose: the listener lives on an object the component owns |

First pass 1 of 7, after fixes 3 of 7. Of the 4 still missed, 2 come from the measuring setup (no dependencies installed) and 2 are bugs Mangbo leaves alone so as not to cry wolf. We tried catching the last one: as a rule it raised critical alarms on 10 copies of a widely used carousel component across the cloned repositories, but said nothing about the actual bug. So we dropped it.

The two fixes also found a new real bug in umami's SSO page, which pushes a `url` query value unchecked.

### 6. Review comments: why they are experimental

[Review](guide/review.md) comments are measured the same way: 16 small bug fixes from ai-chatbot, commerce, react-hook-form and umami, each picked because the bug shows in the changed code alone. Each fix is reversed so the bug appears as added lines, and the fixed code is hidden. A case counts as found when a comment lands within 2 lines of the bug.

| `qwen3.5:9b`, 16 GB Mac | Found |
|---|---|
| Default (3 reviews, 2 votes, then a check) | 2 of 16 |
| Same, plus the definitions of imported names the changed lines use | 2 of 16 |

The same setup found a different 0 to 3 of the first 8 cases on different runs. A 9B model reviewing freely is too unstable to turn on by default, and showing it more code did not help. Comments stay experimental until a model or method clears this bar.

## Model comparison

The same pipeline with only the model swapped (4 bugs + 4 tricky healthy cases per rule, 24 cases, detectors off, average of 3 runs).

| Model | Memory | False positives per run | Recall | Per case |
|---|---|---|---|---|
| **qwen3.5:9b** | ~8 GB | **1.3** | 89% | 8.0s |
| qwen2.5-coder:14b | ~10 GB | 2.7 | 86% | 8.3s |
| qwen3:14b | ~10 GB | 5.7 | 100% | 7.9s |

Bigger models catch more and cry wolf more. Mangbo defaults to the model with the fewest false positives.

## What we don't know yet

- **Unseen validation after the second round of fixes.** The unseen repositories above were then used to fix Mangbo too, so the next check needs yet another set.
- **Recall on real code is measured on only 7 bug fixes** ([bug-fix replay](#5-bug-fix-replay-what-mangbo-misses)). That is too few to give a rate; it shows where the misses come from.
- **Verdicts vary a little between runs** because the model samples. Unanimous voting reduces this, but not to zero.
- **`near-miss-key` and `inverted-guard` never ask the model.** Each was run over the current code of 20 cloned repositories (about 37,000 files) and raised no alarm there; each raises one on the code just before the real fix it was built from (vercel/ai-chatbot 95a2af2, umami af958b6). For `near-miss-key`, keys written without quotes were dropped after they caused 13 false alarms in that run.
- **`missing-interpolation` was built from a sample of real fixes, not from one bug.** Of 103 bug fixes drawn at random from 12 public apps, most needed knowledge of the product (a wrong status code, a missing field); this kind, a variable left as text, was one of the few a structure check can settle. The rule was then tuned on 29 public commits that fix it and checked on 29 others it had not seen: it caught 14 and 16 (13 before names such as `window` and `process` were accepted). It raised no alarm over about 99,000 files of 19 repositories, including code-generating tools (Vite, Astro, TanStack Router), where the first version raised 14.
- **`invalid-nesting` came from the same sample** (a `<div>` inside a `<p>` in openstatus). Over the 19 repositories it raised 21 alarms, all real invalid nesting still in the code, and no false alarm. On 102 public nesting fixes it caught 39 with the imported components available and 27 from the changed file alone. It is minor: it does not block the push.
- **There are only ten rules.** Mangbo chose to be narrow and right rather than broad. `open-redirect` (added after the measurements above) was then replayed alone (`--rules`) over the same 550 PRs of 11 apps: 2 alarms, 1 real and 1 debatable. The real one is a commerce server action that redirected to a `url` taken from form data (#1364); the maintainers later changed it to read the checkout URL from the cart on the server. `swallowed-navigation` found no spot in those PRs. On the current code of 15 cloned repositories (about 20k files) it found 4 spots; the model raised 3 (1 real in chatbot-ui, 2 debatable in dub) and settled the guarded one in openstatus as safe. `swallowed-navigation` (added later still) never asks the model. On the same repositories it found 10 spots, all settled as safe because the `catch` rethrows, and it raises an alarm on the code just before openstatus fixed exactly this bug (fc505eca).

## Measure it yourself

```sh
# scan unseen code
node packages/eval/scan/run.ts <source folder> [model] --out=scan.json

# PR replay: <repository> is left untouched, a clone in <work folder> is used
node packages/eval/pr-replay/run.ts <repository> <work folder> --prs=20

# a public repository cloned just for measuring: run in place, squash-merged PRs included
node packages/eval/pr-replay/run.ts <clone> <work folder> --in-place --branch=main --prs=50

# only some rules (e.g. a new one) over many PRs
node packages/eval/pr-replay/run.ts <clone> <work folder> --in-place --branch=main --prs=50 --rules=open-redirect

# the Burrow Map only, no model (fast, many PRs)
node packages/eval/pr-replay/run.ts <clone> <work folder> --in-place --branch=main --prs=50 --burrow-only

# bug-fix replay (recall): repositories are cloned into <work folder>
node packages/eval/fix-replay/run.ts <work folder>

# review comment recall (16 cases); --server to try a model on another machine
node packages/eval/review-replay/run.ts <work folder> [--model=<name>] [--server=<url>]

# verdict benchmark (24 cases)
node packages/eval/m0/run.ts qwen3.5:9b --runs=3
```

If you measure Mangbo on another repository, please share the results, **especially the false positives**, in an [issue](https://github.com/soohyun-dev/mangbo/issues). We'll add them here.
