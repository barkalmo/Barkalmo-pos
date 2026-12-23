import Link from "next/link";
import { AcceptInvitationForm } from "@/components/auth/accept-invitation-form";

export default async function AcceptInvitationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return (
    <main className="auth-page">
      <section className="auth-card">
        <Link className="auth-brand" href="/">Barkalmo <span>Cloud POS</span></Link>
        <p className="auth-eyebrow">EMPLOYEE ACCESS</p>
        <h1>Set up your account</h1>
        <p className="auth-description">Complete your organization invitation to access your assigned branch.</p>
        <AcceptInvitationForm token={token ?? ""} />
      </section>
    </main>
  );
}
