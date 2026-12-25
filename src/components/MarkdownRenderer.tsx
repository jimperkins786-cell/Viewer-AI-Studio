import React, { useState } from 'react';
import { AppLink } from './AppLink';
import { subPath, userPath } from '../core/appLinks';
import { sanitizeExternalUrl } from '../core/mediaResolver';

interface MarkdownRendererProps {
  text: string;
  onSubredditClick?: (sub: string) => void;
  onUserClick?: (user: string) => void;
  className?: string;
}

function SpoilerSpan({ content }: { content: string }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((r) => !r);
      }}
      aria-label={revealed ? 'Hide spoiler' : 'Reveal spoiler'}
      className="inline px-1.5 py-0.5 rounded text-left transition-colors"
      style={{
        backgroundColor: revealed ? 'var(--bg-elevated)' : 'var(--text-muted)',
        color: revealed ? 'var(--text-primary)' : 'transparent',
      }}
    >
      {content}
    </button>
  );
}

function renderInline(
  line: string,
  keyPrefix: string,
  onSubredditClick?: (sub: string) => void,
  onUserClick?: (user: string) => void,
): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  // Matches: spoilers >!..!<, markdown links [txt](url), inline code `..`, bold **..**, strike ~~..~~, italic *..*, bare URLs, r/sub, u/user
  const pattern =
    /(>!([^!]+?)!<)|(\[([^\]]+)\]\(([^)]+)\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(\*([^*]+)\*)|(https?:\/\/[^\s<>)\]]+)|(\b\/?r\/([a-zA-Z0-9_]{2,30})\b)|(\b\/?u\/([a-zA-Z0-9_-]{2,30})\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }

    const k = `${keyPrefix}-${idx++}`;
    if (match[1]) {
      tokens.push(<SpoilerSpan key={k} content={match[2]} />);
    } else if (match[3]) {
      const safeHref = sanitizeExternalUrl(match[5]);
      if (safeHref) {
        tokens.push(
          <a
            key={k}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="underline decoration-1 underline-offset-2 hover:opacity-80"
            style={{ color: 'var(--accent)' }}
          >
            {match[4]}
          </a>,
        );
      } else {
        tokens.push(match[4]);
      }
    } else if (match[6]) {
      tokens.push(
        <code
          key={k}
          className="px-1.5 py-0.5 rounded text-[0.88em] font-mono-tabular"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
          }}
        >
          {match[7]}
        </code>,
      );
    } else if (match[8]) {
      tokens.push(
        <strong key={k} className="font-semibold">
          {match[9]}
        </strong>,
      );
    } else if (match[10]) {
      tokens.push(
        <del key={k} className="opacity-70">
          {match[11]}
        </del>,
      );
    } else if (match[12]) {
      tokens.push(<em key={k}>{match[13]}</em>);
    } else if (match[14]) {
      const safeHref = sanitizeExternalUrl(match[14]);
      if (safeHref) {
        tokens.push(
          <a
            key={k}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="underline decoration-1 underline-offset-2 break-all hover:opacity-80"
            style={{ color: 'var(--accent)' }}
          >
            {match[14]}
          </a>,
        );
      } else {
        tokens.push(match[14]);
      }
    } else if (match[15]) {
      const subName = match[16];
      tokens.push(
        <AppLink
          key={k}
          to={subPath(subName)}
          onClick={(e) => {
            e.stopPropagation();
            onSubredditClick?.(subName);
          }}
          className="font-medium hover:underline"
          style={{ color: 'var(--accent)' }}
        >
          r/{subName}
        </AppLink>,
      );
    } else if (match[17]) {
      const userName = match[18];
      tokens.push(
        <AppLink
          key={k}
          to={userPath(userName)}
          onClick={(e) => {
            e.stopPropagation();
            onUserClick?.(userName);
          }}
          className="font-medium hover:underline"
          style={{ color: 'var(--text-primary)' }}
        >
          u/{userName}
        </AppLink>,
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

export function MarkdownRenderer({
  text,
  onSubredditClick,
  onUserClick,
  className = '',
}: MarkdownRendererProps) {
  if (!text) return null;

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="my-2 p-3 rounded-lg overflow-x-auto text-xs font-mono-tabular leading-relaxed"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Blockquote (subtle tinted surface, NO thick left accent stripe!)
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`quote-${i}`}
          className="my-2 px-3.5 py-2.5 rounded-lg text-[0.94em] italic"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-secondary)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi} className={qi > 0 ? 'mt-1' : ''}>
              {renderInline(ql, `q-${i}-${qi}`, onSubredditClick, onUserClick)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const listItems: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        listItems.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 ml-4 list-disc space-y-1">
          {listItems.map((item, li) => (
            <li key={li}>{renderInline(item, `li-${i}-${li}`, onSubredditClick, onUserClick)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], `h-${i}`, onSubredditClick, onUserClick);
      blocks.push(
        <p
          key={`h-${i}`}
          className={`font-display font-semibold mt-3 mb-1 ${level === 1 ? 'text-base' : 'text-sm'}`}
        >
          {content}
        </p>,
      );
      i += 1;
      continue;
    }

    // Empty line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^#{1,3}\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="my-1.5 leading-relaxed break-words">
        {renderInline(paraLines.join(' '), `p-${i}`, onSubredditClick, onUserClick)}
      </p>,
    );
  }

  return <div className={`text-[14px] ${className}`}>{blocks}</div>;
}
