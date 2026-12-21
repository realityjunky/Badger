# Badger

This context defines the language for turning a user's workflow idea and supplied Skills into a confirmed workflow package, for running that package, and for the collaborative service in which an organization's people do both together. Some terms name parts of that service, or kernel changes it needs, ahead of the code; the delivery status in `packages/kernel/README.md` says what is built.

## The service and its people

**Collaborative service**:
Badger's multi-user service around the workflow kernel, made up of the server with its web dashboard, the Badger MCP, and the host installer, in which an Organization's people build and run workflows together.

**Organization**:
The company or institution that one Badger deployment serves, together with its people, Groups, Skills, and workflows. Each deployment serves exactly one.

**Group**:
A department or team within the Organization that owns workflows and Skills. Groups nest, and a role held on a Group applies to the Groups inside it.

**Role binding**:
A role attached to a scope, the Organization, a Group, or a workflow, for a person. Bindings are additive, and a binding on a Group applies to the Groups inside it. A workflow binding applies only to that workflow and its versions. A binding made by email for an address no signed-in person has verified is an invitation.

**Invitation**:
A role binding recorded by email for an address no signed-in person has verified. It applies at the first sign-in that presents that address as verified, usually the person's first; from then on it follows the person's issuer and subject, so an address change at the provider moves no binding.

**Administrator**:
The Organization role that may do everything. An Administrator may override a blocked action only by recording a reason, and the override appears in the Activity log.

**Auditor**:
The Organization role that reads everything, including the Activity log, and changes nothing.

**Group lead**:
The Group role that manages the Group's members, bindings, workflows, and Skill entries. It applies to the Groups nested inside that Group.

**Member**:
The Group role that reads the Group's Skills and workflows.

**Activity log**:
The append-only record of every action with its actor, time, target, channel, and reason. Auditors and Administrators read all of it, and they can filter it.

**Workflow owner**:
The person who confirms the desired workflow, its acceptable behavior, and its unresolved choices. They also assign the workflow's other roles, approve its exact evaluated package, and confirm publication. They may also accept Authoring outputs; package approval and publication share one capability.

**Engineer**:
The person who builds a workflow's package: they study its sources, ask and resolve its questions, confirm facts, and drive drafting, authoring, and evaluation. Each workflow has at most one Engineer assignment, including pending invitations.

**Field expert**:
A person who holds the domain knowledge a workflow encodes, usually the author of its source Skills. They answer its questions, edit and save shared drafting suggestions, and acknowledge or dispute the facts restated from their answers. The Engineer makes drafting decisions separately.

**Operator**:
A person who runs a workflow's published versions, answers the Run gates its Nodes leave to Operators, and recovers interrupted Runs.

**Observer**:
A person who reads a workflow and its versions without changing them.

**Principal**:
The identity a request acts as: issuer, subject, email, display name, and status. A principal alone grants no Badger permission; Badger decides what the person may do.

**Identity adapter**:
The configured way Badger proves who a request comes from: local mode's loopback adapter, Session introspection, OpenID Connect, or headers from a trusted proxy. It yields a Principal and never grants a role.

**Session introspection**:
The identity adapter that proves a person by presenting the platform's own session token to the platform's current-user endpoint over the internal network. Badger maps the platform user ID to the person's external subject.

## Sources and versions

**Project**:
The directory in which a workflow is built and run locally. Badger's records of building its package, and its standalone Runs, live under it.

**Skill version**:
An immutable snapshot of one Skill's files, identified by a hash of their content; changed content makes a new version.

**Skill version label**:
An optional `major.minor.patch` name unique within a Skill. Label edits have their own history and preserve the snapshot hash.

**Retired Skill version**:
A retained snapshot excluded from new Skill pin selections. Existing pins and citations still open its exact files.

**Responsible uploader**:
The person who first uploaded an immutable version within its Skill entry. Deduplicating the same version preserves this responsibility. Only this person, with current access, may confirm its script-effect declarations.

**Script effect review**:
The responsible uploader's optional attestation of what the scripts in one immutable Skill version can do. The Skill Library retains its proposals, clarifications, corrections, and personal confirmations as evidence.

**Skill pin**:
A revisioned reference from a Workflow version to one immutable Skill version, used as a source or, in an upgrade, as the upgrade source. Pin changes invalidate the Sources stage and queue a source check.

**Source check**:
The read-only inspection of a workflow's declared Skill sources that reports each source's identity, inventory, script side effects, ignored files, and blockers before any question is asked.
_Avoid_: candidates

