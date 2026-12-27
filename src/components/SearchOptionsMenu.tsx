import React, { useRef, useState } from 'react';
import { Check, ChevronDown, Compass, FileText, MessageSquare, MoreHorizontal, User } from 'lucide-react';
import {
  DIFFERENCES,
  forgives,
  onlyAsTyped,
  PLACES,
  SEARCH_TERMS,
  toggleDifference,
  withExact,
  type SearchDifference,
  type SearchPlace,
} from '../core/searchOptions';
import { useViewerStore, type SearchResultTab } from '../store/viewerStore';
import { FloatingMenu } from './FloatingMenu';

const KINDS: Array<{ id: SearchResultTab; label: string; icon: typeof User }> = [
  { id: 'posts', label: 'Posts', icon: FileText },
  { id: 'comments', label: 'Comments', icon: MessageSquare },
  { id: 'communities', label: 'Communities', icon: Compass },
  { id: 'users', label: 'Users', icon: User },
];

interface SearchOptionsMenuProps {
  input: React.RefObject<HTMLInputElement | null>;
  value: string;
  onValue: (text: string) => void;
  kind: SearchResultTab;
  onKind: (kind: SearchResultTab) => void;
  /** How words are matched, or where they are looked for, was changed. */
  onMatching: (next: { exact: boolean; strict: SearchDifference[]; places: SearchPlace[] }) => void;
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-3.5 pt-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
      {children}
    </div>
  );
}

function Pill({ active, onClick, children, testId }: { active: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className="min-h-[32px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors"
      style={{
        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
        backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
        color: active ? 'var(--accent)' : 'var(--text-secondary)',
      }}
    >
      {children}
    </button>
  );
}

/** Everything a search can be told, behind three dots. A dot on them says something is not as usual. */
export function SearchOptionsMenu({ input, value, onValue, kind, onKind, onMatching }: SearchOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const settings = useViewerStore((s) => s.settings);
  const places = useViewerStore((s) => s.searchView.places);
  const match = { exact: settings.searchExact, strict: settings.searchStrict, places };
  const exact = onlyAsTyped(match);
  const changed = places.length > 0 || Boolean(settings.searchStrict?.length);

  const setSpelling = (next: { searchExact: boolean; searchStrict: SearchDifference[] }) =>
    onMatching({ exact: next.searchExact, strict: next.searchStrict, places });
  const setPlaces = (next: SearchPlace[]) =>
    onMatching({ exact: settings.searchExact, strict: settings.searchStrict || [], places: next });

  /** Puts a term where the cursor is, with the selected words inside quotes or after the sign. */
  const insert = (before: string, after = '') => {
    const el = input.current;
    const from = el?.selectionStart ?? value.length;
    const to = el?.selectionEnd ?? value.length;
    const start = value.slice(0, from);
    const gap = start && !/\s$/.test(start) ? ' ' : '';
    const picked = value.slice(from, to);
    const text = `${start}${gap}${before}${picked}${after}${value.slice(to)}`;
    const cursor = from + gap.length + before.length + picked.length;
    onValue(text);
    setOpen(false);
    window.requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(cursor, cursor);
    });
  };

  return (
    <div ref={anchor} className="shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Search options"
        aria-expanded={open}
        title="Search options: titles, comments, spelling and more"
        data-testid="search-options-btn"
        className="relative min-h-[28px] min-w-[28px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
        style={{ color: changed || open ? 'var(--accent)' : 'var(--text-muted)' }}
      >
        <MoreHorizontal className="w-4 h-4" />
        {changed && <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />}
      </button>
      {open && (
        <FloatingMenu anchor={anchor} width={304} onClose={() => setOpen(false)} label="Search options">
          <Heading>Search for</Heading>
          <div className="px-3 flex flex-wrap gap-1.5">
            {KINDS.map(({ id, label, icon: Icon }) => (
              <Pill key={id} active={kind === id} onClick={() => onKind(id)} testId={`search-kind-${id}`}>
                <Icon className="w-3.5 h-3.5" />
                {label}
              </Pill>
            ))}
          </div>

          {kind === 'posts' && (
            <>
              <Heading>Look in</Heading>
              <div className="px-3 flex flex-wrap gap-1.5">
                <Pill active={places.length === 0} onClick={() => setPlaces([])} testId="search-place-any">
                  Anywhere
                </Pill>
                {PLACES.map((p) => (
                  <Pill
                    key={p.id}
                    active={places.includes(p.id)}
                    onClick={() => setPlaces(places.includes(p.id) ? places.filter((x) => x !== p.id) : [...places, p.id])}
                    testId={`search-place-${p.id}`}
                  >
                    {p.label}
                  </Pill>
                ))}
              </div>
            </>
          )}

          {kind !== 'users' && (
            <>
              <Heading>Spelling</Heading>
              <div className="px-3 pb-1 flex gap-1.5">
                <Pill active={LOOSE_ALL.every((d) => forgives(match, d))} onClick={() => setSpelling(withExact(match, false))} testId="search-fuzzy">
                  Fuzzy
                </Pill>
                <Pill active={exact} onClick={() => setSpelling(withExact(match, true))} testId="search-exact">
                  Exact
                </Pill>
              </div>
              <div className="px-3.5 pt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Ignore differences in:
              </div>
              {DIFFERENCES.map((d) => {
                const on = forgives(match, d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    data-testid={`search-ignore-${d.id}`}
                    onClick={() => setSpelling(toggleDifference(match, d.id))}
                    className="w-full px-3.5 py-1.5 flex items-center gap-2.5 text-left hover:bg-[var(--bg-hover)]"
                  >
                    <span
                      className="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                      style={{
                        borderColor: on ? 'var(--accent)' : 'var(--border-strong)',
                        backgroundColor: on ? 'var(--accent)' : 'transparent',
                        color: 'var(--accent-fg)',
                      }}
                    >
                      {on && <Check className="w-3 h-3" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block">{d.label}</span>
                      <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {d.example}
                      </span>
                    </span>
                  </button>
                );
              })}
            </>
          )}

          <div className="mt-1.5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              aria-expanded={termsOpen}
              data-testid="search-terms-toggle"
              onClick={() => setTermsOpen((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-hover)]"
            >
              <span>Things you can type</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${termsOpen ? 'rotate-180' : ''}`}
                style={{ color: 'var(--text-muted)' }}
              />
            </button>
            {termsOpen &&
              SEARCH_TERMS.map((t) => (
                <button
                  key={t.code}
                  type="button"
                  onClick={() => insert(t.insert, t.after)}
                  className="w-full px-3.5 py-1.5 flex items-baseline gap-2.5 text-left hover:bg-[var(--bg-hover)]"
                >
                  <code className="w-[108px] shrink-0 font-mono-tabular text-[11px]" style={{ color: 'var(--accent)' }}>
                    {t.code}
                  </code>
                  <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    {t.meaning}
                  </span>
                </button>
              ))}
          </div>
        </FloatingMenu>
      )}
    </div>
  );
}

const LOOSE_ALL: SearchDifference[] = ['marks', 'forms', 'typos'];
