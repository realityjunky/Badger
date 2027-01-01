# Orchard Metrics Data Check SOP

This synthetic procedure exists only to exercise a Badger example workflow.
Orchard Metrics is an invented team; the table and its labels are synthetic.

1. Read the input table `inputs/records.csv`. The table has an `id` column, a
   `label` column, and an `amount` column.
2. Run the bundled script `scripts/summarize.mjs` to write the structured
   summary to `outputs/summary.json`.
3. The summary reports the row count, the valid count, the invalid count,
   duplicate ids, missing columns, and a status. The status is `pass` when
   there are no invalid rows, no duplicate ids, and no missing columns;
   otherwise it is `fail`.
4. Record the summary counts as evidence for the Node.