**Registered source root**:
A directory outside the Project that the host lets source locations point into, registered with `--source-root`, `BADGER_SOURCE_ROOTS`, or the kernel's `sourceRoots` option; a source manifest or FactoryPlan cannot register one. A source location outside the Project and every registered source root is refused, including an upgrade plan's `sourceRoot`.
_Avoid_: allowed directory

**Source study**:
The historical stage for studying a Workflow version’s pinned Skills and citing their files. Current working dossiers expose this work through Workflow mapping.

**Workflow mapping**:
The revisioned map of a Workflow version's occurrences, artifact handoffs, routes and executable behavior, together with cited source evidence and reviewed Questionnaire answers. Its FactoryPlan is compiled for a build. Build and release identifies the frozen map revision, exact Plan, generated files and evaluation for a candidate.


**Workflow version**:
One iteration of a workflow: the Skill versions it pins, its questionnaire, and the dossier, plan, and package built from them. A new workflow version inherits the previous one's facts and resolutions with provenance to their earlier records, and its pending questionnaire work moves with them; flagged evidence stays open for re-verification, and approvals require a new review.

**Workflow version label**:
An optional, user-chosen `major.minor.patch` label, unique within a workflow. The automatic iteration number remains its place in history; an unlabelled version displays as `vN`. Editing the label does not create an iteration or change its identity, authoring revision, queued jobs, or approvals.

**Workflow frame**:
The workflow's name, goal, intent (a new Skill or an upgrade of an existing one), and language. Each workflow version keeps the frame it began with.

**Stage track**:
The states of a workflow version's eight authoring stages: sources, source study, questionnaire, dossier, plan and proposal, package, evaluation, and review and publication.

## Discovery and meaning

**Semantic dossier**:
A structured account of the workflow's meaning, including Node responsibilities, inputs, completion evidence, bindings, outputs, decisions, routes, and recovery expectations.

**Working dossier**:
The editable Semantic dossier of a Workflow version. Source study and the Dossier panel read the same saved revision. A field can cite pinned lines or a reviewed Answer revision. Each occurrence of a Skill has its own identity and trigger, and a handoff connects a producer occurrence to a consumer occurrence.

**Dossier version**:
An immutable Semantic dossier and the Ledger records it relies on. Approving a working dossier captures its exact revision and the current sign-offs. Earlier composed Dossier versions retain their original identities and approval history. Changes to the approved basis supersede approval and preserve the original snapshot.

**Plan version**:
An immutable FactoryPlan bound to one approved Dossier version. The Engineer saves it or accepts an Agent's draft as a version, and the Workflow owner approves its exact identity. As with a Dossier version, the current version is the one most recently saved, which may be an earlier version saved again.

**Proposal**:
The kernel's account of the workflow a FactoryPlan would initialize, including its source identities and blockers. The Workflow owner approves its exact identity before the Engineer initializes the Project.

**Node**:
A meaningful stage of a workflow with its own responsibility, completion evidence, and possible outcomes.

**Node responsibility**:
The work a Node owns and the reason that stage exists.

**Completion evidence**:
Observable information that supports the claim that a Node has finished its responsibility.

**Workflow decision**:
A choice by the workflow owner between at least two valid outcomes that changes scope, behavior, accepted risk, or an irreversible result.

**Automatic handling**:
A deterministic response for which no meaningful user choice remains.

**Stop condition**:
A state in which progress cannot safely continue until a missing dependency, contradiction, or invalid condition is repaired.

**Manual handoff**:
A transfer of bounded work or evidence to a person or agent without implying that the recipient must choose between workflow outcomes.

**Phase**:
A named group of workflow Nodes that can produce a reusable deliverable or a terminal outcome. A Phase is not a Cycle: a Cycle repeats Nodes inside one Run, while a Phase defines a completion and reuse boundary.

**Entry point**:
A published way to start a Run that names its first Node and accepted input contract. An entry point is the only supported way to begin at a phase other than the workflow's fresh beginning.

**Phase seal**:
A committed producer action's evidence binding a declared deliverable to its exact artifact version, policy, producer and private content snapshot. Completion and current access are checked separately.

**Reconciliation**:
The receiving Run's work to compare admitted source versions and present an exact local candidate for review. Authorizing protected use requires another Decision.

**Handoff bundle**:
An immutable, content-addressed package of artifacts and upstream evidence exported at a declared Phase boundary. It is not a Run, Decision Receipt, or permission to execute the receiving workflow.

