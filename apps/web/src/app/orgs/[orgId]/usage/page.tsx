'use client';

import type { UsageDay, UsageReport } from '@knowgate/shared';
import { useState } from 'react';
import { AdminOnly } from '@/components/app-shell';
import { formatDate, formatNumber, formatUsd } from '@/components/format';
import { useCurrentOrg } from '@/components/org-context';
import { Badge, Card, CardHeader, cx, ErrorText, PageHeader, Spinner } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useUsage } from '@/lib/queries';

const PERIODS = [7, 30, 90] as const;
const KIND_LABEL: Record<UsageDay['kind'], string> = {
  CHAT: 'Chat (Claude)',
  EMBEDDING: 'Embeddings (Voyage)',
  CONTEXTUALIZE: 'Contextualização (Claude)',
};
/** Kinds that count against the daily limit (same rule as the API). */
const LIMITED = new Set<UsageDay['kind']>(['CHAT', 'CONTEXTUALIZE']);

interface DayTotal {
  date: string;
  claudeTokens: number;
  costUsd: number;
}

/** Every day of the period (zeros included), so the x axis has no gaps. */
function dailyTotals(report: UsageReport, days: number): DayTotal[] {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: report.timeZone }).format(new Date());
  const noon = Date.parse(`${today}T12:00:00Z`);
  const totals = new Map<string, DayTotal>();
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(noon - i * 86_400_000).toISOString().slice(0, 10);
    totals.set(date, { date, claudeTokens: 0, costUsd: 0 });
  }
  for (const row of report.days) {
    const total = totals.get(row.date);
    if (!total) continue;
    total.costUsd += row.costUsd;
    if (LIMITED.has(row.kind)) total.claudeTokens += row.inputTokens + row.outputTokens;
  }
  return [...totals.values()];
}

const shortDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

