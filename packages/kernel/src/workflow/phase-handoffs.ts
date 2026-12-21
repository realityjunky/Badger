import type { WorkflowProtocol } from "../types.js";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid Phase handoff: ${message}`);
}

export function validatePhaseHandoffs(protocol: WorkflowProtocol) {
  const contract = protocol.phaseHandoffs;
  const features = protocol.capabilities?.features ?? [];
  check(
    (protocol.schemaVersion === 2) === !!contract &&
      features.includes("verified-phase-handoffs") === !!contract,
    "schema and capability must agree",
  );
  if (!contract) return;
  const { dispatch, intake, fresh, phases, boundaries, terminals } = contract;
  check(
    contract.version === 1 &&
      features.includes("versioned-artifacts") &&
      features.includes("decision-nodes"),
    "requires versioned artifacts and Decisions",
  );
  const active = protocol.nodes.filter((node) => !node.disabled);
  const byId = new Map(active.map((node) => [node.id, node]));
  const node = (id: string) => {
    const value = byId.get(id);
    check(value, `missing active Node ${id}`);
    return value;
  };
  const success = protocol.edges.filter(
    (edge) => edge.condition === "success" && edge.maxReturns === undefined,
  );
  const outgoing = (id: string) => success.filter((edge) => edge.from === id);
  const identifiers = [
    fresh.id,
    intake.id,
    ...phases.map((item) => item.id),
    ...boundaries.map((item) => item.id),
  ];
  check(
    identifiers.every(
      (id) => typeof id === "string" && /^[a-z][a-z0-9-]{0,63}$/u.test(id),
    ) && new Set(identifiers).size === identifiers.length,
    "duplicate or invalid identifiers",
  );
  const members = phases.flatMap((phase) => phase.nodes);
  check(
    phases.length &&
      phases.every((phase) => phase.nodes.length) &&
      members.every((id) => byId.has(id)) &&
      new Set(members).size === members.length,
    "invalid or overlapping Phase membership",
  );
  check(
    active[0]?.id === dispatch &&
      !protocol.edges.some((edge) => edge.to === dispatch) &&
      !node(dispatch).decision &&
      !success.some((edge) => edge.to === dispatch) &&
      outgoing(dispatch).length === 2,
    "require one initial dispatch",
  );
  for (const entry of [fresh, intake]) {
    check(
      !node(entry.firstNode).approvalRequirements?.length &&
        outgoing(dispatch).some(
          (edge) =>
            edge.to === entry.firstNode &&
            typeof edge.when === "object" &&
            "field" in edge.when &&
            edge.when.field === "phase-entry" &&
            edge.when.equals === entry.id,
        ),
      `missing entry ${entry.id}`,
    );
  }
  check(
    Number.isSafeInteger(intake.maxSources) &&
      intake.maxSources >= 1 &&
      intake.maxSources <= 32 &&
      Number.isSafeInteger(intake.maxBytes) &&
      intake.maxBytes > 0 &&
      intake.maxBytes <= 32 * 1024 * 1024,
    "unbounded intake",
  );
  check(
    fresh.firstNode !== intake.firstNode &&
      intake.forbiddenReturns.every((id) => byId.has(id)),
    "invalid entry or return",
  );
  const outputs = (id: string) =>
    node(id).outputSchemas.flatMap((schemaId) =>
      protocol.outputSchemas
        .filter((schema) => schema.id === schemaId)
        .flatMap((schema) =>
          schema.artifacts
            .filter((item) => item.required && item.lifetime === "run")
            .map((item) => ({ id: `${schemaId}.${item.id}`, item })),
        ),
    );
  const file = (id: string, artifact: string) => {
    const item = outputs(id).find((output) => output.id === artifact)?.item;
    check(
      item &&
        item.kind === "file" &&
        item.paths.length === 1 &&
        /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.json$/u.test(item.paths[0]) &&
        !node(id).decision,
      `expected fixed required JSON artifact: ${artifact}`,
    );
  };
  file(intake.firstNode, intake.artifact);
  check(
    boundaries.some((item) => item.id === intake.boundary && !item.attachesTo),
    "missing base boundary",
  );
  for (const boundary of boundaries) {
    file(boundary.node, boundary.artifact);
    check(
      members.includes(boundary.node) &&
        (boundary.id === intake.boundary
          ? !boundary.attachesTo
          : boundary.attachesTo === intake.boundary),
      "unknown attachment or unassigned seal",
    );
    check(
      boundary.requiredDecisions.length &&
        boundary.requiredDecisions.every((rule) =>
          active.some(
            (candidate) =>
              candidate.decision?.id === rule.decisionId &&
              candidate.decision.choices.some(
                (choice) => choice.id === rule.choiceId,
              ),
          ),
        ),
      "unknown source review",
    );
  }
  check(
    terminals.length &&
      terminals.every(
        (end) =>
          outgoing(end.node).some((edge) => edge.to === null) &&
          (node(end.node).decision
            ? !!end.choiceId &&
              node(end.node).decision!.choices.some(
                (choice) => choice.id === end.choiceId && choice.to === null,
              )
            : !!end.evidence),
      ),
    "terminal must identify a successful outcome",
  );
  const requireScope = (review: string, producer: string) => {
    const slots = outputs(producer);
    check(
      slots.length &&
        slots.every((slot) =>
          node(review).decision?.scope?.artifacts?.some(
            (item) => item.required && item.id === slot.id,
          ),
        ),
      `Decision ${review} must cover ${producer}`,
    );
  };
  requireScope(intake.review, intake.firstNode);
  requireScope(intake.review, intake.reconcile);
  requireScope(intake.authorize, intake.prepare);
  const only = (from: string, to: string) =>
    check(
      outgoing(from).length === 1 && outgoing(from)[0].to === to,
      `expected ${from} → ${to}`,
    );
  only(intake.firstNode, intake.reconcile);
  only(intake.reconcile, intake.review);
  only(intake.prepare, intake.authorize);
  for (const [gate, choiceId, to] of [
    [intake.review, intake.accept, intake.prepare],
    [intake.authorize, intake.proceed, intake.destination],
  ]) {
    const decision = node(gate).decision;
    check(
      decision?.choices.some(
        (choice) => choice.id === choiceId && choice.to === to,
      ) &&
        decision.choices.every(
          (choice) => choice.id === choiceId || choice.to === null,
        ),
      `unsafe route from ${gate}`,
    );
  }
  const approval = node(intake.destination).approvalRequirements?.find(
    (rule) =>
      rule.decisionId === node(intake.authorize).decision?.id &&
      rule.choiceId === intake.proceed,
  );
  check(
    approval &&
      outputs(intake.prepare).every((slot) =>
        approval.artifacts.includes(slot.id),
      ),
    "missing downstream authorization",
  );
  for (const [target, from] of [
    [intake.firstNode, dispatch],
    [intake.reconcile, intake.firstNode],
    [intake.review, intake.reconcile],
    [intake.authorize, intake.prepare],
    [intake.destination, intake.authorize],
  ]) {
    check(
      success
        .filter((edge) => edge.to === target)
        .every((edge) => edge.from === from),
      `bypass into ${target}`,
    );
  }
  const visited = new Set<string>();
  const pending = [fresh.firstNode];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of outgoing(id)) if (edge.to) pending.push(edge.to);
  }
  check(
    visited.has(intake.prepare) &&
      boundaries.every((item) => visited.has(item.node)),
    "unreachable fresh boundary or generation gate",
  );
  const base = boundaries.find((item) => item.id === intake.boundary)!;
  const paths = new Set<string>();
  for (const boundary of boundaries) {
    const slot = outputs(boundary.node).find(
      (output) => output.id === boundary.artifact,
    )!.item;
    const key = (slot.root ?? "") + "|" + slot.paths[0];
    check(!paths.has(key), "duplicate seal location");
    paths.add(key);
  }
  const mustPass = (before: string, after: string) => {
    const seen = new Set<string>();
    const paths = [{ at: fresh.firstNode, trail: [fresh.firstNode] }];
    while (paths.length) {
      const { at, trail } = paths.pop()!;
      if (at === before || seen.has(at)) continue;
      check(at !== after, "missing " + before + " on " + trail.join(" → "));
      seen.add(at);
      for (const edge of protocol.edges)
        if (edge.from === at && edge.to && !seen.has(edge.to))
          paths.push({ at: edge.to, trail: [...trail, edge.to] });
    }
  };
  for (const terminal of terminals) {
    check(visited.has(terminal.node), "unreachable eligible terminal");
    mustPass(base.node, terminal.node);
  }
  for (const boundary of boundaries) {
    if (boundary.attachesTo) mustPass(base.node, boundary.node);
    for (const rule of boundary.requiredDecisions) {
      const gate = active.find(
        (candidate) => candidate.decision?.id === rule.decisionId,
      )!;
      mustPass(gate.id, boundary.node);
      check(
        gate.decision!.scope?.artifacts?.some((item) => item.required),
        "source Decision requires scoped artifacts",
      );
      const alternative = gate.decision!.choices.filter(
        (choice) => choice.id !== rule.choiceId && choice.to,
      );
      for (const choice of alternative) {
        const pending = [choice.to!],
          seen = new Set<string>();
        while (pending.length) {
          const at = pending.pop()!;
          if (seen.has(at) || at === gate.id) continue;
          check(
            at !== boundary.node,
            "wrong source Decision choice can reach " + boundary.node,
          );
          seen.add(at);
          for (const edge of outgoing(at)) if (edge.to) pending.push(edge.to);
        }
      }
    }
  }
  const protectedEntries = new Set([
    intake.firstNode,
    intake.reconcile,
    intake.review,
    intake.authorize,
    intake.destination,
  ]);
  for (const edge of protocol.edges)
    if (edge.to && protectedEntries.has(edge.to))
      check(success.includes(edge), "bypass into " + edge.to);
  check(
    new Set([
      intake.firstNode,
      intake.reconcile,
      intake.review,
      intake.prepare,
      intake.authorize,
      intake.destination,
    ]).size === 6,
    "intake roles must be distinct",
  );
}
