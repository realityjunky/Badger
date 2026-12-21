import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import { canonicalHash, provenanceIndex } from "@realityjunky/badger";
import { Provenance } from "../src/components/Provenance.js";
vi.mock("../src/i18n/I18nContext.js", () => ({
  useI18n: () => ({ locale: "en" }),
}));
it("explains the selected observation and its recorded dependencies", () => {
  const digest = canonicalHash("protected");
  const index = provenanceIndex([
    {
      id: digest,
      subject: digest,
      producer: digest,
      payload: { kind: "snapshot", complete: true },
      inputs: [digest],
      outputs: [digest],
      parents: [],
      checks: [{ predicate: "version", expected: digest, observed: null }],
      reasons: [],
      execution: null,
      policyRevision: null,
      createdAt: null,
    },
  ]);
  const markup = renderToStaticMarkup(createElement(Provenance, { index }));
  expect(markup).toContain("A different version is current");
  expect(markup).toContain("Downstream evidence");
  expect(markup).toContain(digest);
  expect(markup).not.toContain("protected");
});
