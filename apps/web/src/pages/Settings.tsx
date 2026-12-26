import { useQuery } from '@tanstack/react-query';
import { Camera, Download, LogOut, Trash2, UserRound } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Preferences, User } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { Async, Button, Field, Modal, Page, Switch, Tabs } from '../components/ui';
import { useAction, useCapabilities } from '../hooks/data';
import { api, endSession, messageOf } from '../services/api';
import { useSession, useUser } from '../stores/session';
import { toast } from '../stores/toast';
import { ago, words } from '../utils/format';
import { saveBlob } from './Files';

const TABS = [
  ['profile', 'Profile'],
  ['appearance', 'Appearance'],
  ['notifications', 'Notifications'],
  ['ai', 'Assistant'],
  ['voice', 'Voice'],
  ['connections', 'Connections'],
  ['security', 'Security'],
  ['privacy', 'Privacy'],
] as const;
type Tab = (typeof TABS)[number][0];
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="card mb-5 p-5">
    <h2 className="mb-3 text-lg font-semibold">{title}</h2>
    {children}
  </section>
);

function useSave(done?: string) {
  return useAction(
    async (b: object) => {
      const u = await api.user.update(b);
      useSession.getState().set(u);
      return u;
    },
    ['reminders', 'events', 'tasks'],
    done,
  );
}
type PrefPatch = { [K in keyof Preferences]?: Preferences[K] extends object ? Partial<Preferences[K]> : Preferences[K] };
const usePrefs = () => {
  const save = useSave();
  return { prefs: useUser().preferences, set: (p: PrefPatch) => save.mutate({ preferences: p }), busy: save.isPending };
};

