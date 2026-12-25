import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";

const capabilities = [
  { number: "01", title: "Sell with confidence", text: "A focused point-of-sale workspace for recording sales, customers, discounts and checkout activity.", tag: "POINT OF SALE" },
  { number: "02", title: "Keep stock visible", text: "Connect product catalogues, branch inventory and stock movements in one organisation workspace.", tag: "INVENTORY" },
  { number: "03", title: "Give every role a place", text: "Manage employee invitations, branch access and role-based permissions for your team.", tag: "TEAM CONTROL" },
  { number: "04", title: "Bring customers back", text: "Build customer records, configure loyalty rules and run organisation-wide promotions.", tag: "CUSTOMER GROWTH" },
  { number: "05", title: "Take orders online", text: "Give customers a public product catalogue and order request flow connected to your organisation.", tag: "ONLINE STORE" },
  { number: "06", title: "See the bigger picture", text: "Bring branches and day-to-day operations into a shared cloud workspace as your organisation grows.", tag: "MULTI-BRANCH" },
];

const steps = [
  { n: "01", title: "Tell us about your business", text: "Send an organisation application with your business and first-branch details." },
  { n: "02", title: "We review your requirements", text: "Our team checks your request and follows up about the right workspace setup." },
  { n: "03", title: "Set up your organisation", text: "After approval, your organisation workspace and owner access can be provisioned." },
  { n: "04", title: "Bring your team and products", text: "Configure branches, employees, catalogue, stock and customer workflows." },
];