function LimitMeter({ report }: { report: UsageReport }) {
  const { usedTokens, remainingTokens, resetsAt } = report.today;
  const ratio = report.dailyTokenLimit > 0 ? usedTokens / report.dailyTokenLimit : 1;
  // Severity is carried by the fill and always repeated as text (never color alone).
  const level = ratio >= 1 ? 'over' : ratio >= 0.75 ? 'high' : 'ok';
  const fill = { ok: 'bg-indigo-600', high: 'bg-amber-500', over: 'bg-red-600' }[level];
  const track = { ok: 'bg-indigo-100', high: 'bg-amber-100', over: 'bg-red-100' }[level];

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500">Tokens do Claude hoje</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight">
            {formatNumber(usedTokens)}{' '}
            <span className="text-base font-normal text-slate-500">
              de {formatNumber(report.dailyTokenLimit)}
            </span>
          </p>
        </div>
        {level === 'over' ? (
          <Badge tone="red">⛔ Limite atingido</Badge>
        ) : level === 'high' ? (
          <Badge tone="amber">⚠ Perto do limite</Badge>
        ) : (
          <Badge tone="green">✓ Dentro do limite</Badge>
        )}
      </div>
      <div
        className={cx('mt-4 h-2 overflow-hidden rounded-full', track)}
        role="meter"
        aria-label="Uso do limite diário"
        aria-valuemin={0}
        aria-valuemax={report.dailyTokenLimit}
        aria-valuenow={Math.min(usedTokens, report.dailyTokenLimit)}
      >
        <div
          className={cx('h-full rounded-full', fill)}
          style={{ width: `${Math.min(100, ratio * 100)}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {level === 'over'
          ? 'Novas perguntas recebem erro 429 até a renovação.'
          : `${formatNumber(remainingTokens)} tokens restantes.`}{' '}
        Renova em {formatDate(resetsAt)} ({report.timeZone}).
      </p>
    </Card>
  );
}

function DailyChart({ totals }: { totals: DayTotal[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...totals.map((d) => d.claudeTokens));
  const hovered = active === null ? null : totals[active];
  const labelEvery = Math.ceil(totals.length / 8);

  return (
    <Card>
      <CardHeader
        title="Tokens do Claude por dia"
        description="Entrada (inclusive cache) + saída: o que conta para o limite."
      />
      <div className="relative px-5 pt-6 pb-4">
        <div className="mb-1 flex justify-between text-xs text-slate-500">
          <span>{formatNumber(max)}</span>
        </div>
        <div className="relative h-44 border-b border-slate-300">
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-slate-200" />
          <div
            className="absolute inset-0 flex items-end gap-0.5"
            onMouseLeave={() => setActive(null)}
          >
            {totals.map((day, i) => (
              // The whole column is the hit target, not only the painted bar.
              <button
                key={day.date}
                type="button"
                className="group flex h-full min-w-0 flex-1 items-end focus-visible:outline-none"
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                aria-label={`${shortDate(day.date)}: ${formatNumber(day.claudeTokens)} tokens, ${formatUsd(day.costUsd)}`}
              >
                <span
                  className={cx(
                    'block w-full rounded-t',
                    day.claudeTokens > 0
                      ? 'bg-indigo-500 group-hover:bg-indigo-400 group-focus-visible:bg-indigo-400'
                      : '',
                    active === i && 'ring-2 ring-indigo-300',
                  )}
                  style={{ height: `${(day.claudeTokens / max) * 100}%` }}
                />
              </button>
            ))}
          </div>
          {hovered && active !== null && (
            <div
              className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
              style={{ left: `${((active + 0.5) / totals.length) * 100}%` }}
            >
              <p className="font-medium text-slate-900">{shortDate(hovered.date)}</p>
              <p className="text-slate-600">{formatNumber(hovered.claudeTokens)} tokens</p>
              <p className="text-slate-600">{formatUsd(hovered.costUsd)} (todos os tipos)</p>
            </div>
          )}
        </div>
        <div className="mt-1.5 flex gap-0.5 text-[10px] text-slate-500">
          {totals.map((day, i) => (
            <span key={day.date} className="min-w-0 flex-1 text-center">
              {i % labelEvery === 0 || i === totals.length - 1 ? shortDate(day.date) : ''}
            </span>
          ))}
        </div>
      </div>
    </Card>
  );
}

function UsageTable({ report }: { report: UsageReport }) {
  const rows = [...report.days].reverse();
  return (
    <Card>
      <CardHeader
        title="Detalhe por dia e tipo"
        description={`Custo total no período: ${formatUsd(report.totalCostUsd)}`}
      />
      {rows.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">Nenhum uso registrado no período.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 text-xs text-slate-500 uppercase">
            <tr>
              <th className="px-5 py-3 font-medium">Dia</th>
              <th className="px-5 py-3 font-medium">Tipo</th>
              <th className="px-5 py-3 text-right font-medium">Entrada</th>
              <th className="px-5 py-3 text-right font-medium">Saída</th>
              <th className="px-5 py-3 text-right font-medium">Chamadas</th>
              <th className="px-5 py-3 text-right font-medium">Custo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {rows.map((row) => (
              <tr key={`${row.date}-${row.kind}`}>
                <td className="px-5 py-2.5">{shortDate(row.date)}</td>
                <td className="px-5 py-2.5 text-slate-600">{KIND_LABEL[row.kind]}</td>
                <td className="px-5 py-2.5 text-right">{formatNumber(row.inputTokens)}</td>
                <td className="px-5 py-2.5 text-right">{formatNumber(row.outputTokens)}</td>
                <td className="px-5 py-2.5 text-right">{formatNumber(row.events)}</td>
                <td className="px-5 py-2.5 text-right">{formatUsd(row.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Usage() {
  const { orgId } = useCurrentOrg();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const usage = useUsage(orgId, days);

  return (
    <main className="mx-auto max-w-5xl px-8 py-8">
      <div className="flex items-start justify-between gap-4">
        <PageHeader
          title="Uso e custo"
          description="Custos estimados a preço de tabela, em dólares."
        />
        <div
          className="flex rounded-lg border border-slate-200 bg-white p-0.5"
          role="group"
          aria-label="Período"
        >
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={days === p}
              onClick={() => setDays(p)}
              className={cx(
                'rounded-md px-3 py-1 text-sm',
                days === p
                  ? 'bg-indigo-50 font-medium text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-50',
              )}
            >
              {p} dias
            </button>
          ))}
        </div>
      </div>
      {usage.isLoading ? (
        <Spinner className="text-indigo-600" />
      ) : usage.isError ? (
        <ErrorText>{errorMessage(usage.error)}</ErrorText>
      ) : usage.data ? (
        <div className="space-y-6">
          <LimitMeter report={usage.data} />
          <DailyChart totals={dailyTotals(usage.data, days)} />
          <UsageTable report={usage.data} />
        </div>
      ) : null}
    </main>
  );
}

export default function UsagePage() {
  return (
    <AdminOnly>
      <Usage />
    </AdminOnly>
  );
}
