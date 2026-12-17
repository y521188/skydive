export interface Request {
  id: string
  query: string
  raw?: string
}

export interface LocalIntent {
  query: string
  limit: number
}

// A dedicated line of user input only. Never parse a title, conversation,
// or a partial model delta as an instruction.
export function parseSearch(text: string): LocalIntent | undefined {
  const prefix = /^(?:请)?(?:帮我)?(?:在测试页)?(?:搜索(?:一下)?|搜一下|搜一搜)/u.exec(text)
  if (!prefix) return
  const suffix = /[，,] *返回前([1-9]|1\d|20|[一二两三四五六七八九十])(?:条|首曲名|本书)$/u.exec(text)
  const term = text.slice(prefix[0].length, suffix?.index)
  const match = /^(?: +([\p{Script=Latin}\d][\p{Script=Latin}\d_+#.-]*)| *(?:「([^「」]+)」|“([^“”]+)”|"([^"]+)"))$/u.exec(term)
  if (!match) return
  const query = match[1] ?? match[2] ?? match[3] ?? match[4]
  if (query !== query.trim() || !query || query.length > 128 || /[\p{C}\p{Zl}\p{Zp}]/u.test(query)) return
  const count = suffix?.[1].replace('两', '二') ?? '20'
  const limit = Number(count) || '一二三四五六七八九十'.indexOf(count) + 1
  return { query, limit }
}

interface Batch {
  agent: object
  signal: AbortSignal
  calls: { type: 'tool-call'; id: string; name: string; arguments: string }[]
}
export interface Dispatcher {
  execute(batch: Batch): Promise<{
    results: { callId: string; result: { isError: boolean; value?: unknown } }[]
  }>
}

export async function localSearch(tools: Dispatcher, agent: object, intent: LocalIntent,
                                  signal: AbortSignal, request: Request) {
  signal.throwIfAborted()
  const { id } = request
  const { results } = await tools.execute({
    agent, signal, calls: [{ type: 'tool-call', id, name: 'skydive_search',
      arguments: JSON.stringify({ query: intent.query }) }],
  })
  signal.throwIfAborted()
  const [entry] = results
  if (results.length !== 1 || entry.callId !== id || entry.result.isError !== false ||
      typeof entry.result.value !== 'string' || entry.result.value !== request.raw) throw Error('search_failed')
  const { titles } = JSON.parse(entry.result.value)
  if (!Array.isArray(titles) || !titles.length || titles.some(t => typeof t !== 'string' || !t.trim()))
    throw Error('invalid_titles')
  return titles.slice(0, intent.limit).join('\n')
}
