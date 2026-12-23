import Link from "next/link";
import { notFound } from "next/navigation";
import { getWorkspaceModule, WORKSPACE_MODULES } from "@/lib/workspace-modules";

export function generateStaticParams() {
  return WORKSPACE_MODULES.map(({ slug }) => ({ module: slug }));
}

export default async function WorkspaceModulePage({
  params,
}: {
  params: Promise<{ module: string }>;
}) {
  const { module } = await params;
  const item = getWorkspaceModule(module);
  if (!item) notFound();

  return (
    <main className="module-page">
      <div className="module-page-top">
        <Link href="/" className="back-link">← Back to overview</Link>
        <span className="module-page-kicker">BARKALMO CLOUD POS / {item.group.toUpperCase()}</span>
      </div>
      <section className="module-hero">
        <span className="module-page-icon">{item.name.slice(0, 1)}</span>
        <span className="eyebrow">WORKSPACE MODULE</span>
        <h1>{item.name}</h1>
        <p>{item.summary}</p>
        <span className={item.implementation === "UI foundation" ? "module-status status-foundation" : "module-status"}>
          {item.implementation === "UI foundation" ? "Design foundation available" : "Implementation pending"}
        </span>
      </section>
      <section className="module-capabilities">
        <div>
          <span className="eyebrow">MODULE SCOPE</span>
          <h2>What this workspace covers</h2>
          <p>These are the agreed capabilities for this area. Only functions explicitly marked as implemented should be treated as operational.</p>
        </div>
        <div className="capability-list">
          {item.capabilities.map((capability, index) => (
            <div className="capability-row" key={capability}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <strong>{capability}</strong>
              <i>›</i>
            </div>
          ))}
        </div>
      </section>
      <footer className="module-page-footer">
        <span>Shared organization workspace</span>
        <Link href="/">Return to dashboard ↗</Link>
      </footer>
    </main>
  );
}
