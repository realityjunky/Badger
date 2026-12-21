import { promises as fs } from "node:fs";
import { createWorkflowRuntime } from "../../dist/src/workflow-runtime/public.js";
import { setWorkflowTransitionFaultForTests } from "../../dist/src/workflow-runtime/transition-journal.js";

const [projectRoot, protocolPath, sourceId, previewHash, phase] =
  process.argv.slice(2);
const protocol = JSON.parse(await fs.readFile(protocolPath, "utf8"));
const runId = "crash-target";
const location = { kind: "standalone", projectRoot, runId };
const host = {
  async attest(run) {
    return {
      registrationId: run,
      publicationId: "pub",
      workflowId: "workflow",
      publishedHash: "a".repeat(64),
      testRun: true,
    };
  },
};
const runtime = createWorkflowRuntime(host);
let current = await runtime.start({
  protocol,
  location,
  handoff: { sources: [sourceId], previewHash, requestId: "crash-admission" },
});
const context = () => ({
  runId,
  actionId: current.pendingAction.id,
  revision: current.revision,
  nodeId: current.currentNode,
  attemptId: current.attemptId,
  cycleId: current.cycleId,
  execution: current.execution,
});
current = await runtime.submit(location, {
  ...context(),
  status: "succeeded",
  summary: "dispatch before process interruption",
});
if (current.currentNode !== "admit")
  throw new Error("admission did not become pending");
setWorkflowTransitionFaultForTests((boundary) => {
  if (boundary.phase === phase) process.kill(process.pid, "SIGKILL");
});
await runtime.submit(location, {
  ...context(),
  status: "succeeded",
  summary: "admission interrupted by process termination",
});
