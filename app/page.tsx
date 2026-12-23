const operations = [
  { icon: "▣", name: "Point of sale", slug: "pos", detail: "Fast checkout and receipts", tone: "mint" },
  { icon: "◇", name: "Products", slug: "products", detail: "Catalogue, variants and pricing", tone: "blue" },
  { icon: "▤", name: "Inventory", slug: "inventory", detail: "Stock levels and movements", tone: "amber" },
  { icon: "↗", name: "Sales", slug: "sales", detail: "Orders, payments and refunds", tone: "violet" },
  { icon: "◎", name: "Customers", slug: "customers", detail: "Customer profiles and history", tone: "rose" },
  { icon: "♙", name: "Employees", slug: "employees", detail: "Team access and roles", tone: "blue" },
  { icon: "⇄", name: "Purchasing", slug: "purchasing", detail: "Suppliers and purchase orders", tone: "amber" },
  { icon: "⌂", name: "Online store", slug: "online-store", detail: "Your digital sales channel", tone: "mint" },
  { icon: "▥", name: "Reports", slug: "reports", detail: "Insights across your business", tone: "violet" },
  { icon: "⚙", name: "Settings", slug: "settings", detail: "Branches and workspace setup", tone: "slate" },
];

const metrics = [
  { label: "Sales today", value: "—", note: "Connect sales to see totals", icon: "↗" },
  { label: "Orders today", value: "—", note: "Your orders will appear here", icon: "▤" },
  { label: "Products", value: "—", note: "Your catalogue is not connected", icon: "◇" },
  { label: "Low stock", value: "—", note: "Inventory tracking is not active", icon: "⌁" },
];

export default function Home() {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" aria-label="Barkalmo home">
          <span className="brand-mark">b</span>
          <span className="brand-word">barkalmo<span className="brand-dot">.</span><small>CLOUD POS</small></span>
        </a>

        <div className="workspace-switcher">
          <span className="workspace-avatar">B</span>
          <span className="workspace-copy"><strong>My workspace</strong><small>Workspace account</small></span>
          <span className="switch-chevron">⌄</span>
        </div>

        <nav className="side-nav" aria-label="Main navigation">
          <span className="nav-caption">WORKSPACE</span>
          <a className="nav-link selected" href="#overview"><span className="nav-icon">▦</span>Overview</a>
          <span className="nav-caption nav-caption-spaced">OPERATIONS</span>
          {operations.slice(0, 7).map((item) => (
            <a className="nav-link muted-link" href={`/workspace/${item.slug}`} key={item.name}><span className="nav-icon">{item.icon}</span>{item.name}</a>
          ))}
          <span className="nav-caption nav-caption-spaced">GROW & MANAGE</span>
          {operations.slice(7).map((item) => (
            <a className="nav-link muted-link" href={`/workspace/${item.slug}`} key={item.name}><span className="nav-icon">{item.icon}</span>{item.name}</a>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-spark">✳</span><strong>Need a hand?</strong><p>Guides and support for your workspace.</p><span className="help-link">Help centre <span>↗</span></span></div>
          <div className="sidebar-user"><span className="user-avatar">A</span><span><strong>Administrator</strong><small>Workspace owner</small></span><span className="user-menu">•••</span></div>
        </div>
      </aside>

      <main className="main-area" id="overview">
        <header className="topbar">
          <div className="breadcrumbs"><span>Workspace</span><span className="crumb-divider">/</span><strong>Overview</strong></div>
          <div className="topbar-actions"><span className="environment-tag"><i /> CLOUD WORKSPACE</span><button className="icon-button" aria-label="Notifications">♧<i className="notification-dot" /></button><span className="topbar-avatar">A</span></div>
        </header>

        <div className="page-content">
          <section className="welcome-banner">
            <div className="welcome-copy">
              <span className="eyebrow light-eyebrow">YOUR BUSINESS, IN ONE PLACE</span>
              <h1>Good things start<br />with a clear view.</h1>
              <p>Welcome to Barkalmo. Your workspace is ready for the next step.</p>
              <span className="welcome-status"><i /> Workspace foundation is online</span>
            </div>
            <div className="welcome-art" aria-hidden="true">
              <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
              <div className="art-card art-card-back"><span>BUSINESS OVERVIEW</span><b>✳</b><i /><i /><i /></div>
              <div className="art-card art-card-front"><span className="art-card-label">YOUR WORKSPACE</span><div className="art-card-logo">b<span>.</span></div><strong>Everything<br />in its place.</strong><small>BARKALMO CLOUD POS</small></div>
              <div className="art-spark spark-one">✦</div><div className="art-spark spark-two">✧</div>
            </div>
            <div className="banner-glow" />
          </section>

          <section className="metrics-grid" aria-label="Business summary">
            {metrics.map((metric) => (
              <article className="metric-card" key={metric.label}>
                <div className="metric-top"><span>{metric.label}</span><span className="metric-icon">{metric.icon}</span></div>
                <div className="metric-value">{metric.value}</div>
                <p>{metric.note}</p>
              </article>
            ))}
          </section>

          <section className="overview-grid">
            <article className="surface-card performance-card">
              <div className="card-heading"><div><span className="eyebrow">AT A GLANCE</span><h2>Business performance</h2></div><span className="period-chip">Coming with sales data <span>⌄</span></span></div>
              <div className="chart-empty">
                <div className="chart-grid-lines"><i /><i /><i /><i /></div>
                <div className="chart-placeholder"><span className="chart-symbol">↗</span><strong>Your sales story starts here</strong><p>Once sales are connected, this space will show trends and performance over time.</p></div>
                <div className="chart-axis"><span>MON</span><span>TUE</span><span>WED</span><span>THU</span><span>FRI</span><span>SAT</span><span>SUN</span></div>
              </div>
            </article>
            <article className="surface-card activity-card">
              <div className="card-heading"><div><span className="eyebrow">LATEST UPDATES</span><h2>Recent activity</h2></div><span className="activity-menu">•••</span></div>
              <div className="activity-empty"><span className="activity-empty-icon">◷</span><strong>No activity yet</strong><p>When your team starts working, important updates will show up here.</p></div>
            </article>
          </section>

          <section className="modules-section">
            <div className="section-title-row"><div><span className="eyebrow">BUILT FOR EVERYDAY BUSINESS</span><h2>Explore your workspace</h2><p>Everything you need to run and grow your business.</p></div><span className="module-count">10 MODULES</span></div>
            <div className="module-grid">
              {operations.map((item) => (
                <a className="module-card" href={`/workspace/${item.slug}`} key={item.name}>
                  <span className={`module-icon ${item.tone}`}>{item.icon}</span>
                  <span className="module-arrow">↗</span>
                  <h3>{item.name}</h3><p>{item.detail}</p>
                </a>
              ))}
            </div>
          </section>

          <footer className="page-footer"><span><b>barkalmo.</b> Thoughtfully built for business.</span><span>Cloud POS <i /> Workspace foundation</span></footer>
        </div>
      </main>
    </div>
  );
}
