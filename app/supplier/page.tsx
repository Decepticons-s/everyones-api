import StatusProbes from '../status-probes'

export default function SupplierPage() {
  return (
    <main>
      <section className="shell workspace-shell">
        <p className="eyebrow">Supplier</p>
        <h1>Supplier workspace</h1>
        <p>Phase 1 shell for account connection status, quota policy, earnings, and withdrawals.</p>

        <section aria-labelledby="supplier-operational-overview-heading" className="console-panel">
          <h2 id="supplier-operational-overview-heading">Operational overview</h2>
          <p>
            Live health and readiness are available below. Supplier setup, account status, recent work, model readiness,
            quota policy, earnings, withdrawals, and account settings need browser-safe supplier read APIs before this page
            can show real operational data.
          </p>
          <dl>
            <dt>Safe status endpoints</dt>
            <dd>/api/health and /api/ready expose high-level status only.</dd>

            <dt>Operator-only actions</dt>
            <dd>Admin health refresh and completion reconcile endpoints exist for POST actions, not supplier overview reads.</dd>

            <dt>Missing supplier APIs</dt>
            <dd>
              Read-only supplier summaries for setup state, account health, recent work, model readiness, quota policy,
              earnings, withdrawals, payable balance, and account settings are not wired yet.
            </dd>

            <dt>Next action</dt>
            <dd>Define browser-safe supplier read contracts before rendering supplier operational tables.</dd>
          </dl>
          <p>No secrets are shown in this browser view.</p>
        </section>

        <StatusProbes />
      </section>
    </main>
  )
}
