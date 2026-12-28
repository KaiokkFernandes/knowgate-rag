'use client';

import { errorMessage } from '@/lib/api';
import { useChunk } from '@/lib/queries';
import { Button, ErrorText, Spinner } from '../ui';
import type { SourceRef } from './turns';

/** Side panel with the original passage behind a citation. */
export function SourcePanel({
  orgId,
  source,
  onClose,
}: {
  orgId: string;
  source: SourceRef;
  onClose: () => void;
}) {
  // Live answers already carry the chunk text; stored ones fetch it (same access rules).
  const chunk = useChunk(orgId, source.documentId, source.chunkId, source.content === undefined);
  const content = source.content ?? chunk.data?.content;

  return (
    <aside
      className="flex w-96 shrink-0 flex-col border-l border-slate-200 bg-white"
      aria-label="Trecho citado"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-indigo-600">Fonte [{source.n}]</p>
          <h2 className="mt-0.5 font-semibold text-slate-900">{source.documentTitle}</h2>
          {source.reference && <p className="text-sm text-slate-500">{source.reference}</p>}
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Fechar">
          ✕
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 text-sm leading-relaxed text-slate-700">
        {content !== undefined ? (
          <Highlighted text={content} quote={source.citedText} />
        ) : chunk.isError ? (
          <ErrorText>{errorMessage(chunk.error)}</ErrorText>
        ) : (
          <Spinner className="text-indigo-600" />
        )}
      </div>
      <p className="border-t border-slate-100 p-4 text-xs text-slate-500">
        Trecho como armazenado: dados pessoais aparecem mascarados.
      </p>
    </aside>
  );
}

function Highlighted({ text, quote }: { text: string; quote?: string }) {
  const at = quote ? text.indexOf(quote.trim()) : -1;
  if (!quote || at === -1) return <p className="whitespace-pre-wrap">{text}</p>;
  const end = at + quote.trim().length;
  return (
    <p className="whitespace-pre-wrap">
      {text.slice(0, at)}
      <mark className="rounded bg-amber-100 px-0.5">{text.slice(at, end)}</mark>
      {text.slice(end)}
    </p>
  );
}
