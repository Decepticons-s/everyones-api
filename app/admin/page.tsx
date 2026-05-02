import StatusProbes from '../status-probes'

export default function AdminPage() {
  return (
    <main>
      <section className="shell workspace-shell">
        <p className="eyebrow">Admin</p>
        <h1>Admin workspace</h1>
        <p>Phase 1 shell for users, roles, models, audits, and operational readiness.</p>

        <section aria-labelledby="admin-operational-overview-heading" className="console-panel">
          <h2 id="admin-operational-overview-heading">Operational overview</h2>
          <p>
            Live health and readiness are available below. Connector, job, model readiness, usage, quota, billing, and audit
            summaries need browser-safe admin read APIs before this page can show real operational data.
          </p>
          <dl>
            <dt>Safe status endpoints</dt>
            <dd>/api/health and /api/ready expose high-level status only.</dd>

            <dt>Manual admin actions</dt>
            <dd>Health refresh and completion reconcile endpoints exist for operator-triggered POST actions, not overview reads.</dd>

            <dt>Missing overview APIs</dt>
            <dd>
              Read-only admin summaries for connectors, recent jobs, model readiness, usage, quota, billing, wallets, ledger
              entries, top-ups, and audits are not wired yet.
            </dd>

            <dt>Next action</dt>
            <dd>Define browser-safe admin read contracts before rendering operational tables.</dd>
          </dl>
          <p>No secrets are shown in this browser view.</p>
        </section>

        <StatusProbes />
      </section>
    </main>
  )
}
