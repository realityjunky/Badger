# document-review example

A synthetic editorial review workflow for the invented Lantern Press. It
exercises multiple Nodes, a reviewer decision gate, an artifact handoff, and a
local checker script.

## The workflow

Three Nodes:

1. `extract` — reads `inputs/draft.md` and writes review notes to
   `outputs/notes/review.md` (`Owner:`, `Date:`, and `Decision:` lines).
2. `review` — a decision gate (`review-gate`) where the reviewer accepts the
   draft (`accept`, which routes to `finalize`) or rejects it (`reject`, which
   ends the Run). The decision is scoped to the `extract.v1.notes` artifact.
3. `finalize` — writes the final report to `outputs/review.md` from the
   accepted notes, ending with `Verdict: PASS` or `Verdict: FAIL`, and checks
   it with the bundled script `scripts/check-review.mjs`.

## Authored inputs

| File                                              | What it is                                                                                                                                   |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `source/SOP.md`                                   | The Lantern Press editorial review procedure the workflow is built from                                                                      |
| `skills/document-review/SKILL.md`                 | The Skill instructions for the Nodes                                                                                                         |
| `skills/document-review/scripts/check-review.mjs` | The bundled checker script (side effects: `none`)                                                                                            |
| `plan.json`                                       | The checked-in FactoryPlan: Nodes, the `review-gate` decision, output schemas `extract.v1` and `report.v1`, and the Skill source             |
| `fixture/fixture.json`                            | The trial expectations: both files exist, the notes name the owner, the report ends `Verdict: PASS`, and the report matches a SHA-256 digest |
| `fixture/inputs/draft.md`                         | The synthetic draft the stub Agent reads                                                                                                     |

## Recorded results

| File                                                                                                                          | What it is                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `authoring/script.json`, `reference.json`, `pause-points.json`, `workflow-entry.json`, `skill-core.json`, `skill-review.json` | The lane outputs recorded once and checked in so CI runs with no Agent                                          |
| `agent.mjs`                                                                                                                   | The deterministic stub Agent the runner passes to `badger-hosts trial`; it is not part of the published package |

`authoring/*.json` must stay in step with `source/SOP.md` and the Skill. If you
edit either, re-record the lanes (see [`../../README.md`](../../README.md)).

## Run it

```bash
npm run build
node examples/run-examples.mjs document-review
```

Expected output:

```text
document-review: passed (5/5 expectations, package 1a523d654abc)
```
