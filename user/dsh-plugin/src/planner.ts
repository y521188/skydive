type Chunk = { type: string; text?: string; index?: number; reason?: {kind:string};
  block?: {type:string; text?:string} }

// A newline commits one action. A clean stop may also commit a final unterminated line.
// A revised or truncated stream never triggers a replay.
export async function* planLines(stream: AsyncIterable<Chunk>, signal: AbortSignal) {
  let index: number | undefined, content = '', ended = false, complete = false
  for await (const chunk of stream) {
    signal.throwIfAborted()
    if (complete) throw Error('late_delta')
    switch (chunk.type) {
      case 'text-delta':
        if (ended || typeof chunk.text !== 'string' || chunk.index === undefined) throw Error('invalid_delta')
        index ??= chunk.index
        if (index !== chunk.index || content.length + chunk.text.length > 32767) throw Error('invalid_block')
        content += chunk.text
        yield chunk.text
        break
      case 'block-end':
        if (chunk.block?.type === 'thinking' || chunk.block?.type === 'reasoning') break
        if (ended || chunk.block?.type !== 'text' || chunk.index !== index || chunk.block.text !== content)
          throw Error('revised_block')
        ended = true
        break
      case 'finish':
        if (!ended || chunk.reason?.kind !== 'stop') throw Error('unfinished_plan')
        complete = true
        break
      case 'block-start':
      case 'thinking-delta':
      case 'reasoning-delta':
      case 'usage':
        break
      default:
        throw Error('unexpected_chunk')
    }
  }
  if (!complete) throw Error('missing_finish')
  yield '\n'
}

export const instructions = 'Return JSON Lines only. Exactly one JSON array on each line. ' +
  'No explanation, markdown, tools or blank lines. Writes and clicks at most once per id. ' +
  'Only perform the requested operations. Use the identifiers and syntax below. '
