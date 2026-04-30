export default function BuyerPage() {
  return (
    <main>
      <section className="shell">
        <p className="eyebrow">Buyer</p>
        <h1>Buyer workspace</h1>
        <p>Phase 1 shell for wallet, top-up, API key, and usage surfaces.</p>

        <section aria-label="OpenAI-compatible gateway quickstart">
          <h2>OpenAI-compatible gateway</h2>
          <p>
            Endpoint: <code>/api/v1/chat/completions</code>
          </p>
          <p>
            Endpoint: <code>/api/v1/models</code>
          </p>
          <p>
            Header: <code>Authorization: Bearer YOUR_API_KEY</code>
          </p>
          <p>Non-streaming</p>
          <p>Streaming</p>
          <p>API key is required to call the gateway.</p>
          <p>Do not paste real secrets in the browser UI.</p>
        </section>
      </section>
    </main>
  )
}