export default async function Home() {
  const session = await getCurrentSession();
  if (session) {
    if (await hasActivePlatformAdminGrant(session.user.id)) redirect("/platform");
    const now = new Date();
    const membership = await prisma.membership.findFirst({
      where: {
        userId: session.user.id,
        status: "ACTIVE",
        startsAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: {
        organization: { select: { slug: true } },
        branches: {
          include: { branch: { select: { id: true, status: true } } },
        },
      },
    });
    const branch = membership?.branches.find(
      (assignment) => assignment.branch.status === "ACTIVE",
    )?.branch;
    if (membership && branch) {
      redirect(`/organizations/${membership.organization.slug}/admin`);
    }
  }

  return (
    <main className="marketing-site">
      <header className="marketing-nav">
        <Link href="/" className="marketing-brand" aria-label="Barkalmo Cloud POS home"><span className="marketing-brand-mark">b.</span><span>barkalmo<span className="marketing-brand-dot">.</span><small>CLOUD POS</small></span></Link>
        <nav className="marketing-nav-links" aria-label="Main navigation">
          <a href="#platform">Platform</a><a href="#capabilities">What you can do</a><a href="#how-it-works">How it works</a>
        </nav>
        <div className="marketing-nav-actions"><Link href="/sign-in" className="marketing-signin">Sign in</Link><Link href="/get-started" className="marketing-nav-cta">Apply for a workspace <span>↗</span></Link></div>
      </header>

      <section className="marketing-hero">
        <div className="marketing-hero-copy">
          <div className="marketing-pill"><i /> ONE CONNECTED WORKSPACE FOR YOUR BUSINESS</div>
          <h1>Run your business.<br /><em>Grow with clarity.</em></h1>
          <p className="marketing-hero-lead">Barkalmo Cloud POS brings sales, stock, staff, customers and online orders together — so your organisation can spend less time switching tools and more time moving forward.</p>
          <div className="marketing-hero-actions"><Link href="/get-started" className="marketing-button-primary">Apply for your organisation <span>→</span></Link><a href="#platform" className="marketing-button-secondary">Explore the platform <span>↓</span></a></div>
          <div className="marketing-proofline"><span><b>✓</b> Organisation-specific workspace</span><span><b>✓</b> Branch and team controls</span><span><b>✓</b> Guided application process</span></div>
        </div>
        <div className="marketing-hero-visual" aria-label="Illustration of the Barkalmo business dashboard">
          <div className="marketing-orbit marketing-orbit-a" /><div className="marketing-orbit marketing-orbit-b" />
          <div className="marketing-float-label"><i /> YOUR BUSINESS, CONNECTED</div>
          <div className="marketing-product-window">
            <div className="marketing-window-top"><div className="marketing-window-brand"><b>b.</b> barkalmo</div><span>ORGANISATION WORKSPACE</span><i /></div>
            <div className="marketing-window-body">
              <aside className="marketing-window-side"><b className="active">Overview</b><b>Point of sale</b><b>Inventory</b><b>Customers</b><b>Online orders</b><div className="marketing-window-side-foot">YOUR ORGANISATION</div></aside>
              <div className="marketing-window-main"><div className="marketing-window-heading"><div><small>GOOD MORNING</small><strong>Your business at a glance</strong></div><span>Today⌄</span></div>
                <div className="marketing-window-stats"><div><small>SALES</small><b>Track</b><i /></div><div><small>PRODUCTS</small><b>Manage</b><i /></div><div><small>BRANCHES</small><b>Connect</b><i /></div></div>
                <div className="marketing-window-chart"><div><b>Business activity</b><small>Illustrative workspace preview</small></div><div className="marketing-bars"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div></div>
                <div className="marketing-window-bottom"><span><i /> SALES & CHECKOUT</span><span><i /> STOCK CONTROL</span><span><i /> CUSTOMER GROWTH</span></div>
              </div>
            </div>
          </div>
          <div className="marketing-float-card"><span className="marketing-float-icon">✳</span><div><b>One shared foundation</b><small>Products · branches · people</small></div></div>
          <div className="marketing-visual-glow" />
        </div>
      </section>

      <section className="marketing-trust-strip"><span>MADE FOR ORGANISATIONS THAT WANT TO</span><b>Bring operations together</b><i /><b>Support multiple branches</b><i /><b>Serve customers better</b></section>

      <section className="marketing-platform" id="platform">
        <div className="marketing-section-intro"><span className="marketing-kicker">THE BARKALMO PLATFORM</span><h2>One workspace.<br /><em>More control over the details.</em></h2><p>Start with the workflows your organisation needs, then build a connected operating picture across your branches and teams.</p></div>
        <div className="marketing-platform-grid"><div className="marketing-platform-card marketing-platform-dark"><span>01 / OPERATE</span><div className="marketing-platform-symbol">▣</div><h3>Keep everyday work moving.</h3><p>Bring checkout, product records, inventory activity and branch operations into a single workspace.</p><Link href="/get-started">Explore an organisation workspace ↗</Link></div><div className="marketing-platform-card"><span>02 / MANAGE</span><div className="marketing-platform-symbol">⌘</div><h3>Give your team clear access.</h3><p>Invite employees, assign roles and control which organisation and branch workflows they can use.</p><Link href="/get-started">Set up your team ↗</Link></div><div className="marketing-platform-card"><span>03 / GROW</span><div className="marketing-platform-symbol">↗</div><h3>Build stronger customer journeys.</h3><p>Connect customer records, loyalty, promotions and online order requests with your operations.</p><Link href="/get-started">Plan your setup ↗</Link></div></div>
      </section>

      <section className="marketing-capabilities" id="capabilities">
        <div className="marketing-capabilities-heading"><div><span className="marketing-kicker">TOOLS THAT WORK TOGETHER</span><h2>From the counter<br />to the bigger picture.</h2></div><p>Designed around the real moving parts of retail and service organisations — with a shared foundation for your people, products and branches.</p></div>
        <div className="marketing-capability-grid">{capabilities.map((item) => <article className="marketing-capability" key={item.number}><div className="marketing-capability-top"><span>{item.number}</span><small>{item.tag}</small></div><h3>{item.title}</h3><p>{item.text}</p><span className="marketing-capability-arrow">↗</span></article>)}</div>
      </section>

      <section className="marketing-industries"><div><span className="marketing-kicker">BUILT FOR THE WAY YOU WORK</span><h2>One platform for<br /><em>many kinds of business.</em></h2><p>Whether you manage one outlet or coordinate several branches, start an application and tell us how your organisation operates.</p><Link href="/get-started" className="marketing-text-link">Tell us about your organisation ↗</Link></div><div className="marketing-industry-list"><div><span>01</span><b>Retail & convenience stores</b><small>Products, checkout, stock and repeat customers</small></div><div><span>02</span><b>Supermarkets & mini-markets</b><small>Branch workflows and catalogue coordination</small></div><div><span>03</span><b>Wholesalers & distributors</b><small>Product records, sales and stock movement</small></div><div><span>04</span><b>Growing multi-outlet teams</b><small>People, permissions and shared operations</small></div></div></section>

      <section className="marketing-how" id="how-it-works"><div className="marketing-section-intro"><span className="marketing-kicker">A CLEAR WAY TO GET STARTED</span><h2>Your organisation,<br /><em>set up with a plan.</em></h2><p>Start with an application. We review your requirements before workspace activation.</p></div><div className="marketing-steps">{steps.map((step) => <article key={step.n}><span>{step.n}</span><h3>{step.title}</h3><p>{step.text}</p></article>)}</div></section>

      <section className="marketing-final-cta"><div><span className="marketing-kicker">YOUR NEXT STEP STARTS HERE</span><h2>Let’s bring your<br />business into focus.</h2><p>Apply for an organisation workspace and tell us what you need from your POS and operations platform.</p></div><div className="marketing-final-actions"><Link href="/get-started" className="marketing-button-light">Apply for Barkalmo Cloud POS <span>→</span></Link><small>No payment is collected by the application form. Workspace activation follows review.</small></div><div className="marketing-cta-decoration">b.</div></section>

      <footer className="marketing-footer"><Link href="/" className="marketing-brand"><span className="marketing-brand-mark">b.</span><span>barkalmo<span className="marketing-brand-dot">.</span><small>CLOUD POS</small></span></Link><p>Connected operations for growing organisations.</p><div><Link href="/get-started">Apply</Link><Link href="/sign-in">Sign in</Link><a href="#platform">Platform</a></div><small>© {new Date().getFullYear()} Barkalmo Cloud POS</small></footer>
    </main>
  );
}
