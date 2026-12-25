/**
 * Wire protocol of the streamed chat answer (POST /api/chat with `stream: true`),
 * shared by the route that writes it and the page that reads it.
 *
 * Server-sent events, in order:
 *   meta   once, before any text: session, sources and the abstention decision
 *   delta  zero or more text fragments
 *   done   once, after the answer was stored: message id and creation time
 *   error  instead of done when the answer could not be completed
 */
export interface ChatStreamMeta {
  sessionId: string;
  sources: unknown[];
  confidenceLevel: string;
  /** Calibrated probability of a grounded answer; null when the similarity rule decided. */
  confidenceScore: number | null;
  abstentionMethod: string;
}

export interface ChatStreamDone {
  id: string | null;
  createdAt: string | null;
}

export type ChatStreamEvent =
  | { event: 'meta'; data: ChatStreamMeta }
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: ChatStreamDone }
  | { event: 'error'; data: { message: string } };

export const CHAT_STREAM_CONTENT_TYPE = 'text/event-stream; charset=utf-8';

/** One event in SSE framing. JSON.stringify never emits raw newlines, so one `data:` line suffices. */
export function encodeChatEvent(e: ChatStreamEvent): string {
  return `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;
}

export class ChatStreamProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChatStreamProtocolError';
  }
}

/**
 * Reads a chat stream written with `encodeChatEvent`: each blank-line
 * separated block carries an `event:` name and a JSON `data:` payload.
 * Throws when a block is malformed or the stream ends without `done` or `error`.
 */
export async function* readChatStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = '';
  let ended = false;
  const parse = (block: string): ChatStreamEvent | null => {
    let name: string | undefined;
    let data: string | undefined;
    for (const raw of block.split('\n')) {
      const line = raw.replace(/\r$/, '');
      if (line.startsWith('event:')) name = line.slice(6).trim();
      else if (line.startsWith('data:')) data = line.slice(5).trimStart();
    }
    if (name === undefined && data === undefined) return null;
    if (
      name !== 'meta' &&
      name !== 'delta' &&
      name !== 'done' &&
      name !== 'error'
    ) {
      throw new ChatStreamProtocolError(`unknown event "${name ?? ''}"`);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(data ?? '');
    } catch {
      throw new ChatStreamProtocolError(`malformed ${name} payload`);
    }
    if (!payload || typeof payload !== 'object')
      throw new ChatStreamProtocolError(`malformed ${name} payload`);
    return { event: name, data: payload } as ChatStreamEvent;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Normalise on the whole buffer so a CRLF split across two chunks is still joined.
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(
        /\r\n/g,
        '\n',
      );
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const e = parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (e) {
          if (e.event === 'done' || e.event === 'error') ended = true;
          yield e;
        }
      }
    }
    const tail = parse(buffer + decoder.decode());
    if (tail) {
      if (tail.event === 'done' || tail.event === 'error') ended = true;
      yield tail;
    }
  } finally {
    reader.releaseLock();
  }
  if (!ended)
    throw new ChatStreamProtocolError(
      'the answer stream ended before completion',
    );
}