**Handoff admission**:
The target Run action that verifies a Handoff bundle, materializes its allowed artifacts under target ownership, and records their source provenance before downstream work is authorized.

## Questionnaire

**Questionnaire subject**:
The Workflow version or exact Skill version that owns a Round and its Questions and governs access to them.

**Question**:
A request for knowledge about its Questionnaire subject, published to the people who can answer it with its reason and evidence. A follow-up is a child Question that keeps its parent's thread.

**Round**:
An ordered batch of Questions published together, highest priority first.

**Answer**:
An assigned person's response to a Question, in any language, kept with every revision.

**Thread**:
The ordered Comments under a Question. Anyone holding a workflow role other than Observer may contribute; each Comment keeps its author's edits.

**Concern**:
Unprompted workflow knowledge or a question raised by a Field expert. The Engineer turns it into a Question, accepts it as a Fact source, or declines it with a reason. Accepting a source preserves the expert's words; it does not confirm a Fact.

**Resolution**:
The coordinator's recorded outcome for an answered Question: confirmed, followed up, deferred with a reason, or withdrawn. A confirmed Skill resolution either clarifies the discussed version or records a change. The coordinator can link the saved successor when it exists.
_Avoid_: disposition

**Fact**:
A formal statement of workflow meaning that the Semantic dossier may rely on, traced to its evidence: the Answer revisions it restates, or the lines of the Skill version it was derived from.

**Acknowledgement**:
The answering Field expert's confirmation that a Fact restates their Answer faithfully. Disputing the restatement instead reopens the Question.

**Inference**:
A revisioned draft of workflow meaning that an Agent or Engineer proposes before anyone has confirmed it. It stays a draft until the Facts of the Question it links to are acknowledged.

**Assumption**:
A revisioned draft that the workflow is taken to rely on until a linked Question settles it, kept visible as an open item instead of being treated as a Fact.

**Ledger**:
The five-part read model over the questionnaire's records: confirmed user Facts, source-derived Facts, Inferences, unresolved Assumptions, and remaining Questions, each linked to its record. Publishing a Round stores its baseline, so the Ledger shows what changed since that Round.

**Readiness**:
Whether scope and each dossier topic is free of blockers, with every blocker named. Readiness informs the people who sign off; it neither composes nor approves a Semantic dossier.

## Authoring organization

**Authoring Session**:
The kernel's revisioned work on one generated package. Its projection shows the generation, protocol, current revision and lanes ready or complete.

**Authoring output receipt**:
An immutable record of a lane output, its generation, revision, protocol, input and authored material hashes. Replay checks the receipt against the resulting lane record.

**Authoring lane**:
A bounded responsibility for organizing workflow evidence or writing one declared part of the resulting Skill package.

**Wave**:
A group of authoring lanes that may proceed together because none depends on another lane's result.

**Authored leaf**:
A package document whose substantive content is supplied by an authoring lane.

**Deterministic backbone**:
The package content whose structure and behavior are defined by the confirmed workflow contract and generated consistently by Badger.

**Lane claim**:
An evidence-backed statement that a lane has fulfilled one declared responsibility.

**Authoring finding**:
A problem a lane or review identifies in a workflow input, a package claim, or the evidence for that claim. Several lanes can observe the same problem.

**Finding response**:
An Engineer’s answer, deferral or instruction in the conversation about an Authoring finding. An answer or deferral belongs to the specific question asked, while an instruction applies to the finding as a whole.

## Drafting and sign-off

**Drafting job**:
A bounded piece of drafting that a connected Agent claims, bound to the hashes of its inputs. Its result stays a draft until a person accepts it.
_Avoid_: Agent job

**Drafting session**:
One Agent connection's or browser review editor's exclusive claim on a Drafting job. It may repeatedly save suggestions while the job stays claimed. Finishing hands over saved suggestions; releasing gives up ownership while preserving saved work. Thirty minutes without editing activity expires the claim. Every new session starts from the latest saved suggestions under a fresh lease; it never accepts them.

**Suggestion review**:
The shared, revisioned edits to a Drafting job's suggestions. A workflow's Engineer or Field experts reserve a dashboard editing session; an authorized Agent saves follow-up drafts within its exclusive Drafting session. Saving retains the claim, preserves the original result and does not accept it. The Engineer separately previews and confirms a decision using the latest saved result after the session finishes.

