import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  AudioLines,
  Check,
  Copy,
  FileText,
  ListTodo,
  LoaderCircle,
  MessageSquare,
  Mic,
  PanelLeft,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  SendHorizontal,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { type ClipboardEvent, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { z } from 'zod';
import type { AssistantMode, Conversation, FileMeta, Message } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { Markdown, useCopy } from '../components/Markdown';
import { RecordForm } from '../components/RecordForm';
import { Async, Button, Confirm, Empty, ErrorNote, IconButton, Skeleton } from '../components/ui';
import { ActionCard } from '../features/ActionCard';
import { VoiceMode } from '../features/VoiceMode';
import { useAction, useCapabilities, useDebounced } from '../hooks/data';
import { transcribe, useRecorder, useSpeaker } from '../hooks/useVoice';
import { api, messageOf } from '../services/api';
import { sendChat, stopChat, useChat } from '../stores/chat';
import { useUser, useZone } from '../stores/session';
import { toast } from '../stores/toast';
import { time, when } from '../utils/format';
import { ACCEPT } from './Files';

const MODES: [AssistantMode, string][] = [
  ['general', 'General'],
  ['study', 'Study'],
  ['career', 'Career'],
  ['writing', 'Writing'],
  ['planning', 'Planning'],
];
const STARTERS: Record<AssistantMode, string[]> = {
  general: ['Remind me to study mathematics tomorrow at 6 PM', 'What do I have on this week?', 'Break my biggest goal into tasks'],
  study: ['Make a two-week revision plan for biology', 'Quiz me on photosynthesis', 'Explain recursion with a simple example'],
  career: ['Run a mock interview for a frontend role', 'Help me rewrite my resume summary', 'Suggest a path into data analysis'],
  writing: ['Draft an email asking for a deadline extension', 'Make this paragraph clearer', 'Outline a short report on solar energy'],
  planning: ['Plan my week around my open tasks', 'Which task should I do first today?', 'Build a realistic morning routine'],
};
const TOOLS: Record<string, string> = {
  web_search: 'Searching the web',
  list_tasks: 'Checking your tasks',
  list_events: 'Checking your calendar',
  list_reminders: 'Checking your reminders',
  list_goals: 'Checking your goals',
  list_notes: 'Looking through your notes',
  search_memories: 'Checking saved memories',
  list_files: 'Checking your files',
  read_document: 'Reading your document',
};

function ConversationRow({ c, onPick }: { c: Conversation; onPick: () => void }) {
  const [mode, setMode] = useState<'' | 'rename' | 'delete'>('');
  const { id } = useParams();
  const go = useNavigate();
  const update = useAction((b: object) => api.conversations.update(c._id, b), ['conversations', 'conversation']);
  const remove = useAction(() => api.conversations.remove(c._id), ['conversations', 'actions'], 'Conversation deleted');
  const leave = () => id === c._id && go('/assistant');
  return (
    <li className="group flex items-center rounded-lg focus-within:bg-sunken hover:bg-sunken">
      <NavLink
        to={`/assistant/${c._id}`}
        onClick={onPick}
        className={({ isActive }) =>
          `flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 ${isActive ? 'font-medium text-accent' : ''}`
        }
      >
        {c.pinned && <Pin size={13} className="shrink-0" aria-label="Pinned" />}
        <span className="truncate">{c.title}</span>
      </NavLink>
      <span className={`shrink-0 lg:hidden lg:group-focus-within:flex lg:group-hover:flex ${id === c._id ? 'flex' : 'hidden'}`}>
        <IconButton
          className="size-8!"
          label={c.pinned ? 'Unpin' : 'Pin'}
          icon={c.pinned ? PinOff : Pin}
          onClick={() => update.mutate({ pinned: !c.pinned })}
        />
        <IconButton className="size-8!" label="Rename" icon={Pencil} onClick={() => setMode('rename')} />
        <IconButton
          className="size-8!"
          label={c.status === 'archived' ? 'Restore' : 'Archive'}
          icon={Archive}
          onClick={() => {
            update.mutate({ status: c.status === 'archived' ? 'active' : 'archived' });
            leave();
          }}
        />
        <IconButton className="size-8!" label="Delete" icon={Trash2} onClick={() => setMode('delete')} />
      </span>
      {mode === 'rename' && (
        <RecordForm
          title="Rename conversation"
          fields={[{ name: 'title', label: 'Title' }]}
          schema={z.object({ title: v.conversationUpdate.shape.title.unwrap() })}
          initial={c}
          submit={(b) => update.mutateAsync(b)}
          onClose={() => setMode('')}
        />
      )}
      {mode === 'delete' && (
        <Confirm
          title="Delete this conversation?"
          body={`“${c.title}” and its messages will be permanently deleted. Tasks and memories you approved are kept.`}
          action="Delete conversation"
          onConfirm={() => remove.mutate(undefined, { onSuccess: leave })}
          onClose={() => setMode('')}
        />
      )}
    </li>
  );
}
function Sidebar({ onPick }: { onPick: () => void }) {
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  const term = useDebounced(q);
  const list = useQuery({
    queryKey: ['conversations', term, archived],
    queryFn: () => api.conversations.list({ q: term, status: archived ? 'archived' : 'active', limit: 100 }),
    placeholderData: (p) => p,
  });
  const go = useNavigate();
  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <Button
        icon={Plus}
        onClick={() => {
          go('/assistant');
          onPick();
        }}
      >
        New conversation
      </Button>
      <input
        type="search"
        aria-label="Search conversations"
        placeholder="Search conversations"
        className="control"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto">
        <Async
          query={list}
          isEmpty={(d) => !d.items.length}
          empty={
            <p className="px-3 py-6 text-center text-sm text-muted">
              {term ? 'No matches' : archived ? 'Nothing archived' : 'No conversations yet'}
            </p>
          }
        >
          {(d) => (
            <ul>
              {d.items.map((c) => (
                <ConversationRow key={c._id} c={c} onPick={onPick} />
              ))}
            </ul>
          )}
        </Async>
      </div>
      <Button small variant="ghost" icon={Archive} onClick={() => setArchived(!archived)}>
        {archived ? 'Show active' : 'Show archived'}
      </Button>
    </div>
  );
}
function Attachments({ files }: { files: FileMeta[] }) {
  return (
    files.length > 0 && (
      <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
        {files.map((f) => (
          <span key={f._id} className="inline-flex max-w-60 items-center gap-1.5 rounded-lg border bg-surface px-2.5 py-1 text-sm">
            <FileText size={14} className="shrink-0" aria-hidden />
            <span className="truncate">{f.name}</span>
          </span>
        ))}
      </div>
    )
  );
}
const UserBubble = ({ text, files, at }: { text: string; files: FileMeta[]; at?: string }) => (
  <div className="ml-auto flex max-w-[85%] flex-col items-end">
    <Attachments files={files} />
    {text && <p className="rounded-2xl rounded-br-md bg-accent-soft px-4 py-2.5 break-words whitespace-pre-wrap">{text}</p>}
    {at && <time className="mt-1 text-xs text-muted">{at}</time>}
  </div>
);
function Reply({ m, last, speak, speaking }: { m: Message; last: boolean; speak?: (t: string) => void; speaking: boolean }) {
  const tz = useZone();
  const { copied, copy } = useCopy();
  const { status, error, sources } = m.metadata;
  return (
    <article aria-label="Assistant reply" className="min-w-0 space-y-3">
      {m.content && <Markdown text={m.content} />}
      {status === 'stopped' && <p className="text-sm text-muted">You stopped this reply.</p>}
      {status === 'error' && (
        <ErrorNote
          error={error ?? 'This reply was interrupted.'}
          retry={last ? () => void sendChat({ conversationId: m.conversationId, regenerate: true }) : undefined}
        />
      )}
      {m.actions.map((a) => (
        <ActionCard key={a._id} action={a} />
      ))}
      {!!sources?.length && (
        <details className="text-sm">
          <summary className="text-muted">
            {sources.length} {sources.length === 1 ? 'source' : 'sources'} searched
          </summary>
          <ul className="mt-2 space-y-1.5">
            {sources.map((s) => (
              <li key={s.url} className="min-w-0">
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="break-words text-accent underline">
                  {s.title}
                </a>{' '}
                <span className="text-muted">{s.source}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="-ml-2 flex items-center">
        {m.content && (
          <IconButton label={copied ? 'Copied' : 'Copy reply'} icon={copied ? Check : Copy} onClick={() => void copy(m.content)} />
        )}
        {m.content && speak && (
          <IconButton
            label={speaking ? 'Stop reading' : 'Read aloud'}
            icon={speaking ? Square : Volume2}
            onClick={() => speak(m.content)}
          />
        )}
        {last && status !== 'error' && (
          <IconButton
            label="Regenerate reply"
            icon={RotateCcw}
            onClick={() => void sendChat({ conversationId: m.conversationId, regenerate: true })}
          />
        )}
        <time className="ml-1 text-xs text-muted" title={when(m.createdAt, tz)}>
          {time(m.createdAt, tz)}
        </time>
      </div>
    </article>
  );
}
export function Assistant() {
  const { id } = useParams();
  const go = useNavigate();
  const loc = useLocation();
  const tz = useZone();
  const qc = useQueryClient();
  const user = useUser();
  const caps = useCapabilities();
  const { live, created, error } = useChat();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<FileMeta[]>([]);
  const [uploading, setUploading] = useState(0);
  const [mode, setMode] = useState<AssistantMode>('general');
  const [side, setSide] = useState(false);
  const [voice, setVoice] = useState(false);
  const [hearing, setHearing] = useState(false);
  const thread = useQuery({ queryKey: ['conversation', id], enabled: !!id, queryFn: () => api.conversations.messages(id!) });
  const recorder = useRecorder();
  const speaker = useSpeaker();
  const [reading, setReading] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const idRef = useRef(id);
  idRef.current = id;
  const here = live && (live.conversationId ?? undefined) === id;
  const messages = id ? (thread.data?.messages ?? []) : [];
  useEffect(() => {
    document.title = `${thread.data?.conversation.title ?? 'Assistant'} · Personal Assistant`;
  }, [thread.data]);
  useEffect(() => {
    if (id && thread.data) setMode(thread.data.conversation.mode);
  }, [id, thread.data]);

  // A new conversation gets its address as soon as the server creates it.
  useEffect(() => {
    if (!created) return;
    if (!id) go(`/assistant/${created}`, { replace: true });
    useChat.setState({ created: null });
  }, [created, id, go]);
  useEffect(() => {
    const attach = (loc.state as { attach?: FileMeta } | null)?.attach;
    if (!attach) return;
    setFiles((f) => (f.some((x) => x._id === attach._id) ? f : [...f, attach]));
    go(loc.pathname, { replace: true, state: null });
  }, [loc, go]);
  useEffect(() => {
    follow.current = true;
  }, [id]);
  useEffect(() => {
    if (follow.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages.length, live?.text, live?.actions.length, live?.question, id]);
  useEffect(() => {
    if (!error?.draft || (error.conversationId ?? undefined) !== id) return;
    setText((t) => t || error.draft);
    setFiles((f) => (f.length ? f : error.attachments));
  }, [error, id]);
  useEffect(() => {
    const el = box.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }
  }, [text]);

  const readAloud = async (m: { _id: string; content: string }) => {
    setReading(m._id);
    try {
      await speaker.speak(m.content);
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setReading((r) => (r === m._id ? '' : r));
    }
  };

  async function send(content: string, inputMethod: 'text' | 'voice' = 'text', autoSpeak = true) {
    const attachments = files;
    setText('');
    setFiles([]);
    follow.current = true;
    const m = await sendChat({ conversationId: idRef.current, content: content.trim(), attachments, mode, inputMethod });
    if (m && autoSpeak && caps?.tts.available && user.preferences.voice.autoSpeak) void readAloud(m);
    return m;
  }
  const submit = () => {
    if ((text.trim() || files.length) && !live && !uploading) void send(text);
  };
  async function add(list: File[]) {
    const room = list.slice(0, 5 - files.length);
    if (room.length < list.length) toast('You can attach up to 5 files per message.', 'error');
    for (const f of room) {
      setUploading((n) => n + 1);
      try {
        const saved = await api.files.upload(f);
        setFiles((x) => [...x, saved]);
        void qc.invalidateQueries({ queryKey: ['files'] });
      } catch (e) {
        toast(`${f.name}: ${messageOf(e)}`, 'error');
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }
  async function dictate() {
    if (recorder.recording) return recorder.stop();
    try {
      const audio = await recorder.record(false);
      if (!audio) return;
      setHearing(true);
      const said = await transcribe(audio);
      if (said) setText((t) => (t ? `${t} ${said}` : said));
      else toast('No speech was recognized. Try again.', 'error');
      box.current?.focus();
    } catch (e) {
      toast(e instanceof Error && e.name === 'Error' ? e.message : messageOf(e), 'error');
    } finally {
      setHearing(false);
    }
  }
  const ai = caps?.ai.available;
  const canTalk = caps?.stt.available && caps.tts.available;
  const empty = !messages.length && !here;

  return (
    <div className="flex h-full">
      <aside className="hidden w-72 shrink-0 border-r lg:block">
        <Sidebar onPick={() => {}} />
      </aside>
      {side && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setSide(false)}>
          <div role="dialog" aria-label="Conversations" className="h-full w-[min(20rem,85vw)] bg-bg" onClick={(e) => e.stopPropagation()}>
            <Sidebar onPick={() => setSide(false)} />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <IconButton label="Conversations" icon={PanelLeft} className="lg:hidden" onClick={() => setSide(true)} />
          <h1 className="min-w-0 flex-1 truncate font-semibold">{id ? (thread.data?.conversation.title ?? '') : 'New conversation'}</h1>
          <select
            aria-label="Assistant mode"
            className="control w-auto! py-1.5!"
            value={mode}
            onChange={(e) => setMode(e.target.value as AssistantMode)}
          >
            {MODES.map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div
          ref={scroller}
          onScroll={(e) => {
            const s = e.currentTarget;
            follow.current = s.scrollHeight - s.scrollTop - s.clientHeight < 80;
          }}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto max-w-3xl space-y-7 px-4 py-6">
            {id &&
              !thread.data &&
              !here &&
              (thread.error ? <ErrorNote error={thread.error} retry={() => void thread.refetch()} /> : <Skeleton rows={4} />)}
            {!id &&
              empty &&
              (ai === false ? (
                <Empty icon={MessageSquare} title="The assistant isn’t connected yet">
                  Set AI_PROVIDER and its key in the server’s configuration, then restart it. Replies always come from a real AI model, so
                  there is nothing to show until then.
                </Empty>
              ) : (
                <div className="pt-[8vh]">
                  <h2 className="text-xl font-semibold">What would you like to get done?</h2>
                  <p className="mt-1 text-muted">
                    I can prepare tasks, reminders and plans. Nothing is saved or sent until you approve it.
                  </p>
                  <div className="mt-5 space-y-2">
                    {STARTERS[mode].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setText(s);
                          box.current?.focus();
                        }}
                        className="card flex w-full items-center gap-3 px-4 py-3 text-left hover:border-accent"
                      >
                        <ListTodo size={16} className="shrink-0 text-muted" aria-hidden />
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <UserBubble key={m._id} text={m.content} files={m.attachments} at={time(m.createdAt, tz)} />
              ) : (
                <Reply
                  key={m._id}
                  m={m}
                  last={i === messages.length - 1 && !live}
                  speaking={reading === m._id}
                  speak={caps?.tts.available ? () => (reading === m._id ? speaker.stop() : void readAloud(m)) : undefined}
                />
              ),
            )}
            {here && (
              <>
                {live.question !== null &&
                  !messages.some((m, i) => i >= messages.length - 1 && m.role === 'user' && m.content === live.question) && (
                    <UserBubble text={live.question} files={live.attachments} />
                  )}
                <article aria-label="Assistant reply" aria-busy className="space-y-3">
                  {live.text && <Markdown text={live.text} />}
                  {live.actions.map((a) => (
                    <ActionCard key={a._id} action={a} />
                  ))}
                  <p role="status" className="flex items-center gap-2 text-sm text-muted">
                    <LoaderCircle size={15} className="animate-spin" aria-hidden />
                    {live.tool ? (TOOLS[live.tool] ?? 'Preparing something for your approval') : live.text ? 'Writing' : 'Thinking'}
                  </p>
                </article>
              </>
            )}
            {error && (error.conversationId ?? undefined) === id && <ErrorNote error={error.message} />}
          </div>
        </div>
        <div className="mx-auto w-full max-w-3xl px-3 pb-3">
          {voice ? (
            <VoiceMode send={(t) => send(t, 'voice', false)} onClose={() => setVoice(false)} />
          ) : (
            <div
              className="card p-2 focus-within:border-accent"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files.length) void add([...e.dataTransfer.files]);
              }}
            >
              {(files.length > 0 || uploading > 0) && (
                <div className="flex flex-wrap gap-1.5 px-1 pb-2">
                  {files.map((f) => (
                    <span key={f._id} className="inline-flex max-w-60 items-center gap-1 rounded-lg bg-sunken py-0.5 pl-2.5 text-sm">
                      <span className="truncate">{f.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${f.name}`}
                        className="p-1.5"
                        onClick={() => setFiles(files.filter((x) => x !== f))}
                      >
                        <X size={14} />
                      </button>
                    </span>
                  ))}
                  {uploading > 0 && (
                    <span role="status" className="inline-flex items-center gap-1.5 text-sm text-muted">
                      <LoaderCircle size={14} className="animate-spin" />
                      Uploading
                    </span>
                  )}
                </div>
              )}
              <textarea
                ref={box}
                rows={1}
                aria-label="Message"
                placeholder={
                  recorder.recording
                    ? 'Recording. Press the microphone to finish.'
                    : hearing
                      ? 'Turning speech into text'
                      : 'Message the assistant'
                }
                disabled={ai === false}
                className="block max-h-[200px] w-full resize-none bg-transparent px-2 py-1.5 text-base outline-none"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                }}
                onPaste={(e: ClipboardEvent) => {
                  const f = [...e.clipboardData.files];
                  if (f.length) {
                    e.preventDefault();
                    void add(f);
                  }
                }}
              />
              <div className="flex items-center">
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
                    void add(l);
                  }}
                />
                <IconButton
                  label="Attach files"
                  icon={Paperclip}
                  disabled={ai === false || files.length >= 5}
                  onClick={() => picker.current?.click()}
                />
                <IconButton
                  label={
                    !caps?.stt.available ? 'Voice typing is not set up on this server' : recorder.recording ? 'Finish recording' : 'Dictate'
                  }
                  icon={recorder.recording ? Square : Mic}
                  active={recorder.recording}
                  disabled={!caps?.stt.available || hearing || !ai}
                  onClick={() => void dictate()}
                />
                <IconButton
                  label={canTalk ? 'Voice conversation' : 'Voice conversation is not set up on this server'}
                  icon={AudioLines}
                  disabled={!canTalk || !!live || !ai}
                  onClick={() => {
                    speaker.stop();
                    setVoice(true);
                  }}
                />
                <span className="flex-1" />
                {live ? (
                  <Button icon={Square} onClick={stopChat}>
                    Stop
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    icon={SendHorizontal}
                    aria-label="Send"
                    disabled={(!text.trim() && !files.length) || uploading > 0 || !ai}
                    onClick={submit}
                  >
                    Send
                  </Button>
                )}
              </div>
            </div>
          )}
          <p className="mt-2 text-center text-xs text-muted">The assistant can make mistakes. Check important details.</p>
        </div>
      </div>
    </div>
  );
}
