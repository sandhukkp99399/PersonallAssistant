import { CalendarDays, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { DateTime } from 'luxon';
import { useEffect, useRef, useState } from 'react';
import type { CalendarEvent } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { type FieldDef, RecordForm } from '../components/RecordForm';
import { Button, Empty, ErrorNote, IconButton, Page, Tabs } from '../components/ui';
import { useAction, useList } from '../hooks/data';
import { api } from '../services/api';
import { useZone } from '../stores/session';
import { at, time, when } from '../utils/format';

const FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title' },
  { name: 'startAt', label: 'Starts', type: 'datetime' },
  { name: 'endAt', label: 'Ends', type: 'datetime' },
  { name: 'location', label: 'Location' },
  { name: 'description', label: 'Notes', type: 'textarea' },
];
type View = 'day' | 'week' | 'month';
const HOUR = 48;

/** Events on one day, clipped to it, with side-by-side columns where they overlap. */
function layout(events: CalendarEvent[], day: DateTime, tz: string) {
  const end = day.endOf('day');
  const items = events
    .map((e) => ({ e, s: DateTime.max(at(e.startAt, tz), day), f: DateTime.min(at(e.endAt, tz), end) }))
    .filter((x) => x.f > x.s)
    .sort((a, b) => +a.s - +b.s);
  const cols: DateTime[] = [];
  let group: { col: number; of?: number }[] = [];
  let groupEnd = day;
  return items.map((x) => {
    if (x.s >= groupEnd) {
      group = [];
      cols.length = 0;
    }
    groupEnd = DateTime.max(groupEnd, x.f);
    let col = cols.findIndex((c) => c <= x.s);
    if (col < 0) col = cols.length;
    cols[col] = x.f;
    const slot = { ...x, col, of: 1 };
    group.push(slot);
    for (const g of group) g.of = cols.length;
    return slot;
  });
}
export function Calendar() {
  const tz = useZone();
  const [view, setView] = useState<View>(() => (matchMedia('(min-width: 640px)').matches ? 'month' : 'day'));
  const [cursor, setCursor] = useState(() => DateTime.now().setZone(tz).startOf('day'));
  const [form, setForm] = useState<{ event?: CalendarEvent; start?: DateTime } | null>(null);
  const today = DateTime.now().setZone(tz).startOf('day');
  const from = view === 'month' ? cursor.startOf('month').startOf('week') : cursor.startOf(view);
  const to = view === 'month' ? cursor.endOf('month').endOf('week') : cursor.endOf(view);
  const query = useList('events', { from: from.toUTC().toISO()!, to: to.toUTC().toISO()! });
  const upcoming = useList('events', { from: today.toUTC().toISO()!, limit: 8 });
  const events = query.data?.items ?? [];
  const save = useAction(
    (b: object) => (form?.event ? api.events.update(form.event._id, b) : api.events.create(b)),
    ['events'],
    form?.event ? 'Event updated' : 'Event added',
  );
  const remove = useAction((id: string) => api.events.remove(id), ['events'], 'Event deleted');
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (view !== 'month') scroller.current?.scrollTo({ top: 7.5 * HOUR });
  }, [view]);
  const days = Array.from({ length: Math.round(to.diff(from, 'days').days) }, (_, i) => from.plus({ days: i }));
  const heading =
    view === 'month'
      ? cursor.toFormat('LLLL yyyy')
      : view === 'day'
        ? cursor.toLocaleString({ weekday: 'long', day: 'numeric', month: 'long' })
        : `${from.toFormat('d LLL')} to ${to.toFormat('d LLL yyyy')}`;
  const add = (start: DateTime) => setForm({ start });

  return (
    <Page
      title="Calendar"
      actions={
        <Button
          variant="primary"
          icon={Plus}
          onClick={() => add(DateTime.max(cursor.set({ hour: 9 }), DateTime.now().setZone(tz).plus({ hours: 1 }).startOf('hour')))}
        >
          Add event
        </Button>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <IconButton label="Previous" icon={ChevronLeft} onClick={() => setCursor(cursor.minus({ [`${view}s`]: 1 }))} />
        <Button small onClick={() => setCursor(today)}>
          Today
        </Button>
        <IconButton label="Next" icon={ChevronRight} onClick={() => setCursor(cursor.plus({ [`${view}s`]: 1 }))} />
        <h2 aria-live="polite" className="flex-1 text-lg font-semibold whitespace-nowrap">
          {heading}
        </h2>
        <Tabs
          label="Calendar view"
          value={view}
          onChange={setView}
          items={[
            ['day', 'Day'],
            ['week', 'Week'],
            ['month', 'Month'],
          ]}
        />
      </div>
      {query.error && (
        <div className="mb-3">
          <ErrorNote error={query.error} retry={() => void query.refetch()} />
        </div>
      )}
      {view === 'month' ? (
        <div className="card overflow-hidden">
          <div className="grid grid-cols-7 border-b text-center text-sm text-muted">
            {days.slice(0, 7).map((d) => (
              <div key={d.weekday} className="py-1.5">
                {d.toFormat('ccc')}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d) => {
              const list = layout(events, d, tz).map((x) => x.e);
              const isToday = d.hasSame(today, 'day');
              return (
                <div
                  key={d.toISODate()}
                  className={`min-h-20 min-w-0 border-r border-b p-1 sm:min-h-26 ${d.month !== cursor.month ? 'bg-sunken/60' : ''}`}
                >
                  <button
                    type="button"
                    aria-label={`Open ${d.toLocaleString(DateTime.DATE_FULL)}, ${list.length} events`}
                    onClick={() => {
                      setCursor(d);
                      setView('day');
                    }}
                    className={`mb-0.5 flex size-7 items-center justify-center rounded-full text-sm ${isToday ? 'bg-accent font-semibold text-on-accent' : d.month !== cursor.month ? 'text-muted hover:bg-sunken' : 'hover:bg-sunken'}`}
                  >
                    {d.day}
                  </button>
                  {list.slice(0, 3).map((e) => (
                    <button
                      key={e._id}
                      type="button"
                      title={e.title}
                      onClick={() => setForm({ event: e })}
                      className="mb-0.5 block w-full truncate rounded bg-accent-soft px-1.5 py-0.5 text-left text-xs text-accent hover:underline sm:text-[0.8125rem]"
                    >
                      {e.title}
                    </button>
                  ))}
                  {list.length > 3 && <span className="px-1 text-xs text-muted">{list.length - 3} more</span>}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <div className={view === 'week' ? 'min-w-[44rem]' : ''}>
            {view === 'week' && (
              <div className="grid border-b pl-14 text-center text-sm" style={{ gridTemplateColumns: 'repeat(7, 1fr)' }}>
                {days.map((d) => (
                  <div key={d.toISODate()} className={`py-2 ${d.hasSame(today, 'day') ? 'font-semibold text-accent' : 'text-muted'}`}>
                    {d.toFormat('ccc d')}
                  </div>
                ))}
              </div>
            )}
            <div ref={scroller} className="h-[60vh] overflow-y-auto">
              <div className="relative grid pl-14" style={{ height: 24 * HOUR, gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h} className="pointer-events-none absolute inset-x-0 border-t" style={{ top: h * HOUR }}>
                    <span className="block w-13 pr-2 text-right text-xs leading-5 text-muted">
                      {DateTime.fromObject({ hour: h }).toLocaleString({ hour: 'numeric' })}
                    </span>
                  </div>
                ))}
                {days.map((d) => (
                  <div
                    key={d.toISODate()}
                    className="relative border-l"
                    onDoubleClick={(ev) => {
                      if (ev.target === ev.currentTarget) add(d.set({ hour: Math.floor(ev.nativeEvent.offsetY / HOUR) }));
                    }}
                  >
                    {layout(events, d, tz).map(({ e, s, f, col, of }) => {
                      const top = (s.hour + s.minute / 60) * HOUR;
                      return (
                        <button
                          key={e._id}
                          type="button"
                          onClick={() => setForm({ event: e })}
                          className="absolute overflow-hidden rounded-md border border-accent bg-accent-soft px-1.5 py-0.5 text-left text-[0.8125rem] leading-tight text-accent"
                          style={{
                            top,
                            height: Math.max(22, f.diff(s, 'hours').hours * HOUR - 2),
                            left: `calc(${(100 * col) / of}% + 2px)`,
                            width: `calc(${100 / of}% - 4px)`,
                          }}
                        >
                          <span className="font-medium">{e.title}</span> <span>{time(e.startAt, tz)}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      <section className="card mt-5">
        <h2 className="px-4 pt-3.5 pb-2 font-semibold">Upcoming events</h2>
        {upcoming.data?.items.filter((e) => Date.parse(e.endAt) > Date.now()).length ? (
          <ul className="divide-y border-t">
            {upcoming.data.items
              .filter((e) => Date.parse(e.endAt) > Date.now())
              .map((e) => (
                <li key={e._id} className="flex items-center gap-2 py-1.5 pr-2 pl-4">
                  <button type="button" onClick={() => setForm({ event: e })} className="min-w-0 flex-1 py-1 text-left">
                    <span className="block truncate">{e.title}</span>
                    <span className="text-sm text-muted">
                      {when(e.startAt, tz)}
                      {e.location && ` · ${e.location}`}
                    </span>
                  </button>
                  <IconButton label={`Delete ${e.title}`} icon={Trash2} onClick={() => remove.mutate(e._id)} />
                </li>
              ))}
          </ul>
        ) : (
          <Empty icon={CalendarDays} title="Nothing scheduled">
            Events you add will be listed here.
          </Empty>
        )}
      </section>
      {form && (
        <RecordForm
          title={form.event ? 'Edit event' : 'Add event'}
          save={form.event ? 'Save' : 'Add event'}
          fields={FIELDS}
          schema={form.event ? v.eventUpdate : v.eventCreate}
          initial={form.event ?? { startAt: form.start!.toISO(), endAt: form.start!.plus({ hours: 1 }).toISO() }}
          submit={(b) => save.mutateAsync(b)}
          onClose={() => setForm(null)}
        />
      )}
    </Page>
  );
}
