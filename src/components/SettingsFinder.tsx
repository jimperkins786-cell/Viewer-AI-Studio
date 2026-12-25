import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight, CornerDownLeft, Search, X } from 'lucide-react';
import { searchSettings, type SettingEntry } from '../core/settingsSearch';
import type { AppSection } from '../core/types';
import { useViewerStore } from '../store/viewerStore';

const SHORT_NAMES: Array<[RegExp, string]> = [
  [/theme/i, 'Themes'], [/palette|structure/i, 'Look'], [/media|gallery/i, 'Media'], [/mute|filter/i, 'Mutes'],
  [/privacy/i, 'Privacy'], [/playback/i, 'Playback'], [/discovery/i, 'Discovery'], [/copies/i, 'Copies & tools'], [/shortcut/i, 'Shortcuts'],
];

interface Row extends SettingEntry {
  el?: HTMLElement;
  goTo?: AppSection;
}

/** Things people look for here that are on another page. */
const ELSEWHERE: Row[] = [
  { id: 'e1', label: 'Sync between your devices', detail: 'Google sign in, cloud, phone and computer', section: 'Account', goTo: 'account' },
  { id: 'e2', label: 'Reddit account', detail: 'Sign in, sign out, connect', section: 'Account', goTo: 'account' },
  { id: 'e3', label: 'Backup and restore', detail: 'Export or import feeds, weights, settings and stats', section: 'Account', goTo: 'account' },
  { id: 'e4', label: 'Import subreddits', detail: 'From a list or a public username', section: 'Account', goTo: 'account' },
  { id: 'e5', label: 'Apps for Windows and Android', detail: 'Install, version', section: 'Account', goTo: 'account' },
  { id: 'e6', label: 'Stats and recap', detail: 'Your activity, most viewed, wrapped', section: 'Stats', goTo: 'stats' },
];

const CONTROL = 'button, input, select, textarea';
const textOf = (el: Element | null | undefined) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

/** Reads the settings from the page itself, so a new one can be found without being listed anywhere. */
function readRows(root: HTMLElement): Row[] {
  const rows: Row[] = [];
  const add = (el: HTMLElement, name: string, detail: string, section: string, minor = false) => {
    const label = name.replace(/\s*:$/, '');
    if (label && !rows.some((r) => r.label === label && r.section === section)) rows.push({ id: `s${rows.length}`, el, label, detail, section, minor });
  };
  for (const section of root.querySelectorAll<HTMLElement>(':scope > section')) {
    const heading = section.querySelector('h3');
    const name = textOf(heading);
    add(section, name, '', '', true);
    const taken = new Set<Element>();
    for (const label of section.querySelectorAll<HTMLElement>('label')) {
      const box = label.querySelector(CONTROL) ? label : label.parentElement!;
      const caption = label.querySelector('span') || label;
      const note = caption.querySelector('span');
      const full = textOf(caption);
      const extra = textOf(note);
      const choices = [...label.querySelectorAll('option')].map((o) => o.textContent).join(' ');
      add(box, extra ? full.replace(extra, '').trim() : full, `${extra} ${choices}`.trim(), name);
      taken.add(box);
    }
    for (const control of section.querySelectorAll<HTMLElement>(CONTROL)) {
      if ([...taken].some((t) => t.contains(control))) continue;
      // The closest box around the control that starts with a caption
      let box = control.parentElement;
      while (box && box !== section) {
        const first = box.firstElementChild;
        if (first && !first.contains(control) && !first.matches(CONTROL) && !first.querySelector(CONTROL) && textOf(first) && !first.contains(heading)) break;
        box = box.parentElement;
      }
      if (!box || box === section) {
        // A field that only says what it is for inside of it
        const name = control.matches('input') && control.getAttribute('aria-label');
        if (name) add(control.closest('form') || control, name, control.getAttribute('placeholder') || '', textOf(heading));
        continue;
      }
      if (taken.has(box)) continue;
      taken.add(box);
      if (box.closest('[data-no-setting]')) continue;
      // A title with an explanation under it
      const [title, ...notes] = [...box.firstElementChild!.children].filter((c) => textOf(c));
      const caption = notes.length > 0 ? textOf(title) : textOf(box.firstElementChild).slice(0, 90);
      add(box, caption, notes.map(textOf).concat([...box.querySelectorAll(CONTROL)].map((c) => c.getAttribute('aria-label') || c.getAttribute('placeholder') || textOf(c))).join(' ').slice(0, 400), name);
    }
    if (/shortcut/i.test(name)) {
      for (const key of section.querySelectorAll('kbd')) add(key.parentElement!, textOf(key.previousElementSibling), `keyboard shortcut ${textOf(key)}`, name, true);
    }
  }
  return rows;
}

/** What the setting is at now, when it can be said in a word. */
function valueOf(el?: HTMLElement): { text: string; input?: HTMLInputElement } | null {
  if (!el || el.tagName === 'SECTION') return null;
  const input = el.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (input) return { text: input.checked ? 'On' : 'Off', input: input.disabled ? undefined : input };
  const select = el.querySelector('select');
  return select ? { text: textOf(select.selectedOptions[0]) } : null;
}

