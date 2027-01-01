# data-check example

A synthetic CSV check workflow for the invented Orchard Metrics. It exercises
a bundled script and a structured JSON artifact, checked by a file expectation
in the fixture.

## The workflow

One Node, `inspect`:

- runs the bundled script `scripts/summarize.mjs` on `inputs/records.csv`
  (columns `id`, `label`, `amount`) and writes `outputs/summary.json` with
  the row counts, invalid rows, duplicate ids, missing columns, and a
  `pass`/`fail` status;
- records the output artifact `summary` under schema `summary.v1` and the
  summary counts as evidence.

The script runs with `local-writes` side effects, so it is a bundled Skill
script the workflow declares rather than the stub Agent doing the work itself.

## Authored inputs

| File                                      | What it is                                                                                                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `source/SOP.md`                           | The Orchard Metrics data check procedure the workflow is built from                                                        |
| `skills/data-check/SKILL.md`              | The Skill instructions for the `inspect` Node                                                                              |
| `skills/data-check/scripts/summarize.mjs` | The bundled summarizer script (side effects: `local-writes`)                                                               |
| `plan.json`                               | The checked-in FactoryPlan: the `inspect` Node, output schema `summary.v1`, and the Skill source                           |
| `fixture/fixture.json`                    | The trial expectations: the summary file exists, reports `"status": "pass"` and `"valid": 4`, and matches a SHA-256 digest |
| `fixture/inputs/records.csv`              | The synthetic table the stub Agent checks                                                                                  |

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
node examples/run-examples.mjs data-check
```

Expected output:

```text
data-check: passed (4/4 expectations, package d077f3c50a1e)
```
