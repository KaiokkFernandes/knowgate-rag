'use client';

import { cx, Spinner } from '../ui';
import { answerPieces, citedSources, liveCitedSources, type SourceRef, type Turn } from './turns';

export function TurnView({
  turn,
  onOpenSource,
}: {
  turn: Turn;
  onOpenSource: (source: SourceRef) => void;
}) {
  const streaming = turn.status === 'streaming';
  const sources = streaming ? liveCitedSources(turn) : citedSources(turn);
  const byNumber = new Map(sources.map((s) => [s.n, s]));

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <p className="max-w-[80%] rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-sm whitespace-pre-wrap text-white">
          {turn.question}
        </p>
      </div>

      <div className="max-w-[85%] space-y-3">
        <div
          className={cx(
            'rounded-2xl rounded-bl-md border px-4 py-3 text-sm leading-relaxed',
            turn.notFound
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-slate-200 bg-white',
          )}
        >
          {turn.answer === '' && streaming ? (
            <span className="flex items-center gap-2 text-slate-500">
              <Spinner className="size-3.5" /> Buscando nos documentos…
            </span>
          ) : streaming || turn.citations.length === 0 ? (
            <p className="whitespace-pre-wrap">{turn.answer}</p>
          ) : (
            <p className="whitespace-pre-wrap">
              {answerPieces(turn.answer, turn.citations, sources).map((piece, i) => (
                <span key={i}>
                  <span
                    className={
                      piece.cited
                        ? 'decoration-indigo-300 decoration-2 underline-offset-4 underline'
                        : undefined
                    }
                  >
                    {piece.text}
                  </span>
                  {piece.markers.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        const source = byNumber.get(n);
                        if (source) onOpenSource(source);
                      }}
                      className="mx-0.5 rounded bg-indigo-50 px-1 align-super text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                      aria-label={`Abrir fonte ${n}`}
                    >
                      {n}
                    </button>
                  ))}
                </span>
              ))}
            </p>
          )}
          {streaming && turn.answer !== '' && (
            <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-slate-400 align-text-bottom" />
          )}
          {turn.status === 'stopped' && (
            <p className="mt-1 text-xs text-slate-500">
              {turn.answer
                ? 'Resposta interrompida.'
                : 'Sem resposta (a geração foi interrompida).'}
            </p>
          )}
          {turn.status === 'error' && <p className="mt-1 text-sm text-red-600">{turn.error}</p>}
        </div>

        {sources.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Fontes">
            {sources.map((source) => (
              <li key={source.chunkId}>
                <button
                  type="button"
                  onClick={() => onOpenSource(source)}
                  className="flex max-w-xs items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-left text-xs text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                >
                  <span className="font-semibold text-indigo-700">{source.n}</span>
                  <span className="truncate">
                    {source.documentTitle}
                    {source.reference && ` — ${source.reference}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
