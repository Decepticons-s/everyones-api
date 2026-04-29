export default function AdminPage() {
  return (
    <main>
      <section className="shell">
        <p className="eyebrow">Admin</p>
        <h1>Admin workspace</h1>
        <p>Phase 1 shell for users, roles, models, audits, and operational readiness.</p>
      </section>

      <section aria-labelledby="admin-system-visibility-heading" className="shell">
        <h2 id="admin-system-visibility-heading">System visibility</h2>
        <dl>
          <dt>Supplier onboarding</dt>
          <dd>No active connectors</dd>

          <dt>Queue health</dt>
          <dd>No recent jobs</dd>

          <dt>Next action</dt>
          <dd>Review the smoke gates runbook before production validation</dd>
        </dl>
        <p>No secrets are shown in this browser view.</p>
      </section>
    </main>
  )
}
