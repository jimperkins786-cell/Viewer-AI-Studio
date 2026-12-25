import React, { useEffect, useState } from 'react';
import { FolderOpen, HardDriveDownload, RotateCcw } from 'lucide-react';
import { isNativeCapacitor } from '../core/apiClient';
import { clearErrorLog, readErrorLog, type LoggedError } from '../core/errorLog';
import { formatBytes } from '../core/keptMedia';
import type { ViewerSettings } from '../core/types';
import { clearKept, keepPosts, reloadKept, useKeptState } from '../store/kept';
import { useViewerStore } from '../store/viewerStore';

const LIMITS = [1, 2, 5, 10, 25, 50, 100];
const DEFAULT_WINDOWS_SAVED_DIR = 'C:\\Users\\bleng\\Documents\\PowerShell\\Modules\\Viewer Saved';
type Switch = 'enableLibrarySearch' | 'enableMultiSelect' | 'enableCreatorCounts' | 'enableVideoWall';
const SWITCHES: Array<[Switch, string, string]> = [
  ['enableLibrarySearch', 'Search box in Library', 'Finds saved posts by title, creator, subreddit, flair, tag or folder'],
  ['enableMultiSelect', 'Select several posts', 'Save, hide, download or sort many posts into a folder at once (x)'],
  ['enableCreatorCounts', 'Number of new posts next to Creators', 'Looks at the people you follow every 20 minutes'],
  ['enableVideoWall', 'Video wall', 'Two to four clips side by side, with the sound of the one you point at (w)'],
];

