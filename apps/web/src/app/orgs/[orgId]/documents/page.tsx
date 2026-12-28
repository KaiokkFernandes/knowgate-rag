'use client';

import type { DocumentStatus } from '@knowgate/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { formatDate } from '@/components/format';
import { useCurrentOrg } from '@/components/org-context';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Spinner,
} from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { keys, useDocuments, useTeams } from '@/lib/queries';
import type { DocumentView, Team } from '@/lib/types';

/** Mirrors the API limits, so the user gets the error before uploading the file. */
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPTED = ['.pdf', '.md', '.markdown', '.txt'];

const STATUS: Record<DocumentStatus, { label: string; tone: 'slate' | 'amber' | 'green' | 'red' }> =
  {
    PENDING: { label: 'Na fila', tone: 'slate' },
    PROCESSING: { label: 'Processando', tone: 'amber' },
    READY: { label: 'Pronto', tone: 'green' },
    FAILED: { label: 'Falhou', tone: 'red' },
  };

function UploadForm({ orgId, teams }: { orgId: string; teams: Team[] }) {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState<'ORG' | 'TEAMS'>('ORG');
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: (form: FormData) => api.upload<DocumentView>(`/orgs/${orgId}/documents`, form),
    onSuccess: () => {
      setFile(null);
      setTitle('');
      setVisibility('ORG');
      setTeamIds([]);
      if (fileRef.current) fileRef.current.value = '';
      void queryClient.invalidateQueries({ queryKey: keys.documents(orgId) });
    },
  });

  function onFile(selected: File | null) {
    setFile(selected);
    upload.reset();
    if (!selected) return setLocalError(null);
    const extension = selected.name.slice(selected.name.lastIndexOf('.')).toLowerCase();
    if (!ACCEPTED.includes(extension)) setLocalError('Envie PDF, Markdown (.md) ou texto (.txt).');
    else if (selected.size > MAX_BYTES) setLocalError('O arquivo passa do limite de 10 MB.');
    else setLocalError(null);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!file || localError) return;
    if (visibility === 'TEAMS' && teamIds.length === 0) {
      setLocalError('Escolha pelo menos um time.');
      return;
    }
    const form = new FormData();
    form.append('file', file);
    if (title.trim()) form.append('title', title.trim());
    form.append('visibility', visibility);
    // Repeated multipart field: the API reads it as a list.
    for (const id of teamIds) form.append('teamIds', id);
    upload.mutate(form);
  }

  return (
    <Card className="mb-6">
      <CardHeader
        title="Enviar documento"
        description="PDF, Markdown ou TXT até 10 MB. CPF, CNPJ, e-mail e telefone são mascarados antes de serem armazenados."
      />
      <form onSubmit={onSubmit} className="grid gap-4 p-5 md:grid-cols-2">
        <Field label="Arquivo">
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPTED.join(',')}
            onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-indigo-700 hover:file:bg-indigo-100"
          />
        </Field>
        <Field label="Título" hint="Opcional: por padrão, o nome do arquivo.">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </Field>
        <fieldset className="space-y-2 md:col-span-2">
          <legend className="text-sm font-medium text-slate-700">Quem pode ver</legend>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={visibility === 'ORG'}
                onChange={() => setVisibility('ORG')}
              />
              Toda a organização
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={visibility === 'TEAMS'}
                onChange={() => setVisibility('TEAMS')}
                disabled={teams.length === 0}
              />
              Só times específicos
              {teams.length === 0 && (
                <span className="text-xs text-slate-500">(crie um time antes)</span>
              )}
            </label>
          </div>
          {visibility === 'TEAMS' && (
            <div className="flex flex-wrap gap-2 pt-1">
              {teams.map((team) => {
                const checked = teamIds.includes(team.id);
                return (
                  <label
                    key={team.id}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm has-checked:border-indigo-300 has-checked:bg-indigo-50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setTeamIds((ids) =>
                          checked ? ids.filter((id) => id !== team.id) : [...ids, team.id],
                        )
                      }
                    />
                    {team.name}
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
        <div className="space-y-3 md:col-span-2">
          <ErrorText>
            {localError ?? (upload.isError ? errorMessage(upload.error) : null)}
          </ErrorText>
          <Button type="submit" disabled={!file || !!localError || upload.isPending}>
            {upload.isPending ? 'Enviando…' : 'Enviar'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function DocumentRow({
  doc,
  orgId,
  isAdmin,
  teamNames,
}: {
  doc: DocumentView;
  orgId: string;
  isAdmin: boolean;
  teamNames: Map<string, string>;
}) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.documents(orgId) });
  const remove = useMutation({
    mutationFn: () => api.delete(`/orgs/${orgId}/documents/${doc.id}`),
    onSuccess: invalidate,
  });
  const reprocess = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/documents/${doc.id}/reprocess`),
    onSuccess: invalidate,
  });
  const status = STATUS[doc.status];
  const error = remove.error ?? reprocess.error;

  return (
    <tr className="align-top">
      <td className="px-5 py-3">
        <p className="font-medium text-slate-900">{doc.title}</p>
        <p className="text-xs text-slate-500">
          {doc.sourceType} · {doc.chunkCount} trechos · {formatDate(doc.createdAt)}
        </p>
        {error && <p className="mt-1 text-xs text-red-600">{errorMessage(error)}</p>}
      </td>
      <td className="px-5 py-3 text-sm text-slate-600">
        {doc.visibility === 'ORG'
          ? 'Toda a organização'
          : doc.teamIds.map((id) => teamNames.get(id) ?? 'time removido').join(', ') || 'Só admins'}
      </td>
      <td className="px-5 py-3">
        <span className="inline-flex items-center gap-1.5">
          <Badge tone={status.tone}>{status.label}</Badge>
          {(doc.status === 'PENDING' || doc.status === 'PROCESSING') && (
            <Spinner className="size-3 text-amber-600" />
          )}
        </span>
      </td>
      {isAdmin && (
        <td className="px-5 py-3 text-right whitespace-nowrap">
          {doc.status === 'FAILED' && (
            <Button
              size="sm"
              variant="secondary"
              className="mr-2"
              onClick={() => reprocess.mutate()}
              disabled={reprocess.isPending}
            >
              Reprocessar
            </Button>
          )}
          <Button
            size="sm"
            variant="danger"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm(`Excluir "${doc.title}" e todos os seus trechos?`))
                remove.mutate();
            }}
          >
            Excluir
          </Button>
        </td>
      )}
    </tr>
  );
}

export default function DocumentsPage() {
  const { orgId, isAdmin } = useCurrentOrg();
  const documents = useDocuments(orgId);
  const teams = useTeams(orgId);
  const teamNames = new Map((teams.data ?? []).map((t) => [t.id, t.name]));

  return (
    <main className="mx-auto max-w-5xl px-8 py-8">
      <PageHeader
        title="Documentos"
        description={
          isAdmin
            ? 'Você vê todos os documentos da organização.'
            : 'Documentos da organização e dos seus times.'
        }
      />
      {isAdmin && <UploadForm orgId={orgId} teams={teams.data ?? []} />}
      <Card>
        {documents.isLoading ? (
          <div className="p-5 text-indigo-600">
            <Spinner />
          </div>
        ) : documents.isError ? (
          <div className="p-5">
            <ErrorText>{errorMessage(documents.error)}</ErrorText>
          </div>
        ) : documents.data?.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">
            {isAdmin
              ? 'Nenhum documento ainda. Envie o primeiro acima.'
              : 'Nenhum documento disponível para você.'}
          </p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3 font-medium">Documento</th>
                <th className="px-5 py-3 font-medium">Visível para</th>
                <th className="px-5 py-3 font-medium">Status</th>
                {isAdmin && <th className="px-5 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {documents.data?.map((doc) => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  orgId={orgId}
                  isAdmin={isAdmin}
                  teamNames={teamNames}
                />
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </main>
  );
}
