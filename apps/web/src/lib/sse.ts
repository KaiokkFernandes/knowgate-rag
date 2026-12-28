import type { ChatStreamEvent } from '@knowgate/shared';

/**
 * Reads Server-Sent Events from a fetch response body. EventSource cannot be used: it only
 * does GET and cannot send the Authorization header, while the question goes in a POST body
 * (never in the URL, where it would land in logs).
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatStreamEvent> {
  const reader = body.getReader();
  // stream: true keeps a multi-byte character (ç, ã) split across chunks intact.
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Events are separated by a blank line; a chunk may end in the middle of one.
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const event = parseEvent(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (event) yield event;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function parseEvent(block: string): ChatStreamEvent | null {
  let name = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return null;
  return { event: name, data: JSON.parse(data.join('\n')) as unknown } as ChatStreamEvent;
}
