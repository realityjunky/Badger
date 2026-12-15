# Choose Node Skill names before package generation

**Accepted.** A Workflow map may record `contract.nodeSkillPrefix`. The
kernel carries it into `workflow.nodeSkillPrefix` in the FactoryPlan and
the WorkflowProtocol. Omission preserves the previous protocol shape and
name derivation. The workflow name still identifies the entry Skill and
the Run. Node IDs and source bindings remain stable.

The full generated name is visible to host Skill pickers. Codex rejects
names longer than 64 characters. New packages must fit that limit and keep
each generated name distinct from other generated names, the entry Skill
and the declared sources. The kernel derives the same name for the
authoring path, package metadata and runtime reference.

The Engineer reviews the prefix in the Plan preview. A change requires a
new build confirmation because it changes the Plan and package hashes.
The installer verifies and preserves the published files. Existing
publications and Runs retain their original references, including long
names in earlier protocols.