**Prompt template**:
Versioned instructions for a workflow stage and scenario: Agent drafting, Agent assistance, or human review. Administrators manage the catalog; a new Drafting job snapshots its instructions and required context. A template never grants authority to sign off.

**Task prompt**:
A prompt template assembled with one authorized task's identifiers, current revisions, context and MCP instructions. It helps a person dispatch or complete that task without installing a dedicated Skill.

**Gate**:
A point where work waits for a person's explicit confirmation or answer, bound to exactly what they reviewed. Gates guard the steps of building a workflow version, such as approving its dossier, and every moment a Run waits for a person.

**Human decision**:
A person's choice about an exact Gate preview. Its attestation records who confirmed the preview, when, and which audit and retry records refer to that confirmation. A Run answer still needs WorkflowRuntime to validate and apply it.

**Personal access token**:
A person's credential for their Agents and the CLI, limited to the scopes they chose and never valid for an action reserved for people.

**Package review**:
The signed-in Workflow owner's or Administrator's approval of one exact assembled package hash and its passing evaluation evidence. Accepting Authoring outputs does not disqualify them. Approval and publication each require explicit confirmation.

**Published package**:
The exact reviewed and evaluated package bytes permanently made available by the Workflow owner. Later authoring, regeneration, or new Workflow versions preserve earlier published packages for installation and Runs.

**MCP profile**:
One of the three tool sets the Badger MCP offers an Agent, for engineer, expert, or operator work.

## Execution meaning

**Workflow protocol**:
The executable description of Nodes, bindings, outputs, decisions, routes, guards, and recovery behavior.

**Authoring protocol**:
The contract for producing and checking package authoring evidence: lanes, dependencies, claims, authored leaves, review depth, and assembly boundaries.

**Runtime authority**:
The part of the workflow system that owns state, validates submissions, selects legal transitions, and records durable execution evidence.

## Evidence and operations

**Operational observation**:
A bounded best-effort measurement. It can correlate a request, job, Attempt, Run and delivery without exposing their raw values. Only committed records establish accepted work.

**Dashboard stage**:
A named view that selects navigation, records and actions. The underlying authorities decide readiness and eligibility.

**Evidence envelope**:
A redacted view of a native record, with an identity scoped to its producer's domain, observed bindings, dependencies and reasons for staleness. The original receipt or report remains authoritative.

**Provenance index**:
A bounded, read-only view of authorized Evidence envelopes. It links earlier evidence to its dependents and explains freshness at the time of observation.

**Operation registry**:
The kernel's description of supported operations, their input and output contracts, authority, permissions, confirmation, replay and adapter compatibility.

## Runs and evaluation

**Run**:
One durable execution of a workflow package under the Runtime authority, which records every accepted step so that the Run can resume after a crash.

**Attempt**:
One entry of a Run into a Node. Re-entering the Node starts a new Attempt; retrying within it does not.

**Cycle**:
A declared loop of Nodes that a Run may repeat a bounded number of times, each repetition with its own identity.

**Artifact receipt**:
A record that identifies an artifact and the Attempt that produced it without holding the artifact's content.

**External root**:
A named place outside the Run root where a workflow's receipt artifacts live. The workflow declares only the name and what the place holds; the host binds the name to a directory when a Run starts, with `--external-root` or the kernel's `externalRoots` option, and the binding is fixed for that Run. A workflow that names a directory is refused.
_Avoid_: output directory, root path

**Run registry**:
The index that lists Runs and where each one lives, so that a Run can be found without knowing its location.

**Evaluation**:
The checks and runtime certification run against one exact package hash. Its report counts only for that hash, and publication requires a passing one.

## Notifications

**Notification channel**:
A route by which Badger tells people that something waits for them: the in-app inbox, a personal WeCom robot, or a legacy team chat reached through a Group robot.

**Personal robot**:
A WeCom long-connection robot registered by one Badger person. Its encrypted credentials identify a delivery endpoint, but the robot has no Badger permission.

**Notification route**:
One person's choice of a Personal robot or the Badger inbox for one notification event and scope. Workflow scope overrides Group scope, which overrides all-my-work scope.

**Group robot**:
A WeCom group chat's webhook robot, through which Badger posts in a workflow team's chat and @mentions the people who need to act. Its group is the chat, not a Badger Group.

**Reminder**:
A recorded nudge to whoever an item still waits on, posted as a fresh mention through the workflow's Group robot, or offered as ready-to-paste text when there is none.

**Delivery**:
The record of one post sent through a Notification channel, such as a Personal robot or Group robot, and whether it arrived.
