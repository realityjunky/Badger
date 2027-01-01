---
name: data-check
description: Check a synthetic CSV table with a bundled script and write a structured JSON summary.
---

# Data Check

Use this skill for the inspect Node of the `data-check` workflow.

1. Read the input table `inputs/records.csv`.
2. Run the bundled script `scripts/summarize.mjs` to write `outputs/summary.json`.
3. Check that the summary reports the row count, valid count, invalid count,
   duplicate ids, missing columns, and status.
4. Record the summary counts as completion evidence.
