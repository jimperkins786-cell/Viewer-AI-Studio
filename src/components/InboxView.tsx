import React, { useEffect, useState } from 'react';
import {
  CheckCheck,
  ExternalLink,
  MailPlus,
  Reply,
  Send,
} from 'lucide-react';
import { apiClient } from '../core/apiClient';
import { formatRelativeAge } from '../core/ranking';
import type { InboxBox, InboxMessage } from '../core/types';
import { useViewerStore } from '../store/viewerStore';
import { MarkdownRenderer } from './MarkdownRenderer';
import { AppLink } from './AppLink';
import { sectionPath, subPath, userPath } from '../core/appLinks';

const BOXES: Array<{ id: InboxBox; label: string }> = [
  { id: 'inbox', label: 'All Inbox' },
  { id: 'unread', label: 'Unread' },
  { id: 'comments', label: 'Comment Replies' },
  { id: 'messages', label: 'Messages' },
  { id: 'mentions', label: 'Mentions' },
  { id: 'sent', label: 'Sent' },
];

export function InboxView() {
  const {
    account,
    openComments,
    openSubreddit,
    openUserProfile,
    setSection,
    syncAccount,
    pushToast,
  } = useViewerStore();

  const [box, setBox] = useState<InboxBox>('inbox');
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');

  const loadBox = async (targetBox: InboxBox, cursor?: string | null) => {
    setLoading(true);
    try {
      const res = await apiClient.fetchMessages(targetBox, cursor);
      setMessages((prev) => (cursor ? [...prev, ...res.messages] : res.messages));
      setAfter(res.after);
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Unable to load inbox.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBox(box, null);
  }, [box, account.connected]);

  const handleMarkRead = async (msg: InboxMessage) => {
    if (!msg.isNew) return;
    setMessages((prev) =>
      prev.map((m) => (m.fullName === msg.fullName ? { ...m, isNew: false } : m)),
    );
    try {
      await apiClient.markMessagesRead({ id: msg.fullName });
      syncAccount(false);
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    setMessages((prev) => prev.map((m) => ({ ...m, isNew: false })));
    try {
      await apiClient.markMessagesRead({ all: true });
      syncAccount(true);
      pushToast({ message: 'All messages marked read on Reddit.', tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Could not mark all read.',
        tone: 'error',
      });
    }
  };

  const handleReply = async (msg: InboxMessage) => {
    if (!replyText.trim()) return;
    try {
      await apiClient.submitComment(msg.fullName, replyText.trim());
      setReplyingTo(null);
      setReplyText('');
      pushToast({ message: 'Reply sent to Reddit.', tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Reply failed.',
        tone: 'error',
      });
    }
  };

  const handleViewThread = async (contextPath: string) => {
    try {
      const res = await apiClient.fetchPostByPermalink(contextPath);
      if (res.post) openComments(res.post);
      else pushToast({ message: 'Could not open thread.', tone: 'error' });
    } catch {
      pushToast({ message: 'Could not open thread.', tone: 'error' });
    }
  };

  const handleCompose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTo.trim() || !composeSubject.trim() || !composeBody.trim()) return;
    try {
      await apiClient.composeMessage(composeTo.trim(), composeSubject.trim(), composeBody.trim());
      setComposeOpen(false);
      setComposeTo('');
      setComposeSubject('');
      setComposeBody('');
      pushToast({ message: `Message sent to u/${composeTo.trim()}.`, tone: 'success' });
    } catch (err) {
      pushToast({
        message: err instanceof Error ? err.message : 'Could not send message.',
        tone: 'error',
      });
    }
  };

  return (
    <div className="max-w-[900px] mx-auto px-4 md:px-6 py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Inbox
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Synced directly with your Reddit replies, mentions, and messages.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {account.connected && (
            <>
              <button
                type="button"
                onClick={() => setComposeOpen((v) => !v)}
                className="px-3 py-2 rounded-[var(--radius-control)] border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <MailPlus className="w-3.5 h-3.5" />
                <span>Compose</span>
              </button>
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="px-3 py-2 rounded-[var(--radius-control)] text-xs font-semibold flex items-center gap-1.5"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Box Tabs */}
      <div
        className="flex items-center gap-1 overflow-x-auto border-b pb-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {BOXES.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => setBox(b.id)}
            className="px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors"
            style={{
              backgroundColor: box === b.id ? 'var(--accent-soft)' : 'transparent',
              color: box === b.id ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            {b.label}
          </button>
        ))}
      </div>

      {/* Compose Direct Message Form */}
      {composeOpen && (
        <form
          onSubmit={handleCompose}
          className="p-4 rounded-xl border space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={composeTo}
              onChange={(e) => setComposeTo(e.target.value)}
              placeholder="Recipient username (without u/)"
              aria-label="Recipient username"
              className="px-3 py-2 text-xs rounded-lg border bg-transparent"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <input
              type="text"
              value={composeSubject}
              onChange={(e) => setComposeSubject(e.target.value)}
              placeholder="Subject"
              aria-label="Message subject"
              className="px-3 py-2 text-xs rounded-lg border bg-transparent"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
          </div>
          <textarea
            value={composeBody}
            onChange={(e) => setComposeBody(e.target.value)}
            placeholder="Write your message..."
            aria-label="Message body"
            rows={3}
            className="w-full p-3 text-sm rounded-lg border bg-transparent"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setComposeOpen(false)}
              className="px-3 py-1.5 text-xs rounded-md hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold rounded-md flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send message</span>
            </button>
          </div>
        </form>
      )}

      {/* Message List */}
      {loading && messages.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="h-24 rounded-xl animate-pulse"
              style={{ backgroundColor: 'var(--bg-surface)' }}
            />
          ))}
        </div>
      ) : messages.length === 0 ? (
        <div
          className="p-10 rounded-xl border text-center space-y-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            No messages in this folder
          </p>
          {!account.connected && (
            <AppLink
              to={sectionPath('account')}
              onClick={() => setSection('account')}
              className="inline-block mt-2 px-4 py-2 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Connect Reddit Account
            </AppLink>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {messages.map((msg) => (
            <article
              key={msg.fullName}
              onClick={() => handleMarkRead(msg)}
              className="p-4 rounded-xl border space-y-2 transition-colors"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: msg.isNew ? 'var(--accent)' : 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <AppLink
                    to={userPath(msg.author)}
                    onClick={(e) => {
                      e.stopPropagation();
                      openUserProfile(msg.author);
                    }}
                    className="font-semibold hover:underline"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    u/{msg.author}
                  </AppLink>
                  {msg.subreddit && (
                    <>
                      <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>·</span>
                      <AppLink
                        to={subPath(msg.subreddit!)}
                        onClick={(e) => {
                          e.stopPropagation();
                          openSubreddit(msg.subreddit!);
                        }}
                        className="hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        r/{msg.subreddit}
                      </AppLink>
                    </>
                  )}
                  <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>·</span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {formatRelativeAge(msg.createdUtc)}
                  </span>
                </div>
                {msg.isNew && (
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--accent)' }}>
                    Unread
                  </span>
                )}
              </div>

              <h3 className="font-display text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {msg.linkTitle || msg.subject}
              </h3>

              <div style={{ color: 'var(--text-secondary)' }}>
                <MarkdownRenderer
                  text={msg.body}
                  onSubredditClick={openSubreddit}
                  onUserClick={openUserProfile}
                />
              </div>

              <div className="pt-2 flex items-center gap-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                {account.connected && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setReplyingTo(replyingTo === msg.fullName ? null : msg.fullName);
                      setReplyText('');
                    }}
                    className="flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    <Reply className="w-3.5 h-3.5" />
                    <span>Reply</span>
                  </button>
                )}
                {msg.context && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleViewThread(msg.context!);
                    }}
                    className="flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>View thread in app</span>
                  </button>
                )}
              </div>

              {replyingTo === msg.fullName && (
                <div className="pt-2 space-y-2" onClick={(e) => e.stopPropagation()}>
                  <textarea
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={`Reply to u/${msg.author}...`}
                    rows={2}
                    className="w-full p-2.5 text-sm rounded-lg border bg-transparent"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReplyingTo(null)}
                      className="px-3 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReply(msg)}
                      className="px-3 py-1.5 text-xs font-semibold rounded"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      Send reply
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}

          {after && (
            <button
              type="button"
              onClick={() => loadBox(box, after)}
              disabled={loading}
              className="w-full py-2.5 rounded-xl border text-xs font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              {loading ? 'Loading...' : 'Load older messages'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
