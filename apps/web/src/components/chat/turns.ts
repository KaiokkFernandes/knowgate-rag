import type { ChatCitation, ChatSource } from '@knowgate/shared';
import type { StoredMessage } from '@/lib/types';

/** One question and its answer, as shown in the chat. */
export interface Turn {
  key: string;
  question: string;
  answer: string;
  /** Final citations with character offsets in `answer` (empty while streaming). */
  citations: ChatCitation[];
  /** Chunks sent to the model (live turns only: stored messages do not keep them). */
  sources: ChatSource[];
  /** Exact text Claude quoted, per source index (live turns only), to highlight it. */
  citedTexts: Record<number, string>;
  /** Source indexes in the order they were first cited while streaming. */
  citedOrder: number[];
  status: 'streaming' | 'done' | 'stopped' | 'error';
  notFound: boolean;
  error?: string;
}

/** A source the user can open: enough to fetch the chunk, and its content when known. */
export interface SourceRef {
  n: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  reference: string | null;
  content?: string;
  citedText?: string;
}

const NOT_FOUND_PREFIX = 'Não encontrei';

/** Rebuilds turns from stored messages (each USER message, then its ASSISTANT answer if any). */
export function turnsFromMessages(messages: StoredMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const message of messages) {
    if (message.role === 'USER') {
      turns.push({
        key: message.id,
        question: message.content,
        answer: '',
        citations: [],
        sources: [],
        citedTexts: {},
        citedOrder: [],
        // An answer that never got stored (client disconnected mid-stream).
        status: 'stopped',
        notFound: false,
      });
      continue;
    }
    const last = turns.at(-1);
    if (!last || last.status !== 'stopped' || last.answer) continue;
    const citations = message.citations ?? [];
    last.answer = message.content;
    last.citations = citations;
    last.status = 'done';
    last.notFound = citations.length === 0 && message.content.startsWith(NOT_FOUND_PREFIX);
  }
  return turns;
}

/** Cited sources of a finished turn, numbered in order of first citation. */
export function citedSources(turn: Turn): SourceRef[] {
  const refs = new Map<string, SourceRef>();
  for (const citation of turn.citations) {
    if (refs.has(citation.chunkId)) continue;
    const live = turn.sources[citation.sourceIndex];
    refs.set(citation.chunkId, {
      n: refs.size + 1,
      chunkId: citation.chunkId,
      documentId: citation.documentId,
      documentTitle: citation.documentTitle,
      reference: citation.reference,
      content: live?.chunkId === citation.chunkId ? live.content : undefined,
      citedText: turn.citedTexts[citation.sourceIndex],
    });
  }
  return [...refs.values()];
}

/** Sources cited so far in a streaming turn (citation events carry only the index). */
export function liveCitedSources(turn: Turn): SourceRef[] {
  return turn.citedOrder
    .map((index, i) => ({ index, source: turn.sources[index], n: i + 1 }))
    .filter((item): item is { index: number; source: ChatSource; n: number } => !!item.source)
    .map(({ index, source, n }) => ({
      n,
      chunkId: source.chunkId,
      documentId: source.documentId,
      documentTitle: source.documentTitle,
      reference: source.reference,
      content: source.content,
      citedText: turn.citedTexts[index],
    }));
}

export interface AnswerPiece {
  text: string;
  cited: boolean;
  /** Source numbers to show right after this piece (citations ending here). */
  markers: number[];
}

/**
 * Splits the answer at every citation boundary, so cited spans can be highlighted and
 * followed by their source numbers ([start, end) offsets come from the API).
 */
export function answerPieces(
  answer: string,
  citations: ChatCitation[],
  sources: SourceRef[],
): AnswerPiece[] {
  const numberOf = new Map(sources.map((s) => [s.chunkId, s.n]));
  const valid = citations.filter((c) => c.start >= 0 && c.end <= answer.length && c.start < c.end);
  const bounds = [...new Set([0, answer.length, ...valid.flatMap((c) => [c.start, c.end])])].sort(
    (a, b) => a - b,
  );
  const pieces: AnswerPiece[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const start = bounds[i]!;
    const end = bounds[i + 1]!;
    const covering = valid.filter((c) => c.start <= start && c.end >= end);
    const markers = [
      ...new Set(covering.filter((c) => c.end === end).map((c) => numberOf.get(c.chunkId) ?? 0)),
    ]
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    pieces.push({ text: answer.slice(start, end), cited: covering.length > 0, markers });
  }
  return pieces;
}
