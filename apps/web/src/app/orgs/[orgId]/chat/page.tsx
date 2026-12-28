'use client';

import { chatRequestSchema } from '@knowgate/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, type KeyboardEvent, Suspense, useEffect, useRef, useState } from 'react';
import { SourcePanel } from '@/components/chat/source-panel';
import { TurnView } from '@/components/chat/turn-view';
import { type SourceRef, type Turn, turnsFromMessages } from '@/components/chat/turns';
import { useCurrentOrg } from '@/components/org-context';
import { Button, cx, ErrorText, FullPageSpinner, Spinner } from '@/components/ui';
import { apiFetch, errorMessage, toApiError } from '@/lib/api';
import { keys, useConversation, useConversations } from '@/lib/queries';
import { readEvents } from '@/lib/sse';

const MAX_QUESTION = 2000;

function setUrlConversation(id: string | null) {
  // Native history integrates with the Next.js router and keeps the page mounted.
  window.history.replaceState(null, '', id ? `?c=${id}` : window.location.pathname);
}

function resetTime(body: unknown): string | null {
  const resetsAt = (body as { resetsAt?: unknown } | null)?.resetsAt;
  if (typeof resetsAt !== 'string') return null;
  return new Date(resetsAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function Chat() {
  const { orgId } = useCurrentOrg();
  const queryClient = useQueryClient();
  const initial = useSearchParams().get('c');

  /** Conversation loaded from the server (its stored turns are shown first). */
  const [viewId, setViewId] = useState<string | null>(initial);
  /** Conversation the next question continues (set by the first answer of a new one). */
  const [conversationId, setConversationId] = useState<string | null>(initial);
  /** Turns asked in this page session, after the stored ones. */
  const [liveTurns, setLiveTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [openSource, setOpenSource] = useState<SourceRef | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const conversations = useConversations(orgId);
  const stored = useConversation(orgId, viewId);
  const turns = [...(stored.data ? turnsFromMessages(stored.data.messages) : []), ...liveTurns];
  const streaming = liveTurns.some((t) => t.status === 'streaming');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [liveTurns, stored.data]);

  // Stop generating (and paying for) an answer nobody will read when leaving the page.
  useEffect(() => () => abortRef.current?.abort(), []);

  function openConversation(id: string | null) {
    if (streaming) return;
    if (id) queryClient.removeQueries({ queryKey: keys.conversation(orgId, id) });
    setViewId(id);
    setConversationId(id);
    setLiveTurns([]);
    setOpenSource(null);
    setUrlConversation(id);
  }

  async function ask(text: string) {
    const key = crypto.randomUUID();
    const update = (change: (turn: Turn) => Turn) =>
      setLiveTurns((all) => all.map((t) => (t.key === key ? change(t) : t)));
    setLiveTurns((all) => [
      ...all,
      {
        key,
        question: text,
        answer: '',
        citations: [],
        sources: [],
        citedTexts: {},
        citedOrder: [],
        status: 'streaming',
        notFound: false,
      },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    let finished = false;
    try {
      const response = await apiFetch(`/orgs/${orgId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, conversationId: conversationId ?? undefined }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const error = await toApiError(response);
        const reset = error.status === 429 ? resetTime(error.body) : null;
        finished = true;
        update((t) => ({
          ...t,
          status: 'error',
          error: reset ? `${errorMessage(error)} (renova em ${reset})` : errorMessage(error),
        }));
        return;
      }

      for await (const event of readEvents(response.body)) {
        switch (event.event) {
          case 'meta':
            if (!conversationId) {
              setConversationId(event.data.conversationId);
              setUrlConversation(event.data.conversationId);
            }
            update((t) => ({ ...t, sources: event.data.sources }));
            break;
          case 'text':
            update((t) => ({ ...t, answer: t.answer + event.data.text }));
            break;
          case 'citation': {
            const { sourceIndex, citedText } = event.data;
            update((t) => ({
              ...t,
              citedTexts: {
                ...t.citedTexts,
                [sourceIndex]: t.citedTexts[sourceIndex] ?? citedText,
              },
              citedOrder: t.citedOrder.includes(sourceIndex)
                ? t.citedOrder
                : [...t.citedOrder, sourceIndex],
            }));
            break;
          }
          case 'done':
            finished = true;
            update((t) => ({
              ...t,
              answer: event.data.answer,
              citations: event.data.citations,
              notFound: event.data.notFound,
              status: 'done',
            }));
            break;
          case 'error':
            finished = true;
            update((t) => ({ ...t, status: 'error', error: event.data.message }));
            break;
        }
      }
      if (!finished) {
        update((t) => ({
          ...t,
          status: 'error',
          error: 'A conexão caiu antes do fim da resposta.',
        }));
      }
    } catch (error) {
      update((t) =>
        controller.signal.aborted
          ? { ...t, status: 'stopped' }
          : { ...t, status: 'error', error: errorMessage(error) },
      );
    } finally {
      abortRef.current = null;
      void queryClient.invalidateQueries({ queryKey: keys.conversations(orgId) });
    }
  }

  function onSubmit(event?: FormEvent) {
    event?.preventDefault();
    const parsed = chatRequestSchema.shape.question.safeParse(question);
    if (!parsed.success || streaming) return;
    setQuestion('');
    void ask(parsed.data);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter breaks the line.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <div className="flex h-full">
      <nav
        className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-50/60"
        aria-label="Conversas"
      >
        <div className="p-3">
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => openConversation(null)}
            disabled={streaming}
          >
            + Nova conversa
          </Button>
        </div>
        <ul className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-3">
          {conversations.data?.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={streaming}
                onClick={() => openConversation(c.id)}
                className={cx(
                  'w-full truncate rounded-lg px-3 py-2 text-left text-sm disabled:cursor-not-allowed',
                  c.id === conversationId
                    ? 'bg-white font-medium text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:bg-white',
                )}
                title={c.title}
              >
                {c.title || 'Sem título'}
              </button>
            </li>
          ))}
          {conversations.data?.length === 0 && (
            <li className="px-3 py-2 text-xs text-slate-500">Nenhuma conversa ainda.</li>
          )}
        </ul>
      </nav>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-8 px-6 py-8">
            {stored.isLoading && (
              <div className="flex justify-center text-indigo-600">
                <Spinner />
              </div>
            )}
            {stored.isError && <ErrorText>{errorMessage(stored.error)}</ErrorText>}
            {turns.length === 0 && !stored.isLoading && (
              <div className="py-20 text-center">
                <h1 className="text-lg font-semibold text-slate-900">
                  Pergunte aos documentos da empresa
                </h1>
                <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
                  As respostas usam só os documentos que você pode ver e citam o trecho de origem.
                  Dados pessoais são mascarados antes de chegar ao modelo.
                </p>
              </div>
            )}
            {turns.map((turn) => (
              <TurnView key={turn.key} turn={turn} onOpenSource={setOpenSource} />
            ))}
            <div ref={bottomRef} />
          </div>
        </div>

        <form onSubmit={onSubmit} className="border-t border-slate-200 bg-white p-4">
          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <div className="flex-1">
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={onKeyDown}
                maxLength={MAX_QUESTION}
                rows={2}
                placeholder="Ex.: Qual o prazo para pedir reembolso de viagem?"
                aria-label="Pergunta"
                className="w-full resize-none rounded-xl border border-slate-300 px-4 py-3 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              />
              {question.length > MAX_QUESTION * 0.9 && (
                <p className="mt-1 text-right text-xs text-slate-500">
                  {question.length}/{MAX_QUESTION}
                </p>
              )}
            </div>
            {streaming ? (
              <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
                Parar
              </Button>
            ) : (
              <Button type="submit" disabled={!question.trim()}>
                Enviar
              </Button>
            )}
          </div>
        </form>
      </section>

      {openSource && (
        <SourcePanel orgId={orgId} source={openSource} onClose={() => setOpenSource(null)} />
      )}
    </div>
  );
}

// useSearchParams (?c= conversation) needs a Suspense boundary when prerendering.
export default function ChatPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Chat />
    </Suspense>
  );
}
