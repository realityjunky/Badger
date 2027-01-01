---
name: document-review
description: Review a short editorial draft against the Lantern Press checklist and record a verdict.
---

# Document Review

Use this skill for the Nodes of the `document-review` workflow.

1. Read the draft and extract an `Owner:` line, a `Date:` line, and a
   `Decision:` line for the review notes.
2. Check that the draft names one owner, one dated reference, and one decision.
3. Present the draft to the reviewer for the accept or reject decision.
4. Write the final report from the accepted notes and end with the verdict line.
5. Run the bundled checker `scripts/check-review.mjs` against the notes and the
   report before recording completion.