function Marked({ text, marks }: { text: string; marks: string[] }) {
  if (marks.length === 0) return <>{text}</>;
  const parts = text.split(new RegExp(`(${marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'));
  return <>{parts.map((p, i) => (i % 2 ? <b key={i} style={{ color: 'var(--accent)' }}>{p}</b> : p))}</>;
}

/** Search for the settings page: type anything close to what you mean, pick a result, and it takes you there. */
export function SettingsFinder({ root }: { root: React.RefObject<HTMLElement | null> }) {
  const { settings, setSection } = useViewerStore();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [parts, setParts] = useState<Array<{ name: string; el: HTMLElement }>>([]);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!root.current) return;
    setParts([...root.current.querySelectorAll<HTMLElement>(':scope > section')].map((el) => {
      const title = textOf(el.querySelector('h3'));
      return { el, name: SHORT_NAMES.find(([re]) => re.test(title))?.[1] || title };
    }));
  }, [root]);
  // Read again when a search starts or a setting changes: some rows only exist while another one is on
  const typing = query.trim() !== '';
  useEffect(() => {
    if (typing && root.current) setRows(readRows(root.current));
  }, [typing, settings, root]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  const matches = useMemo(() => searchSettings([...rows, ...ELSEWHERE], query), [rows, query]);
  const current = Math.min(at, matches.length - 1);
  const showList = open && typing;

  const show = (el: HTMLElement) => {
    el.scrollIntoView({ block: el.offsetHeight > window.innerHeight * 0.6 ? 'start' : 'center', behavior: 'smooth' });
    el.removeAttribute('data-setting-found');
    void el.offsetWidth;
    el.setAttribute('data-setting-found', '');
    window.setTimeout(() => el.removeAttribute('data-setting-found'), 2700);
  };
  const pick = (row: Row) => {
    setOpen(false);
    if (row.goTo) setSection(row.goTo);
    else if (row.el?.isConnected) {
      show(row.el);
      if (row.el.tagName !== 'SECTION') row.el.querySelector<HTMLElement>(CONTROL)?.focus({ preventScroll: true });
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (matches.length > 0) setAt((current + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
    } else if (e.key === 'Enter' && matches[current]) {
      e.preventDefault();
      if (showList) pick(matches[current].entry);
      else setOpen(true);
    } else if (e.key === 'Escape' && (query || open)) {
      e.stopPropagation();
      if (showList) setOpen(false);
      else setQuery('');
    }
  };
  useEffect(() => {
    if (showList) document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: 'nearest' });
  }, [showList, current, listId]);

  return (
    <div
      data-settings-finder
      ref={box}
      className="sticky top-0 z-20 -mx-4 md:-mx-6 px-4 md:px-6 py-2.5 space-y-2"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && matches.length > 0 ? `${listId}-${current}` : undefined}
          autoComplete="off"
          value={query}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
            setOpen(true);
          }}
          placeholder="Search settings, in your own words"
          aria-label="Search settings"
          className="w-full h-11 pl-9 pr-10 rounded-xl border text-sm outline-none focus:border-[var(--accent)] [&::-webkit-search-cancel-button]:hidden"
          style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              input.current?.focus();
            }}
            aria-label="Clear"
            className="absolute right-1.5 top-1.5 w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        )}
        {showList && (
          <div
            id={listId}
            role="listbox"
            aria-label="Settings found"
            data-testid="settings-results"
            className="absolute inset-x-0 top-[calc(100%+6px)] max-h-[min(60vh,460px)] overflow-y-auto rounded-xl border shadow-2xl p-1"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)' }}
          >
            {matches.length === 0 && (
              <p className="px-3 py-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                Nothing here is like “{query.trim()}”.
              </p>
            )}
            {matches.map(({ entry, marks, via }, i) => {
              const value = valueOf(entry.el);
              return (
                <div
                  key={entry.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === current}
                  onMouseMove={() => at !== i && setAt(i)}
                  onClick={() => pick(entry)}
                  className="min-h-[46px] px-3 py-2 rounded-lg flex items-center gap-3 cursor-pointer"
                  style={{ backgroundColor: i === current ? 'var(--accent-soft)' : 'transparent' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      <Marked text={entry.label} marks={marks} />
                    </div>
                    <div className="text-[11px] flex items-center gap-1 min-w-0" style={{ color: 'var(--text-muted)' }}>
                      <span className="truncate">{entry.goTo ? `${entry.section} page` : entry.section || 'Whole group'}</span>
                      {via && via.found !== via.typed && (
                        <>
                          <ChevronRight className="w-3 h-3 shrink-0" />
                          <span className="shrink-0">“{via.typed}” is like “{via.found}”</span>
                        </>
                      )}
                    </div>
                  </div>
                  {value?.input ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        value.input!.click();
                      }}
                      aria-label={`${entry.label}: turn ${value.text === 'On' ? 'off' : 'on'}`}
                      className="shrink-0 min-w-[46px] h-8 px-2.5 rounded-lg text-[11px] font-semibold"
                      style={
                        value.text === 'On'
                          ? { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }
                          : { backgroundColor: 'var(--bg-surface)', color: 'var(--text-secondary)', boxShadow: 'inset 0 0 0 1px var(--border-strong)' }
                      }
                    >
                      {value.text}
                    </button>
                  ) : value ? (
                    <span className="shrink-0 max-w-[38%] truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>{value.text}</span>
                  ) : (
                    i === current && <CornerDownLeft className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
        {parts.map(({ name, el }) => (
          <button
            key={name}
            type="button"
            onClick={() => el.scrollIntoView({ block: 'start', behavior: 'smooth' })}
            className="shrink-0 min-h-[32px] px-2.5 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
