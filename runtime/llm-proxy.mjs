// OpenTypeless owns prompts, streaming and response interpretation. Generation
// defaults follow LiquidAI's Instruct profile, not Ollama's Thinking variant.
export async function proxyLfmCompletion(input, llama, response, signal) {
  const base = await llama.start()
  const upstream = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${llama.key}` },
    body: JSON.stringify({
      ...input,
      model: 'LFM2.5-1.2B-Instruct',
      temperature: 0.1,
      top_k: 50,
      repeat_penalty: 1.05,
    }),
    signal,
  })
  response.writeHead(upstream.status, {
    'content-type': upstream.headers.get('content-type') || 'application/json',
  })
  for await (const chunk of upstream.body) {
    if (response.destroyed) break
    response.write(chunk)
  }
  response.end()
}
