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
  const match = /^(?:请)?(?:在测试页)?搜索(?: +((?:[\p{Script=Latin}\d][\p{Script=Latin}\d_+#.-]*|\p{Script=Han}{1,4}))| *「([^「」]+)」)(，返回前两(?:条|首曲名|本书))?$/u.exec(text)
  if (!match || match[0] !== text) return
  const query = match[1] ?? match[2]
  if (query !== query.trim() || !query || query.length > 128 || /[\p{C}\p{Zl}\p{Zp}]/u.test(query)) return
  if (match[1] && /然后|并|再|不要|取消|停止|是否|怎么|如何|改为|改成|还是|[吗呢吧么]$/.test(query)) return
  return { query, limit: match[3] ? 2 : 20 }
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
