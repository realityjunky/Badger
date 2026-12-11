import assert from "node:assert/strict";
import type { TestService, TestPerson } from "../../src/testing/index.js";
type HttpService = Pick<TestService, "config" | "request">;
export async function tokenRoles(service: HttpService, as?: TestPerson) {
  const root = service.config.basePath.replace(/\/$/u, "") + "/api/v1";
  const response = await service.request(root + "/me/tokens/workflow-roles", {
    as,
  });
  assert.equal(response.status, 200);
  const { workflows } = (await response.json()) as {
    workflows: { workflowId: string; roles: string[] }[];
  };
  return workflows.map(({ workflowId, roles }) => ({ workflowId, roles }));
}
export async function tokenTestWorkflow(
  service: HttpService,
  headers: Record<string, string>,
) {
  const root = service.config.basePath.replace(/\/$/u, "") + "/api/v1";
  const post = async (path: string, body: unknown) => {
    const r = await service.request(root + path, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 201);
    return r.json();
  };
  const { group } = await post("/groups", { name: "Token tests" });
  const { workflow } = await post("/workflows", {
    groupId: group.id,
    name: "token-tests",
    goal: "Verify token authentication.",
    intent: "new-skill",
    locale: "en",
  });
  return workflow.id as string;
}
