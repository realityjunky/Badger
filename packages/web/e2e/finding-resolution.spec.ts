import { expect, test } from "@playwright/test";
import path from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { startTestService } from "../../server/src/testing/index.js";
import { initializedFixture } from "../../server/test/fixtures/packages.js";
import { admin, engineer } from "../../server/test/fixtures/planning.js";

test("the Engineer dispatches and adopts a package patch from Findings", async ({
  page,
}) => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string")
    throw new Error("Missing loopback port");
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  const service = await startTestService({
    environment: {
      BADGER_PORT: String(address.port),
      BADGER_WEB_DIR: path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../dist",
      ),
      BADGER_BOOTSTRAP_ADMINISTRATORS: admin.email,
      BADGER_ALLOWED_ORIGINS:
        "http://localhost,http://127.0.0.1:" + address.port,
    },
  });
  try {
    const { call, base, approve } = await initializedFixture(service);
    const before = await call(base + "/package");
    const { confirmation } = await approve("generation");
    await call(
      base + "/package/generate",
      "POST",
      {
        confirmed: true,
        confirmationHash: confirmation.confirmationHash,
        stateHash: before.currentStateHash,
        requestId: "generate-finding-browser",
      },
      engineer,
      202,
    );
    expect((await service.worker().runOnce())?.status).toBe("succeeded");
    const { jobs } = await call(
      base + "/package/authoring-jobs",
      "POST",
      { confirmed: true },
      engineer,
      201,
    );
    const lane = jobs.find(
      (job: { laneId: string }) => job.laneId === "script",
    );
    const { secret } = await call(
      "/me/tokens",
      "POST",
      {
        workflowRoles: [
          { workflowId: base.split("/")[2], roles: ["Engineer"] },
        ],
        name: "Package fixture",
        scopes: ["engineer"],
      },
      engineer,
      201,
    );
    const jobPath = base + "/drafting-jobs/";
    const claimed = await call(
      jobPath + lane.id + "/claim",
      "POST",
      { revision: lane.revision },
      engineer,
      200,
      secret,
    );
    const disposition = {
      subject: "Workbook checker",
      route: "implementation",
      target: "implementation/workbook.mjs",
      authority: "Approved workbook requirement",
      acceptance: "Accept the reviewed workbook",
    };
    await call(
      jobPath + lane.id + "/submit",
      "POST",
      {
        leaseId: claimed.job.lease.id,
        contextHash: claimed.job.contextHash,
        result: {
          laneOutput: {
            schemaVersion: 2,
            lane: "script",
            status: "BLOCKED",
            summary: "The workbook checker is missing",
            semanticDossierHash:
              claimed.contextBundle.authoring.plan.semanticDossierHash,
            findings: [
              {
                severity: "important",
                problem: "Missing workbook checker",
                fix: "Add the checker",
                disposition,
              },
              {
                severity: "important",
                problem: "Saved workbook bytes need a check",
                disposition: {
                  ...disposition,
                  subject: "Verify saved workbook bytes",
                },
              },
            ],
          },
        },
      },
      engineer,
      200,
      secret,
    );
    await page.setExtraHTTPHeaders({
      "x-badger-test-person": JSON.stringify(engineer),
    });
    await page.goto(service.baseUrl + base + "#package");
    await page.getByTestId("language-switch").click();
    await page.getByRole("menuitem", { name: "English", exact: true }).click();
    await page.getByRole("tab", { name: "Findings", exact: true }).click();
    const panel = page.getByRole("region", { name: "Findings" });
    const card = panel.getByRole("article", { name: disposition.subject });
    await expect(
      card.getByText("Implementation", { exact: true }),
    ).toBeVisible();
    await card.getByText("Source reports (1)").click();
    await expect(card.getByText(/Script · Item 1 · Report/)).toBeVisible();
    const groupButton = panel.getByRole("button", {
      name: /Ask agent to group findings/,
    });
    await groupButton.click();
    const agentJobs = panel.getByRole("region", { name: "Agent jobs" });
    await expect(
      agentJobs.getByText("Waiting for an agent", { exact: true }),
    ).toBeVisible();
    await agentJobs.getByRole("button", { name: "Cancel queued job" }).click();
    await page
      .getByRole("dialog", { name: "Cancel queued job" })
      .getByRole("button", { name: "Cancel queued job" })
      .click();
    await expect(agentJobs).toHaveCount(0);
    await groupButton.click();
    const getFindings = () => call(base + "/package/findings");
    const grouping = (await getFindings()).work.find(
      (job: any) =>
        job.kind === "draft-dispositions" && job.status === "queued",
    );
    await groupButton.click();
    await expect(
      agentJobs.getByRole("button", { name: "Cancel queued job" }),
    ).toHaveCount(1);
    await card.getByRole("checkbox").check();
    await groupButton.click();
    await expect(
      agentJobs.getByRole("button", { name: "Cancel queued job" }),
    ).toHaveCount(1);
    const reviewedSubject = "Check the saved workbook";
    const claim = await call(
      jobPath + grouping.id + "/claim",
      "POST",
      { revision: grouping.revision },
      engineer,
      200,
      secret,
    );
    await call(
      jobPath + grouping.id + "/submit",
      "POST",
      {
        leaseId: claim.job.lease.id,
        contextHash: claim.job.contextHash,
        result: {
          dispositions: [
            {
              observationIds: claim.contextBundle.findingWork.observations.map(
                (item: any) => item.id,
              ),
              disposition: { ...disposition, subject: reviewedSubject },
            },
          ],
        },
      },
      engineer,
      200,
      secret,
    );
    await panel.getByRole("button", { name: "Refresh", exact: true }).click();
    await agentJobs
      .getByRole("button", { name: "Review result", exact: true })
      .click();
    const proposal = page.getByRole("dialog", { name: "Review result" });
    await expect(
      proposal.getByText(disposition.acceptance, { exact: true }),
    ).toBeVisible();
    await proposal.getByRole("button", { name: "Accept result" }).click();
    await proposal
      .getByRole("button", { name: "Confirm", exact: true })
      .click();
    await expect(proposal).toBeHidden();
    const merged = panel.getByRole("article", { name: reviewedSubject });
    await expect(merged.getByText("Reviewed", { exact: true })).toBeVisible();
    await expect(merged.getByText("Source reports (2)")).toBeVisible();
    const grouped = await getFindings();
    const acceptedGroups = grouped.work.find(
      (job: any) => job.id === grouping.id,
    );
    expect(acceptedGroups.finding_ids).toContain(
      grouped.findings.find((item: any) => item.problem === reviewedSubject).id,
    );
    await panel.getByRole("button", { name: /Dispatch ready work/ }).click();
    await expect(
      agentJobs.getByText("Make a package change", { exact: true }),
    ).toBeVisible();
    const assignment = (await getFindings()).work.find(
      (job: any) => job.kind === "implement-finding",
    );
    expect((await call(jobPath + assignment.id + "/prompt")).prompt).toContain(
      "claim_job",
    );
    const implementation = await call(
      jobPath + assignment.id + "/claim",
      "POST",
      { revision: assignment.revision },
      engineer,
      200,
      secret,
    );
    const reference = jobs.find(
      (entry: { laneId: string }) => entry.laneId === "reference",
    );
    const referencePath = jobPath + reference.id;
    const referenceClaim = await call(
      referencePath + "/claim",
      "POST",
      { revision: reference.revision },
      engineer,
      200,
      secret,
    );
    const lease = {
      leaseId: referenceClaim.job.lease.id,
      contextHash: referenceClaim.job.contextHash,
    };
    const question = "Who should record the final workbook?";
    const reviewQuestion = "Who should review the recorded workbook?";
    const { assessment } = await call(
      referencePath + "/submit",
      "POST",
      {
        ...lease,
        keepClaim: true,
        result: {
          laneOutput: {
            schemaVersion: 2,
            lane: "reference",
            status: "BLOCKED",
            summary: question,
            semanticDossierHash:
              referenceClaim.contextBundle.authoring.plan.semanticDossierHash,
            findings: [question, reviewQuestion].map((problem) => ({
              severity: "important",
              problem,
              disposition: {
                route: "question",
                subject: "Workbook owner",
                target: "/topics/guardrails",
                authority: "The workflow owner determines this.",
                acceptance: problem,
              },
            })),
          },
        },
      },
      engineer,
      200,
      secret,
    );
    for (const item of assessment.findings) {
      const current = await call(
        referencePath + "/assessment",
        "GET",
        undefined,
        engineer,
        200,
        secret,
      );
      await call(
        referencePath + "/respond",
        "POST",
        {
          ...lease,
          assessmentHash: current.assessment.assessmentHash,
          requestId: "manual-workbook-" + item.ordinal,
          action: "defer",
          findingId: item.findingId,
          observationId: item.observationId,
        },
        engineer,
        200,
        secret,
      );
    }
    await call(
      jobPath + assignment.id + "/submit",
      "POST",
      {
        leaseId: implementation.job.lease.id,
        contextHash: implementation.job.contextHash,
        result: {
          implementation: {
            summary: "Added the package checker",
            tests: "A checked workbook passed",
            changes: [
              {
                path: disposition.target,
                previousHash: null,
                content: "export const check = () => true;\n",
              },
            ],
          },
        },
      },
      engineer,
      200,
      secret,
    );
    await panel.getByRole("button", { name: "Refresh", exact: true }).click();
    await agentJobs
      .getByRole("button", { name: "Review result", exact: true })
      .click();
    const review = page.getByRole("dialog", { name: "Review result" });
    await expect(
      review.getByText("Added the package checker", { exact: true }),
    ).toBeVisible();
    await review
      .getByRole("button", { name: "Accept result", exact: true })
      .click();
    await review.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(review).toBeHidden();
    expect(
      (await call(base + "/package/findings")).findings.some(
        (finding: { status: string }) => finding.status === "awaiting-evidence",
      ),
    ).toBe(true);
    await panel.getByRole("button", { name: "Refresh", exact: true }).click();
    const owner = panel.getByRole("article", { name: "Workbook owner" });
    await owner
      .getByRole("group", { name: reviewQuestion })
      .getByRole("button", { name: "Draft question" })
      .click();
    const draft = page.getByRole("dialog", { name: "Draft question" });
    await expect(draft).toContainText(reviewQuestion);
    await draft
      .getByRole("button", { name: "Save draft and open Questionnaire" })
      .click();
    await expect(page).toHaveURL(/questionnaire\/questions\//);
    const reviewUrl = page.url();
    const [, , workflowId, , versionId] = base.split("/");
    await page.goto(
      service.baseUrl +
        "/questionnaire?workflow=" +
        workflowId +
        "&version=" +
        versionId,
    );
    const manual = page.getByRole("region", {
      name: "Questions deferred from chat",
    });
    await expect(manual.getByText(question, { exact: false })).toBeVisible();
    await expect(manual.getByRole("link")).toHaveAttribute(
      "href",
      new URL(reviewUrl).pathname,
    );
    await manual.getByRole("button", { name: "Draft this question" }).click();
    await page
      .getByRole("dialog", { name: "Draft this question" })
      .getByRole("button", { name: "Draft this question" })
      .click();
    await expect(page).toHaveURL(/questionnaire\/questions\//);
    expect(page.url()).not.toBe(reviewUrl);
    await expect(
      page.getByRole("button", { name: "Revise question" }),
    ).toBeVisible();
  } finally {
    await page.close();
    await service.close();
  }
});
