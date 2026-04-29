export default function SupplierPage() {
  return (
    <main>
      <section className="shell">
        <p className="eyebrow">Supplier</p>
        <h1>Supplier workspace</h1>
        <p>Phase 1 shell for account connection status, quota policy, earnings, and withdrawals.</p>
      </section>

      <section aria-labelledby="supplier-system-visibility-heading" className="shell">
        <h2 id="supplier-system-visibility-heading">System visibility</h2>
        <dl>
          <dt>Connector status</dt>
          <dd>Not configured</dd>

          <dt>Last sync</dt>
          <dd>Not run yet</dd>

          <dt>Next action</dt>
          <dd>Contact an operator to enable connector setup</dd>
        </dl>
        <p>No credentials required in this preview.</p>
      </section>
    </main>
  )
}
