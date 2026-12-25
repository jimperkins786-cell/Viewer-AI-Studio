import React, { useState } from 'react';
import { Bookmark, BookmarkX, CheckCheck, Download, Eye, EyeOff, FolderPlus, Sparkles, X } from 'lucide-react';
import { isNativeCapacitor } from '../core/apiClient';
import { downloadFile, filesOfPost } from '../core/downloadMedia';
import { useViewerStore } from '../store/viewerStore';

const MANY_FILES = 40;

/** What can be done with the picked posts. Sits where the bottom bar is on a phone. */
export function SelectionBar() {
  const {
    selection, setSelecting, selectAll, setPostsFlag, setPostsInFolder, savedFolders, createSavedFolder, markVisibleRead,
    settings, entities, section, libraryTab, activeFolderId, pushToast, openSuggestionsForPosts,
  } = useViewerStore();
  const [folderOpen, setFolderOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  if (!selection) return null;

  const posts = Object.values(selection).map((p) => entities[p.fullName] || p);
  const none = posts.length === 0;
  const allSaved = !none && posts.every((p) => p.saved || p.origin);
  const inHidden = section === 'library' && libraryTab === 'hidden';
  const folders = savedFolders.filter((f) => !f.rule);
  const openFolder = section === 'library' && libraryTab === 'saved' ? folders.find((f) => f.id === activeFolderId) : undefined;
  const done = () => {
    setFolderOpen(false);
    setSelecting(false);
  };
  const addTo = (id: string, name: string) => {
    const ids = posts.filter((p) => !p.origin).map((p) => p.fullName);
    setPostsInFolder(id, ids, true);
    pushToast({ message: `Added ${ids.length} to "${name}".`, tone: 'success' });
    done();
  };
  const download = async () => {
    const files = posts.flatMap(filesOfPost);
    if (files.length === 0) {
      pushToast({ message: 'These posts have no files to download.', tone: 'info' });
      return;
    }
    if (files.length > MANY_FILES && !window.confirm(`Download ${files.length} files?`)) return;
    for (let i = 0; i < files.length; i += 1) {
      setProgress(`${i + 1} of ${files.length}`);
      await downloadFile(files[i].url, files[i].name);
      // Browsers drop downloads that are started at the same moment
      await new Promise((r) => setTimeout(r, 450));
    }
    setProgress(null);
    pushToast({ message: `Started ${files.length} ${files.length === 1 ? 'download' : 'downloads'}.`, tone: 'success' });
    done();
  };

  const action = (label: string, Icon: typeof Bookmark, run: () => void) => (
    <button
      type="button"
      disabled={none || Boolean(progress)}
      onClick={run}
      aria-label={label}
      className="min-w-[46px] sm:min-w-[56px] min-h-[46px] px-1 sm:px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40"
      style={{ color: 'var(--text-primary)' }}
    >
      <Icon className="w-4 h-4" />
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );

  return (
    <div
      data-testid="selection-bar"
      role="toolbar"
      aria-label="Actions for the selected posts"
      className="fixed z-40 inset-x-2 bottom-2 md:inset-x-auto md:left-1/2 md:-translate-x-1/2 md:bottom-5 rounded-2xl border shadow-2xl p-2 pb-safe"
      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
    >
      {folderOpen && (
        <div className="px-1 pb-2 mb-2 border-b space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => addTo(f.id, f.name)}
                className="min-h-[36px] px-3 rounded-lg border text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                {f.name}
              </button>
            ))}
          </div>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newName.trim()) return;
              const f = createSavedFolder(newName);
              setNewName('');
              addTo(f.id, f.name);
            }}
          >
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New folder"
              aria-label="Name of a new folder"
              className="flex-1 min-w-0 h-9 px-3 rounded-lg border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            />
            <button type="submit" className="h-9 px-3 rounded-lg text-xs font-semibold" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
              Create
            </button>
          </form>
        </div>
      )}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={done}
          aria-label="Stop selecting"
          className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <X className="w-4 h-4" />
        </button>
        <span className="shrink-0 min-w-[20px] sm:min-w-[64px] text-xs font-semibold" aria-live="polite" data-testid="selection-count" style={{ color: 'var(--text-primary)' }}>
          {progress || (none ? 'Tap posts' : <>{posts.length}<span className="sr-only sm:not-sr-only"> selected</span></>)}
        </span>
        <div className="flex items-center overflow-x-auto no-scrollbar">
          {action(allSaved ? 'Unsave' : 'Save', allSaved ? BookmarkX : Bookmark, () => {
            void setPostsFlag('save', posts, !allSaved);
            done();
          })}
          {settings.enableSavedFolders &&
            (openFolder
              ? action('Take out', FolderPlus, () => {
                  setPostsInFolder(openFolder.id, posts.map((p) => p.fullName), false);
                  done();
                })
              : action('Folder', FolderPlus, () => setFolderOpen((v) => !v)))}
          {/* The phone app hands files to the browser one by one, which does not work for many */}
          {!isNativeCapacitor() && action('Download', Download, () => void download())}
          {action(inHidden ? 'Unhide' : 'Hide', inHidden ? Eye : EyeOff, () => {
            void setPostsFlag('hide', posts, !inHidden);
            done();
          })}
          {action('Read', Eye, () => {
            markVisibleRead(posts.map((p) => p.id));
            done();
          })}
          {settings.enableMoreLikeThis !== false && (
            <button
              type="button"
              disabled={none || Boolean(progress)}
              onClick={() => {
                openSuggestionsForPosts(posts);
                done();
              }}
              aria-label="More like these"
              data-testid="selection-more-like-these"
              className="min-w-[46px] sm:min-w-[56px] min-h-[46px] px-1 sm:px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40"
              style={{ color: 'var(--accent)' }}
            >
              <Sparkles className="w-4 h-4" />
              <span className="whitespace-nowrap">Similar</span>
            </button>
          )}
          <button
            type="button"
            onClick={selectAll}
            aria-label="Select all"
            className="min-w-[46px] sm:min-w-[56px] min-h-[46px] px-1 sm:px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--accent)' }}
          >
            <CheckCheck className="w-4 h-4" />
            <span>All</span>
          </button>
        </div>
      </div>
    </div>
  );
}
