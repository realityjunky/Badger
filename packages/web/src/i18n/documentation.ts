/** Dashboard help is translated; canonical package documentation stays English. */
export const documentationEn = {
  "documentation.title": "Documentation",
  "documentation.tooltip": "Open the guide for this section",
  "documentation.sections": "Guide sections",
  "documentation.close": "Close documentation",
  "documentation.return": "Return to dashboard",
  "documentation.intro":
    "Use this guide alongside your work. Closing it returns to the same page with your selections and edits retained.",
  "documentation.signOff":
    "Agents can save drafts and recommendations. In Badger, the person responsible reviews the exact revision or package and confirms each sign-off. During a Run, the installed package identifies who must approve the pending action and where to record their decision.",
  "documentation.demo":
    "In demo mode, records and examples are synthetic and read-only. Documentation remains available; appearance and language choices last only for this visit.",
  "documentation.roles": "Who can act",
  "documentation.actions": "Important actions",
  "documentation.steps": "Setup steps",
  "documentation.resources": "Related links",
  "documentation.terminology.title": "Terminology",
  "documentation.terminology.purpose":
    "Open Workflow mapping → Map → Routes and select an arrow to see what makes that path available.",
  "documentation.terminology.branch": "Branch",
  "documentation.terminology.branch.definition":
    "A path a Run can take when it reaches a choice or a step with multiple outcomes. Each workflow defines its own paths. In Competency Questions Generation (CQ), the Engineer chooses a destination after the requirements have been reviewed.",
  "documentation.terminology.audit": "Release audit (CQ)",
  "documentation.terminology.audit.definition":
    "Checks whether a selected Semantic Release contains the terms a question needs. For a question about which depots serve each delivery route, the audit checks for depots, delivery routes and the relationship between them. It reports coverage and gaps and identifies proposed entries in the Reference Workbook. Atomization, extraction, identification and refinement must all have run and received current approving reviews.",
  "documentation.terminology.portable": "Portable ontology (CQ)",
  "documentation.terminology.portable.definition":
    "Uses the reviewed requirements to produce an OWL ontology candidate and its provenance. The route includes axiom drafting, independent question tests and approved offline checks. The result is a set of files you can inspect outside the ontology store.",
  "documentation.terminology.identification-skip":
    "Portable ontology with identification skipped (CQ)",
  "documentation.terminology.identification-skip.definition":
    "If the Engineer authorizes skipping term identification, refinement uses the reviewed extraction results directly. The Run can still produce a portable ontology.",
  "documentation.terminology.next-route.definition":
    "Shows where a Run moves in the normal sequence after a step finishes with the indicated outcome.",
  "documentation.terminology.optional-route.definition":
    "Shows a path that becomes available after a specific decision or verified outcome. The CQ map shows the audit and portable ontology choices as optional routes from the destination decision.",
  "documentation.terminology.rework.definition":
    "Returns to an earlier step in the same Run and opens a new Attempt. For example, if the CQ atomization review finds that a split changed a question's meaning, the Engineer can authorize a return with a specific correction. CQ allows one return per destination per Run across its review and correction routes.",
  "documentation.nodeDownload": "Download Node.js LTS",
  "documentation.wecom-cli.title": "WeCom CLI installation",
  "documentation.wecom-cli.purpose":
    "Install WeCom CLI on your own macOS or Windows laptop to let an Agent work with your WeCom account. WorkBuddy also offers a built-in route: open Connectors, add WeCom, and scan the QR code to create and authorize a robot. For a terminal installation, follow the steps below. Badger notifications use the separately configured My WeCom robots connection.",
  "documentation.wecom-cli.roles":
    "Each person installs and authorizes their own client using their own WeCom account. Your organization's administrator may need to approve access to some WeCom capabilities.",
  "documentation.wecom-cli.step.prepare":
    "Prepare your laptop. Install Node.js LTS from the download link below if needed; it includes npm and npx. Open Terminal on macOS or PowerShell on Windows and check that all three commands work. Node.js 22 or newer also supports the Badger MCP setup guide.",
  "documentation.wecom-cli.step.robot":
    "For the terminal route, create an API-mode robot with a long connection in WeCom and keep its Bot ID and Secret available locally. The official guide below explains robot setup. Enter credentials only in the local authorization flow.",
  "documentation.wecom-cli.step.install":
    "Install the official CLI, then check its version. If it is already installed, check the version first and upgrade when needed. The current Agent skills require version 1.2.1 or newer.",
  "documentation.wecom-cli.step.skills":
    "Install the official CLI skills. Select your Agent host if prompted, then reopen the Agent so it discovers the skills. This is a required step in WeCom's terminal installation guide.",
  "documentation.wecom-cli.step.authorize":
    "Initialize authorization once. Follow the terminal prompts to configure the robot and complete the WeCom scan and authorization flow. Keep that terminal open until the command finishes.",
  "documentation.wecom-cli.step.verify":
    "Check authorization. Continue when the status is authorized, then ask your Agent to read your own profile as a first check. If the status is unauthorized, complete authorization again; requests needing administrator approval must wait for that approval.",
  "documentation.wecom-cli.step.agent":
    "Alternative to the terminal installation: give your Agent the command below and ask it to install the official WeCom integration. Continue the conversation so it installs the CLI and guides you through scanning and authorization. Choose this route or the terminal steps above.",
  "documentation.wecom-cli.next":
    "Use WeCom from your Agent, or open My WeCom robots in Badger to set up personal notifications. Installing WeCom CLI does not configure Badger MCP; use the separate Badger MCP setup guide to connect your Agent to Badger.",
  "documentation.wecom-cli.official": "Official WeCom CLI installation guide",
  "documentation.wecom-cli.overview":
    "WeCom capabilities overview (original help link)",
  "documentation.mcp.title": "Badger MCP setup",
  "documentation.mcp.purpose":
    "Connect WorkBuddy or a terminal Agent such as Claude Code or Codex to this Badger deployment. Install the local Badger MCP on the same computer as your Agent. The Agent starts it automatically over stdio; the setup panel generates the deployment-specific configuration.",
  "documentation.mcp.roles":
    "Each person creates their own personal access token. Choose expert for assigned questions, engineer for drafting jobs, or operator for published workflow Runs, according to your Badger roles. Token scopes and the selected work profile limit the Agent's tools; sign-offs stay in the dashboard.",
  "documentation.mcp.step.prepare":
    "Prepare the computer where WorkBuddy or your CLI Agent runs. Install Node.js 22 or newer and npm, and obtain a Badger repository checkout from your team. Check the commands below in Terminal or PowerShell.",
  "documentation.mcp.step.install":
    "Open the Badger checkout's root directory and run these commands in order. They install dependencies, build the local tools, and make badger-mcp available. Keep the checkout in place: the linked command uses its built files. On Windows, use the built cli.js path in the later configuration step.",
  "documentation.mcp.step.token":
    "In Badger, open Personal settings → Personal access tokens. Create a token with the scopes your work needs, review creation, and copy the secret shown once. Keep the secret locally for the next step.",
  "documentation.mcp.step.posix":
    "On macOS or Linux, use Bash or zsh. Run the first line below, paste your token while input is hidden, and press Enter; then run the second line. This sets BADGER_TOKEN for the current shell. Windows users use the next step instead.",
  "documentation.mcp.step.windows":
    "On Windows, use PowerShell and run the lines below. Paste your token at the masked prompt. This sets BADGER_TOKEN for the current shell. macOS and Linux users can skip this step.",
  "documentation.mcp.step.configure":
    "Return to Personal access tokens and expand Connect your Agent. Select your work profile, Agent host, and operating system, then Copy configuration. On macOS/Linux, choose badger-mcp or its absolute executable path. On Windows, enter the absolute path to packages/mcp/dist/src/cli.js inside your checkout; the generated entry starts node directly. Keep the generated deployment URL, including its base path, and token environment reference.",
  "documentation.mcp.step.workbuddy":
    "For WorkBuddy, select WorkBuddy in the setup panel and merge the generated JSON into .mcp.json at the root of the project you open in WorkBuddy, or ~/.codebuddy/.mcp.json for your user account. Preserve other MCP servers. Fully quit WorkBuddy, then start its installed executable from the terminal holding BADGER_TOKEN; an already running app or a desktop launcher may not inherit it. Open that project and enable or reload the Badger server in MCP settings.",
  "documentation.mcp.step.cli":
    "For a CLI Agent, select that exact host in the setup panel. Claude Code uses project .mcp.json or user ~/.claude.json; merge the generated mcpServers entry. Codex uses project .codex/config.toml or user ~/.codex/config.toml; merge its generated TOML, including env_vars forwarding BADGER_TOKEN, and trust the project when using project configuration. Start claude or codex from the terminal holding the token and open the intended project.",
  "documentation.mcp.step.verify":
    "In the Agent, ask: Use Badger whoami to check my identity and scopes, then read my Badger inbox. Confirm the expected person and deployment. If the MCP command is missing, check its absolute path and Node installation. For 401, check the token and deployment URL; for 403, check your workflow role, token scopes, and work profile. A terminal can remain silent when badger-mcp is started directly because it waits for the Agent's stdio protocol.",
  "documentation.mcp.next":
    "Use Workflow mapping → Map → Copy prompt to work on a workflow map. For package work, copy the prompt on the queued writer or reviewer job. For installation on a Run computer, open Install a published workflow in this guide.",
  "documentation.mcp.workbuddyDocs": "CodeBuddy / WorkBuddy MCP configuration",
  "documentation.mcp.claudeDocs": "Official Claude Code MCP documentation",
  "documentation.mcp.codexDocs": "Official Codex MCP documentation",
  "documentation.notifications.title": "Badger event items",
  "documentation.notifications.purpose":
    "These are the kinds of inbox items used by Notifications and Add route. An event describes what needs attention; it does not perform or approve the action. Open the item in Badger to review its evidence and act with your role. Approval requested includes confirmation and Run gates as well as approvals. Reading a notification does not complete the work.",
  "documentation.next": "Next step",
  "documentation.administration": "Administration",
  "documentation.my-work.purpose":
    "My work brings together the work waiting for you: assigned Questions, restatements to acknowledge, and confirmations or Run gates that need your attention.",
  "documentation.my-work.roles":
    "Each signed-in person sees their own inbox and the workflows their roles allow them to read. Opening an inbox item does not grant permission to act on its target.",
  "documentation.my-work.inbox":
    "Open an inbox item to reach its Question, Workflow version, or Run. Mark items read or unread to keep track of what you have reviewed. Combine the inbox's authorized Workflow, date, and status filters; multiple choices within a filter include any selected value. Dates use the message's creation time, include both selected days in your local time, and apply across all pages. Done is set automatically when the related work closes. Clear filters to return to all messages; the bell and My work counts always cover your whole inbox.",
  "documentation.my-work.scope":
    "Use the Group, Workflow, and version selectors to narrow your work, or use Search to find a workflow, Question, or Skill. The bell opens your inbox from any page.",
  "documentation.my-work.next":
    "Follow the item to its evidence, review what changed, and use the action offered for your role. Return to My work to find the next item.",
  "documentation.workflows.purpose":
    "Select a workflow and version. In Workflow mapping, agree on the steps and their evidence. In Build and release, build a candidate from a saved map revision, hand it to the writer and reviewer, and follow its evaluation. The owner approves and publishes the evaluated package. An Operator can then install that publication.",
  "documentation.workflows.roles":
    "Group leads and Administrators create Workflows. The Workflow owner manages the team and approves and publishes its work. A Workflow can have one Engineer, including a pending invitation. Remove the current assignment before replacing it. The Engineer pins and studies sources and builds and evaluates the package. Administrators can also perform Engineer and Workflow owner actions.",
  "documentation.workflows.sources":
    "The Engineer chooses Skills from the Group library and pins one exact version hash per Skill. The source check verifies the pinned files.",
  "documentation.workflows.sources.confirm":
    "Review the source check for the current pins and confirm the source set. If a pin changes, review the new check and reconfirm the set.",
  "documentation.workflows.study":
    "Open Workflow mapping → Map and choose Copy prompt. Paste it into a Codex or other Engineer Agent session connected to Badger MCP. The prompt identifies this workflow and version and tells the Agent how to fetch the current revision, exact pinned Skill files and map fields. Append your request, such as “Explain the retry rule and propose a correction.”",
  "documentation.workflows.study.suggestions":
    "Discuss proposed changes in the session and tell the Agent which ones to save. The dashboard shows saved proposals and results. Use Evidence to inspect a field, its citations and status, edit it, or ask a targeted question. Proposed marks a recommendation. Use Executable behavior to inspect the rules the runner will enforce.",
  "documentation.workflows.study.revisions":
    "One save can include several agreed corrections. Badger assigns the next map revision automatically. For example, ask the Agent to apply 20 reviewed field changes in one save. The next build uses that saved revision. The publication has its own package hash.",
  "documentation.workflows.study.complete":
    "Check the map’s readiness before building. Resolve missing fields, conflicts or stale evidence against the current source pins. You can inspect the compiled Plan in Build and release before confirming the candidate.",
  "documentation.workflows.study.diagram":
    "The same left-to-right diagram stays visible across Handoffs, Routes, Material findings, and Pinned Skills. Select a box or arrow in the diagram, or choose an item below it, to highlight the relevant elements and open their details. Dotted lines connect Required Skill calls to their parent Nodes.",
  "documentation.workflows.study.handoffs":
    "Choose a handoff from the Handoff list or click its muted arrow. The list groups Documented and Proposed handoffs. Documented arrows are solid and Proposed arrows are dashed. Details show the producer, consumer, exchanged artifact, and recorded format and conditions.",
  "documentation.workflows.study.routes":
    "Choose a route from the Route list or click its arrow. Next and Optional arrows use the accent color. Bounded rework uses the warning color. The route details show its condition and visit limit when recorded. A handoff and a route can connect the same two Nodes.",
  "documentation.workflows.study.findings":
    "Choose a material finding to read why it matters and see which dossier fields it cites. Links to occurrences, handoffs, or routes highlight the corresponding parts of the diagram.",
  "documentation.workflows.study.evidence.title":
    "Pinned Skills and source evidence",
  "documentation.workflows.study.pins":
    "Select a Skill in Pinned Skills to highlight every Node and Required Skill call that uses that exact pinned version. A Skill with no recorded use is available in the list. Open Sources → Pinned sources to check the version hashes.",
  "documentation.workflows.study.evidence":
    "Expand Source evidence with the chevron on a card to see its citations. Select a file and line range to read the exact lines from the pinned version.",
  "documentation.skills.effects.source":
    "For an optional Skill attestation, open Skills, select the exact version, and choose Script effect review. The original uploader can choose Start review.",
  "documentation.skills.effects.route":
    "For an Engineer-led review, ask the Agent to list the current pins needing script declarations. It can read the pinned scripts and helpers, propose changes with citations and conditions, and save the rows you select. It groups complete saved reviews by original uploader and returns each uploader’s personal confirmation link.",
  "documentation.skills.effects.roles":
    "The responsible uploader edits and personally confirms the declarations. Skill library readers can inspect the review. A red ! on a numbered script tab identifies an unanswered uncertainty.",
  "documentation.skills.effects.answer":
    "Check each script's effect labels, rationale, and conditional behavior. Expand Source evidence to inspect or edit citations. Enter the verified response in that script's Answer the uncertainty field and choose Save review draft. Declaration review history keeps the answer with that script for the exact Skill version. The script's red ! clears when Badger saves the answer.",
  "documentation.skills.effects.confirm":
    "The uploader checks the selected versions and declarations and confirms them personally. One handoff can cover several ready versions from the same uploader. An Agent can draft and hand them off. Personal confirmation records the uploader’s decision for those exact versions.",
  "documentation.skills.effects.correct":
    "Use Correct declarations to revise a confirmed set. Each correction adds a revision to Declaration review history for that Skill version.",
  "documentation.skills.clarify.request":
    "For a draft sent from a workflow, the original uploader can use Request clarification. In Clarification or correction note, name the script and explain what needs checking.",
  "documentation.skills.clarify.save":
    "Save any script edits and answers before entering and submitting the note. Request clarification submits only the note, carries forward the last saved script details and answers, and marks the script rows for review again. A successful request clears unsaved edits in the form.",
  "documentation.skills.clarify.find":
    "The Engineer's Script effect clarification Inbox item opens the exact Skill version's review. The current note appears below the script tabs, and Declaration review history retains earlier notes.",
  "documentation.skills.clarify.investigate":
    "The Engineer can inspect the source or request a fresh optional draft and give the note to the Agent. A newly routed draft opens a review with empty answer fields. Earlier answers remain in Declaration review history. The uploader records the verified result in Answer the uncertainty.",
  "documentation.skills.clarify.correction":
    "Enter a correction reason in the same note box, then choose Save review draft or Review complete declaration set to save it alongside the edited declarations.",
  "documentation.workflows.questionnaire.title": "Questionnaire and readiness",
  "documentation.workflows.questionnaire":
    "The Engineer drafts and publishes rounds for assigned people to answer. Review their answers and resolve each question. The person who answered can acknowledge or dispute a Fact that restates their answer.",
  "documentation.workflows.questionnaire.readiness":
    "Workflow mapping → Evidence shows the field a question affects. Give an answer in the Agent session when it is yours to give. Choose Questionnaire when an assigned person needs to answer or when you explicitly defer the question. After review, apply the answer to the linked map field and its executable rule if the behavior changes.",
  "documentation.workflows.dossier":
    "For earlier workflows with a separate Dossier stage, select the working copy or a saved version to inspect its fields, diagram and bound records. Current mapped workflows expose the working revision under Workflow mapping.",
  "documentation.workflows.dossier.approve":
    "In that earlier flow, the Workflow owner approves the exact dossier version used to draft or compose the Plan.",
  "documentation.workflows.plan":
    "For versions using separate Plan approval, open Plan and proposal → Plans. Choose Request plan draft and copy the queued job’s Agent prompt. Review the result and accept the selected draft as a plan version, or use Edit plan to compose a version directly.",
  "documentation.workflows.plan.drafts":
    "Open Draft details to see the job ID or delete an unclaimed, unaccepted draft. Expand Earlier drafts to find completed jobs and the lane drafts included in a repair.",
  "documentation.workflows.plan.approve":
    "The Workflow owner selects the saved version and uses Review plan approval to approve its exact plan and dossier hashes. Then review the derived proposal in the Proposal approval row.",
  "documentation.workflows.checks.title": "Workflow approvals and checks",
  "documentation.workflows.checks.approvals":
    "Define each Decision’s eligible choices, reviewer and input files in the map. A snapshot records the selected artifact versions, file hashes and producing Attempts at that point in the Run. A downstream step can use approvalRequirements to require a particular choice and artifact version. If the reviewed input changes, obtain a fresh decision.",
  "documentation.workflows.checks.verification":
    "A completion rule can bind a packaged local checker or a trusted signed verifier to a step. The writer and reviewer check the binding and files. The installed runner supplies the matching result for the current action and inputs. For an optional step, describe both executed and approved-skip paths, including the permission and native receipt each requires.",
  "documentation.workflows.checks.hook":
    "When called, the generated hook checks the current WorkflowRuntime action. An Agent host needs a supported adapter to register it for a host event.",
  "documentation.workflows.proposal.initialize":
    "For earlier versions with a separate initialization stage, the Workflow owner approves the proposal derived from the approved Plan. The Engineer then chooses Initialize project and confirms the preview. When initialization finishes, continue to Package.",
  "documentation.workflows.proposal.replace":
    "Choose Continue to Package when the existing project matches the current approval. If it uses an earlier approval, inspect the previous package before choosing Replace Creator state. Earlier lane reports stay with their original package. The new package requires fresh authoring and review.",
  "documentation.workflows.build.preview":
    "In Build and release, choose Build candidate. Check the map revision, pinned sources and Plan preview. Resolve any listed map blockers and reopen the preview after an edit.",
  "documentation.workflows.build.confirm":
    "Confirm Build candidate to freeze those inputs and the current working package files. Badger records the Plan in Build history, generates the candidate and queues the Package writer. Later map edits belong to a new build.",
  "documentation.workflows.package":
    "Open Build and release → Package. Copy the queued Package writer’s Agent prompt into an Engineer session. This prompt names the job, its workflow version and its required output. The writer uses the frozen map to draft the entry Skill and guidance for every active Node. Badger supplies the script, references, decision points and recovery guide.",
  "documentation.workflows.package.files":
    "Use Filter package files to find a path such as SKILL.md or reference/. Select the path to preview its contents. The file list shows each file's owner and hash.",
  "documentation.workflows.package.dispatch":
    "Ask the writer to save its draft, address any package blockers, then hand off the finished job to Badger. Badger checks the guidance against the frozen contract and queues Package reviewer. Copy the reviewer job’s own prompt into a fresh, independent session. Ask it to inspect the candidate files and hand off its finished review.",
  "documentation.workflows.package.vote":
    "Review vote records the independent reviewer’s answer to “Can this candidate proceed to assembly and evaluation?” Quick review uses one reviewer in one round. The reviewer checks that the guides match the map, people can follow them, claims have evidence and the instructions agree. An approved vote and its warnings appear with the candidate. The owner decides publication after Evaluation.",
  "documentation.workflows.package.regenerate":
    "If a finding changes the map, pinned source or working package files, build a fresh candidate and review its new inputs. A correction to the current writer draft can be saved and checked within the same claim. Earlier build reports remain available in the history.",
  "documentation.workflows.package.assemble":
    "For a mapped candidate, a successful reviewer handoff assembles the package and queues Evaluation automatically. Follow the job for that package hash. Earlier workflows with individual authoring lanes offer Assemble package and manual evaluation.",
  "documentation.findings.title": "Working through package findings",
  "documentation.findings.list":
    "Work through findings with the active writer or reviewer. Its saved assessment shows the issue, the rule, the evidence and where a fix belongs. In Build and release → Package → Findings or Workflow mapping → Package findings, inspect the same report and its history. Finding numbers restart in each report. Refer to the job or finding ID when comparing builds.",
  "documentation.findings.chat":
    "Tell the session which correction to apply. It can revise the current guidance, queue the authoring lane that owns a file, or prepare a package implementation patch. Ask it to save the working files when ready. Changes to a map rule belong in Workflow mapping. If a checker changes, update its pin to the saved file’s SHA-256 before building again. Each job’s handoff uses its latest saved draft.",
  "documentation.findings.lanes":
    "Expand Source reports to see the original wording, build and cited files. Include earlier builds shows previous observations. A recurring item may refer to the same Run obligation or to a changed file that needs another check. Compare its target, SHA-256 and evidence deadline before deciding what to change.",
  "documentation.findings.group":
    "Choose Ask agent to group findings (formerly Draft dispositions). With no boxes checked, it covers the new findings shown. Check boxes to narrow the request. The agent reads the attached reports, groups issues that share a fix and proposes a destination and a check. Under Agent jobs, use Copy Agent prompt in your connected agent. Open Review result when the proposal is ready. Accept result → Confirm saves the groups together. Return to agent sends your feedback for another draft.",
  "documentation.findings.jobs":
    "A waiting job is a request you can hand to an agent. Expand Findings in this job to check its scope. A repeated request can reuse a waiting job. If you clicked grouping by mistake, choose Cancel queued job while it is waiting. The reports stay available. In progress means an agent claimed the job. Ready for review means the agent returned a draft.",
  "documentation.findings.routes":
    "Sources means inspect the pinned Skill and its evidence. Workflow map means change a rule, for example which path a runner may take. Copy map change prompt gives the agent the finding, target and reports for that map edit. Implementation means an agent can prepare a file change. Questionnaire means a person must decide. Choose Draft question to open an editable question, then review its target and recipient.",
  "documentation.findings.dispatch":
    "After you accept a grouping proposal, use Dispatch ready work for reviewed fixes. The number on the button is how many displayed findings qualify for that action. Selecting findings narrows the scope. If a fix depends on another result, the page shows what it is waiting for. Give the listed job prompts to your agents and review the returned changes. For a change to a source Skill, adopt the reviewed Skill version and rebuild the candidate before checking it.",
  "documentation.findings.verify":
    "Use Verify adopted changes when the change you accepted is in the candidate. The agent checks the exact files and returns the test input, environment, result and evidence. Review and accept a passing result to mark the finding Verified. File version (SHA-256), formerly Reviewed program fingerprint, is under More options. It identifies the file or set of files used for the check. If the target contains zero files, the page says so. A later change can require a fresh check.",
  "documentation.findings.due":
    "Check When proof is needed. A missing required checker, runner operation or binding can block the package. When the implementation and binding are present, carry verification marked due during a Run into the handoff, even if the finding is important. The operator supplies the actual permission or receipt at the affected Run step. An authorized skip follows the workflow’s declared skip rule.",
  "documentation.questionnaire.findingTarget":
    "On the finding choose Draft question. Read the effect, then choose Save draft and open Questionnaire. Deferring in chat first puts the question in Questionnaire → Questions deferred from chat. The candidate changes when you open a formal round and save its draft. An open question changes readiness and can withdraw the current candidate and cancel its pending authoring jobs. Open in Questionnaire returns to an existing question. In Questionnaire → Questions, choose Revise question before publishing the round. Check the question text, Topic and Assignees. Under Targets set Target type to Dossier field and choose the Target reference. A recognized map field is prefilled. For a decision about continuing, choose Guardrails and Workflow · Workflow guardrails. For send-back rules, choose Recovery policy and Workflow · Workflow recovery. For visit limits, choose Bounded cycles and Workflow · Bounded cycles. The topic and field must match. Save question, then choose Review round and Publish round.",
  "documentation.questionnaire.findingReview":
    "The assignee submits an answer. The Engineer opens that question, chooses the Confirmed resolution, reviews the facts and their answer revisions, then chooses Review resolution → Sign off. The signed-off answer can now be cited in its linked map field. Apply any rule or route changes in Workflow mapping and build one candidate after the edits. When the existing rule already covers the answer, give the writer the citation and revise its saved draft.",
  "documentation.workflows.findings.title": "Lane reports and follow-up work",
  "documentation.workflows.findings.report":
    "For earlier workflows that review each authoring lane individually, choose Review result to inspect the submitted claims and evidence. After acceptance, use View report. Earlier attempts retains the lane’s previous reports.",
  "documentation.workflows.findings.concerns":
    "DONE_WITH_CONCERNS records outstanding items. Read their target and evidence deadline. An item assigned to an Evaluation check must pass that check on the assembled package. A verification due at a Run step stays with that step.",
  "documentation.workflows.findings.revise":
    "After fixing a lane-local concern, open its accepted report and choose Request revised draft. The new job receives the current inputs and earlier findings. If a repair job is already queued, use Copy Agent prompt on that job.",
  "documentation.workflows.findings.followUp":
    "When the wave finishes, Badger groups its plan findings into one repair. On a queued repair, copy the Agent prompt. When it is ready, choose Review plan repair to read the findings and proposed changes. Choose Preview plan version to continue to acceptance, or Send back to agent to request specific changes. Use Request agent reconciliation when an earlier draft still needs a repair.",
  "documentation.workflows.findings.badger":
    "A Badger issue names the handoff, generator, WorkflowRuntime, or Agent host area that needs a fix. Package records the issue and waits for the fix. Regenerate when the fix changes the generator or generated package.",
  "documentation.workflows.evaluation":
    "A successful mapped reviewer handoff starts Evaluation on the assembled package hash. Open the Evaluation link in Build and release to follow the job and retained report. Start evaluation is available when an Engineer needs to request a separate check.",
  "documentation.workflows.evaluation.report":
    "Check the package checks, guidance cross-validation and WorkflowRuntime certification. Readiness uses a passing report for the exact assembled bytes. Each Node must match its compiled runtime step. The order in which a stored lookup lists those pairs has no effect on readiness.",
  "documentation.workflows.publication":
    "When Authoring and Runtime show Ready, the Workflow owner opens Build and release → Review & publication. Choose Preview review approval, verify the package hash and evaluation, then Confirm approval. Choose Preview publication and Confirm publication to release those exact files.",
  "documentation.workflows.publication.install":
    "Under Published versions, choose Install locally on the release you want. Use the installation prompt to install it with your Agent on the Run computer.",
  "documentation.workflows.next":
    "Continue from the latest saved revision or queued job in the selected version. After publication, open Install a published workflow on the computer where you will run it.",
  "documentation.questionnaire.purpose":
    "In Questionnaire, choose Workflows or Skills, then a name and version. Use Rounds and questions to read a question or concern, hide the rounds list for more reading space, or open the Evidence and history drawer. For a workflow, Questionnaire records compares current records with a published round and has tabs for the five-part ledger and deferred questions. Engineers, Field experts, and Administrators can also review drafting jobs and suggestions. Switching tabs keeps your selection, search, unfinished edits, and scroll position.",
  "documentation.questionnaire.roles":
    "Engineers compose and publish Questions and Rounds, resolve Answers, and confirm Facts. They also request drafting jobs and accept or discard the Agent's suggestions. Engineers and Field experts can edit and save shared suggestions before the Engineer decides. Assigned people answer Questions; Field experts acknowledge or dispute Facts restated from their Answers and can raise Concerns. Workflow roles other than Observer can comment. Observers and Auditors read without changing records.",
  "documentation.questionnaire.answer":
    "Read the Question, its reason, requested answer format, and evidence before saving an Answer. Use the thread for discussion and attach synthetic examples when useful. Answer revisions retain their history.",
  "documentation.questionnaire.resolve":
    "The Engineer reviews an Answer and records a Resolution: confirm it, ask a follow-up, defer with a reason, or withdraw. A confirmed Fact restating an expert's Answer still needs that expert's acknowledgement; a dispute reopens the Question.",
  "documentation.questionnaire.ledger":
    "Inspect the Ledger's confirmed user Facts, source-derived Facts, Inferences, unresolved Assumptions, and remaining Questions. Review an Agent's drafting result before accepting it; an unaccepted draft is not an agreed Fact.",
  "documentation.questionnaire.drafting.scenario":
    "Drafting jobs and suggestions: request an Agent's first pass from pinned evidence and submitted records. By default, the status filter shows Queued, Claimed, and Awaiting your review; choose other statuses beside the Reload records icon to find accepted, discarded, or cancelled jobs. Right-click a job card's body to copy its link; opening it reveals that job for an authorized reader. The info icon beside the panel title explains the review handoff. Changed inputs cancel affected jobs.",
  "documentation.questionnaire.drafting.work":
    "Request drafting offers six kinds. Draft questions and Draft follow-ups propose questions for a selected draft round; follow-ups may name a parent Question. Draft script effects (optional) requests suggestions for one pinned Skill. Earlier workflows use Study a source Skill for source-derived Facts and effect suggestions. Restate an answer as facts uses submitted Answers. Translate a question uses the selected Question and explicit target language. Import a Skill's open questions needs a pinned Skill and draft round. Create the round first when required. Generated narrative uses the selected Workflow version's locale, or the translation target; your interface language does not translate stored drafts.",
  "documentation.questionnaire.drafting.review":
    "Review suggestions: claimed jobs open a read-only view of the latest saved suggestions, updating as the owner saves. Save and Finish editing stay disabled; viewing does not claim, renew or release the job. Close and reopen after the claim ends to edit. Opening an unclaimed job reserves editing for that Engineer or Field expert. Save retains the claim; Finish editing saves and releases it. Closing or 30 idle minutes releases only saved changes. Claimed cards identify the active Agent or dashboard reviewer and refresh automatically. After a session ends, reopen or claim again to load the latest saved version; old copies cannot overwrite a later session. Source studies have Statements and Script effect review tabs, each with numbered item tabs. Edit statements, effect labels, rationale, conditional behavior, and uncertainty; paths and citations remain fixed. Changed saves preserve the original submission and advance the revision; identical retries do not add revisions. Preserve expired unsaved text for reference and reconcile with the latest version. Saving does not accept records or confirm script declarations. The Engineer separately uses Review decisions for the latest saved result; another save invalidates an older preview. Accepted questions still need round publication, restatements need the answering person's acknowledgement, and the original uploader can confirm an optional declaration in Skills. Discarding requires a reason and confirmation.",
  "documentation.questionnaire.next":
    "Resolve open Questions and acknowledge reviewed Answers. Open the linked dossier field to apply the reviewed revision and check its readiness.",
  "documentation.skills.purpose":
    "Skills is a Group's shared source library. An entry can hold several immutable Skill versions. A workflow uses a source only after an Engineer pins a specific version to its Workflow version.",
  "documentation.skills.roles":
    "Administrators and Group leads can Add Skill. Engineers and Field experts can Add Skill and upload or import versions in the exact Group of a workflow where they hold that role. A Group lead needs such a workflow assignment to upload; Administrators can upload everywhere. Group Members and workflow readers can inspect the sources they can access. Engineers pin versions in Workflows.",
  "documentation.skills.add":
    "Add Skill: choose the owning Group and a name to create a library entry. Open the entry, then choose Upload version or Import from Git. Creating an entry alone adds no source files.",
  "documentation.skills.upload":
    "Folder or zip: choose the Skill folder or a zip of its files. Include SKILL.md, instructions, scripts, and synthetic examples; exclude .git, real biological data, and secret values. The dashboard previews the selected source before a version is created.",
  "documentation.skills.git":
    "Git import: register a repository URL permitted by the deployment, select it, and provide the full commit hash, rather than a branch or tag. Preview commit inspects those files. Registration alone fetches nothing. Use a folder upload if the repository needs credentials or unsupported content such as Git LFS.",
  "documentation.skills.inventory":
    "Review the source inventory's file count and source hash in the upload preview. After upload, use the file tree, Inventory tab (paths, sizes, and file hashes), read-only file previews, and version comparison to inspect stored versions. Uploading, importing, and previewing never execute uploaded scripts.",
  "documentation.skills.confirm":
    "Review the inventory and exact hash, then use Confirm immutable upload or Confirm immutable import. Open Script effect review on the chosen Skill version to record or inspect an optional attestation.",
  "documentation.skills.next":
    "Open the target Workflow version, pin the immutable Skill hash, and confirm Sources. Record workflow-relevant effects in the working dossier.",
  "documentation.effects.link": "Understand script side-effect declarations",
  "documentation.effects.intro":
    "A declaration describes what a script could do when executed later. It does not run the script or grant it permission. Inspect the script, subprocesses, wrappers, and supported optional execution modes; declare possible behavior across those paths, not only one selected run. If you are unsure, inspect the source or ask its author before confirming; do not default to none.",
  "documentation.effects.combine":
    "Combine every applicable effect, for example local-writes plus network for a downloader that saves a file. none is exclusive: select it only when none of the four listed effects can occur. Selecting none clears other effects, and selecting another effect removes none.",
  "documentation.effects.none":
    "None of the listed effects. Example: a computation that only reports its result to stdout/stderr. Writing output files, logs, caches, or temporary files does not qualify as none.",
  "documentation.effects.local-writes":
    "Creating, modifying, or deleting local files or directories. Examples: writing report.txt, appending a log, creating a cache, removing a directory, or using temporary files, even if they are cleaned up later.",
  "documentation.effects.network":
    "Requests, downloads, uploads, or calls to remote services. Examples: fetching a synthetic fixture from https://example.org, uploading a synthetic report, or calling a remote API, including through a subprocess.",
  "documentation.effects.scheduler-submission":
    "Submitting work to a scheduler. Example: a shell wrapper that invokes qsub to submit a synthetic job to SGE. Include other effects too if the wrapper writes a job file or contacts a remote service.",
  "documentation.effects.installs":
    "Installing or changing tools, dependencies, or environments. Examples: pip install, npm install, conda create, or a wrapper that updates an environment. Also declare local-writes or network when those effects are possible.",
  "documentation.effects.noScripts":
    "Versions with scripts offer an optional Script effect review tab in the Skill Library.",
  "documentation.install.title": "Install a published workflow",
  "documentation.install.purpose":
    "Install an exact published package on the computer where your Agent will run it. Paste the installation prompt into the Agent and enter your token in the private local form it opens.",
  "documentation.install.roles":
    "The person downloading the publication needs Operator, Engineer or Administrator access to the workflow and a personal token with operator scope. The person using an installed package in script adapter mode can run it locally without a Badger account.",
  "documentation.install.tools":
    "Paste the prompt into an Agent open in the target project on the Run computer. The Agent prepares Node.js 22 or newer, npm, the local installer and Badger MCP as needed.",
  "documentation.install.access":
    "Use a personal access token with operator scope. If you need a token, create one in Personal settings → Personal access tokens.",
  "documentation.install.choose":
    "Open Build and release → Review & publication → Published versions and select Install locally on the release you want. Choose the Agent host, scope and platform, then select Copy installation prompt.",
  "documentation.install.commit":
    "Enter the token in the private browser form on the Run computer. Submitting the form confirms installation at the displayed location. Badger verifies the package SHA-256, saves the token in the system credential store and installs the verified Skill and Operator MCP configuration.",
  "documentation.install.verify":
    "The Agent reports the installed location and verified package hash. The host loads the installed Skill and Operator MCP when it opens the project. For a connected Run, ask the Agent to check whoami and show the required inputs before starting.",
  "documentation.install.update":
    "To upgrade, use the installation prompt from the newer publication with the same host and scope. To remove a workflow, choose Uninstall and review its preview before committing. An Operator MCP session also offers install_workflow and uninstall_workflow.",
  "documentation.install.next":
    "Open the installed entry Skill. Run status first, choose the intended publication and working directories, then start when you are ready. See Runs for connected and local decisions and recovery.",
  "documentation.runs.purpose":
    "Runs shows executions reported by a connected Badger MCP. Open a Run to see its publication, current Node, pending action, Attempts, receipts and events. WorkflowRuntime on the Run computer owns the saved execution state.",
  "documentation.runs.roles":
    "An Operator drives a connected Run through the Agent on the Run computer. A person with the authority named by a dashboard gate signs in to answer it. In script adapter mode the operator can give the package’s local approvals on that computer without signing in to Badger.",
  "documentation.runs.start":
    "For a connected Run, ask the entry Skill to read status with the selected publication, project and Run ID. Supply any external directories it requests and confirm start. Use next for the current Node and submit its required evidence. The Agent can recover the same Run after a restart.",
  "documentation.runs.gates":
    "For a waiting Run, review the gate's choices, inputs, rationale, and bound evidence. Review answer opens a confirmation dialog that records your signed-in identity and current authorities at the shown Run revision. Confirm only the answer you reviewed; the Agent receives it on its next next or status call.",
  "documentation.runs.local":
    "For a host without MCP Run tools, follow Runtime Access in the installed entry Skill. From the package directory use node scripts/workflow-state.mjs status and init with the same --project and --run-id for a standalone Run. Follow next, record the required evidence, and use decide after the person confirms a declared choice. In a connected Run, answer a service gate through the dashboard link and resume that same Run.",
  "documentation.runs.recovery":
    "After an interruption, keep the same Run ID and project and use recover, then next. For an authorized upstream return, request_upstream_review presents the eligible destinations for the current report. After the decision, reopen_stage applies the pinned native reopen. The runner records its receipt and enforces the workflow’s shared return limit across retries.",
  "documentation.runs.next":
    "After answering a gate, let the Operator's Agent continue. If recovery remains unsettled, inspect its evidence with the Operator before proceeding.",
  "documentation.evaluations.purpose":
    "Evaluations certifies an assembled package and keeps reports tied to its exact package hash. A passing report for an earlier package does not qualify the current one for publication.",
  "documentation.evaluations.roles":
    "Engineers and Administrators start evaluations. Workflow readers inspect the permitted reports; the Workflow owner uses the current passing evidence when reviewing the package for publication.",
  "documentation.evaluations.start":
    "Select the workflow version and check the assembled package hash. Mapped builds queue their evaluation when the independent reviewer hands off a passing report. Follow that job. To request a manual evaluation, choose Start evaluation and confirm the preview.",
  "documentation.evaluations.report":
    "Open the report to inspect the package, authoring, runtime and MCP checks and any deferred evaluation findings. A passing report for the current hash supports owner review. Evidence that can be produced only by a real operator or the selected runner is collected at its declared Run step.",
  "documentation.evaluations.next":
    "With a passing report for the current hash, return to Workflows → Review & publication for the Workflow owner's explicit approval and publication confirmations.",
  "documentation.activity.purpose":
    "Open Activity under Administration in the sidebar. It is the append-only record of who acted, when, on what target, through which channel, and with what reason. Use it for review and investigation; its navigation location does not change access permissions.",
  "documentation.activity.roles":
    "Administrators and Auditors can read the Organization's full Activity log. Access to other work is controlled by its own roles; reading an event does not authorize a change.",
  "documentation.activity.filter":
    "Use the actor, action, target, and time filters and Apply filters to narrow recorded events. Open the target when a link is offered and compare the event with its current record and history.",
  "documentation.activity.reason":
    "Read recorded confirmation evidence and Administrator override reasons when investigating a blocked or changed action. The log preserves the original actor and event; it cannot be rewritten here.",
  "documentation.activity.next":
    "Follow the relevant workflow, Question, or Run and ask its responsible person to resolve the issue through the normal reviewed action.",
  "documentation.admin.purpose":
    "Administration contains Members, Groups, Invitations, and Integrations. It manages the people and access behind the workflow teams; it does not replace workflow-specific sign-off.",
  "documentation.admin.roles":
    "Administrators manage Organization access and Groups. Group leads manage the Groups they lead and nested Groups within their authority. Auditors read without changing records; integration status is available to Administrators and Auditors.",
  "documentation.admin.members":
    "Inspect Members and their role bindings. In Groups, create or open a Group, review its members, and assign or remove the roles permitted at that scope. Group bindings apply to nested Groups; workflow bindings apply only to that workflow and its versions.",
  "documentation.admin.invitations":
    "Use Invitations to invite a verified email identity into a role, review pending invitations, or resend delivery. Review any removal confirmation. If an Administrator overrides a refused action, provide the required reason; the Activity log records it.",
  "documentation.admin.integrations":
    "Use Integrations to inspect the service's configured connections and status. Configuration that belongs to the deployment is managed by its administrator outside this dashboard. Administration actions are unavailable in demo mode.",
  "documentation.admin.next":
    "Return to the workflow's team to check assignments, or ask the new person to sign in with their verified invited email and open My work.",
  "documentation.settings.purpose":
    "Personal settings controls your appearance, language, notification choices, personal access tokens, and delivery channels. Appearance and language are personal and do not change other people's settings or rewrite record content.",
  "documentation.settings.roles":
    "Each signed-in person manages their own preferences and tokens. Tokens are limited by the person's roles and selected MCP profiles. Workflow notification channels also require the management authority shown by the dashboard.",
  "documentation.settings.preferences":
    "Choose Light, Dark, or System, adjust text size, or collapse navigation. Select English or 中文 here or with Language in the top bar. This changes menus and built-in help; drafted records use their Workflow version's locale, and saved text keeps its language. Check the saved or failed status; a failed save only applies locally until it succeeds. In demo mode only appearance and language are available for this visit.",
  "documentation.settings.tokens":
    "In Personal access tokens, select the scopes your Agent needs, review creation, and copy the secret when shown once. Keep it private and revoke unused tokens. Use the MCP setup instructions for your Agent host; a token can draft within its scopes but cannot approve or answer gates for you.",
  "documentation.settings.chatModes":
    "You can use personal and group chats together. For reusable personal delivery, create a long-connection robot in WeCom, register its Bot ID and Secret in My WeCom robots, verify your personal chat, and add routes. The workflow or Group channel editor also retains a direct Long connection · personal chat option for one channel; it does not target a group chat. For a shared WeCom group chat, create a group robot in that chat and copy its webhook URL. A Workflow owner connects it in the workflow's Notifications and reminders by choosing Group robot webhook; a Group lead or Administrator can instead set a Group robot default under Channel addresses. These are separate Badger connections. A Group scope in a personal route filters Badger work; its destination remains your personal chat.",
  "documentation.settings.notifications":
    "In Notifications, choose which events may reach you through personal robot routes and shared chat mentions. Turning an event off suppresses both; your Badger inbox still receives the item. In My WeCom robots, register and verify a personal robot, then add routes choosing an event, scope, and destination. See Badger event items below for every event's meaning. Use delivery history to investigate failures.",
  "documentation.settings.channels":
    "Channel addresses supplies your WeCom userid or mobile for @mentions in shared webhook chats. Badger prefers userid, then mobile, and otherwise lists your name. Group leads and Administrators also manage Group robot defaults on this tab; a workflow's own channel overrides its inherited default. My WeCom robots uses each robot's separately saved and verified userid, so Channel addresses is optional for personal delivery and does not register or verify a robot. Personal routes and shared channels operate independently: both can send the same event. Badger inbox only stops that personal route's post; it does not disconnect a shared channel.",
  "documentation.settings.next":
    "Return to My work or your workflow. Confirm that your Agent uses the intended profile and that important requests reach your chosen notification channel.",
  "documentation.settings.robots.purpose":
    "My WeCom robots are personal notification endpoints. Badger stores the Bot ID and Secret encrypted, keeps the long connection in its worker, and never gives a robot Badger permissions. The optional wecom-cli is a separate assistant client; install it only if you want to use WeCom from your own computer.",
  "documentation.settings.robots.step.wecom":
    "1. Create a WeCom long-connection robot and copy its Bot ID and Secret. For the optional laptop client, open WeCom CLI installation in this guide's menu for numbered steps and the official help links. CLI authorization and the credentials you enter in Badger are configured separately.",
  "documentation.settings.robots.step.userid":
    "2. Find your WeCom userid before opening Badger. In WeCom, ask 智能助理大圆 (Smart Assistant Dayuan), “我的 userid 是什么？”, and copy the exact userid it returns. Use that userid, not your display name, mobile number, Bot ID, or Secret.",
  "documentation.settings.robots.step.register":
    "3. Open Personal settings → My WeCom robots, choose Add personal robot, and enter a label, Bot ID, Secret, and the userid from the previous step. Save the robot. Badger masks the credentials after saving.",
  "documentation.settings.robots.step.verify":
    "4. On the robot card, choose Verify personal chat. Open a one-to-one chat with the robot in WeCom and send the exact one-time `link ...` command. Wait until the card says Chat verified and Connected.",
  "documentation.settings.robots.step.route":
    "5. In Notification routes, choose Add route. Select one or more Badger events, scope (All my work, a Group, or a Workflow), and this robot as the destination. Badger creates one route for each selected event. Scope filters Badger work; choosing Group does not send to a WeCom group chat. Choose Badger inbox only to suppress the matching personal posts; separately configured shared channels are unaffected.",
  "documentation.settings.robots.step.test":
    "6. Choose Test on the verified robot, confirm the message arrives in your personal WeCom chat, and then trigger a matching Badger event. Use the Delivery log when you need to inspect a queued, sent, retried, or failed post.",
  "documentation.settings.robots.next":
    "Start with one low-risk event such as Approval requested for All my work. Confirm the test post and the first real notification before adding more routes. Workflow scope overrides Group scope, and Group scope overrides All my work.",
} as const;

