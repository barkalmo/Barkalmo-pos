"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { saveOfflinePairingToken } from "@/lib/offline/indexeddb-store";
import { OfflineReviewInbox } from "@/components/offline/offline-review-inbox";

type Device = { id: string; name: string; deviceType: string; status: string };
type Configuration = { enabled: boolean; storageMode: "DEVICE" | "BRANCH_LAN" | "HYBRID"; branchServerUrl: string | null; updatedAt: string | null };

export function BranchOfflineSettings({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [scope, setScope] = useState<{ organizationId: string; branchId: string } | null>(null);
  const [configuration, setConfiguration] = useState<Configuration>({ enabled: false, storageMode: "DEVICE", branchServerUrl: null, updatedAt: null });
  const [devices, setDevices] = useState<Device[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [branchServerUrl, setBranchServerUrl] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [storageMode, setStorageMode] = useState<Configuration["storageMode"]>("DEVICE");
  const [pairingToken, setPairingToken] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch(base + "/offline-settings", { cache: "no-store" }).then(async response => ({ response, data: await response.json() })),
      fetch(base + "/devices", { cache: "no-store" }).then(async response => ({ response, data: await response.json() })),
    ]).then(([settings, deviceResult]) => {
      if (!active) return;
      if (!settings.response.ok) throw new Error(settings.data.error || "Unable to load offline settings.");
      if (!deviceResult.response.ok) throw new Error(deviceResult.data.error || "Unable to load registered devices.");
      setScope(settings.data.scope);
      const config = settings.data.configuration as Configuration;
      setConfiguration(config);
      setEnabled(config.enabled);
      setStorageMode(config.storageMode);
      setBranchServerUrl(config.branchServerUrl ?? "");
      const activeDevices = (deviceResult.data.devices ?? []).filter((device: Device) => device.status === "ACTIVE");
      setDevices(activeDevices);
      setSelectedDeviceId(activeDevices[0]?.id ?? "");
    }).catch(caught => setError(caught instanceof Error ? caught.message : "Unable to load offline settings."))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [base]);

  async function saveSettings() {
    setSaving(true); setError(""); setMessage(""); setPairingToken("");
    try {
      const response = await fetch(base + "/offline-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, storageMode, branchServerUrl: branchServerUrl.trim() || null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save offline settings.");
      setConfiguration(data.configuration);
      setMessage("Branch offline settings saved and audited.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save offline settings.");
    } finally { setSaving(false); }
  }

  async function rotatePairing() {
    if (!selectedDeviceId) return;
    setSaving(true); setError(""); setMessage(""); setPairingToken("");
    try {
      const response = await fetch(base + `/devices/${encodeURIComponent(selectedDeviceId)}/pairing`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to create device pairing.");
      setPairingToken(data.pairingToken);
      setMessage("A new one-time device token was created. Previous tokens for this device were revoked.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to create device pairing.");
    } finally { setSaving(false); }
  }

  async function saveTokenToThisTerminal() {
    if (!scope || !selectedDeviceId || !pairingToken) return;
    setSaving(true); setError("");
    try {
      await saveOfflinePairingToken({ ...scope, deviceId: selectedDeviceId }, pairingToken);
      localStorage.setItem(`barkalmo-offline-device:${scope.organizationId}:${scope.branchId}`, selectedDeviceId);
      setMessage("Pairing token saved encrypted in this browser for the selected POS terminal. This browser must be used as that terminal.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save the pairing token on this terminal.");
    } finally { setSaving(false); }
  }

  async function revokePairing() {
    if (!selectedDeviceId) return;
    setSaving(true); setError(""); setMessage(""); setPairingToken("");
    try {
      const response = await fetch(base + `/devices/${encodeURIComponent(selectedDeviceId)}/pairing`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to revoke device pairing.");
      setMessage(`Revoked ${data.revokedCount} pairing token(s). Update the branch server's device token configuration and restart it to apply the revocation locally.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to revoke device pairing.");
    } finally { setSaving(false); }
  }

  if (loading) return <main><p>Loading branch offline settings…</p></main>;

  return (
    <main style={{ maxWidth: 880, margin: "0 auto", padding: 24 }}>
      <p><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/devices`}>← Branch devices</Link></p>
      <h1>Branch offline POS</h1>
      <p>Choose how this branch stores offline work. The device queue remains isolated by organisation, branch and POS terminal.</p>
      {error && <p role="alert" style={{ color: "#b42318" }}>{error}</p>}
      {message && <p role="status">{message}</p>}
      <section style={{ border: "1px solid #ddd", borderRadius: 12, padding: 18, marginTop: 18 }}>
        <h2>Offline storage mode</h2>
        <label style={{ display: "block", margin: "12px 0" }}>
          <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> Enable offline POS for this branch
        </label>
        <label style={{ display: "grid", gap: 6, margin: "12px 0" }}>
          Storage mode
          <select value={storageMode} onChange={event => setStorageMode(event.target.value as Configuration["storageMode"])}>
            <option value="DEVICE">DEVICE — each POS keeps its own offline queue</option>
            <option value="BRANCH_LAN">BRANCH_LAN — share through the branch server</option>
            <option value="HYBRID">HYBRID — device queue plus branch server and cloud fallback</option>
          </select>
        </label>
        {storageMode !== "DEVICE" && <label style={{ display: "grid", gap: 6, margin: "12px 0" }}>
          Secure branch server URL
          <input value={branchServerUrl} onChange={event => setBranchServerUrl(event.target.value)} placeholder="https://192.168.1.20:8787" />
        </label>}
        <p style={{ color: "#667085", fontSize: 13 }}>LAN mode requires a trusted HTTPS certificate on each POS device. The branch server runs on customer-owned hardware; this setting does not provision or deploy a server.</p>
        <button type="button" disabled={saving} onClick={() => void saveSettings()}>{saving ? "Saving…" : "Save branch settings"}</button>
        {configuration.updatedAt && <p style={{ color: "#667085", fontSize: 12 }}>Last updated: {new Date(configuration.updatedAt).toLocaleString()}</p>}
      </section>
      <section style={{ border: "1px solid #ddd", borderRadius: 12, padding: 18, marginTop: 18 }}>
        <h2>Branch server installer files</h2>
        <p>Download the branch server package directly from this Barkalmo platform page. These files are for an administrator-managed Docker host on your branch LAN; they are not signed desktop installers.</p>
        <ul style={{ display: "grid", gap: 9, paddingLeft: 20 }}>
          <li><a href="/offline-installer/branch-server/INSTALL.md" download>Installation guide (INSTALL.md)</a></li>
          <li><a href="/offline-installer/branch-server/docker-compose.yml" download>Docker Compose service (docker-compose.yml)</a></li>
          <li><a href="/offline-installer/branch-server/Dockerfile" download>Container build file (Dockerfile)</a></li>
          <li><a href="/offline-installer/branch-server/server.mjs" download>Branch server runtime (server.mjs)</a></li>
          <li><a href="/offline-installer/branch-server/.env.example" download>Environment template (.env.example)</a></li>
        </ul>
        <p style={{ color: "#667085", fontSize: 13 }}>Save all five files in the same package folder, then follow the guide. Replace every placeholder locally. Never upload pairing tokens, encryption keys, TLS private keys or the completed .env file to Barkalmo support or source control.</p>
      </section>
      <section style={{ border: "1px solid #ddd", borderRadius: 12, padding: 18, marginTop: 18 }}>
        <h2>Pair a POS terminal</h2>
        <p>Each terminal must already be registered under this branch. A token is shown once; transfer it securely to that terminal&apos;s installer and branch-server configuration.</p>
        <label style={{ display: "grid", gap: 6, margin: "12px 0" }}>
          Registered terminal
          <select value={selectedDeviceId} onChange={event => { setSelectedDeviceId(event.target.value); setPairingToken(""); }}>
            {devices.map(device => <option key={device.id} value={device.id}>{device.name} ({device.deviceType})</option>)}
          </select>
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" disabled={saving || !selectedDeviceId} onClick={() => void rotatePairing()}>Issue / rotate pairing token</button>
          <button type="button" disabled={saving || !selectedDeviceId} onClick={() => void revokePairing()}>Revoke pairing</button>
        </div>
        {pairingToken && <div style={{ marginTop: 14 }}>
          <strong>One-time pairing token</strong>
          <textarea readOnly rows={3} value={pairingToken} style={{ display: "block", width: "100%", marginTop: 6 }} />
          <button type="button" onClick={() => void navigator.clipboard.writeText(pairingToken)}>Copy token</button>
          <button type="button" disabled={saving || !scope} onClick={() => void saveTokenToThisTerminal()}>Save securely on this POS terminal</button>
          <p style={{ color: "#b54708", fontSize: 13 }}>It will not be retrievable after leaving this page. Rotating again revokes this token.</p>
        </div>}
      </section>
      <OfflineReviewInbox base={base} checkoutUrl={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/checkout`} />
    </main>
  );
}
