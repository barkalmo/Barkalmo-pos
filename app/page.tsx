const modules = [
  ["▣", "Point of Sale", "Checkout and receipts"],
  ["◇", "Products", "Catalogue and pricing"],
  ["▤", "Inventory", "Stock across branches"],
  ["↗", "Sales", "Orders and transactions"],
  ["◎", "Customers", "Customer records"],
  ["♙", "Employees", "People and permissions"],
  ["⇄", "Purchasing", "Suppliers and orders"],
  ["⌂", "Online Store", "Digital sales channel"],
  ["▥", "Reports", "Business performance"],
  ["⚙", "Settings", "Organisation setup"],
];

export default function Home() {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">barkalmo<span>.</span></div>
        <div className="nav-label">WORKSPACE</div>
        <div className="nav-item active">▦ &nbsp; Overview</div>
        <div className="nav-label">OPERATIONS</div>
        {modules.slice(0, 7).map(([icon, name]) => <div className="nav-item" key={name}>{icon} &nbsp; {name}</div>)}
        <div className="nav-label">MANAGEMENT</div>
        {modules.slice(7).map(([icon, name]) => <div className="nav-item" key={name}>{icon} &nbsp; {name}</div>)}
        <div className="sidebar-foot">Cloud workspace<br/>Barkalmo Cloud POS</div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div><div className="eyebrow">BARKALMO CLOUD POS / WORKSPACE</div><h1>Overview</h1></div>
          <div className="profile">Workspace administrator&nbsp; ▾</div>
        </header>
        <section className="welcome">
          <div><h1>Good day.</h1><p>Your business operations, brought together.</p></div>
          <div className="date-pill">CLOUD WORKSPACE</div>
        </section>
        <section className="stats">
          {[["Today’s sales","—","No sales data connected"],["Orders today","—","No orders recorded"],["Active products","—","Catalogue not connected"],["Low stock items","—","Inventory not connected"]].map(([label,value,note]) => (
            <div className="stat" key={label}><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-note">{note}</div></div>
          ))}
        </section>
        <div className="section-head"><h2>Business modules</h2><span>Workspace navigation</span></div>
        <section className="modules">
          {modules.map(([icon,name,description]) => <article className="module" key={name}><div className="module-icon">{icon}</div><h3>{name}</h3><p>{description}</p></article>)}
        </section>
        <div className="notice">Initial application foundation. Live business data, user authentication and operational workflows are not connected yet.</div>
      </main>
    </div>
  );
}