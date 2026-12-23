import Link from "next/link";
import { OrganizationApplicationForm } from "@/components/organizations/organization-application-form";

export default function GetStartedPage() {
  return (
    <main className="application-shell">
      <header className="application-topbar"><Link href="/" className="application-brand"><span>b.</span> barkalmo <small>CLOUD POS</small></Link><Link href="/sign-in">Already have a workspace? Sign in</Link></header>
      <section className="application-intro">
        <span className="application-kicker">BARKALMO CLOUD POS · BUSINESS ONBOARDING</span>
        <h1>Bring your business<br />onto one connected platform.</h1>
        <p>Apply for your organisation&apos;s own secure Barkalmo workspace. Our team reviews each request before creating the business account.</p>
        <div className="application-benefits"><span>✓ Your own organisation workspace</span><span>✓ Branch and employee access controls</span><span>✓ Shared product and stock foundation</span></div>
      </section>
      <OrganizationApplicationForm />
      <footer className="application-footer">Barkalmo Cloud POS · Organisation applications are reviewed before activation.</footer>
    </main>
  );
}
