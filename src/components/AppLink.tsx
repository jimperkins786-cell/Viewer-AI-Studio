import React, { createContext, useContext } from 'react';
import { isNativeCapacitor } from '../core/apiClient';

/** The phone app has no tabs, and Android would show its own menu on a long press of a link. */
const hasTabs = !isNativeCapacitor();

function wantsOwnTab(e: React.MouseEvent): boolean {
  return e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1;
}

interface AppLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  /** Address inside the app, see core/appLinks */
  to?: string;
  'data-prefetch-sub'?: string;
  'data-prefetch-feed'?: string;
}

/**
 * Looks and works like a button, but is a real link: right click, Ctrl+click and the wheel button open it in a
 * new tab the way the browser always does.
 */
export function AppLink({ to, onClick, children, ...rest }: AppLinkProps) {
  if (!to || !hasTabs) {
    return (
      <button
        type="button"
        {...(rest as unknown as React.ButtonHTMLAttributes<HTMLButtonElement>)}
        onClick={onClick as unknown as React.MouseEventHandler<HTMLButtonElement>}
      >
        {children}
      </button>
    );
  }
  return (
    <a
      {...rest}
      href={to}
      data-app-link=""
      draggable={false}
      onClick={(e) => {
        if (wantsOwnTab(e)) {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        onClick?.(e);
      }}
    >
      {children}
    </a>
  );
}

/** The post that the pictures inside belong to. */
export const PostLinkContext = createContext<string | undefined>(undefined);

/** Makes a picture a link to its post, next to the browser's own "Save image as". A plain click does what it did. */
export function PostPictureLink({ children }: { children: React.ReactNode }) {
  const to = useContext(PostLinkContext);
  if (!to || !hasTabs) return <>{children}</>;
  return (
    <a
      href={to}
      data-app-link=""
      data-picture-link=""
      draggable={false}
      tabIndex={-1}
      className="contents"
      onClickCapture={(e) => {
        if (wantsOwnTab(e)) e.stopPropagation();
        else e.preventDefault();
      }}
    >
      {children}
    </a>
  );
}

/**
 * Lets the rest of a card (video, empty space, text) be right-clicked like a link too. The browser only offers
 * "Open link in new tab" on a link, so one is put under the pointer for the moment the menu opens.
 */
export function installCardLinks(isPrivate: () => boolean): () => void {
  if (!hasTabs) return () => {};
  let spot: HTMLAnchorElement | null = null;
  const clear = () => {
    spot?.remove();
    spot = null;
  };
  const onDown = (e: MouseEvent) => {
    clear();
    const target = e.target instanceof Element ? e.target : null;
    const link = target?.closest<HTMLAnchorElement>('a[data-app-link]');
    // A tab opened from a private session is private too
    if (link) link.setAttribute('href', `${link.getAttribute('href')?.split('?')[0]}${isPrivate() ? '?private=1' : ''}`);
    if (e.button !== 2 || e.shiftKey || !target || target.closest('a[href], input, textarea, select, img')) return;
    const to = target.closest<HTMLElement>('[data-post-link]')?.dataset.postLink;
    if (!to || window.getSelection()?.toString()) return;
    spot = document.createElement('a');
    spot.href = isPrivate() ? `${to}?private=1` : to;
    spot.style.cssText = `position:fixed;z-index:2147483647;width:24px;height:24px;left:${e.clientX - 12}px;top:${e.clientY - 12}px`;
    document.body.append(spot);
  };
  const onMenu = () => window.setTimeout(clear, 0);
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('contextmenu', onMenu);
  window.addEventListener('blur', clear);
  return () => {
    clear();
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('contextmenu', onMenu);
    window.removeEventListener('blur', clear);
  };
}
