# Accuracy

<sub>**English** · [한국어](ko/ACCURACY.md)</sub>

Mangbo's goal is **never to cry wolf**. This page explains how we measure that, where we stand, and what we don't know yet.

All numbers use the default setup (`qwen3.5:9b`, unanimous 3 votes, detectors on) on an M2 Pro Mac with 16 GB. The full process, including failed experiments, is logged by date in the [measurement log](M0-RESULTS.md) (Korean).

## Summary

| Metric | Result | Method |
|---|---|---|
| False positives on real PRs | **0 across 24 PRs** | replay merged PRs as they were just before merging |
| Alarms on real PRs | 2, **both real bugs** | every alarm opened and classified by hand |
| Burrow Map false positives | **0 across 24 PRs** | same replay |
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

### 2. Scanning unseen code: the false-positive burden

We patrol entire mature open-source codebases that the rules were never tuned on. Mature code is mostly healthy, so nearly every alarm is a false-positive candidate. Every alarm is opened by hand and classified as **real / debatable / false**.

| Codebase | Files | Suspicious spots | Settled without model | Alarms | Real | Debatable | False |
|---|---|---|---|---|---|---|---|
| excalidraw | 557 | 54 | 47 | 6 | 0 | 2 | 4 |
| chakra-ui | 743 | 3 | 1 | 0 | 0 | 0 | 0 |

We know the causes of the remaining four false positives. Two come from types read as `any` because the downloaded sources had no dependencies installed. Two come from code that writes self-generated SVG into HTML, and one of those has since been fixed by the [DOM serialization rule](guide/alarms.md#html-injection).

### 3. Breaking things on purpose: the Burrow Map

In a scratch clone of a personal project, we make realistic changes and check that the Burrow Map finds every broken connection.

| Change | Result | Time |
|---|---|---|
| Rename one type field (1 line) | 37 places in 26 files outside the diff | 4.7s |
| Delete one page | 6 links that pointed to it | 2.4s |
| Remove one `dispatchEvent` line | 1 listener that will never run | 3.8s |

## Model comparison

The same pipeline with only the model swapped (4 bugs + 4 tricky healthy cases per rule, 24 cases, detectors off, average of 3 runs).

| Model | Memory | False positives per run | Recall | Per case |
|---|---|---|---|---|
| **qwen3.5:9b** | ~8 GB | **1.3** | 89% | 8.0s |
| qwen2.5-coder:14b | ~10 GB | 2.7 | 86% | 8.3s |
| qwen3:14b | ~10 GB | 5.7 | 100% | 7.9s |

Bigger models catch more and cry wolf more. Mangbo defaults to the model with the fewest false positives.

## What we don't know yet

- **The sample is small.** The PR replay covers 24 PRs from two personal projects, and 16 of them had no suspicious spots at all. Measuring on more repositories is next.
- **Recall on real code is not measured.** PR replay shows whether Mangbo cried wolf, not whether it missed something. On 5 real bug-fix commits, it missed 2 of 3 (one outside the rules' scope, one missed by the model).
- **Verdicts vary a little between runs** because the model samples. Unanimous voting reduces this, but not to zero.
- **There are only three rules.** Mangbo chose to be narrow and right rather than broad.

## Measure it yourself

```sh
# scan unseen code
node packages/eval/scan/run.ts <source folder> [model] --out=scan.json

# PR replay: <repository> is left untouched, a clone in <work folder> is used
node packages/eval/pr-replay/run.ts <repository> <work folder> --prs=20

# verdict benchmark (24 cases)
node packages/eval/m0/run.ts qwen3.5:9b --runs=3
```

If you measure Mangbo on another repository, please share the results, **especially the false positives**, in an [issue](https://github.com/soohyun-dev/mangbo/issues). We'll add them here.