export const documentationZh: Record<keyof typeof documentationEn, string> = {
  "documentation.title": "使用文档",
  "documentation.tooltip": "打开当前页面的使用指南",
  "documentation.sections": "指南章节",
  "documentation.close": "关闭使用文档",
  "documentation.return": "返回工作页面",
  "documentation.intro":
    "可在工作过程中随时查阅本指南。关闭后会回到原来的页面，并保留已选择的内容与编辑。",
  "documentation.signOff":
    "Agent 可以保存草稿和建议。在 Badger 中，由相应负责人核对修订或工作流包并签署确认。运行时，已安装的工作流包会说明当前操作需要谁批准，以及在哪里记录决定。",
  "documentation.demo":
    "演示模式中的记录与示例均为合成内容且只读。仍可查看使用文档；外观与语言选择仅在本次访问期间生效。",
  "documentation.roles": "谁可以操作",
  "documentation.actions": "主要操作",
  "documentation.steps": "设置步骤",
  "documentation.resources": "相关链接",
  "documentation.terminology.title": "术语",
  "documentation.terminology.purpose":
    "打开“工作流映射 → 流程图 → 路线”，选择一条箭头即可查看该路线的启用条件。",
  "documentation.terminology.branch": "分支",
  "documentation.terminology.branch.definition":
    "运行遇到选择或可能产生多种结果的步骤时，可以走的路径。每个工作流都定义自己的路径。在能力问题生成（CQ）工作流中，工程师在需求通过审查后选择去向。",
  "documentation.terminology.audit": "发布版审计（CQ）",
  "documentation.terminology.audit.definition":
    "检查选定的语义发布版是否包含回答问题所需的术语。例如，要回答每条配送路线由哪些配送站服务，就检查配送站、配送路线和两者的服务关系。审计报告列出覆盖情况与缺口，并标明参考工作簿中的提议条目。问题拆分、术语提取、术语识别和需求细化四个步骤都须已执行，且各自拥有针对当前结果的通过审查结论。",
  "documentation.terminology.portable": "可移植本体（CQ）",
  "documentation.terminology.portable.definition":
    "根据已审查的需求生成 OWL 本体候选和溯源记录。这条路线包括公理起草、独立问题测试和经批准的离线检查。生成的文件可以在本体存储之外查阅。",
  "documentation.terminology.identification-skip":
    "跳过术语识别的可移植本体路线（CQ）",
  "documentation.terminology.identification-skip.definition":
    "工程师授权跳过术语识别后，需求细化直接使用已审查的术语提取结果。这次运行仍可生成可移植本体。",
  "documentation.terminology.next-route.definition":
    "当前步骤产生所示结果后，运行按正常顺序继续前往的路径。",
  "documentation.terminology.optional-route.definition":
    "有了特定决定或经过验证的结果后才可走的路径。CQ 流程图将去向决定中的发布版审计和可移植本体选项都显示为可选路线。",
  "documentation.terminology.rework.definition":
    "在同一次运行中返回较早的步骤，并开启一次新的尝试。例如，问题拆分审查发现拆分改变了原问题的含义时，工程师可指定修正范围并授权返回。CQ 的审查与纠正路线共用返工额度，每次运行对每个返回目标最多授权一次。",
  "documentation.nodeDownload": "下载 Node.js LTS",
  "documentation.wecom-cli.title": "企业微信 CLI 安装",
  "documentation.wecom-cli.purpose":
    "在自己的 macOS 或 Windows 笔记本上安装企业微信 CLI，让 Agent 使用您的企业微信账号。WorkBuddy 也提供内置入口：打开“连接器”，添加“企业微信”，扫码创建并授权机器人。终端安装请按以下步骤操作。Badger 通知通过单独配置的“我的企业微信机器人”连接发送。",
  "documentation.wecom-cli.roles":
    "每个人使用自己的企业微信账号安装并授权个人客户端。某些企业微信能力可能需要组织管理员批准后才能使用。",
  "documentation.wecom-cli.step.prepare":
    "准备笔记本环境。需要时通过下方链接安装 Node.js LTS，其中包含 npm 和 npx。macOS 打开终端，Windows 打开 PowerShell，检查以下三个命令均可运行。Node.js 22 或更新版本也适用于 Badger MCP 设置指南。",
  "documentation.wecom-cli.step.robot":
    "使用终端方式时，先在企业微信创建 API 模式的长连接机器人，并在本机备好 Bot ID 和 Secret。下方官方指南说明了创建方式。仅在本机授权流程中输入凭据。",
  "documentation.wecom-cli.step.install":
    "安装官方 CLI 并检查版本。已安装时先检查版本，需要时再升级。当前 Agent 技能要求版本不低于 1.2.1。",
  "documentation.wecom-cli.step.skills":
    "安装官方 CLI 技能。若提示选择宿主，请选中您的 Agent，随后重新打开 Agent 以加载技能。这是企业微信官方终端安装指南中的必需步骤。",
  "documentation.wecom-cli.step.authorize":
    "首次使用时初始化授权。按终端提示配置机器人，完成企业微信扫码及授权流程。命令结束前请保持该终端打开。",
  "documentation.wecom-cli.step.verify":
    "检查授权状态。显示 authorized 后继续，并先让 Agent 读取您自己的身份信息进行验证。显示 unauthorized 时请重新完成授权；需要管理员批准的能力须等待审批通过。",
  "documentation.wecom-cli.step.agent":
    "终端安装的替代方式：把下方命令提供给 Agent，让它安装官方企业微信集成。继续对话，由 Agent 安装 CLI 并引导扫码授权。选择此方式或上方终端步骤之一即可。",
  "documentation.wecom-cli.next":
    "在 Agent 中使用企业微信，或进入 Badger 的“我的企业微信机器人”配置个人通知。安装企业微信 CLI 不会配置 Badger MCP；连接 Agent 与 Badger 请参阅单独的“Badger MCP 设置”指南。",
  "documentation.wecom-cli.official": "企业微信 CLI 官方安装指南",
  "documentation.wecom-cli.overview": "企业微信开放能力总览（原帮助链接）",
  "documentation.mcp.title": "Badger MCP 设置",
  "documentation.mcp.purpose":
    "将 WorkBuddy 或 Claude Code、Codex 等终端 Agent 连接到此 Badger 部署。在运行 Agent 的同一台电脑上安装本地 Badger MCP。Agent 会通过 stdio 自动启动它；设置面板会生成此部署专用的配置。",
  "documentation.mcp.roles":
    "每个人创建自己的个人访问令牌。按 Badger 角色选择范围：expert 用于已分配的问题，engineer 用于起草任务，operator 用于运行已发布工作流。令牌范围和工作配置限制 Agent 可使用的工具；签署确认在仪表盘中完成。",
  "documentation.mcp.step.prepare":
    "准备运行 WorkBuddy 或终端 Agent 的电脑。安装 Node.js 22 或更新版本及 npm，并从团队获取 Badger 仓库副本。在终端或 PowerShell 中检查以下命令。",
  "documentation.mcp.step.install":
    "进入 Badger 仓库根目录，依次执行以下命令以安装依赖、构建本地工具并注册 badger-mcp 命令。请保留仓库目录，链接命令会使用其中的构建文件。Windows 后续配置使用构建生成的 cli.js 路径。",
  "documentation.mcp.step.token":
    "在 Badger 打开“个人设置 → 个人访问令牌”，选择工作所需的范围，审阅后创建令牌，并复制仅显示一次的密钥。将密钥保留在本机，用于下一步。",
  "documentation.mcp.step.posix":
    "macOS 或 Linux 使用 Bash 或 zsh。先执行下方第一行，在隐藏输入时粘贴令牌并按回车，再执行第二行，将 BADGER_TOKEN 设置到当前 shell。Windows 用户改用下一步。",
  "documentation.mcp.step.windows":
    "Windows 使用 PowerShell 执行以下命令，在掩码提示中粘贴令牌，将 BADGER_TOKEN 设置到当前 shell。macOS 和 Linux 用户可跳过此步。",
  "documentation.mcp.step.configure":
    "回到“个人访问令牌”，展开“连接你的 Agent”，选择工作配置、Agent 宿主和操作系统，然后“复制配置”。macOS/Linux 选择 badger-mcp 或其可执行文件绝对路径；Windows 输入仓库内 packages/mcp/dist/src/cli.js 的绝对路径，生成的配置会直接启动 node。保留生成的完整部署地址（包括基础路径）和令牌环境变量引用。",
  "documentation.mcp.step.workbuddy":
    "WorkBuddy 用户在设置面板选择 WorkBuddy，将生成的 JSON 合并到 WorkBuddy 所打开项目根目录的 .mcp.json，或用户级 ~/.codebuddy/.mcp.json，保留其他 MCP 服务器。完全退出 WorkBuddy，再从设置了 BADGER_TOKEN 的终端启动其已安装的可执行程序；已运行的应用或桌面启动器可能不会继承该变量。打开对应项目，并在 MCP 设置中启用或重新加载 Badger 服务器。",
  "documentation.mcp.step.cli":
    "终端 Agent 用户在设置面板选择实际使用的宿主。Claude Code 使用项目级 .mcp.json 或用户级 ~/.claude.json，合并生成的 mcpServers 项；Codex 使用项目级 .codex/config.toml 或用户级 ~/.codex/config.toml，合并生成的 TOML（含转发 BADGER_TOKEN 的 env_vars），使用项目级配置时信任该项目。从设置了令牌的终端启动 claude 或 codex，并打开目标项目。",
  "documentation.mcp.step.verify":
    "在 Agent 中请求：使用 Badger whoami 检查我的身份和范围，然后读取我的 Badger 收件箱。核对身份与部署。找不到 MCP 命令时检查其绝对路径和 Node 安装；401 时检查令牌及部署地址；403 时检查工作流角色、令牌范围和工作配置。直接运行 badger-mcp 时终端可能保持安静，因为它在等待 Agent 的 stdio 协议。",
  "documentation.mcp.next":
    "处理映射时，在“工作流映射 → 流程图”中复制提示词。处理工作流包时，复制已排队的编写或审查任务上的提示词。要在运行计算机上安装，请参阅本文档的“安装已发布的工作流”。",
  "documentation.mcp.workbuddyDocs": "CodeBuddy / WorkBuddy MCP 配置说明",
  "documentation.mcp.claudeDocs": "Claude Code MCP 官方文档",
  "documentation.mcp.codexDocs": "Codex MCP 官方文档",
  "documentation.notifications.title": "Badger 事件事项",
  "documentation.notifications.purpose":
    "这些是“通知”和“添加路由”所使用的收件箱事项类型。事件说明什么需要处理，不会代您执行或批准操作。请在 Badger 中打开事项、审阅证据，并按自己的角色处理。“等待审批”也包括确认关卡和运行关卡。阅读通知不等于完成待办。",
  "documentation.next": "下一步",
  "documentation.administration": "管理",
  "documentation.my-work.purpose":
    "“我的工作”汇总等待您处理的事项：分配给您的问题、需要认可的事实重述，以及待确认事项或运行关卡。",
  "documentation.my-work.roles":
    "每位已登录人员查看自己的收件箱，以及其角色允许读取的工作流。打开消息不会授予处理该事项的权限。",
  "documentation.my-work.inbox":
    "打开收件箱消息可进入对应的问题、工作流版本或运行。使用已读和未读标记跟踪已审阅的内容。可组合收件箱的已授权工作流、日期和状态筛选；同一筛选中选择多项时，符合任意一项即可。日期按消息创建时间筛选，使用您的本地时间，包含开始和结束当天，并应用于所有分页。相关事项结束后会自动标为已完成。清除筛选可返回全部消息；铃铛和“我的工作”的计数始终涵盖整个收件箱。",
  "documentation.my-work.scope":
    "使用团队、工作流和版本选择器缩小范围，或通过搜索查找工作流、问题或 Skill。可从任意页面的铃铛打开收件箱。",
  "documentation.my-work.next":
    "跟随消息查看证据，审阅变更，并使用您的角色可执行的操作。返回“我的工作”继续处理下一项。",
  "documentation.workflows.purpose":
    "选择工作流及版本。在“工作流映射”中确定步骤和所需证据。在“构建与发布”中，从已保存的映射修订构建候选包，交给编写和审查任务，再查看评估结果。所有者批准并发布通过评估的工作流包后，操作员即可安装该发布版本。",
  "documentation.workflows.roles":
    "团队负责人和管理员可创建工作流。工作流负责人管理团队、批准各阶段成果并确认发布。每个工作流可分配一名工程师，待接受的邀请也占用此名额。更换工程师前，请先移除当前分配。工程师负责固定并研读来源，以及构建和评估工作流包。管理员也可执行工程师和工作流负责人的操作。",
  "documentation.workflows.sources":
    "工程师从团队库选择 Skill，并为每个 Skill 固定一个确切的版本哈希。来源检查会验证固定的文件。",
  "documentation.workflows.sources.confirm":
    "审阅当前固定版本的来源检查结果，然后确认来源集合。更换固定版本后，请审阅新的检查结果并重新确认。",
  "documentation.workflows.study":
    "打开“工作流映射 → 流程图”，复制提示词并粘贴到已连接 Badger MCP 的工程师 Agent 会话中，例如 Codex。提示词指定了当前工作流和版本，并说明如何读取最新映射修订、已固定的技能文件和映射字段。可追加具体要求，例如“解释重试规则，并提出修改建议”。",
  "documentation.workflows.study.suggestions":
    "在会话中讨论建议，并指明要保存哪些修改。控制台显示已保存的建议和结果。打开“证据”可查看字段、来源引用和状态，也可编辑字段或针对字段提问。“待确认”表示建议。“执行规则”显示运行器将执行的规则。",
  "documentation.workflows.study.revisions":
    "同意的多项修改可以一次保存，Badger 会自动分配下一个映射修订号。例如，您可以让 Agent 一次保存已审阅的 20 项字段修改。下次构建使用该修订，发布后的包另有自己的哈希。",
  "documentation.workflows.study.complete":
    "构建前先检查映射就绪情况。根据当前固定的技能版本补齐字段、解决冲突或更新过期证据。确认候选包前，可在“构建与发布”中检查编译后的计划。",
  "documentation.workflows.study.diagram":
    "“交接”“路线”“重要发现”和“固定版本的 Skill”共用一张从左到右的工作流图。点击图中的方框或箭头，或在图下方选择项目，即可突出相关元素并查看详情。点线将必需的 Skill 调用连接至上级节点。",
  "documentation.workflows.study.handoffs":
    "在“交接”列表中选择项目，或点击图中的灰色箭头。列表按“有来源依据”和“待确认”分组，分别以实线和虚线表示。详情显示产出方、接收方、交换产物及已记录的格式和条件。",
  "documentation.workflows.study.routes":
    "在“路线”列表中选择路线，或点击图中对应的箭头。后续路线和可选路线使用强调色，有界返工使用警示色。详情显示已记录的条件和访问次数上限。交接与路线可以连接同一对节点。",
  "documentation.workflows.study.findings":
    "选择一条重要发现，查看它的影响及关联的档案字段。若字段对应 Skill 调用、交接或路线，图中会突出显示相关元素。",
  "documentation.workflows.study.evidence.title": "固定版本的 Skill 与来源证据",
  "documentation.workflows.study.pins":
    "在“固定版本的 Skill”中选择一项，即可突出显示使用该确切版本的所有节点和必需的 Skill 调用。尚未记录用法的 Skill 也会列出。可在“来源”中的固定来源列表查看版本哈希。",
  "documentation.workflows.study.evidence":
    "点击卡片上“来源证据”旁的折叠箭头以显示引用，然后选择文件和行号范围，查看固定版本中的确切原文。",
  "documentation.skills.effects.source":
    "如需记录可选的 Skill 声明，请在 Skill 库中选择确切版本，再打开“脚本影响审阅”。原上传人可选择“开始审阅”。",
  "documentation.skills.effects.route":
    "工程师可让 Agent 列出当前仍需声明脚本影响的固定版本。Agent 可读取固定的脚本及辅助文件，引用证据说明建议及适用条件，再保存您选定的修改。完整的已保存审阅按原上传者归组，每位上传者都会得到自己的确认链接。",
  "documentation.skills.effects.roles":
    "负责的上传人可编辑并亲自确认声明。拥有 Skill 库查看权限的人员可查阅审阅。脚本编号选项卡上的红色感叹号表示有未回答的不确定事项。",
  "documentation.skills.effects.answer":
    "检查每个脚本的影响标签、判定依据和条件行为。展开“来源证据”以查看或编辑引用。在该脚本的“回答不确定事项”中填写核实后的结果，再选择“保存审阅草稿”。回答与确切的 Skill 版本及脚本一同保存在“声明审阅历史”中。保存回答后，该脚本的红色感叹号会消失。",
  "documentation.skills.effects.confirm":
    "上传者核对选定的技能版本和声明后亲自确认。同一上传者的多个就绪版本可以一次交接。Agent 可起草并交接。亲自确认会记录上传者对这些确切版本的决定。",
  "documentation.skills.effects.correct":
    "通过“更正声明”修改已确认的声明。每次更正都会在该 Skill 版本的“声明审阅历史”中追加一条修订。",
  "documentation.skills.clarify.request":
    "对于从工作流发送的草稿，原上传人可选择“请求澄清”。在“澄清或更正说明”中写明脚本及待核实事项。",
  "documentation.skills.clarify.save":
    "请先保存对脚本的修改和回答，再填写并提交说明。“请求澄清”只提交说明，保留上一修订中已保存的脚本及回答，并将脚本标记为待复核。请求成功后，表单中未保存的修改会被清除。",
  "documentation.skills.clarify.find":
    "工程师可从收件箱中的“脚本影响澄清”事项打开确切 Skill 版本的审阅。当前说明位于脚本选项卡下方，早先的说明保存在“声明审阅历史”中。",
  "documentation.skills.clarify.investigate":
    "工程师可检查来源，也可请求新的可选草稿并将说明交给 Agent。新发送的草稿会打开一份回答框为空的审阅。此前的回答保留在“声明审阅历史”中。上传人在“回答不确定事项”中填写核实结果。",
  "documentation.skills.clarify.correction":
    "在同一说明框填写更正原因，然后选择“保存审阅草稿”或“审阅完整声明集”，将原因与修改后的声明一同保存。",
  "documentation.workflows.questionnaire.title": "问卷与就绪状态",
  "documentation.workflows.questionnaire":
    "工程师起草并发布轮次，由指定人员作答。审阅回答并解决各个问题。作答人可认可或质疑根据其回答重述的事实。",
  "documentation.workflows.questionnaire.readiness":
    "“工作流映射 → 证据”显示问题影响的字段。由您决定的事项可直接在 Agent 会话中回答。需要指定人员回答或您明确要求转交时，使用“问卷”。审核后把答复应用到关联字段。如果工作流行为发生变化，同时更新对应的执行规则。",
  "documentation.workflows.dossier":
    "在使用独立“档案”阶段的早期工作流中，选择工作副本或已保存版本可查看字段、流程图和绑定的记录。当前映射工作流的工作修订在“工作流映射”中查看。",
  "documentation.workflows.dossier.approve":
    "在上述早期流程中，由工作流所有者批准用于起草或生成计划的确切档案版本。",
  "documentation.workflows.plan":
    "对于需要单独批准计划的版本，打开“计划与提案 → 计划”。请求计划草稿并复制已排队任务的 Agent 提示词。审核后将选定草稿接受为计划版本，或使用“编辑计划”直接编制版本。",
  "documentation.workflows.plan.drafts":
    "展开“草稿详情”可查看任务 ID，或删除未被领取且未被接受的草稿。“早期草稿”包含已结束的任务和已纳入修订的分工草稿。",
  "documentation.workflows.plan.approve":
    "工作流负责人选择已保存的版本，使用“审阅计划批准”批准对应的计划和语义档案哈希，再到提案审批行审核由该计划生成的提案。",
  "documentation.workflows.checks.title": "工作流审批与检查",
  "documentation.workflows.checks.approvals":
    "在映射中定义每个决策的可选项、审核人和输入文件。快照记录该次运行在决策时选定的工件版本、文件哈希及生成这些工件的尝试。下游步骤可用 approvalRequirements 要求指定的决定和工件版本。已审输入发生变化时，需要重新审批。",
  "documentation.workflows.checks.verification":
    "完成规则可以将包内本地检查程序或受信任的签名验证器绑定到步骤。编写和审查时检查绑定和文件，实际运行时由安装端针对当前操作和输入提供结果。对于可选步骤，应写明执行与批准跳过两条路径，以及各自所需的授权和原生命令回执。",
  "documentation.workflows.checks.hook":
    "生成的钩子在被调用时检查 WorkflowRuntime 的当前操作。要由 Agent 宿主事件触发钩子，需在宿主中通过受支持的适配器注册。",
  "documentation.workflows.proposal.initialize":
    "对于具有单独初始化阶段的早期版本，工作流所有者批准根据已批准计划生成的提案。随后工程师选择“初始化项目”并确认预览。初始化完成后进入工作流包阶段。",
  "documentation.workflows.proposal.replace":
    "现有项目与当前批准一致时，选择“继续到软件包”。若它基于先前的批准，请先查看先前的软件包，再选择“替换 Creator 状态”。先前的报告仍保存在原软件包记录中，新软件包需要重新创作和审阅。",
  "documentation.workflows.build.preview":
    "在“构建与发布”中选择“构建候选包”，核对映射修订、固定的源技能和计划预览。如有映射阻碍，解决后重新打开预览。",
  "documentation.workflows.build.confirm":
    "确认“构建候选包”后，Badger 冻结这些输入和当前工作包文件，将计划记入“构建历史”，生成候选包并排队编写任务。此后对映射的修改通过新的构建进入候选包。",
  "documentation.workflows.package":
    "打开“构建与发布 → 工作流包”，将已排队的工作流包编写任务提示词复制到工程师 Agent 会话。提示词指定任务、工作流版本和需要提交的内容。编写 Agent 根据冻结的映射起草入口技能和每个启用节点的指南。脚本、参考资料、决策点和恢复指南由 Badger 提供。",
  "documentation.workflows.package.files":
    "使用“筛选软件包文件”查找路径，例如 SKILL.md 或 reference/。选择路径即可预览内容。文件列表显示各文件的所有者和哈希。",
  "documentation.workflows.package.dispatch":
    "请编写 Agent 保存草稿、处理阻碍候选包的问题，再将完成的任务交回 Badger。Badger 对照冻结的执行规则检查指南并排队审查任务。复制审查任务自己的提示词，在新的独立会话中检查候选包文件，完成后将审查结果交回 Badger。",
  "documentation.workflows.package.vote":
    "“审阅投票”记录独立审查者对“这个候选包能否进入组装与评估”的判断。快速审查由一名审查者完成一轮，核对指南与映射是否一致、是否可操作、声明是否有证据、说明之间是否矛盾。候选包会保留通过的审查结论和提醒。发布由所有者在评估后决定。",
  "documentation.workflows.package.regenerate":
    "如果问题的修复改变映射、固定的源技能或工作包文件，请构建新的候选包并审查新的输入。仅修改当前编写草稿时，可在同一领取会话中保存并检查。先前构建的报告保留在历史记录中。",
  "documentation.workflows.package.assemble":
    "映射候选包通过审查并交回后，Badger 会自动组装工作流包并排队评估。可按该包哈希查看任务进度。采用独立编写通道的早期工作流提供手动组装和评估操作。",
  "documentation.findings.title": "处理工作流包问题",
  "documentation.findings.list":
    "可与当前编写或审查 Agent 逐项处理问题。已保存的评估会列出问题、规则、证据与应修改的位置。在“构建与发布 → 工作流包 → 问题”或“工作流映射 → 工作流包问题”中可查看同一报告及历史记录。每份报告从头编号，跨构建比较时请核对任务或问题 ID。",
  "documentation.findings.chat":
    "请在会话中指明要应用的修改。Agent 可修订当前指南，为负责该文件的编写通道排队修订任务，或准备包实现补丁。确认后让它保存工作文件。涉及映射规则的修改在“工作流映射”中完成。如果检查程序改变，应先将绑定的 SHA-256 更新为已保存文件的哈希，再重新构建。每项任务交接的是最新保存的草稿。",
  "documentation.findings.lanes":
    "展开来源报告，查看原文、构建和引用文件。选择“包含先前构建”可查看历史记录。再次出现的条目可能是同一项运行义务，也可能是文件已变更、需要重新检查。决定如何处理前，请对比目标、SHA-256 和证据到期时点。",
  "documentation.findings.group":
    "选择“请 Agent 整理问题”（原“起草处理建议”）。未勾选时会整理当前显示的新问题；勾选可限定范围。Agent 阅读关联报告，合并可用同一修复解决的问题，建议处理位置和检查方法。在“Agent 任务”里复制提示词交给已连接的 Agent。提交后打开“审核结果”；选择“接受结果 → 确认”一次保存分组。需要改动时，退回给 Agent 并说明原因。",
  "documentation.findings.jobs":
    "“等待 Agent 领取”表示任务已排队。展开“此任务涉及的问题”可核对范围。重复请求可能复用现有任务。误点整理后，可在等待状态点击“取消待领取任务”，原报告仍可查看。“处理中”表示 Agent 已领取；“待审核”表示草稿已提交。",
  "documentation.findings.routes":
    "“来源”表示检查固定的 Skill 版本及证据。“工作流映射”表示修改规则，例如运行时允许走哪条路径。点击“复制映射修改提示词”可把问题、目标和报告交给 Agent。“实现”表示请 Agent 修改文件；“问卷”表示需要人作决定。点击“起草问题”打开草稿并核对对象与收件人。",
  "documentation.findings.dispatch":
    "采纳分组后，用“派发已就绪工作”委托 Agent 处理已审核的修复。按钮数字表示当前范围内符合条件的问题数，勾选可缩小范围。遇到依赖时页面会提示尚缺的结果。复制各任务的提示词交给 Agent，再核对其修改。若修改了来源 Skill，先采用审核过的版本并重新构建候选包，再做验证。",
  "documentation.findings.verify":
    "采纳的修改已经进入候选包时，使用“验证已采纳的变更”。Agent 检查确切文件并返回测试输入、环境、结果和证据。审核并采纳通过结果后，问题标记为“已验证”。“更多操作”中的“文件版本（SHA-256）”（原“已审核的程序指纹”）标识检查针对的文件或文件集合。如果目标中没有文件，页面会明确提示。后续修改可能需要重新检查。",
  "documentation.findings.due":
    "请查看“需要证据的时点”。缺少必需的检查程序、运行器操作或绑定会阻碍工作流包。如果实现和绑定已具备，即使问题等级为重要，运行时才到期的验证也应随交接保留。操作员在对应运行步骤提供实际授权或回执。经授权的跳过遵循工作流声明的跳过规则。",
  "documentation.questionnaire.findingTarget":
    "在问题上点击“起草问题”，阅读提示后选择“保存草稿并打开问卷”。在对话里转交问题时，可先在“问卷 → 从对话转交的问题”中找到它。保存正式问卷草稿后，新增待解决的问题会影响就绪状态，可能撤回当前候选包并取消其待处理编写任务。已有草稿则点击“在问卷中打开”。在“问卷 → 问题”选择“修订问题”，在发布轮次之前核对正文、主题和回答人。在“对象”中把“对象类型”设为“档案字段”，选择“对象标识”。可识别的映射字段会预填。有关是否能继续的决定选约束主题及 Workflow · Workflow guardrails；退回规则选恢复策略及 Workflow · Workflow recovery；访问次数选有界循环及 Workflow · Bounded cycles。主题和字段必须匹配。保存问题，再审核并发布轮次。",
  "documentation.questionnaire.findingReview":
    "回答人提交答案后，工程师打开同一问题，选择“已确认”，核对事实及其引用的答案版本，再选择“审阅结论 → 签字确认”。映射字段现在可以引用该答案。在工作流映射中更新有变化的规则或路线，再统一构建候选包。如果已有规则已覆盖答案，可把依据交给编写 Agent 修改已保存的草稿。",
  "documentation.workflows.findings.title": "通道报告与后续工作",
  "documentation.workflows.findings.report":
    "对于逐个审阅编写通道的早期工作流，选择“审核结果”查看提交的声明和证据。接受后可查看报告。“先前尝试”保留该通道的历史报告。",
  "documentation.workflows.findings.concerns":
    "DONE_WITH_CONCERNS 表示仍有待跟进的事项。请查看每项的目标和证据到期时点。分配给评估检查的事项须在已组装的包上通过该检查。运行步骤才到期的验证保留到该步骤。",
  "documentation.workflows.findings.revise":
    "处理好通道本身的问题后，打开已接受的报告，选择“请求修改稿”。新任务会收到当前输入及此前的问题。若已有修复任务在排队，请在该任务上选择“复制 Agent 提示词”。",
  "documentation.workflows.findings.followUp":
    "同一轮的报告完成后，Badger 会将涉及计划的问题汇总为一项修订。在排队中的修订上复制 Agent 提示词。待 Agent 提交后，选择“审阅计划修订”，查看各项问题和拟议更改。选择“预览计划版本”可继续确认接受，也可选择“退回给 Agent”并说明需要修改的内容。早期草稿仍需合并时，可选择“请求 Agent 协调修订”。",
  "documentation.workflows.findings.badger":
    "Badger 问题会标明需修复的范围，包括编写任务交接、软件包生成器、WorkflowRuntime 或 Agent 宿主。问题记录在“软件包”中，等待修复。如果修复改变了生成器或生成的软件包，需重新生成。",
  "documentation.workflows.evaluation":
    "映射候选包通过审查并交回后，Badger 会按已组装的包哈希开始评估。在“构建与发布”中打开“评估”，查看任务进度和保留的报告。工程师需要单独请求检查时，可选择“开始评估”。",
  "documentation.workflows.evaluation.report":
    "查看工作流包检查、指南交叉验证和 WorkflowRuntime 认证。就绪判定采用与已组装文件内容一致的通过报告。每个节点都必须对应正确的已编译运行步骤。存储记录中这些键值对的排列顺序不会影响就绪状态。",
  "documentation.workflows.publication":
    "“编写”和“运行时”均显示就绪后，工作流所有者打开“构建与发布 → 评审与发布”。选择“预览审核批准”，核对包哈希和评估，再确认批准。随后选择“预览发布”并确认发布，即可发布这组文件。",
  "documentation.workflows.publication.install":
    "在“已发布版本”中找到所需版本，选择“本地安装”。使用安装提示词，让 Agent 在运行计算机上安装此工作流。",
  "documentation.workflows.next":
    "从所选版本的最新修订或已排队任务继续。发布后，在将要运行工作流的计算机上参阅“安装已发布的工作流”。",
  "documentation.questionnaire.purpose":
    "在“问卷”中，先选择工作流或 Skill 库，再选择名称和版本。在“轮次与问题”中可以阅读问题或关注事项，隐藏轮次列表以扩大阅读空间，或打开“证据与历史”抽屉。工作流的“问卷记录”支持选择已发布轮次与当前记录对比，并可切换查看五部分知识账本和已暂缓的问题及其处理结果。工程师、领域专家和管理员还能审核起草任务与建议。切换选项卡会保留所选记录、搜索、未完成的编辑和滚动位置。",
  "documentation.questionnaire.roles":
    "工程师编写并发布问题和轮次、解决回答并确认事实，也可请求起草任务并接受或丢弃 Agent 的建议。工程师和领域专家可先编辑并保存共享建议，再由工程师作出决定。被分配的人员回答问题；领域专家认可或质疑从其回答重述的事实，也可提出关注事项。除观察者外的工作流角色可评论。观察者和审计员只读，不更改记录。",
  "documentation.questionnaire.answer":
    "保存回答前，阅读问题、提问原因、要求的回答格式与证据。通过讨论串交流，并在需要时附上合成示例。回答的每次修订都会保留历史。",
  "documentation.questionnaire.resolve":
    "工程师审阅回答并记录解决结果：确认、提出追问、说明原因后暂缓，或撤回。从专家回答重述的已确认事实仍需该专家认可；质疑会重新打开问题。",
  "documentation.questionnaire.ledger":
    "检查台账中的已确认用户事实、来源事实、推断、未决假设和剩余问题。接受 Agent 起草结果前先审阅；尚未接受的草稿不是已达成共识的事实。",
  "documentation.questionnaire.drafting.scenario":
    "起草任务与建议：让 Agent 依据固定证据和已提交的记录先行起草。状态筛选默认显示“排队中”“已领取”和“等待您审核”；通过“重新加载记录”图标旁的筛选可查找已接受、已丢弃或已取消的任务。右键点击任务卡片正文可复制链接；有权访问的人打开链接时会显示该任务。标题旁的信息图标说明审核交接流程。输入变更会取消受影响的任务。",
  "documentation.questionnaire.drafting.work":
    "“请求起草”提供六种类别。“起草问题”和“起草追问”为所选草稿轮次提出问题，追问可指定父问题；“起草脚本影响（可选）”为一个固定的 Skill 提出建议；早期工作流通过“研读来源 Skill”起草来源事实及脚本影响；“将回答重述为事实”使用已提交的回答；“翻译问题”使用所选问题及明确指定的目标语言；“导入 Skill 的开放问题”需要固定的 Skill 和草稿轮次。需要轮次时请先创建。生成文字使用所选工作流版本的语言或翻译目标语言；界面语言不会翻译已保存的草稿。",
  "documentation.questionnaire.drafting.review":
    "审核建议：已领取的任务会以只读方式显示最新保存的建议，并随当前编辑者的保存自动更新。“保存”和“完成编辑”保持禁用，查看不会领取、续期或释放任务。领取结束后，请关闭并重新打开以开始编辑。打开未领取的任务后，由该工程师或领域专家独占编辑。保存后继续独占；“完成编辑”会保存并释放任务。关闭编辑器或闲置 30 分钟时，仅保留已保存的修改并释放任务。已领取的卡片会显示当前 Agent 或仪表盘审核人，并自动刷新。会话结束后，必须重新打开或重新领取，从最新保存的版本继续；旧副本不能覆盖后续会话。来源研读分为“陈述”和“脚本副作用审核”两个主选项卡，各自包含编号子选项卡。可编辑陈述、副作用标签、理由、条件行为和不确定性；路径与引用保持固定。保存修改会保留原始提交并推进修订号；相同内容的重试不增加修订号。过期的未保存文字仍可参考，请与最新版本协调修改。保存不等于接受记录或确认脚本声明。工程师另行通过“审核决定”处理最新保存结果；后续保存会使旧预览失效。接受的问题仍需发布轮次，重述事实仍需作答者认可，原上传人可在 Skill 库中确认可选声明。丢弃必须说明原因并确认。",
  "documentation.questionnaire.next":
    "解决待处理问题并认可已审阅的回答后，打开关联的档案字段，应用已审阅的修订并检查就绪状态。",
  "documentation.skills.purpose":
    "“Skills”是团队共享的来源库。一个条目可以包含多个不可变 Skill 版本。只有工程师将某个确切版本固定到工作流版本后，该工作流才会使用它。",
  "documentation.skills.roles":
    "管理员和团队负责人可添加 Skill。工程师与领域专家可在其所任角色的工作流直接所属团队中添加 Skill、上传或导入版本。团队负责人需要这样的工作流角色才能上传；管理员可在所有团队上传。团队成员和工作流读者可检查有权访问的来源。工程师在“工作流”中固定版本。",
  "documentation.skills.add":
    "添加 Skill：选择所属团队和名称以创建库条目。打开条目后，选择“上传版本”或“从 Git 导入”。仅创建条目不会添加来源文件。",
  "documentation.skills.upload":
    "文件夹或 zip：选择 Skill 文件夹或包含其文件的 zip。内容应包括 SKILL.md、说明、脚本和合成示例；排除 .git、真实生物数据和秘密值。创建版本前，仪表盘会先预览选中的来源。",
  "documentation.skills.git":
    "Git 导入：登记部署允许的仓库 URL，选中仓库并填写完整提交哈希，而不是分支或标签。“预览提交”会检查这些文件。仅登记仓库不会获取内容。仓库需要凭据或使用 Git LFS 等不支持的内容时，请改用文件夹上传。",
  "documentation.skills.inventory":
    "审阅上传预览中的来源清单文件数与来源哈希。上传后，通过文件树、清单标签页（路径、大小和文件哈希）、只读文件预览与版本比较检查已存储版本。上传、导入和预览绝不执行上传的脚本。",
  "documentation.skills.confirm":
    "审阅清单与确切哈希，再确认上传或导入不可变版本。打开所选 Skill 版本的“脚本影响审阅”，可记录或查阅可选声明。",
  "documentation.skills.next":
    "打开目标工作流版本，固定 Skill 的不可变哈希并确认来源。在工作档案中记录与工作流有关的脚本影响。",
  "documentation.effects.link": "了解脚本副作用声明",
  "documentation.effects.intro":
    "声明描述脚本以后执行时可能做什么，不会运行脚本或授予权限。请检查脚本、子进程、包装脚本，以及支持的可选执行模式；声明应覆盖这些路径的可能行为，而非仅针对某一次运行。不确定时，请先检查来源或询问作者，不要默认选择 none。",
  "documentation.effects.combine":
    "可组合所有适用的副作用，例如下载并保存文件需选择 local-writes 和 network。none 是排他选项：仅在其余四类副作用均不可能发生时选择。选择 none 会清除其他选项，选择其他选项会移除 none。",
  "documentation.effects.none":
    "不产生所列的任何副作用。例如仅向 stdout/stderr 报告结果的计算。写入输出文件、日志、缓存或临时文件都不属于 none。",
  "documentation.effects.local-writes":
    "创建、修改或删除本地文件或目录。例如写入 report.txt、追加日志、创建缓存、删除目录，或使用临时文件，即使之后会清理也需声明。",
  "documentation.effects.network":
    "请求、下载、上传或调用远程服务。例如从 https://example.org 获取合成示例、上传合成报告或调用远程 API，包括通过子进程进行这些操作。",
  "documentation.effects.scheduler-submission":
    "向调度器提交任务。例如 shell 包装脚本通过 qsub 向 SGE 提交合成任务。如果包装脚本还会写入任务文件或访问远程服务，也需声明相应副作用。",
  "documentation.effects.installs":
    "安装或更改工具、依赖项或环境。例如 pip install、npm install、conda create，或通过包装脚本更新环境。可能写入本地或访问网络时，也需声明 local-writes 或 network。",
  "documentation.effects.noScripts":
    "包含脚本的版本在 Skill 库中提供可选的“脚本影响审阅”选项卡。",
  "documentation.install.title": "安装已发布的工作流",
  "documentation.install.purpose":
    "在 Agent 将要运行工作流的计算机上安装确切的发布版本。将安装提示词粘贴给 Agent，在它打开的本机私密表单中输入令牌。",
  "documentation.install.roles":
    "下载者须对该工作流具有操作员、工程师或管理员权限，并使用带 operator 范围的个人令牌。安装后的包可用脚本适配器在本地运行，实际使用者无需 Badger 账号。",
  "documentation.install.tools":
    "在运行计算机的目标项目中打开 Agent 并粘贴提示词。Agent 会按需准备 Node.js 22 或更高版本、npm、本地安装器和 Badger MCP。",
  "documentation.install.access":
    "使用带 operator 范围的个人访问令牌。如果您还没有令牌，可以在“个人设置 → 个人访问令牌”中创建。",
  "documentation.install.choose":
    "进入“构建与发布 → 评审与发布 → 已发布版本”，在所需版本上选择“本地安装”。选择 Agent 客户端、安装范围和操作系统，再点击“复制安装提示词”。",
  "documentation.install.commit":
    "在运行计算机的浏览器私密表单中输入令牌。提交表单即确认在显示的位置安装。Badger 会校验包的 SHA-256，将令牌保存到系统凭据存储，再安装已校验的 Skill 和操作员 MCP 配置。",
  "documentation.install.verify":
    "Agent 会报告安装位置和已校验的包哈希。宿主打开项目时会加载已安装的 Skill 和操作员 MCP。使用已连接的运行方式时，请让 Agent 通过 whoami 核对身份，并在启动前展示所需输入。",
  "documentation.install.update":
    "升级时，使用新发布版本的安装提示词，选择相同的宿主和范围。移除工作流时，选择“卸载”，审阅预览后再提交。操作员 MCP 会话也可调用 install_workflow 和 uninstall_workflow。",
  "documentation.install.next":
    "打开已安装的入口技能，先查询运行状态，核对目标发布版本和工作目录，再启动。有关已连接运行与本地运行的决策和恢复，请参阅“运行”。",
  "documentation.runs.purpose":
    "“运行”显示由已连接的 Badger MCP 上报的执行记录。打开某次运行可查看发布版本、当前节点、待处理操作、尝试、回执和事件。运行状态保存在运行计算机上，由 WorkflowRuntime 管理。",
  "documentation.runs.roles":
    "操作员通过运行计算机上的 Agent 推进已连接的运行。控制台关卡由具备指定权限的人员登录后回答。在脚本适配器模式下，操作员可在该计算机上完成包所支持的本地批准，无需登录 Badger。",
  "documentation.runs.start":
    "运行已连接的工作流时，让入口技能使用选定的发布版本、项目和运行 ID 查询 status。提供所需的外部目录并确认 start。使用 next 读取当前节点，再提交所需证据。宿主重启后可以恢复同一次运行。",
  "documentation.runs.gates":
    "运行等待人员处理时，审阅关卡选项、输入、理由及绑定的证据。“审阅回答”会打开确认对话框，记录您的登录身份、当前权限和显示的运行修订号。仅确认已审阅的回答；Agent 会在下一次 next 或 status 调用中收到结果。",
  "documentation.runs.local":
    "宿主未提供 MCP 运行工具时，请按已安装入口技能的 Runtime Access 操作。在包目录使用 node scripts/workflow-state.mjs status 和 init，并为独立运行指定相同的 --project、--run-id。使用 next 查看下一步，记录所需证据。人员确认了已声明的选项后，再使用 decide 记录。已连接的运行则通过控制台链接回答服务关卡，并继续同一次运行。",
  "documentation.runs.recovery":
    "中断后使用原运行 ID 和项目，先 recover，再 next。需要上游复核时，request_upstream_review 显示当前报告可返回的位置。得到授权决定后，reopen_stage 调用固定版本的原生命令重新打开阶段。运行器记录回执，并按工作流规定的共享返回次数限制继续。",
  "documentation.runs.next":
    "回答关卡后，让操作员的 Agent 继续。恢复尚未完成时，请先与操作员一起检查证据，再决定后续处理。",
  "documentation.evaluations.purpose":
    "“评估”认证已组装的软件包，并保留绑定其确切哈希的报告。较早软件包的通过报告不能作为当前软件包的发布依据。",
  "documentation.evaluations.roles":
    "工程师和管理员启动评估。工作流读者查看其有权访问的报告；工作流负责人在审核发布时使用当前通过的证据。",
  "documentation.evaluations.start":
    "选择工作流版本并核对已组装的包哈希。映射构建在独立审查 Agent 交回通过报告时自动排队评估，请跟踪该任务。如需手动评估，可选择“开始评估”并确认预览。",
  "documentation.evaluations.report":
    "打开报告，查看工作流包、编写、运行时及 MCP 的检查结果，以及延后到评估阶段的问题。当前包哈希的通过报告可用于所有者审核。只有真实操作员或选定运行器才能提供的证据，在声明的运行步骤收集。",
  "documentation.evaluations.next":
    "当前哈希评估通过后，返回“工作流 → 审核与发布”，由工作流负责人明确确认批准和发布。",
  "documentation.activity.purpose":
    "从侧栏“管理”下打开“活动”。它以仅追加方式记录谁在何时，通过何种渠道，针对哪个目标，出于什么原因执行了操作，用于审核与调查；导航位置不会改变访问权限。",
  "documentation.activity.roles":
    "管理员和审计员可查看组织的完整活动日志。其他工作的访问仍由各自角色控制；阅读事件不会授予修改权限。",
  "documentation.activity.filter":
    "使用操作者、操作、目标与时间筛选，点击“应用筛选”缩小事件范围。存在目标链接时可打开，并对照当前记录与历史。",
  "documentation.activity.reason":
    "调查被阻止或已变更的操作时，阅读已记录的确认证据与管理员覆盖原因。日志保留原始操作者和事件，无法在此重写。",
  "documentation.activity.next":
    "跟进相关工作流、问题或运行，请责任人通过正常的审阅操作解决问题。",
  "documentation.admin.purpose":
    "“管理”包含成员、团队、邀请和集成，用于管理工作流团队背后的人员与权限，不能替代工作流本身的签署确认。",
  "documentation.admin.roles":
    "管理员管理组织权限与团队。团队负责人管理自己负责及权限范围内的嵌套团队。审计员只读，不更改记录；管理员和审计员可查看集成状态。",
  "documentation.admin.members":
    "检查成员及角色绑定。在“团队”中创建或打开团队、审阅成员，并在允许的范围内分配或移除角色。团队绑定适用于嵌套团队；工作流绑定仅适用于该工作流及其版本。",
  "documentation.admin.invitations":
    "通过“邀请”按可验证的邮箱身份邀请人员担任角色、查看待处理邀请或重新发送。审阅移除确认。管理员覆盖被拒绝的操作时，必须填写原因；活动日志会记录该原因。",
  "documentation.admin.integrations":
    "通过“集成”检查服务已配置的连接与状态。属于部署层的配置由部署管理员在仪表盘外管理。演示模式不提供管理操作。",
  "documentation.admin.next":
    "返回工作流团队检查角色分配，或请新成员使用受邀且已验证的邮箱登录并打开“我的工作”。",
  "documentation.settings.purpose":
    "“个人设置”控制您的外观、语言、通知偏好、个人访问令牌与投递渠道。外观和语言仅影响您，不会改变他人设置或改写记录内容。",
  "documentation.settings.roles":
    "每位已登录人员管理自己的偏好与令牌。令牌受本人角色与所选 MCP 配置限制。工作流通知渠道还需仪表盘所示的管理权限。",
  "documentation.settings.preferences":
    "选择浅色、深色或跟随系统，调整字号或折叠导航。在此或顶部“语言”中选择 English 或中文，影响菜单与内置帮助；起草记录使用工作流版本的语言，已保存文字保持原有语言。检查已保存或失败状态；保存失败时，更改仅在本地生效，直到保存成功。演示模式仅可在本次访问中调整外观与语言。",
  "documentation.settings.tokens":
    "在“个人访问令牌”中选择 Agent 所需权限，审阅创建操作，并复制仅展示一次的秘密值。妥善保管并撤销不用的令牌。按 MCP 配置说明连接 Agent 主机；令牌可在其权限内起草，但不能替您批准或回答关卡。",
  "documentation.settings.chatModes":
    "个人聊天和群聊可以同时使用。可复用的个人投递：在企业微信创建长连接机器人，在“我的企业微信机器人”中登记 Bot ID 和 Secret，验证个人聊天，再添加路由。工作流或团队的渠道编辑器还保留“长连接·个人聊天”选项，用于单个渠道；它不会指向群聊。共享企业微信群聊：在目标群中创建群机器人，复制其 webhook URL，由工作流负责人在工作流的“通知与提醒”中选择“群机器人 Webhook”并连接；团队负责人或管理员也可在“通知地址”中设置团队默认机器人。这是 Badger 中两个独立的连接。个人路由中的“团队”范围只筛选 Badger 工作，目的地仍是您的个人聊天。",
  "documentation.settings.notifications":
    "在“通知”中选择哪些事件可以通过个人机器人路由发送消息，或在共享群聊中 @ 您。关闭某事件会同时停止这两种提醒；Badger 收件箱仍会收到事项。在“我的企业微信机器人”中登记并验证个人机器人，再添加路由，选择事件、范围和目的地。下方“Badger 事件事项”解释了每类事件的含义。通过投递历史调查失败原因。",
  "documentation.settings.channels":
    "“通知地址”提供企业微信 userid 或手机号，用于共享 webhook 群聊中的 @ 提及。Badger 优先使用 userid，其次使用手机号，均未填写则仅显示姓名。团队负责人和管理员还可在此选项卡管理团队默认机器人；工作流自己的渠道优先于继承的默认渠道。“我的企业微信机器人”使用每个机器人单独保存并验证的 userid，因此个人投递无需填写“通知地址”，填写地址也不会登记或验证机器人。个人路由和共享渠道各自独立，两者均配置时，同一事件可能在两处收到。“仅 Badger 收件箱”只停止该个人路由的消息，不会断开共享渠道。",
  "documentation.settings.next":
    "返回“我的工作”或工作流，确认 Agent 使用了预期的配置，重要请求能够送达您选择的通知渠道。",
  "documentation.settings.robots.purpose":
    "“我的企业微信机器人”是个人通知目的地。Badger 会加密保存 Bot ID 和 Secret，由 worker 维护长连接，机器人不会获得 Badger 权限。可选的 wecom-cli 是独立的个人助手客户端；只有希望在自己的电脑上使用企业微信时才需要安装。",
  "documentation.settings.robots.step.wecom":
    "1. 在企业微信创建长连接方式机器人，并复制 Bot ID 和 Secret。如需可选的笔记本客户端，请在本指南菜单打开“企业微信 CLI 安装”，查看逐步操作及官方帮助链接。CLI 授权与填入 Badger 的凭据分别配置。",
  "documentation.settings.robots.step.userid":
    "2. 在打开 Badger 前获取企业微信 userid。在企业微信中询问“智能助理大圆”：“我的 userid 是什么？”，复制它返回的确切 userid。请使用 userid，不要使用显示名称、手机号、Bot ID 或 Secret。",
  "documentation.settings.robots.step.register":
    "3. 打开“个人设置 → 我的企业微信机器人”，点击“添加个人机器人”，填写标签、Bot ID、Secret 和上一步获取的 userid。保存后，Badger 会隐藏凭据。",
  "documentation.settings.robots.step.verify":
    "4. 在机器人卡片中点击“验证个人聊天”。在企业微信中打开与机器人的单聊，并发送完整的一次性 `link ...` 命令。等待卡片显示“个人聊天已验证”和“已连接”。",
  "documentation.settings.robots.step.route":
    "5. 在“通知路由”中点击“添加路由”。选择一个或多个 Badger 事件、范围（我的全部工作、团队或工作流）以及这个机器人作为目的地。Badger 会为每个所选事件创建一条路由。范围只筛选 Badger 工作；选择“团队”不会向企业微信群聊发送消息。选择“仅 Badger 收件箱”可停止匹配的个人消息；单独配置的共享渠道不受影响。",
  "documentation.settings.robots.step.test":
    "6. 在已验证的机器人上点击“发送测试”，确认个人企业微信聊天收到消息，然后触发匹配的 Badger 事件。需要检查排队、已发送、重试或失败消息时，查看投递日志。",
  "documentation.settings.robots.next":
    "先为“我的全部工作”配置一个低风险事件，例如“等待审批”。确认测试消息和第一条真实通知都能收到，再增加其他路由。工作流范围优先于团队范围，团队范围优先于我的全部工作。",
};
