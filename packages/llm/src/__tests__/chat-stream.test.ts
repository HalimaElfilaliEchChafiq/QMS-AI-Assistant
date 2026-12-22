import { describe, expect, it } from 'vitest';

import {
  type ChatStreamEvent,
  ChatStreamProtocolError,
  encodeChatEvent,
  readChatStream,
} from '../chat-stream';

function body(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(encoder.encode(chunk));
      c.close();
    },
  });
}

async function read(chunks: string[]): Promise<ChatStreamEvent[]> {
  const out: ChatStreamEvent[] = [];
  for await (const e of readChatStream(body(chunks))) out.push(e);
  return out;
}

const meta: ChatStreamEvent = {
  event: 'meta',
  data: {
    sessionId: 's1',
    sources: [{ clause: '7.1.5' }],
    confidenceLevel: 'high',
    confidenceScore: 0.91,
    abstentionMethod: 'calibrated',
  },
};
const events: ChatStreamEvent[] = [
  meta,
  { event: 'delta', data: { text: 'Line one\nline "two"' } },
  { event: 'delta', data: { text: ' and more' } },
  { event: 'done', data: { id: 'm1', createdAt: '2026-12-22T00:00:00Z' } },
];

describe('chat stream protocol', () => {
  it('round-trips every event, including text with newlines and quotes', async () => {
    expect(await read([events.map(encodeChatEvent).join('')])).toEqual(events);
  });

  it('round-trips when the bytes arrive one character at a time', async () => {
    expect(await read([...events.map(encodeChatEvent).join('')])).toEqual(
      events,
    );
  });

  it('accepts CRLF line endings, even when CR and LF arrive in different chunks', async () => {
    const crlf = events.map(encodeChatEvent).join('').replace(/\n/g, '\r\n');
    expect(await read([crlf])).toEqual(events);
    expect(await read([...crlf])).toEqual(events);
  });

  it('ends normally on an error event', async () => {
    const error: ChatStreamEvent = {
      event: 'error',
      data: { message: 'The model did not answer in time.' },
    };
    expect(await read([encodeChatEvent(meta), encodeChatEvent(error)])).toEqual(
      [meta, error],
    );
  });

  it('rejects a stream cut before done or error, after yielding what arrived', async () => {
    const seen: ChatStreamEvent[] = [];
    await expect(
      (async () => {
        for await (const e of readChatStream(
          body([encodeChatEvent(meta), encodeChatEvent(events[1]!)]),
        ))
          seen.push(e);
      })(),
    ).rejects.toThrow(/ended before completion/);
    expect(seen).toEqual([meta, events[1]]);
  });

  it('rejects unknown events and malformed payloads', async () => {
    await expect(read(['event: other\ndata: {}\n\n'])).rejects.toBeInstanceOf(
      ChatStreamProtocolError,
    );
    await expect(read(['event: delta\ndata: {oops\n\n'])).rejects.toThrow(
      /malformed delta/,
    );
    await expect(read(['event: delta\ndata: 3\n\n'])).rejects.toThrow(
      /malformed delta/,
    );
  });

  it('reads a final event that lacks the trailing blank line', async () => {
    expect(await read([encodeChatEvent(events[3]!).trimEnd()])).toEqual([
      events[3],
    ]);
  });
});
