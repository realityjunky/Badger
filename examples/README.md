# Runnable example workflows

Two small, synthetic examples show what a finished Badger workflow looks like
and exercise the whole standalone pipeline — `badger create`, `badger bundle`,
`badger-hosts` installation, and a `badger-hosts trial` run — without a model,
a server, MCP, or an Agent CLI.

| Example                                                  | What it exercises                                                                                    |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [`document-review`](workflows/document-review/README.md) | Three Nodes, a reviewer decision gate, a run-lifetime artifact handoff, and a bundled checker script |
| [`data-check`](workflows/data-check/README.md)           | A bundled summarizer script and a structured JSON artifact checked by a fixture expectation          |

Both examples are invented: Lantern Press, Orchard Metrics, the people, and
the numbers are synthetic. Do not put real data here. Every file under
`examples/` is scanned by `packages/kernel/test/examples.test.ts` for
protected-data markers and obvious personal data patterns.

## Run them

From the repository root, after `npm install` and `npm run build`:

```bash
npm run examples                       # every example
node examples/run-examples.mjs document-review   # one example
node examples/run-examples.mjs data-check
```

The runner prints one line per example and exits non-zero if any fails:

```text
document-review: passed (5/5 expectations, package 1a523d654abc)
data-check: passed (4/4 expectations, package d077f3c50a1e)
```

It needs only Node (22 or newer). Everything it builds lives in a fresh
directory under the operating system's temp directory, which it removes
afterwards; it never writes inside the repository.

## What the runner does

For each example, `examples/run-examples.mjs` runs three phases in a temp
directory:

1. **create** — copies the example's Skills and `plan.json` into a temp
   project and walks `badger create` through `start` (with `source/SOP.md`),
   `plan`, `scaffold`, `authoring`, `record` for every lane, `assemble`,
   `evaluate`, `approve`, and `publish`.
2. **install** — runs `badger bundle`, then `badger-hosts preview-install` and
   `commit` into a second temp project with `--host generic` and a project
   `.skills` directory. There is no MCP configuration.
3. **trial** — runs `badger-hosts trial` on the example's `fixture/`, with the
   example's `agent.mjs` as the stub Agent command. The stub reads the trial
   prompt, drives the installed package's bundled `scripts/workflow-state.mjs`
   adapter, runs the example's bundled script, and records the Node outputs.
   The run fails unless the trial exits 0 and every fixture expectation passes.

A failure names the example and the phase (`create`, `install`, or `trial`).
A failed expectation names the expectation id and the observed value.

## Files in an example

```text
examples/workflows/<name>/
  README.md              # what the example is and which files are authored vs recorded
  source/SOP.md          # authored input: the source document
  skills/<skill>/        # authored input: the Skill (SKILL.md and its scripts/)
  plan.json              # authored input: the checked-in FactoryPlan
  fixture/
    fixture.json         # authored input: expectations for the trial report
    inputs/...           # authored input: synthetic fixture inputs
  authoring/*.json       # recorded result: the lane outputs, checked in for determinism
  agent.mjs              # the deterministic stub Agent used by the runner only
```

### Authored by a person

- `source/SOP.md` and the Skill folder (`SKILL.md` and any bundled script) are
  the inputs you edit to change what the workflow does.
- `plan.json` is the FactoryPlan: the workflow name and goal, its Nodes, the
  decision gate, output schemas, and the Skill source with its script effects.
- `fixture/fixture.json` lists the expectations the trial report must satisfy,
  and `fixture/inputs/` holds the synthetic input files the stub Agent reads.

### Recorded results

- `authoring/*.json` are the outputs `badger create` records for each authoring
  lane (`script`, `reference`, `pause-points`, `workflow-entry`, `skill-core`,
  `skill-review`). They are generated once — by an Agent or, here, written
  alongside the checked-in Skill — and checked in so CI runs deterministically
  with no Agent. They must match the scaffolded inputs: editing `SOP.md` or a
  Skill without re-recording the lanes makes `create record` or `evaluate`
  fail.
- `agent.mjs` is not a recorded result. It is a stand-in for an Agent that
  reads the fixture inputs, runs the installed workflow through the script
  adapter, and writes the artifacts the fixture expectations check. A real
  Agent session would do the same work through the installed entry Skill.

## What to change to make it your own

1. Copy an example folder to `examples/workflows/<your-name>/` and change the
   workflow name in `plan.json`.
2. Rewrite `source/SOP.md` and `skills/<skill>/SKILL.md` (and any bundled
   script) for your task. If you add or rename Nodes, update the `customNodes`
   and `outputSchemas` in `plan.json`.
3. Replace `fixture/inputs/` and `fixture/fixture.json` with your synthetic
   input and expectations. For `file-sha256` expectations, recompute the digest
   with `sha256sum` after you update the stub Agent's output.
4. Re-record the authoring lanes. The fastest path is to run the `badger
create scaffold` phase of the runner, then run `badger create authoring`
   with a real Agent, or edit the `authoring/*.json` lane files to match the
   new Skill and record the paths the runner shows. Run `npm run examples`
   until it passes.
5. Update the stub `agent.mjs` so it drives your new Nodes and writes your
   artifacts, and add a `README.md` that says which files you authored and
   which are recorded.

The `document-review` example shows an Agent-driven stub with a decision gate;
`data-check` shows a single Node whose whole job is running a bundled script.
