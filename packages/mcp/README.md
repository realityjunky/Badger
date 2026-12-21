# `@realityjunky/badger-mcp`

Use status to verify candidate [Phase handoffs](../../docs/verified-phase-handoffs.md) and start only after confirmation. Keep the receiving Run ID and handoff.requestId stable for replay. Reporting retries emit bounded [observations](../../docs/operational-evidence.md) when enabled.

The local Badger MCP runs over stdio and connects to one deployment through
its HTTP API. It delivers the expert (#54), engineer (#55), and Operator installation (#64)
profiles, local Run tools (#65), dashboard gate delivery (#66), and Run integrity
and recovery reporting (#67). The service owns roles,
questionnaire records, Skill identities, and sign-offs.

Build and install the local command from the repository root:

```bash
npm install
npm run build
npm link -w packages/mcp
```

Alternatively launch `node /absolute/path/to/Badger/packages/mcp/dist/src/cli.js`.
The dashboard's **Settings → Personal access tokens → Connect your Agent**
offers JSON for Claude Code, WorkBuddy and Antigravity, and TOML for Codex.
Paste the token into the generated private host configuration and restart the
connection. Each Badger entry connects to one deployment with one token.

| Setting                                                                 | Value                                                                                                                         |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `BADGER_URL`                                                            | Deployment URL including its base path. Use HTTPS or loopback HTTP.                                                           |
| `BADGER_MCP_PROFILE`                                                    | `auto` for all permitted tools, or one or more comma-separated profiles such as `engineer,operator`.                          |
| `BADGER_ENGINEER_TOKEN`, `BADGER_EXPERT_TOKEN`, `BADGER_OPERATOR_TOKEN` | Use the matching field for a single named profile.                                                                            |
| `BADGER_MCP_TOKEN`                                                      | Use this field for `auto` or a combination of profiles. Give this token the workflow roles and scopes needed for those tasks. |
| `BADGER_AGENT_HOST`                                                     | Optional audit label of 1 to 200 printable ASCII characters. Defaults to the machine hostname.                                |
| `BADGER_MCP_MAX_INLINE_BYTES`                                           | Inline result limit from 1024 to 16777216 bytes. Defaults to 131072.                                                          |

Use separate named MCP server entries to use different credentials concurrently.
Existing entries can continue to use their current environment settings.

| Tool                   | Behavior                                                                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whoami`               | Read the token owner's identity and scopes.                                                                                                                                                        |
| `inbox`                | Read a bounded page of inbox items, with absolute dashboard links and the service's next cursor.                                                                                                   |
| `my_questions`         | Read current assigned questions, own answers, and comments, optionally for one workflow version.                                                                                                   |
| `save_answer`          | Save the user's answer with the answer and question revisions just read: `text` for free text, `value` for other answer types, and `attachments`. First drafts use answer revision `0`.            |
| `upload_attachment`    | Upload a local file the user chose for an assigned question and return its attachment receipt. It stays private until a submitted answer lists it.                                                 |
| `submit_answer`        | Submit a saved answer with its current revisions. The service marks it as sent through an Agent and records the Agent host.                                                                        |
| `comment`              | Add the user's words to a question's thread.                                                                                                                                                       |
| `raise_concern`        | Send volunteered workflow knowledge to the Engineer.                                                                                                                                               |
| `upload_skill_version` | Preview a local folder or an edit against `baseHash`. Upload with `confirmed: true` and the preview's `expectedHash`.                                                                              |
| `open_dashboard`       | Return a dashboard link for a person to confirm, acknowledge, dispute, approve, publish, or answer a gate. Offer URL-mode elicitation when the host supports it. Opening the link never signs off. |

Tool discovery reads the service's current role and scope capabilities, and
a call reuses a read from the last 30 seconds, because every read is a
rate-limited token request. Each HTTP request is still checked by the service
against the person's current roles, the token's scopes, and its target's
permissions and revisions. A refused call, or a call to a tool missing from
the recent read, rereads the capabilities, and when the permitted tools change
the MCP sends `notifications/tools/list_changed`. A token never signs off.

A refused call returns the status, the error kind (`invalid`, `denied`,
`rejected`, `conflict`, or `unavailable`), and the facts needed to retry, such
as a conflict's `currentRevision` or the rate limit's `Retry-After`. Requests
time out after 30 seconds; an upload allows another second for every 64 KiB it
sends. A write that times out may still have been saved, and the tool says so:
an identical Skill upload returns the existing version, and a repeated
attachment upload stores another private copy. Server instructions require
Agents to submit only what the user said, and only when instructed to save or
send it. A host accepting a URL elicitation does not constitute approval.

Questions from `my_questions` carry their `answerType`; a question without one
takes free text. `save_answer` sends free text as `text` and other types as
`value`, using the service's shapes: one of the question's options, an array
of distinct options, `true` or `false`, a number in the question's unit, or
table rows matching its columns. `attachments` lists the IDs of every
attachment the draft keeps, so a save without it keeps none; a file question
needs one before submission. The service validates values and attachments
against the current question revision, as it does for the dashboard.

`upload_attachment` takes the `questionRevision` just read and a local `file`,
with an optional `name` (the file's base name by default) and `mediaType`
(inferred from `.txt`, `.csv`, `.json`, `.pdf`, `.png`, `.jpg`, or `.jpeg`).
Before sending a byte, the MCP checks that the person is a current assignee of
that revision, that the service allows the type, and that the regular file is
within the service's per-file size limit; symbolic links and special files are
refused. The service validates the content and returns an immutable
`{attachment: {id, name, mediaType, size, hash}}`. Attachments are examples
only and must never contain real data.

## Tool contracts

[The operation registry](../../docs/operation-registry.md) supplies the strict input schema, description, read-only hint and eligible profiles for each tool. The server checks current capabilities and per-target access. A tool list never grants permission. A personal token can deliver an existing decision to the local runtime through `status` or `next`. It cannot answer a Run gate.

## Engineer drafting

Use a token with the `engineer` scope and a workflow's Engineer role (or an
Administrator). The engineer profile keeps `whoami`, `inbox`, and
`open_dashboard`, and adds these tools. All version tools take `workflowId`
and `versionId`; job tools also take `jobId`.

| Tool                      | Behavior                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_jobs`               | Read jobs, leases, and suggestions for one workflow version.                                                                                                                                 |
| `working_dossier_job`     | Read the working Semantic dossier revision, exact checked pins and file hashes, edit schema, reviewed answers, and review link.                                                              |
| `working_dossier_sources` | Quote the job's `dossier.pinsHash` to prepare verified copies of the pinned files in a private local folder.                                                                                 |
| `save_working_dossier`    | Save an edit against the job's `revision` and `pinsHash`. Returns the revision that saved the edit, the current revision, and the dashboard review link.                                     |
| `claim_job`               | Quote a queued or submitted job's `revision`; claim it and return a private local folder with context, schema, pinned files, and the latest saved suggestions in `result.json` when present. |
| `submit_job`              | Supply the claimed `folder`. Validate and save `result.json` while retaining this session's exclusive claim for repeated follow-up changes.                                                  |
| `job_assessment`          | Read the server’s readiness, blockers and chat questions for this job, or wait briefly for a revision.                                                                                       |
| `respond_to_finding`      | Record an Engineer answer or instruction, defer a question to the UI, request implementation or verification, or save an assigned working patch.                                             |
| `edit_skill_files`        | Preview or save changes to an exact pinned Skill as a successor version.                                                                                                                     |
| `finish_job`              | When the person authorizes handoff, hand the latest saved suggestions to the dashboard and release the claim for editing or another Agent.                                                   |
| `release_job`             | End this session's claim. Saved suggestions become available for review; a job without suggestions returns to the queue.                                                                     |
| `questionnaire`           | Read the workflow version's questionnaire, including draft questions and submitted suggestions.                                                                                              |
| `ledger`                  | Read the kernel's five-part ledger and optional `sinceRound` changes.                                                                                                                        |
| `readiness`               | Read the kernel's blockers by dossier topic.                                                                                                                                                 |

Copy the working dossier prompt from the Workflow version's **Source study**
tab. For an installed Skill, pass `localSkillRoots` with its Skill ID and
folder, or pass `localSourceRoot` for a parent directory with folders named
after the Skills. The MCP copies files whose hashes match the inventory and
fetches the rest from Badger. Read the `localPath` for each file in the
returned manifest. On a rate limit, repeat the same request after the given
delay to resume. The verified copies stay private for this MCP connection.

Send the edit inline or write `edit.json` in the returned folder and pass
`folder`. Reuse the edit ID and body on a retry. If another save or pin change
causes a conflict, open the current job and reconcile the edit before
submitting again. A working dossier save is visible in the dashboard. The
Engineer confirms a mapped build there.

For local checkers, compare the `working_dossier_job` implementation inventory
with the guardrails and their dependencies. Before the first successful build,
an Engineer can instruct the Agent to supply the missing files in a
`save_working_dossier` edit. Quote the usual `revision`, `pinsHash` and
`editId`. The optional `implementation` object takes two fields.

- `fromPublication` selects an immutable `id` and `packageHash` returned by
  `list_published_workflows` for the immediate predecessor. It starts an
  empty working directory with only the verified `implementation/` files.
- `changes` is a required array. Each entry gives a portable `path`,
  `previousHash` (null for a new file) and UTF-8 `content` (null for removal).
  The base hash refers to the selected publication or the current working
  file. New or replaced bytes must match a checker or dependency declared in
  the resulting map. Use an empty array to keep all inherited files unchanged.

Inspect `readiness` for any remaining bindings and reload the job to check
the inventory. The save records a revision and withdraws an earlier build
confirmation. It preserves the checked pins. After generation use the
assigned implementation job for package changes.

A signed-in Engineer requests drafting from
**Questionnaire → Drafting jobs and suggestions**. Source study also links there
from the Workflow version. Question drafting and follow-ups choose a draft round;
follow-ups also name a published parent. The other kinds are `source-study`
(one pinned Skill), `restate-answer` (an answered question), `translate-question`
(a question and target locale), and `import-open-questions` (a pinned Skill and
draft round). The claim response and `job.json` identify those targets.
The folder holds only the pinned Skills the job's kind reads, which the claim
result's `skills` lists: the job's Skill for source study and imports, every
pin for question, follow-up, and plan drafting, and none for restatement and
translation. Before writing anything, claiming verifies the context hash and
every file against its pin's inventory, and refuses any path with a `.git`
component in any letter case, as a folder or a file, including spellings that
HFS+ or Windows file systems resolve to `.git`, so Git never finds a repository
configuration it would run; a refused claim is released. Files
never execute. Folders use mode `0700` and files `0600`. Claims belong to one
MCP connection, which checks them every five minutes and releases them on
disconnect. Thirty minutes without a submission or an explicit `list_jobs`
read expires the claim; background checks do not keep idle claims alive.
Local files persist for reference, but after release, finish, expiry or a new
connection, read the current job revision and claim it again. Read the new
folder's `result.json`, which includes edits by people who worked in between;
old folders cannot submit or end the new claim. Delete old folders when finished; they
contain workflow evidence. General large-result files remain connection-local.

`submit_job` keeps the dashboard status **Claimed**, including after the first
valid result. The same session can edit `result.json` and submit again. Other
people cannot edit, accept, discard or claim that job while the claim is active.
The Agent reads the server assessment on claim and after each save. In chat it shows the issues, recommends a next step and asks the Engineer about each open decision. `job_assessment` returns the same assessment by job ID, including after a disconnect. Set `since` to its assessment hash and `waitSeconds` to 1–25 to watch for a reviewer or a new decision. Waiting does not extend a lease.

Use `respond_to_finding` with the assessment hash and the finding and observation IDs it supplied. Record the Engineer's exact answer with `answer` or technical direction with `instruct`. The response remains available in Findings, including on a fresh claim. Use `defer` only on an explicit request for manual handling. It places the question under **Questionnaire → Questions deferred from chat**. The Engineer can open a formal round there. Signing a formal resolution or a release remains a dashboard action.

For a source change, `edit_skill_files` previews or saves a successor to the exact pinned Skill. For a map change, use `working_dossier_job` and `save_working_dossier`. Its response includes current readiness. An Engineer’s chat answer to a mapped question can be used directly in its matching decision field. Use the server’s chatAnswers entry as chatAnswerId and quote its exact text. A corrected answer makes the earlier citation stale. Reviewed Questionnaire answers remain available for formal decisions. For a package implementation, request `implement`, claim the returned job in the same conversation and submit its scoped patch. When the Engineer asks to store it, `save-working-files` writes the versioned working package files. A new build includes them. Verification can be requested with `verify`.

For a finding routed to an authoring lane, use `respond_to_finding` with `revise-lane` when the Engineer asks for a revision. `implement` also dispatches a lane finding. Badger resolves names such as `pause-points:reference/decision-points.md` against the current candidate and returns the existing or newly queued assignment with its source finding. Claim that job in the same conversation, revise its assigned report and hand it off on instruction.

When the Engineer requests handoff, call `finish_job` with the latest ready assessment hash. A stale or blocked handoff returns the current assessment and preserves the claim. To leave an unfinished draft for manual work, use `release_job`. If a map or file change supersedes a candidate, read the old job assessment and continue with the linked current jobs in the same chat.

New jobs include a server-owned template snapshot. Claim writes its assembled
processing instructions to `instructions.md` beside the schema and context;
read it before drafting. The job and instructions expose `outputLocale`: the
bound Workflow version's locale, or the explicit target for a translation job.
Use it for generated workflow and review narrative, including source statements and
script-effect rationale, conditional behavior and uncertainty. Keep schema
values, identifiers, code, source paths, hashes and verbatim citations exact.
Formal Skills, references, tests and package documentation retain English.
Personal interface language does not translate records or override this target.
Administrators manage templates in the dashboard,
and changes affect future jobs. No dedicated questionnaire Skill installation
is required. See [Dashboard prompts](../../docs/dashboard-prompts.md).

Assigned people use `answer_context` for server instructions, the current
question and their own private answer draft. Engineers can answer when assigned,
using their engineer token. Engineers and Field experts review and edit
unclaimed questionnaire suggestions in the dashboard. Agents revise them
only after claiming the job through MCP. Standalone review tools and token
writes to the human review endpoint remain unavailable.
Approval, acknowledgement, publication and other sign-offs remain dashboard
actions.

Write `result.json` using the claimed job's `output-schema.json`. Question jobs
use `{"questions":[…]}`; source study uses `{facts, interfaces: [], scriptEffects?}`; restatement uses
`{facts: [{text, answers: [{personId, revision}]}]}`; translation uses
`{text, rationale}`; imports use `{questions: [{number, source, question}]}`.
Source citations bind the pinned Skill hash, file hash, path, and line range.
Restatements use the Workflow version's locale and exact submitted answer
revisions; acceptance still leaves expert acknowledgement outstanding.
Each question needs text, topic, targets, rationale, evidence, assignees, and
priority. A result is limited to 1 MiB and 20 questions (or 100 source facts
or 100 restatement facts). Single-Skill studies cannot generate cross-Skill
interfaces. Questionnaire discovery jobs receive both Skills for that comparison. Local reads refuse
symbolic links and special files. The service validates the schema again.
A claim's Skill files total at most twice the deployment's
`BADGER_UPLOAD_MAX_BYTES`, so any two Skill versions within the upload limit
fit. Leases last 30 minutes of inactivity and are bound to the claiming person,
token, host, claim kind, and lease ID. Expired leases make saved suggestions
available for review, or return empty jobs to the queue, on the next job or
Engineer questionnaire read. At the same boundaries, a change to a job's inputs, the
part of the context its kind's result depends on, cancels it when queued,
claimed, or submitted. Discovery jobs also depend on the current ledger,
Source study, submitted answers, concerns, discussion and settings; narrower
job kinds ignore changes they do not read. The
old lease cannot submit after expiry, release, or re-claim.

Plan drafting (#58) uses the same tools. The Engineer requests **Plan versions
→ Request plan draft** after the Workflow owner approves the dossier. A
`draft-plan` context includes `planning.input` with the approved dossier and
pins, `planning.skeleton`, and `planning.basePlanVersionId`. Complete the
skeleton and write `result.json` as `{"plan":{…}}` using the supplied schema.
Submission returns a dashboard link to the workflow's `#plan` panel. A signed-in
Engineer reviews and accepts or edits the suggestion before it becomes a Plan
version; the Workflow owner then approves it separately. Agents cannot save,
accept, or approve plans. A changed planning input or a newer Plan version
cancels pending drafts.

The claimed `job.json` identifies the job kind, selected draft round, and parent question, if any. Submission saves suggestions and returns a dashboard link while keeping the claim. Finishing opens the requester's review inbox item. Use `open_dashboard` with `action: "review_suggestions"` to offer that link through URL elicitation when the host supports it. It
creates no Question, Fact, resolution, or publication. The Engineer reviews,
edits, removes suggestions from the batch, or discards the batch with a
reason in the dashboard. Acceptance creates draft questions in the selected
round, preserving the parent link for follow-ups. Publishing the round and
resolving its parent remain separate people-only actions. Review decisions
bind the exact result, edits, and current input hashes. The MCP has no
acceptance, rejection, or sign-off tool.

For an upload or edit, provide the existing `skillId` and local `folder`. An
edit may also quote the exact retained `baseHash` it starts from. No effect
declarations or model credentials are needed. The preview creates no immutable version.
After the user reviews it, repeat with `confirmed: true` and the preview hash as
`expectedHash`. Also quote the preview's `confirmationHash` for an edit. A
metadata-only inspection of the entire
folder refuses any path segment that names Git metadata, by the rule claimed job
folders use and the service applies to uploads: `.git` in any letter case,
including spellings that HFS+ or Windows file systems resolve to `.git`, and
including an empty `.git` directory. It refuses before any file contents are
read or upload requests are sent. Upload the Skill without its `.git` folder,
for example from `git archive` output. Symbolic links and special files are refused; the service's file, total-byte, and file-count limits are also checked
locally before transfer. Files never execute, and real data must not be uploaded.

For a `source-study` job, read `context.json`'s `scriptEffectContract` and the
exact pinned files locally, including relevant helpers and configuration.
Draft `scriptEffects` with each script's version/path, proposed labels,
rationale, immutable citations, conditional behavior, and uncertainty using
`output-schema.json`. Preserve useful per-Skill facts even when effects
remain incomplete. Empty or omitted entries remain pending. The Engineer
accepts findings and separately routes effects in Source study; the original
uploader personally confirms them in the dashboard. The MCP cannot sign off.
See [the complete review flow](../../docs/script-effect-review.md).

For a workflow-wide review, `skill_effect_reviews` lists exact pins, review
revisions and outstanding script counts. Pass a Skill ID and hash for its
current rows, questions and inventory. Use `working_dossier_sources` to
inspect the versioned files and helpers. Present source-backed recommendations
in the session. `edit_skill_effect_review` previews each proposed change and
saves it when the Engineer chooses it. Quote the preview hash, base revision,
any correction ID, and the Engineer's exact instruction. A correction draft
keeps the current attestation available until the responsible uploader confirms.
`handoff_skill_effect_reviews` groups complete selected sets by uploader and
returns a personal link for each. Hosts supporting URL elicitation can open
the signed-in uploader’s review directly. Read `skill_effect_reviews` again
to see the result.

Tool results, including their MCP envelopes, stay within 128 KiB by default;
`BADGER_MCP_MAX_INLINE_BYTES` changes that threshold in the MCP configuration.
Larger results return a private local JSON file path and a
`badger://results/…` resource link. Read the file with the host's file tools, or
use `resources/read`; read operations reload current records, and mutation
responses check current target access without repeating the mutation. Resources
last for the connection, with at most 32 retained results and a 16 MiB retention
budget. Narrow requests whose content exceeds 16 MiB. Temporary result
directories use mode `0700` and files use `0600`; normal connection closure
removes them. A local file is the snapshot already delivered to the person;
resource reads recheck access and reload current records. Resources, prompts,
and elicitation are optional.

The inline threshold is client-side tuning, not a service policy, and there is
no dashboard setting for it: the value is enforced in the MCP process, so a
change applies only after that process restarts. A value above a host's
per-result ceiling may be rejected or truncated by that host; lower it in the
configuration file for such hosts. Badger also has no per-turn cap, because MCP
sees tool calls on a connection, not an Agent's turns. A host that wants a
per-turn budget enforces it on its side.

## Host compatibility

| Host        | OS / app version  | Stdio tools | Prompts | Resources | URL-mode elicitation | Application evidence |
| ----------- | ----------------- | ----------- | ------- | --------- | -------------------- | -------------------- |
| Claude Code | Pending           | Pending     | Pending | Pending   | Pending              | Not yet recorded     |
| Codex       | Pending           | Pending     | Pending | Pending   | Pending              | Not yet recorded     |
| WorkBuddy   | macOS / pending   | Pending     | Pending | Pending   | Pending              | Not yet recorded     |
| WorkBuddy   | Windows / pending | Pending     | Pending | Pending   | Pending              | Not yet recorded     |

The application table records observed host behavior separately from SDK tests.
Follow the [laptop validation procedure](../../docs/laptop-host-validation.md)
and link a completed, versioned record before replacing a pending result.
Installer locations and token forwarding are documented in the
[host adapter](../hosts/README.md#host-locations-and-token-forwarding).

`npm run test:laptop -w packages/mcp` checks both in-memory and production stdio
execution, including installer-generated WorkBuddy configuration, Completion,
roots, receipts, routes and Cycles. The separate `badger-mcp-host-check` stdio
executable probes tools, prompts, resources and URL elicitation in each app
without deployment credentials. Its report records which features the client
actually requested and the negotiated URL capability. The production MCP does
not advertise prompts; hosts without URL elicitation receive an ordinary
dashboard link, and large results have a private local file fallback.

Tests use an in-memory MCP client connected to the real service harness,
through `@realityjunky/badger-server/testing`, and exercise the real stdio
entry point. Run `npm test -w packages/mcp` after building the workspaces.
The same tests use Postgres when `BADGER_TEST_DATABASE_URL` is set.

For new quick mapped builds, one prompt assigns writing and review.
`claim_job` supplies the frozen proposal, protocol, pinned source files and
accepted references in a private folder. The writer submits `laneOutput`
for the entry Skill and `nodeGuidance` for active Nodes. Use `job_assessment`
after saving. With the Engineer's instruction, `respond_to_finding` can request
a lane revision (`revise-lane`) or implementation work. On an implementation
job, `save-working-files` applies the assessed patch to the working package.
Build again when the map, a source pin or the working package files change.

When the schema includes `packageReview`, save the writer pair first. At
`review-needed`, inspect the saved artifacts and generated review materials
in the same claim. Include `assessment.reviewedDraftHash` in the voter before
hashing it. Add the skill-review output as `packageReview`. Remove that field
before editing the writer pair and repeat. On the Engineer's instruction
`finish_job` uses the latest ready assessment hash for one assembly and
evaluation handoff. Previously issued and full separate jobs retain their
independent reviewer and staged writer handoff.
Verification findings marked `due: run` retain the same finding IDs through
handoff and require evidence at the affected Run actions. Earlier workflows
with individual lane jobs use dashboard acceptance and manual assembly.

The Engineer profile's read-only `evaluation_status` tool returns worker progress,
immutable evaluation history, the passing report for the current package hash,
kernel publication readiness, and a dashboard link. It requires the Engineer
role/capability and an `engineer` token scope. A signed-in Engineer can also
request an evaluation in the dashboard. Publication requires the owner's
approval and a separate confirmation for the evaluated package hash.

## Published workflow installation (Operator profile, #64)

Set `BADGER_MCP_PROFILE=operator` for the small installation profile, or `auto`
for all permitted tools. The token needs `operator` scope plus an Operator,
Engineer, or Administrator role on a visible Workflow. The service capability
`installPublished` controls discovery; every publication request rechecks access.

- `list_published_workflows({workflowId?})` lists visible workflows with immutable
  publications, or the selected workflow's published versions.
- `install_workflow({workflowId,publicationId,packageHash,target,command?})` previews
  verified local installation. `target` supplies `host` (`claude`, `codex`,
  `workbuddy`), `scope` (`project`, `user`), and absolute `projectRoot`/`homeRoot`.
- After the person reviews every operation and explicitly confirms, call
  `install_workflow({workflowId,previewId,digest,confirmed:true})`. It commits only
  this connection's exact preview and rechecks service access and published bytes.
- `uninstall_workflow({workflowId,target})` previews removal of the currently
  verified owned installation. Confirm through
  `uninstall_workflow({workflowId,previewId,digest,confirmed:true})`.

Preview plans use private temporary directories/files (`0700`/`0600`) and are
removed on commit or connection closure. Unknown or modified package files and
incompatible MCP entries are refused. A compatible unmanaged MCP entry for the
same deployment is reused with its current settings and credentials. New
Badger MCP configuration from these tools reads `BADGER_TOKEN` from the
Agent host's environment: Codex forwards `env_vars = ["BADGER_TOKEN"]`; Claude
Code and WorkBuddy expand `${BADGER_TOKEN}`. Codex's environment table never
contains a token placeholder or value. Project/user paths, local CLI setup and
limitations are documented in [the hosts workspace](../hosts/README.md). The
dashboard uses the same renderer and supplies local preview commands; it cannot
install to a browser person's computer. These tools never approve or publish.

## Operator Runs

The Operator profile offers `whoami`, `inbox`, published workflow installation,
`start`, `next`, `submit`, `status`, `request_upstream_review`, `reopen_stage`, `recover`, and `my_runs`. An Engineer can use
these Run tools with an `engineer` token for `testRun:true`; production Runs
require an Operator role and `operator` scope. The service checks the current
workflow role and scope on every request. Revoked access is refused; a connection
that already checked its exact binding may continue locally through connection
failures, timeouts, HTTP 429 token rate limits, and HTTP 502/503/504 outages and
retry reporting when the service returns. A rate limit is never a denial: it keeps
the successful check, and a binding never checked in this process fails with the
service's message. An authorization denial, identity mismatch, or other
non-retryable failure clears the successful check; a fresh successful service
check is required before outage continuation becomes available again.

Before starting, call `status` with `workflowId`, `publicationId`, `packageHash`,
`projectRoot` (an absolute local directory), and a new `runId`. Its
`startRequirements` is the unchanged WorkflowRuntime reply. Ask the person for
each declared external directory, and confirm those directories with them.
`start` takes the same identifiers, `hostLabel` (1 to 200 characters, not blank),
`confirmed:true`, optional `testRun` (default false), and optional
`externalRoots: {name: absoluteDirectory}`. Only `start` accepts root bindings,
and only WorkflowRuntime checks them. Runtime refusals are returned unchanged and
create no service Run registration. If WorkflowRuntime committed the Run before a
later step failed, its start intent stays, and `status` or `recover` binds it.

`request_upstream_review` takes the Run identity and the episode-relative native report path. The operator can authorize one of the destinations shown by the Run gate. After authorization, `reopen_stage` applies the current stage's pinned native reopen and returns its receipt. Set `BADGER_REOPEN_PYTHON` on the MCP host to select the Python environment required by the published Skill.

`next`, `status`, and `recover` take `projectRoot` and `runId`. Replies include the
unchanged `continuation`, the current Node's local `skillPath`, and `runUrl`.
`continuation.completion` comes from the kernel's Completion plan, including full
Output Schemas, required Skill Calls, augmentations and guardrails. `submit`
takes the same location and a machine `submission`: the action, Run, revision,
Node, execution identity, status, summary, evidence and routing read from the
continuation. WorkflowRuntime enforces Completion and legal transitions.
Decision/reviewer attestations, repair overrides, manual-stop decisions, human
verification and finalization confirmations are excluded from Agent submissions.
Human gates return a Run dashboard link. A person holding the published policy's
required authority reviews and confirms their answer there. On the next `next`
or `status` call, the MCP delivers the service-attested answer to WorkflowRuntime
only if its Run revision and pending action still match. A Run the service has
not registered yet has no answer yet. Changed finalization
effects require another review. Concurrent delivery and reconnects preserve one
committed answer. `status` can therefore advance a Run after human sign-off.

Published bytes are verified by the kernel snapshot hash and installed under
`<project>/.badger/packages/<hash>`. Runtime state stays authoritative under
`<project>/.badger/runs/<runId>`. A pre-start identity intent and private Run
binding fix the service URL, person, machine label, Agent host, publication and
package hash. No token is stored. The durable queue is `.badger/mcp-queue.json`
inside the Run root. Every reporting attempt reconciles against the kernel's
committed event stream, including a crash between runtime commit and queue write.
Events retain their original sequence and bytes; the service stores each
sequence once and refuses gaps or changed duplicates. Events are sent before the
snapshot, in batches of at most 64 and about 768 KiB. Reporting runs in the
background and retries with a 1 to 30 second backoff and on later calls; MCP close stops and drains
retry work. A rate limit pauses all background reporting until its
`Retry-After`. A report reuses the access check that its tool call made within
the last 30 seconds and registers again only after installed bytes change or an
attempt fails; the service still authorizes every request, and a denial clears
the successful check. `status.reporting.error` describes a reporting refusal without
changing runtime authority. Reconnect and call `status` or `recover` to resume
reporting a known Run. Files and ancestors reject symlinks/junctions and lexical
traversal; another deployment or person cannot reuse the binding.

Service observer bounds are 18 MiB per report request, 256 KiB per event, and 1 MiB
per snapshot pair. The kernel bounds snapshot lists (including each Attempt's outcomes) and
compacts older observation evidence to fit the shared snapshot budget, retaining
the original ordered events. A refused snapshot still commits that request's
events and retains the previous snapshot; `status.reporting.error` names the
refused bound. Lists show the newest 100 authorized Runs. Outcome summaries retain the
latest 256 entries with explicit total/returned/omitted counts. Run detail pages
through every original event, 500 at a time, using `afterSequence`; the dashboard
offers first/next page controls. Full events remain in the authoritative local
Run and immutable service records. These APIs validate sequence, identity,
structure and size; dashboard gate attestations preserve the person's sign-off
without making the service an execution authority.

A large exact finalization preview travels outside the snapshot pair, with its
plan hash and operation count referenced by the continuation. The service
verifies the original preview before opening its gate and shows every operation
to the person. Preview bytes are bounded at 16 MiB; event batching remains at
about 768 KiB, so ordinary reports stay small.

Registration rewinds the durable acknowledgement when the service's event cursor
has moved back after a restore, and resends missing original events. Queue and
recovery-file updates share `.badger/mcp-queue.lock` across MCP processes. A lock
left by a killed process is refused with its full path; delete it only after
checking that no MCP process is using the Run. A report that needs recovery
records a durable notice before posting its snapshot, including interruptions
first observed while reporting. A pending finalization transaction is reported
with its identity and status instead of trying to produce a finalization preview.

The dashboard marks Runs needing recovery and displays service integrity
findings for unattested decisions, missing event sequences, and mismatched
published execution identities or installed package bytes. Changed installed
bytes are reported once and do not stop mirroring; the finding stays until the
MCP observes the published bytes again. Use `recover` on the Run's own computer;
WorkflowRuntime remains the only recovery authority. Recovery notices and
request IDs are persisted separately in `.badger/mcp-recovery.json` inside the
Run root, including when an interrupted transition prevents normal reporting.
They survive service outages and reconnects and are reported with the next
complete mirror. While the runtime still needs recovery, the MCP posts a notice
once and again only with a new notice or new recovery requests; failed posts
retry with the usual backoff. A notice stays until a complete report settles it, so `recover`
binds to it. When the runtime no longer needs recovery, for example after
recovery outside this MCP, the next complete report settles the notice
explicitly instead of inventing a recovery outcome. The dashboard shows a settled or blocked outcome and the
reported revision and event cursor. Integrity findings and outcomes are audited.
A local recovery cannot manufacture a missing human gate answer, so unresolved
attestation findings remain visible.

Service evaluation runs the trusted installed `certification.js` child inside the
existing time, process-tree memory, private temporary-directory and scrubbed
environment limits. It uses real in-memory MCP SDK calls against a loopback HTTP
fixture to exercise Completion, skipped-Node, route, Cycle and external-root
receipt cases on a synthetic certification package, then starts the exact
selected package bytes with their external roots bound. The selected package
itself is only started. Domain scripts are never run. The report retains `mcp-runtime-certification` and its
`BadgerMCP` evidence alongside script certification. The kernel accepts a trusted
host certifier callback and has no dependency on the MCP workspace.
