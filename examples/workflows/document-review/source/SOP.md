# Lantern Press Editorial Review SOP

This synthetic procedure exists only to exercise a Badger example workflow.
Lantern Press is an invented publisher; the draft and the people named in it
are synthetic.

1. Read the draft in `inputs/draft.md`.
2. Extract review notes to `outputs/notes/review.md`. The notes must contain:
   - an `Owner:` line naming the draft owner;
   - a `Date:` line naming the date the draft records;
   - a `Decision:` line naming the single decision the draft records.
3. A reviewer decides whether the draft is ready for publication. Record the
   decision with a short rationale.
4. Write the final review report to `outputs/review.md`. Summarize the notes
   and end the report with `Verdict: PASS` or `Verdict: FAIL`.
5. Before finishing, check the notes and the report with the bundled script
   `scripts/check-review.mjs`.
