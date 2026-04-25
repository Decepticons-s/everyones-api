import Link from 'next/link'

export default function HomePage() {
  return (
    <main>
      <section className="shell">
        <p className="eyebrow">Foundation</p>
        <h1>Everyone&apos;s API</h1>
        <p>Clean-room marketplace control plane foundation for buyers, suppliers, and admins.</p>
        <nav aria-label="Role workspaces">
          <Link href="/buyer">Buyer</Link>{' '}
          <Link href="/supplier">Supplier</Link>{' '}
          <Link href="/admin">Admin</Link>
        </nav>
      </section>
    </main>
  )
}
