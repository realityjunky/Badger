import { useState } from "react";
import type { ProvenanceIndex, EvidenceReason } from "@realityjunky/badger";
import { useI18n } from "../i18n/I18nContext.js";

const reasons: Record<EvidenceReason, [string, string]> = {
  "input-changed": ["A bound input changed", "绑定的输入已变更"],
  "producer-changed": ["The producer changed", "生产者已变更"],
  "version-changed": ["A different version is current", "当前版本已变更"],
  "execution-changed": ["Execution identities differ", "执行标识不一致"],
  "attempt-superseded": [
    "A later Attempt replaced this one",
    "此尝试已被后续尝试取代",
  ],
  "policy-changed": ["The policy changed", "策略已变更"],
  "stale-parent": [
    "An earlier record is stale or incomplete",
    "上游证据已过期或不完整",
  ],
  incomplete: ["Only partial evidence is available", "仅有部分证据"],
  conflict: ["Records disagree", "记录存在冲突"],
  invalidated: [
    "The owning authority invalidated this record",
    "原始记录已失效",
  ],
  "missing-parent": ["A dependency is unavailable", "依赖记录不可用"],
  cycle: ["Dependencies form a cycle", "检测到循环依赖"],
  limit: ["The traversal limit was reached", "已达到追溯上限"],
};
export function Provenance({ index }: { index?: ProvenanceIndex }) {
  const { locale } = useI18n();
  const [selection, select] = useState("");
  const zh = locale.startsWith("zh");
  if (!index) return null;
  const selected =
    index.records.find((record) => record.id === selection) ?? index.records[0];
  const caption = (id: string) => {
    const entry = index.records.find((record) => record.id === id);
    if (!entry) return id.slice(0, 12);
    const status = zh
      ? { current: "当前", stale: "过期", unknown: "未知" }[entry.freshness]
      : entry.freshness;
    return entry.kind + " · " + id.slice(0, 12) + " · " + status;
  };
  const links = (ids: string[]) =>
    ids.length
      ? ids.map((id) => (
          <div key={id}>
            <button
              type="button"
              className="link-button"
              onClick={() => select(id)}
            >
              {caption(id)}
            </button>
          </div>
        ))
      : "—";
  const digests = (values: string[]) =>
    values.length
      ? values.map((value, position) => (
          <div key={position}>
            <code style={{ overflowWrap: "anywhere" }}>{value}</code>
          </div>
        ))
      : "—";
  const title = zh ? "证据来源与依赖" : "Evidence lineage";
  return (
    <details className="run-card">
      <summary>
        {title} ({index.records.length})
      </summary>
      <p>
        {zh
          ? "仅显示已记录的依赖。当前状态不代表批准或本地重新验证。"
          : "Based on recorded dependencies. Current status does not imply approval or a fresh local check."}
      </p>
      {index.truncated && (
        <p role="status">
          {zh ? "仅显示部分记录。" : "Only part of the history is available."}
        </p>
      )}
      {selected && (
        <>
          <select
            aria-label={title}
            value={selected.id}
            onChange={(event) => select(event.target.value)}
          >
            {index.records.map((record) => (
              <option key={record.id} value={record.id}>
                {caption(record.id)}
              </option>
            ))}
          </select>
          {selected.reasons.map((reason) => (
            <p key={reason}>{reasons[reason][zh ? 1 : 0]}</p>
          ))}
          <dl>
            <dt>{zh ? "生产者" : "Producer"}</dt>
            <dd>{digests([selected.producer])}</dd>
            <dt>{zh ? "对象" : "Subject"}</dt>
            <dd>{digests([selected.subject])}</dd>
            <dt>{zh ? "输入" : "Inputs"}</dt>
            <dd>{digests(selected.inputs)}</dd>
            <dt>{zh ? "输出" : "Outputs"}</dt>
            <dd>{digests(selected.outputs)}</dd>
            <dt>{zh ? "依赖于" : "Depends on"}</dt>
            <dd>{links(selected.parents)}</dd>
            <dt>{zh ? "下游证据" : "Downstream evidence"}</dt>
            <dd>{links(selected.affected)}</dd>
          </dl>
        </>
      )}
    </details>
  );
}
