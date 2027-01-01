import { tokenRoles } from "./token-roles.js";
import type { TestService } from "../../src/testing/index.js";
import { initializedFixture } from "./packages.js";
import { engineer } from "./planning.js";
import { reportLaneOutput } from "./authoring.js";

/**
 * Runs one generation, its authoring waves, and assembly for a prepared
 * fixture. A second call with the same fixture regenerates the package.
 */
export async function generateAndAssemble(
  service: TestService,
  fixture: Awaited<ReturnType<typeof initializedFixture>>,
  options: { secret?: string; suffix: string },
) {
  const { call, base, approve } = fixture;
  const before = await call(`${base}/package`);
  const { confirmation } = await approve("generation");
  await call(
    `${base}/package/generate`,
    "POST",
    {
      confirmed: true,
      confirmationHash: confirmation.confirmationHash,
      stateHash: before.currentStateHash,
      requestId: `generate-${options.suffix}`,
    },
    engineer,
    202,
  );
  await service.worker().runOnce();
  let secret = options.secret;
  if (secret === undefined) {
    secret = (
      await call(
        "/me/tokens",
        "POST",
        {
          workflowRoles: await tokenRoles(service, engineer),
          name: `evaluation-authoring-${options.suffix}`,
          scopes: ["engineer"],
        },
        engineer,
        201,
      )
    ).secret;
  }
  for (let wave = 0; wave < 3; wave++) {
    const { jobs } = await call(
      `${base}/package/authoring-jobs`,
      "POST",
      { confirmed: true },
      engineer,
      201,
    );
    for (const job of jobs) {
      const route = `${base}/drafting-jobs/${job.id}`;
      const claimed = await call(
        `${route}/claim`,
        "POST",
        { revision: job.revision },
        engineer,
        200,
        secret,
      );
      const phaseGuidance = fixture.plan.workflow.phaseHandoffs
        ? fixture.plan.workflow.outputSchemas
            .map(
              (schema: { id: string }) =>
                "- Output Schema: `" +
                schema.id +
                "`. Required: data.\n- Bind `" +
                schema.id +
                ".data` to the exact accepted version, content hash and producer identity at files/" +
                schema.id +
                ".json",
            )
            .join("\n") + "\n"
        : "";
      const routeGuidance = fixture.plan.workflow.phaseHandoffs
        ? fixture.plan.workflow.routing.routes
            .map((route: { id: string }) => "Route: " + route.id)
            .join("\n") + "\n"
        : "";
      const decisionGuidance =
        phaseGuidance +
        routeGuidance +
        fixture.plan.workflow.customNodes
          .filter((node: any) => node.decision)
          .map(
            (node: any) =>
              `Decision: \`${node.decision.id}\` ${node.decision.question}\n${node.decision.choices.map((choice: any) => `Choice: \`${choice.id}\` ${choice.label}`).join("\n")}`,
          )
          .join("\n") +
        (fixture.plan.workflow.capabilities?.durability
          ? "\nWorkflowRuntime owns recovery, including repair policy and transactional finalization. Inspect its persisted pending action before resuming."
          : "");
      const laneOutput = reportLaneOutput(
        claimed.contextBundle,
        decisionGuidance,
      );
      const { job: submitted } = await call(
        `${route}/submit`,
        "POST",
        {
          leaseId: claimed.job.lease.id,
          contextHash: claimed.job.contextHash,
          result: { laneOutput },
        },
        engineer,
        200,
        secret,
      );
      const decision = { revision: submitted.revision, laneOutput };
      const { preview } = await call(
        `${route}/accept-preview`,
        "POST",
        decision,
      );
      await call(`${route}/accept`, "POST", {
        ...decision,
        confirmed: true,
        confirmationHash: preview.confirmationHash,
        requestId: `accept-${options.suffix}-${job.laneId}`,
      });
    }
  }
  const { preview } = await call(
    `${base}/package/assemble-preview`,
    "POST",
    {},
  );
  const assembled = await call(`${base}/package/assemble`, "POST", {
    confirmed: true,
    confirmationHash: preview.confirmationHash,
    requestId: `assemble-${options.suffix}`,
  });
  return { assembled, secret };
}

/** An assembled report package, reached entirely through confirmed HTTP actions. */
export async function assembledFixture(
  service: TestService,
  configurePlan?: Parameters<typeof initializedFixture>[1],
  nodeIds?: readonly string[],
) {
  const fixture = await initializedFixture(service, configurePlan, nodeIds);
  const { assembled, secret } = await generateAndAssemble(service, fixture, {
    suffix: "evaluation",
  });
  return { ...fixture, assembled, secret };
}