const rowClass = 'flex items-center justify-between gap-3 p-2.5 rounded-lg border';
const rowStyle = { borderColor: 'var(--border-subtle)' };
const fieldStyle = { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' };

function Caption({ title, note }: { title: string; note: string }) {
  return (
    <span style={{ color: 'var(--text-primary)' }}>
      {title}
      <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{note}</span>
    </span>
  );
}

/** Kept copies, the library tools, the video wall and the error list. */
export function ToolSettings() {
  const { settings, updateSettings, account, keepAllSaved, libraryFilling, pushToast } = useViewerStore();
  const kept = useKeptState();
  const [log, setLog] = useState<LoggedError[] | null>(null);
  const [asked, setAsked] = useState(false);
  const [keptDir, setKeptDir] = useState<string | null>(null);
  const [defaultDir, setDefaultDir] = useState<string>(DEFAULT_WINDOWS_SAVED_DIR);
  const [isCustomDir, setIsCustomDir] = useState(false);
  const [folderInput, setFolderInput] = useState('');
  const [moveExisting, setMoveExisting] = useState(true);
  const [savingFolder, setSavingFolder] = useState(false);
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const isAndroid = isNativeCapacitor();
  const small = 'min-h-[34px] px-3 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40';
  const smallStyle = { borderColor: 'var(--border-strong)', color: 'var(--text-primary)' };

  useEffect(() => {
    if (isAndroid) return;
    let active = true;
    fetch('/api/kept', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { dir?: string; defaultDir?: string; defaultWindowsDir?: string; isCustom?: boolean } | null) => {
        if (!active || !data) return;
        if (typeof data.dir === 'string' && data.dir.trim()) {
          setKeptDir(data.dir);
          setFolderInput(data.dir);
        }
        if (typeof data.defaultWindowsDir === 'string' && data.defaultWindowsDir.trim()) {
          setDefaultDir(data.defaultWindowsDir);
        } else if (typeof data.defaultDir === 'string' && data.defaultDir.trim()) {
          setDefaultDir(data.defaultDir);
        }
        setIsCustomDir(Boolean(data.isCustom));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAndroid]);

  const applyFolder = async (nextDir: string | null) => {
    setSavingFolder(true);
    try {
      const res = await fetch('/api/kept/location', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: nextDir, moveExisting }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        dir?: string;
        moved?: number;
        isCustom?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || 'Could not update folder.');
      if (body.dir) {
        setKeptDir(body.dir);
        setFolderInput(body.dir);
      }
      setIsCustomDir(Boolean(body.isCustom));
      await reloadKept();
      const movedNote = body.moved && body.moved > 0 ? ` Moved ${body.moved} existing ${body.moved === 1 ? 'copy' : 'copies'}.` : '';
      pushToast({ message: `Saved-post folder updated.${movedNote}`, tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Could not change storage folder.',
        tone: 'error',
      });
    } finally {
      setSavingFolder(false);
    }
  };

  const handleBrowseFolder = async () => {
    setBrowsingFolder(true);
    try {
      const res = await fetch('/api/kept/browse', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentDir: folderInput.trim() || keptDir || defaultDir }),
      });
      const body = (await res.json().catch(() => ({}))) as { dir?: string | null; error?: string };
      if (!res.ok) throw new Error(body.error || 'Folder picker is only available on the local Windows desktop app.');
      if (body.dir) {
        setFolderInput(body.dir);
      }
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Type or paste any folder path above and click Save folder.',
        tone: 'info',
      });
    } finally {
      setBrowsingFolder(false);
    }
  };

  const status = [
    `${kept.count} ${kept.count === 1 ? 'copy' : 'copies'}, ${formatBytes(kept.bytes)}`,
    kept.full ? 'the space is full, so new ones wait' : '',
    kept.paused ? `${kept.waiting} waiting for Wi-Fi` : kept.waiting > 0 && !kept.full ? `${kept.waiting} still to copy` : '',
    kept.failed.length > 0 ? `${kept.failed.length} could not be copied` : '',
  ].filter(Boolean).join(' · ');

  const copyLog = async () => {
    const text = (log || []).map((e) => `${new Date(e.at).toISOString()} [${e.from}]${e.times ? ` x${e.times}` : ''} ${e.text}`).join('\n\n');
    await navigator.clipboard?.writeText(text).then(
      () => pushToast({ message: 'Copied the list.', tone: 'success' }),
      () => pushToast({ message: 'Could not copy the list.', tone: 'error' }),
    );
  };

  return (
    <section
      data-testid="settings-tools-section"
      className="p-5 rounded-2xl border space-y-4"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex items-center gap-2">
        <HardDriveDownload className="w-4 h-4" style={{ color: 'var(--accent)' }} />
        <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Copies, Library Tools & Video Wall
        </h3>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <label className={rowClass} style={rowStyle}>
          <Caption
            title="Keep copies of saved posts"
            note={
              isAndroid
                ? 'Off by default on Android · saves copies in app-private storage'
                : 'Plays your copy offline or when the original is deleted'
            }
          />
          <select
            data-testid="setting-keep-saved"
            value={settings.keepSaved}
            onChange={(e) => updateSettings({ keepSaved: e.target.value as ViewerSettings['keepSaved'] })}
            className="px-2 py-1 rounded-lg border text-xs shrink-0"
            style={fieldStyle}
          >
            <option value="off">Off</option>
            <option value="new">What I save from now on</option>
            <option value="all">Everything I saved</option>
          </select>
        </label>
        <label className={rowClass} style={rowStyle}>
          <Caption title="Space for copies on this device" note="When it is full, new copies wait. Older ones are never thrown out" />
          <select
            data-testid="setting-keep-limit"
            value={settings.keepLimitGb}
            onChange={(e) => updateSettings({ keepLimitGb: Number(e.target.value) })}
            className="px-2 py-1 rounded-lg border text-xs shrink-0"
            style={fieldStyle}
          >
            {LIMITS.map((n) => (
              <option key={n} value={n}>{n} GB</option>
            ))}
          </select>
        </label>
        {SWITCHES.map(([key, title, note]) => (
          <label key={key} className={`${rowClass} cursor-pointer`} style={rowStyle}>
            <Caption title={title} note={note} />
            <input
              type="checkbox"
              checked={settings[key]}
              onChange={(e) => updateSettings({ [key]: e.target.checked })}
              aria-label={title}
              data-testid={`setting-${key}`}
              className="accent-[var(--accent)] shrink-0"
            />
          </label>
        ))}
        <label className={`${rowClass} cursor-pointer`} style={rowStyle}>
          <Caption title="Keep a list of errors" note="Also says what went wrong when Viewer cannot start. Stays on this device. Turning it off deletes the list" />
          <input
            type="checkbox"
            checked={settings.enableErrorLog}
            onChange={(e) => {
              updateSettings({ enableErrorLog: e.target.checked });
              setLog(null);
            }}
            aria-label="Keep a list of errors"
            data-testid="setting-enableErrorLog"
            className="accent-[var(--accent)] shrink-0"
          />
        </label>
      </div>

      <div data-no-setting className="pt-3 border-t space-y-3 text-xs" style={rowStyle}>
        <p data-testid="kept-status" style={{ color: 'var(--text-secondary)' }}>{status}</p>
        {isAndroid ? (
          <p
            data-testid="kept-location"
            className="text-[11px] font-mono-tabular break-all"
            style={{ color: 'var(--text-muted)' }}
          >
            Local storage: App-private WebView IndexedDB (viewer_kept) · Off by default on Android
          </p>
        ) : (
          <div
            data-testid="kept-folder-picker"
            className="p-3 rounded-xl border space-y-2.5"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                Storage location for saved posts
              </span>
              <span
                data-testid="kept-location"
                className="text-[11px] font-mono-tabular break-all"
                style={{ color: 'var(--text-muted)' }}
              >
                Default: {defaultDir}
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder={defaultDir}
                aria-label="Storage folder for saved posts"
                data-testid="kept-folder-input"
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border text-xs font-mono-tabular bg-transparent"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={browsingFolder || savingFolder}
                  onClick={() => void handleBrowseFolder()}
                  className={`${small} inline-flex items-center gap-1.5`}
                  style={smallStyle}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{browsingFolder ? 'Opening…' : 'Browse…'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingFolder || !folderInput.trim() || folderInput.trim() === keptDir}
                  onClick={() => void applyFolder(folderInput.trim())}
                  data-testid="kept-folder-save"
                  className="min-h-[34px] px-3 rounded-lg text-xs font-semibold disabled:opacity-40"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {savingFolder ? 'Saving…' : 'Save folder'}
                </button>
                {isCustomDir && (
                  <button
                    type="button"
                    disabled={savingFolder}
                    onClick={() => void applyFolder(null)}
                    data-testid="kept-folder-reset"
                    title="Reset to default folder"
                    className={`${small} inline-flex items-center gap-1`}
                    style={smallStyle}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Default</span>
                  </button>
                )}
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-[11px] cursor-pointer" style={{ color: 'var(--text-muted)' }}>
              <input
                type="checkbox"
                checked={moveExisting}
                onChange={(e) => setMoveExisting(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Move existing copies into the new folder when changing location</span>
            </label>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {settings.keepSaved !== 'off' && account.connected && (
            <button
              type="button"
              disabled={libraryFilling}
              onClick={() => void keepAllSaved().then((n) => pushToast({ message: n > 0 ? `Copying ${n} saved posts in the background.` : 'Everything you saved has a copy already.', tone: 'info' }))}
              className={small}
              style={smallStyle}
            >
              Copy everything saved now
            </button>
          )}
          {kept.failed.length > 0 && (
            <button type="button" onClick={() => keepPosts(kept.failed.map((f) => f.post))} className={small} style={smallStyle}>
              Try the failed ones again
            </button>
          )}
          {kept.count > 0 && !asked && (
            <button type="button" onClick={() => setAsked(true)} className={small} style={smallStyle}>
              Delete all copies
            </button>
          )}
          {asked && (
            <span className="flex flex-wrap items-center gap-2">
              <span style={{ color: 'var(--text-primary)' }}>Delete {kept.count} copies? Posts that were deleted on Reddit are then gone for good.</span>
              <button
                type="button"
                onClick={() => {
                  setAsked(false);
                  void clearKept().catch(() => pushToast({ message: 'Could not delete the copies.', tone: 'error' }));
                }}
                className={small}
                style={{ borderColor: '#ef4444', color: '#ef4444' }}
              >
                Delete
              </button>
              <button type="button" onClick={() => setAsked(false)} className={small} style={smallStyle}>Keep them</button>
            </span>
          )}
          {settings.enableErrorLog && (
            <button
              type="button"
              data-testid="show-errors"
              onClick={() => (log ? setLog(null) : void readErrorLog().then(setLog))}
              className={small}
              style={smallStyle}
            >
              {log ? 'Close the error list' : 'Show the error list'}
            </button>
          )}
        </div>
        {kept.failed.length > 0 && (
          <ul className="space-y-0.5 text-[11px] max-h-32 overflow-y-auto" style={{ color: 'var(--text-muted)' }}>
            {kept.failed.slice(0, 10).map((f) => (
              <li key={f.post.fullName} className="truncate">{f.post.title}: {f.reason}</li>
            ))}
          </ul>
        )}
        {log && (
          <div data-testid="error-list" className="space-y-2">
            {log.length === 0 ? (
              <p style={{ color: 'var(--text-muted)' }}>No errors so far.</p>
            ) : (
              <>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void copyLog()} className={small} style={smallStyle}>Copy the list</button>
                  <button type="button" onClick={() => void clearErrorLog().then(() => setLog([]))} className={small} style={smallStyle}>Empty it</button>
                </div>
                <ol className="max-h-72 overflow-y-auto rounded-lg border divide-y" style={rowStyle}>
                  {log.map((e, i) => (
                    <li key={`${e.at}-${i}`} className="p-2.5" style={rowStyle}>
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {new Date(e.at).toLocaleString()} · {e.from === 'app' ? 'App' : e.from === 'server' ? 'Behind the scenes' : 'While starting'}
                        {e.times ? ` · ${e.times} times` : ''}
                      </div>
                      <pre className="whitespace-pre-wrap break-words text-[11px] mt-0.5 max-h-28 overflow-y-auto" style={{ color: 'var(--text-primary)' }}>{e.text}</pre>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
