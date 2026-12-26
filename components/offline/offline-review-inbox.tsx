"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type OfflineOperation = {
  operationId: string;
  deviceId: string;
  kind: string;
  payload: unknown;
  status: string;
  conflictReason: string | null;
  receivedAt: string;
};

export function OfflineReviewInbox({ base, checkoutUrl }: { base: string; checkoutUrl: string }) {
  const [operations, setOperations] = useState<OfflineOperation[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(base + "/offline-operations", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load offline operations.");
      setOperations(data.operations ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load offline operations.");
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  async function review(operationId: string, action: "FLAG_CONFLICT" | "REJECT") {
    const reason = (reasons[operationId] ?? "").trim();
    if (reason.length < 3) {
      setError("Add a reason of at least 3 characters before recording a review decision.");
      return;
    }
    setSaving(operationId);
    setError("");
    setMessage("");
    try {
      const response = await fetch(base + "/offline-operations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operationId, action, reason }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update the operation.");
      setMessage(action === "REJECT" ? "Offline operation rejected and audited." : "Offline operation flagged for manual conflict review.");
      setReasons(current => ({ ...current, [operationId]: "" }));
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update the operation.");
    } finally {
      setSaving("");
    }
  }

  return (
    <section style={{ border: "1px solid #ddd", borderRadius: 12, padding: 18, marginTop: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <h2>Offline operation review</h2>
        <button type="button" disabled={loading || Boolean(saving)} onClick={() => void refresh()}>Refresh inbox</button>
      </div>
      <p>Cloud-accepted records are staged, not completed sales or accounting entries. Review or reject them here; a sale is posted only through the online checkout reconciliation flow.</p>
      {error && <p role="alert" style={{ color: "#b42318" }}>{error}</p>}
      {message && <p role="status">{message}</p>}
      {loading ? <p>Loading review inbox…</p> : operations.length === 0 ? <p>No pending offline operations.</p> : (
        <div style={{ display: "grid", gap: 14 }}>
          {operations.map(operation => (
            <article key={operation.operationId} style={{ border: "1px solid #e4e7ec", borderRadius: 8, padding: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <strong>{operation.kind} · {operation.status}</strong>
                <span>{new Date(operation.receivedAt).toLocaleString()}</span>
              </div>
              <p style={{ fontSize: 12, overflowWrap: "anywhere" }}>Operation: {operation.operationId} · Device: {operation.deviceId}</p>
              {operation.conflictReason && <p role="note">Existing review note: {operation.conflictReason}</p>}
              {operation.kind === "SALE_DRAFT" && <p><Link href={`${checkoutUrl}?offlineOperationId=${encodeURIComponent(operation.operationId)}`}>Load cash draft into online checkout for validation</Link></p>}
              <details>
                <summary>View submitted operation data</summary>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 260, overflow: "auto" }}>{JSON.stringify(operation.payload, null, 2)}</pre>
              </details>
              <label style={{ display: "grid", gap: 6, marginTop: 10 }}>
                Review reason
                <textarea rows={2} maxLength={500} value={reasons[operation.operationId] ?? ""} onChange={event => setReasons(current => ({ ...current, [operation.operationId]: event.target.value }))} />
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                <button type="button" disabled={Boolean(saving)} onClick={() => void review(operation.operationId, "FLAG_CONFLICT")}>Flag for conflict review</button>
                <button type="button" disabled={Boolean(saving)} onClick={() => void review(operation.operationId, "REJECT")}>Reject operation</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
