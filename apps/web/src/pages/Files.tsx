import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, FileImage, FileText, MessageSquare, Pencil, Plus, StickyNote, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { FileMeta, Note } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { Markdown } from '../components/Markdown';
import { type FieldDef, RecordForm } from '../components/RecordForm';
import { Async, Button, Confirm, Empty, IconButton, Modal, Page, Tabs } from '../components/ui';
import { useAction, useDebounced, useList } from '../hooks/data';
import { api, messageOf } from '../services/api';
import { toast } from '../stores/toast';
import { ago, fileSize, words } from '../utils/format';
import { opts } from './Tasks';

export const ACCEPT = '.pdf,.docx,.txt,.md,image/png,image/jpeg,image/gif,image/webp';
export function saveBlob(blob: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
const NOTE_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title' },
  { name: 'kind', label: 'Type', type: 'select', options: opts(v.NOTE_KINDS) },
  { name: 'content', label: 'Content', type: 'textarea', rows: 10, hint: 'Markdown is supported' },
  { name: 'url', label: 'Link', type: 'url' },
];

function FileRow({ f }: { f: FileMeta }) {
  const go = useNavigate();
  const [asking, ask] = useState(false);
  const remove = useAction(() => api.files.remove(f._id), ['files'], 'File deleted');
  const Icon = f.mimeType.startsWith('image/') ? FileImage : FileText;
  return (
    <li className="flex items-center gap-2 py-2 pr-2 pl-4">
      <Icon size={20} className="shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1 pl-1">
        <p className="truncate">{f.name}</p>
        <p className="text-sm text-muted">
          {fileSize(f.size)}, {ago(f.createdAt)}
          {f.textStatus === 'failed' && '. Its text could not be read.'}
          {f.textStatus === 'none' && f.mimeType === 'application/pdf' && '. No selectable text (scanned pages).'}
        </p>
      </div>
      <IconButton label={`Ask about ${f.name}`} icon={MessageSquare} onClick={() => go('/assistant', { state: { attach: f } })} />
      <IconButton
        label={`Download ${f.name}`}
        icon={Download}
        onClick={() =>
          void api.files.content(f._id).then(
            (b) => saveBlob(b, f.name),
            (e) => toast(messageOf(e), 'error'),
          )
        }
      />
      <IconButton label={`Delete ${f.name}`} icon={Trash2} onClick={() => ask(true)} />
      {asking && (
        <Confirm
          title="Delete this file?"
          body={`“${f.name}” will be permanently deleted. Conversations that used it stay, without the file.`}
          action="Delete file"
          onConfirm={() => remove.mutate(undefined)}
          onClose={() => ask(false)}
        />
      )}
    </li>
  );
}
function NoteCard({ n }: { n: Note }) {
  const [mode, setMode] = useState<'' | 'view' | 'edit' | 'delete'>('');
  const update = useAction((b: object) => api.notes.update(n._id, b), ['notes'], 'Note saved');
  const remove = useAction(() => api.notes.remove(n._id), ['notes'], 'Note deleted');
  return (
    <li className="card flex min-w-0 flex-col p-4">
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setMode('view')}>
        <span className="block font-medium break-words">{n.title}</span>
        <span className="mt-1 line-clamp-3 text-sm break-words text-muted">{n.content || n.url}</span>
      </button>
      <div className="mt-2 flex items-center text-sm text-muted">
        <span className="flex-1">
          {words(n.kind)}, {ago(n.updatedAt)}
        </span>
        {n.url && (
          <a href={n.url} target="_blank" rel="noopener noreferrer" aria-label={`Open link: ${n.title}`} className="p-2.5 hover:text-ink">
            <ExternalLink size={18} />
          </a>
        )}
        <IconButton label={`Edit ${n.title}`} icon={Pencil} onClick={() => setMode('edit')} />
        <IconButton label={`Delete ${n.title}`} icon={Trash2} onClick={() => setMode('delete')} />
      </div>
      {mode === 'view' && (
        <Modal title={n.title} onClose={() => setMode('')}>
          {n.url && (
            <p className="mb-3 break-all">
              <a className="text-accent underline" href={n.url} target="_blank" rel="noopener noreferrer">
                {n.url}
              </a>
            </p>
          )}
          <Markdown text={n.content} />
        </Modal>
      )}
      {mode === 'edit' && (
        <RecordForm
          title="Edit note"
          fields={NOTE_FIELDS}
          schema={v.noteUpdate}
          initial={n}
          submit={(b) => update.mutateAsync(b)}
          onClose={() => setMode('')}
        />
      )}
      {mode === 'delete' && (
        <Confirm
          title="Delete this note?"
          body={`“${n.title}” will be permanently deleted.`}
          action="Delete note"
          onConfirm={() => remove.mutate(undefined)}
          onClose={() => setMode('')}
        />
      )}
    </li>
  );
}
export function Files() {
  const [tab, setTab] = useState<'files' | 'notes'>('files');
  const [q, setQ] = useState('');
  const term = useDebounced(q);
  const [adding, setAdding] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const files = useQuery({ queryKey: ['files', term], queryFn: () => api.files.list({ q: term, limit: 100 }), placeholderData: (p) => p });
  const notes = useList('notes', { q: term });
  const upload = useAction(
    async (list: File[]) => {
      for (const f of list) await api.files.upload(f);
    },
    ['files'],
    'Uploaded',
  );
  const create = useAction((b: object) => api.notes.create(b), ['notes'], 'Note added');
  return (
    <Page
      title="Files"
      actions={
        <>
          <Tabs
            label="Section"
            value={tab}
            onChange={setTab}
            items={[
              ['files', 'Files'],
              ['notes', 'Notes and links'],
            ]}
          />
          {tab === 'files' ? (
            <Button variant="primary" icon={Upload} busy={upload.isPending} onClick={() => picker.current?.click()}>
              Upload
            </Button>
          ) : (
            <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
              Add note
            </Button>
          )}
        </>
      }
    >
      <input
        ref={picker}
        type="file"
        hidden
        multiple
        accept={ACCEPT}
        aria-label="Choose files"
        onChange={(e) => {
          const l = [...(e.target.files ?? [])];
          e.target.value = '';
          if (l.length) upload.mutate(l);
        }}
      />
      <input
        type="search"
        aria-label="Search"
        placeholder={tab === 'files' ? 'Search files by name' : 'Search notes'}
        className="control mb-3"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {tab === 'files' ? (
        <Async
          query={files}
          isEmpty={(d) => !d.items.length}
          empty={
            <div className="card">
              <Empty icon={FileText} title={term ? 'No matching files' : 'No files yet'}>
                Upload a PDF, DOCX, text file or image, then ask the assistant about it. Files are private to your account.
              </Empty>
            </div>
          }
        >
          {(d) => (
            <ul className="card divide-y">
              {d.items.map((f) => (
                <FileRow key={f._id} f={f} />
              ))}
            </ul>
          )}
        </Async>
      ) : (
        <Async
          query={notes}
          isEmpty={(d) => !d.items.length}
          empty={
            <div className="card">
              <Empty icon={StickyNote} title={term ? 'No matching notes' : 'No notes yet'}>
                Keep notes, drafts, plans and useful links here.
              </Empty>
            </div>
          }
        >
          {(d) => (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {d.items.map((n) => (
                <NoteCard key={n._id} n={n} />
              ))}
            </ul>
          )}
        </Async>
      )}
      {adding && (
        <RecordForm
          title="Add note"
          save="Add note"
          fields={NOTE_FIELDS}
          schema={v.noteCreate}
          initial={{ kind: 'note' }}
          submit={(b) => create.mutateAsync(b)}
          onClose={() => setAdding(false)}
        />
      )}
    </Page>
  );
}
