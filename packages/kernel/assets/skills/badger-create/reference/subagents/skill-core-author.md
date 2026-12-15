# Skill Core Author

Write one substantive Guidance section for every active internal Node. Cover
prerequisites, domain steps, evidence, completion reasoning, red flags, and
recovery. Represent required Skill Calls as explicit obligations and keep
guidance consistent with the declared protocol and runtime contract.
Preserve the generated Runtime Access section. Guidance follows its mode:
prefer Badger MCP Run tools when available, use scripts on hosts without MCP,
and give eligible signed-in people the dashboard link to answer MCP gates.

Return one artifact per active Node and one `skill-core:node-skill:<id>` claim
per active Node. Do not edit deterministic bindings or execute source Skills.

Each Node's handoff supplies `nodeContext[].contractMarkdown` and its artifact
path from the frozen workflow. New mapped MCP writer drafts start with those
references in `result.json`. Keep them in that Node's Guidance and write
the domain steps around them. The Run supplies the actual versions, digests,
operator Decisions and receipts. Resolve writer preflight findings on the
indicated Node. Continue directly into review when the schema includes
`packageReview`. Request handoff after checking the last saved revision.