function Avatar({ user }: { user: User }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!user.profileImage) return setUrl('');
    let u = '';
    let on = true;
    void api.files.content(user.profileImage).then(
      (b) => {
        if (on) setUrl((u = URL.createObjectURL(b)));
      },
      () => {},
    );
    return () => {
      on = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [user.profileImage]);
  return url ? (
    <img src={url} alt="" className="size-16 rounded-full object-cover" />
  ) : (
    <span className="flex size-16 items-center justify-center rounded-full bg-sunken text-muted">
      <UserRound size={26} aria-hidden />
    </span>
  );
}
function Profile() {
  const user = useUser();
  const save = useSave('Profile saved');
  const picker = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(user.name);
  const [lang, setLang] = useState(user.preferredLanguage);
  const [tz, setTz] = useState(user.timezone);
  const photo = async (f: File) => {
    try {
      save.mutate({ profileImage: (await api.files.upload(f))._id });
    } catch (e) {
      toast(messageOf(e), 'error');
    }
  };
  return (
    <Section title="Profile">
      <div className="mb-5 flex items-center gap-4">
        <Avatar user={user} />
        <input
          ref={picker}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Choose a photo"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void photo(f);
          }}
        />
        <Button icon={Camera} onClick={() => picker.current?.click()}>
          Change photo
        </Button>
        {user.profileImage && (
          <Button variant="ghost" onClick={() => save.mutate({ profileImage: null })}>
            Remove
          </Button>
        )}
      </div>
      <form
        className="max-w-md space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name, preferredLanguage: lang, timezone: tz });
        }}
      >
        <Field label="Full name">
          {(a) => (
            <input
              className="control"
              required
              maxLength={80}
              autoComplete="name"
              {...a}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label="Email" hint={user.emailVerified ? 'Verified' : 'Not verified yet'}>
          {(a) => <input className="control" readOnly {...a} value={user.email} />}
        </Field>
        <Field label="Preferred language" hint="The assistant replies in this language">
          {(a) => <input className="control" list="langs" maxLength={40} {...a} value={lang} onChange={(e) => setLang(e.target.value)} />}
        </Field>
        <datalist id="langs">
          {['English', 'Hindi', 'Punjabi', 'Spanish', 'French', 'German', 'Arabic', 'Portuguese', 'Japanese', 'Chinese'].map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
        <Field label="Time zone" hint="Used for every date, reminder and event">
          {(a) => (
            <select className="control" {...a} value={tz} onChange={(e) => setTz(e.target.value)}>
              {[...new Set([user.timezone, 'UTC', ...Intl.supportedValuesOf('timeZone')])].map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
          )}
        </Field>
        <Button type="submit" variant="primary" busy={save.isPending}>
          Save profile
        </Button>
      </form>
    </Section>
  );
}
function Appearance() {
  const { prefs, set } = usePrefs();
  return (
    <Section title="Appearance">
      <p className="mb-1.5 text-sm font-medium">Theme</p>
      <div className="mb-3 w-fit">
        <Tabs
          label="Theme"
          value={prefs.theme}
          onChange={(theme) => set({ theme })}
          items={[
            ['system', 'Match device'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]}
        />
      </div>
      <div className="divide-y">
        <Switch label="Larger text" checked={prefs.largeText} onChange={(largeText) => set({ largeText })} />
        <Switch label="Reduce motion" checked={prefs.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} />
      </div>
    </Section>
  );
}
function NotificationSettings() {
  const {
    prefs: { notifications: n },
    set,
  } = usePrefs();
  const user = useUser();
  const caps = useCapabilities();
  const toggle = (k: keyof typeof n) => (x: boolean) => set({ notifications: { [k]: x } });
  const browser = async (on: boolean) => {
    if (on && !('Notification' in window)) return toast('This browser does not support notifications.', 'error');
    if (on && (await Notification.requestPermission()) !== 'granted')
      return toast('Notifications are blocked. Allow them in your browser’s site settings.', 'error');
    set({ notifications: { browser: on } });
  };
  return (
    <>
      <Section title="Where to notify you">
        <div className="divide-y">
          <Switch label="In the app" checked={n.inApp} onChange={toggle('inApp')} />
          <Switch
            label="Email"
            hint={
              caps && !caps.email.available
                ? 'Email is not set up on this server, so none will be sent.'
                : user.emailVerified
                  ? user.email
                  : 'Verify your email address to receive these.'
            }
            checked={n.email}
            onChange={toggle('email')}
          />
          <Switch
            label="Browser notifications"
            hint="Shown while the app is open in a tab, even in the background. Uses in-app notifications."
            checked={n.browser}
            disabled={!n.inApp}
            onChange={(x) => void browser(x)}
          />
        </div>
      </Section>
      <Section title="What to notify you about">
        <div className="divide-y">
          <Switch label="Reminders" checked={n.reminders} onChange={toggle('reminders')} />
          <Switch label="Tasks due within an hour" checked={n.tasks} onChange={toggle('tasks')} />
          <Switch label="Events starting in 15 minutes" checked={n.events} onChange={toggle('events')} />
          <Switch label="Goals due within a day" checked={n.goals} onChange={toggle('goals')} />
        </div>
        <p className="mt-3 text-sm text-muted">Security alerts about your account always appear in the app.</p>
      </Section>
    </>
  );
}
function Ai() {
  const { prefs, set, busy } = usePrefs();
  const [custom, setCustom] = useState(prefs.customInstructions);
  return (
    <>
      <Section title="Response style">
        <Field label="Style">
          {(a) => (
            <select
              className="control max-w-xs"
              {...a}
              value={prefs.responseStyle}
              onChange={(e) => set({ responseStyle: e.target.value as Preferences['responseStyle'] })}
            >
              {v.RESPONSE_STYLES.map((s) => (
                <option key={s} value={s}>
                  {words(s)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            set({ customInstructions: custom });
          }}
        >
          <Field label="Standing instructions" hint="Applied to every conversation, for example “Use metric units”.">
            {(a) => (
              <textarea className="control" rows={4} maxLength={1000} {...a} value={custom} onChange={(e) => setCustom(e.target.value)} />
            )}
          </Field>
          <Button type="submit" busy={busy} disabled={custom === prefs.customInstructions}>
            Save instructions
          </Button>
        </form>
      </Section>
      <Section title="Memory">
        <p className="text-muted">See, correct or delete what the assistant remembers, or turn memory off.</p>
        <Link to="/memory" className="mt-3 inline-block font-medium text-accent underline underline-offset-2">
          Open memory settings
        </Link>
      </Section>
    </>
  );
}
function Voice() {
  const {
    prefs: { voice },
    set,
  } = usePrefs();
  const caps = useCapabilities();
  const [speed, setSpeed] = useState(voice.speed);
  if (caps && !caps.tts.available)
    return (
      <Section title="Voice">
        <p className="text-muted">
          Voice output isn’t set up on this server. Add a text-to-speech provider to its configuration to choose a voice.
        </p>
      </Section>
    );
  const commit = () => speed !== voice.speed && set({ voice: { speed } });
  return (
    <Section title="Voice">
      <div className="max-w-md space-y-4">
        <Field label="Assistant voice">
          {(a) => (
            <select className="control" {...a} value={voice.voice} onChange={(e) => set({ voice: { voice: e.target.value } })}>
              {caps?.tts.voices.map((x) => (
                <option key={x} value={x}>
                  {words(x)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={`Speed: ${speed}×`}>
          {(a) => (
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.1}
              className="w-full accent-(--accent)"
              {...a}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              onPointerUp={commit}
              onKeyUp={commit}
            />
          )}
        </Field>
        <Switch
          label="Read replies aloud automatically"
          checked={voice.autoSpeak}
          onChange={(autoSpeak) => set({ voice: { autoSpeak } })}
        />
      </div>
    </Section>
  );
}
function Connections() {
  const caps = useCapabilities();
  const rows = caps
    ? ([
        ['AI assistant', caps.ai.available, caps.ai.model],
        ['Web search', caps.search.available, caps.search.provider],
        ['Voice input', caps.stt.available, null],
        ['Voice output', caps.tts.available, null],
        ['Memory matching by meaning', caps.semanticMemory.available, null],
        ['Email delivery', caps.email.available, null],
      ] as const)
    : [];
  return (
    <>
      <Section title="Services on this server">
        <ul className="divide-y">
          {rows.map(([n, ok, d]) => (
            <li key={n} className="flex justify-between gap-4 py-2.5">
              <span>{n}</span>
              <span className={ok ? 'text-accent' : 'text-muted'}>{ok ? `Connected${d ? `: ${d}` : ''}` : 'Not set up'}</span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Your connected apps">
        <p className="text-muted">
          You haven’t authorized any outside accounts. Connecting your own calendar, email or cloud storage isn’t available in this version.
        </p>
      </Section>
    </>
  );
}
function Security() {
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: api.auth.sessions });
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const change = useAction(
    () => api.auth.changePassword({ currentPassword: cur, newPassword: next }),
    ['sessions'],
    'Password changed. Other devices were signed out.',
  );
  const revoke = useAction((id: string) => api.auth.revokeSession(id), ['sessions'], 'Device signed out');
  const out = (all: boolean) => void api.auth.logout(all).then(endSession, (e) => toast(messageOf(e), 'error'));
  return (
    <>
      <Section title="Change password">
        <form
          className="max-w-md space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            change.mutate(undefined, {
              onSuccess: () => {
                setCur('');
                setNext('');
              },
            });
          }}
        >
          <Field label="Current password">
            {(a) => (
              <input
                type="password"
                required
                autoComplete="current-password"
                className="control"
                {...a}
                value={cur}
                onChange={(e) => setCur(e.target.value)}
              />
            )}
          </Field>
          <Field label="New password" hint="At least 10 characters">
            {(a) => (
              <input
                type="password"
                required
                minLength={10}
                autoComplete="new-password"
                className="control"
                {...a}
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" busy={change.isPending}>
            Change password
          </Button>
        </form>
      </Section>
      <Section title="Signed-in devices">
        <Async query={sessions}>
          {(list) => (
            <ul className="divide-y">
              {list.map((s) => (
                <li key={s._id} className="flex items-center gap-3 py-2.5">
                  <div className="flex-1">
                    <p>
                      {s.device}
                      {s.current && <span className="ml-2 text-sm text-accent">This device</span>}
                    </p>
                    <p className="text-sm text-muted">Active {ago(s.lastUsedAt)}</p>
                  </div>
                  {!s.current && (
                    <Button small onClick={() => revoke.mutate(s._id)}>
                      Sign out
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Async>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button icon={LogOut} onClick={() => out(false)}>
            Sign out
          </Button>
          <Button variant="danger" onClick={() => out(true)}>
            Sign out everywhere
          </Button>
        </div>
      </Section>
    </>
  );
}
function Privacy() {
  const caps = useCapabilities();
  const [asking, ask] = useState(false);
  const [password, setPassword] = useState('');
  const exp = useAction(async () => saveBlob(await api.user.export(), 'personal-assistant-export.json'), [], 'Export downloaded');
  const del = useAction(() => api.user.remove(password), []);
  const facts: [string, ReactNode][] = [
    [
      'What is stored',
      'Your profile, conversations, files, tasks, reminders, events, goals, notes, approved memories, search history, notifications, AI usage counts and an activity log.',
    ],
    [
      'What personalizes replies',
      <>
        Your name, language, time zone, response style, standing instructions and, if turned on, saved{' '}
        <Link to="/memory" className="text-accent underline">
          memories
        </Link>{' '}
        related to your message.
      </>,
    ],
    [
      'How memory works',
      'Conversations are never turned into memories automatically. The assistant can suggest one, and it is saved only if you approve it.',
    ],
    [
      'Outside services',
      <>
        {[
          caps?.ai.available &&
            `Your messages, relevant memories, workspace data the assistant looks up and files you attach are sent to the AI provider (${caps.ai.provider}).`,
          caps?.search.available && `Search terms are sent to ${caps.search.provider}.`,
          caps?.stt.available && 'Voice recordings are sent to the speech provider for transcription and are not kept here.',
          caps?.tts.available && 'Replies you listen to are sent to the voice provider.',
          caps?.semanticMemory.available && 'Memories and messages are sent to the embeddings provider to match by meaning.',
          caps?.email.available && 'Email goes through the configured mail service.',
        ]
          .filter(Boolean)
          .join(' ') || 'No outside service is connected to this server.'}{' '}
        Each provider’s own policy covers how it handles that data.
      </>,
    ],
    ['Connected accounts', 'You have not authorized any, so there are none to revoke.'],
    [
      'Deleting',
      'Delete individual items on their pages, or your whole account below. Account deletion removes your data from this server right away; backups made by the server’s operator follow their own schedule.',
    ],
  ];
  return (
    <>
      <Section title="How your information is used">
        <dl className="space-y-4">
          {facts.map(([k, x]) => (
            <div key={k}>
              <dt className="font-medium">{k}</dt>
              <dd className="text-muted">{x}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Export your data">
        <p className="mb-3 text-muted">
          Download everything in your account as a JSON file. Original files can be downloaded from the Files page.
        </p>
        <Button icon={Download} busy={exp.isPending} onClick={() => exp.mutate(undefined)}>
          Download my data
        </Button>
      </Section>
      <Section title="Delete account">
        <p className="mb-3 text-muted">
          Permanently removes your account, conversations, files and everything else. This cannot be undone.
        </p>
        <Button variant="danger" icon={Trash2} onClick={() => ask(true)}>
          Delete my account
        </Button>
      </Section>
      {asking && (
        <Modal title="Delete your account?" onClose={() => ask(false)}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              del.mutate(undefined, { onSuccess: endSession });
            }}
          >
            <p className="text-muted">All of your data will be permanently deleted. Enter your password to confirm.</p>
            <Field label="Password">
              {(a) => (
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  className="control"
                  {...a}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button onClick={() => ask(false)}>Keep account</Button>
              <Button type="submit" variant="danger" busy={del.isPending}>
                Delete account
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
const VIEWS: Record<Tab, () => ReactNode> = {
  profile: Profile,
  appearance: Appearance,
  notifications: NotificationSettings,
  ai: Ai,
  voice: Voice,
  connections: Connections,
  security: Security,
  privacy: Privacy,
};
export function Settings() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'profile') as Tab;
  const View = VIEWS[tab];
  return (
    <Page title="Settings">
      <div className="mb-5">
        <Tabs label="Settings section" value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} items={TABS} />
      </div>
      <View />
    </Page>
  );
}
