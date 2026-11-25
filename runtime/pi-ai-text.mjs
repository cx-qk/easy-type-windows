function checkedBaseUrl(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('模型接口地址须为不带凭据、查询或片段的 HTTP(S) 地址')
  }
  return url.href.replace(/\/$/, '')
}

function withoutRedirect(input, options) {
  return fetch(input, { ...options, redirect: 'error' })
}

export async function listCompatibleModels(baseUrl, apiKey, signal) {
  const result = await withoutRedirect(checkedBaseUrl(baseUrl) + '/models', {
    headers: { Authorization: 'Bearer ' + apiKey },
    signal,
  })
  if (!result.ok) throw new Error(`模型列表接口返回 HTTP ${result.status}，也可以手填模型 ID`)
  const payload = await result.json()
  if (!Array.isArray(payload.data)) throw new Error('接口未提供兼容的模型列表，请手填模型 ID')
  const ids = payload.data.flatMap((item) => typeof item?.id === 'string' && item.id.trim() ? [item.id.trim()] : [])
  return [...new Set(ids)].sort()
}

export async function completeCompatibleText({
  baseUrl, apiKey, modelId, systemPrompt, text, signal, maxTokens, temperature,
}) {
  const base = checkedBaseUrl(baseUrl)
  const [{ createModels, createProvider }, { openAICompletionsApi }] = await Promise.all([
    import('@earendil-works/pi-ai'),
    import('@earendil-works/pi-ai/api/openai-completions.lazy'),
  ])
  signal.throwIfAborted()
  const provider = 'easy-type-dictation'
  const model = {
    id: modelId,
    name: modelId,
    api: 'openai-completions',
    provider,
    baseUrl: base,
    reasoning: false,
    input: ['text'],
    contextWindow: 8192,
    maxTokens,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsDeveloperRole: false, supportsReasoningEffort: false, supportsStore: false },
  }
  const models = createModels()
  models.setProvider(createProvider({
    id: provider,
    name: 'EasyType dictation',
    baseUrl: base,
    models: [model],
    auth: { apiKey: { name: 'Configured API key', resolve: async () => ({ auth: { apiKey } }) } },
    api: openAICompletionsApi(),
  }))
  const options = { signal, apiKey, maxTokens, temperature, fetch: withoutRedirect }
  if (new URL(base).origin === 'https://api.deepseek.com') {
    options.onPayload = (payload) => ({ ...payload, thinking: { type: 'disabled' } })
  }
  const response = await models.complete(model, {
    systemPrompt,
    messages: [{ role: 'user', content: text, timestamp: Date.now() }],
  }, options)
  if (response.stopReason !== 'stop') {
    const reason = response.errorMessage ?? `模型未正常结束（${response.stopReason}）`
    throw new Error(reason.replaceAll(apiKey, '[redacted]').slice(0, 450))
  }
  const body = response.content.filter((block) => block.type === 'text').map((block) => block.text).join('').trim()
  if (!body) throw new Error('模型返回了空整理结果')
  return body
}
