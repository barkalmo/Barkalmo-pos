import Link from "next/link";
import { SelfRegistrationForm } from "@/components/auth/self-registration-form";

export default function GetStartedPage() {
  return (
    <main className="application-shell">
      <header className="application-topbar"><Link href="/" className="application-brand"><span>b.</span> barkalmo <small>CLOUD POS</small></Link><Link href="/sign-in">Already registered? Sign in</Link></header>
      <section className="application-intro">
        <span className="application-kicker">BARKALMO CLOUD POS · TEST WORKSPACE</span>
        <h1>Start using your<br />business workspace.</h1>
        <p>Create an account and initialise your organisation instantly. Email confirmation and manual approval are disabled for this testing flow.</p>
        <div className="application-benefits"><span>✓ Immediate account access</span><span>✓ Your own organisation and branch</span><span>✓ Organisation owner permissions</span></div>
      </section>
      <SelfRegistrationForm />
      <footer className="application-footer">Barkalmo Cloud POS · Open self-registration for testing.</footer>
    </main>
  );
}
