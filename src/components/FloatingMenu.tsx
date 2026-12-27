import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8;

interface FloatingMenuProps {
  anchor: React.RefObject<HTMLElement | null>;
  width: number;
  onClose: () => void;
  label: string;
  origin?: string;
  children: React.ReactNode;
}

/** A menu above everything else, so a short card cannot cut it off. Opens to the side with the most room. */
export function FloatingMenu({ anchor, width, onClose, label, origin, children }: FloatingMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const anchorTop = useRef(0);
  const put = useRef(() => {});
  put.current = () => {
    const a = anchor.current?.getBoundingClientRect();
    const el = ref.current;
    if (!a || !el) return;
    anchorTop.current = a.top;
    const nav = document.querySelector<HTMLElement>('[data-bottom-nav]')?.getBoundingClientRect();
    const bottom = nav && nav.height > 0 ? nav.top : window.innerHeight;
    const above = a.top - GAP * 2;
    const below = bottom - a.bottom - GAP * 2;
    const height = el.scrollHeight + 2;
    const up = above >= height || above >= below;
    const left = Math.min(Math.max(GAP, a.right - width), window.innerWidth - width - GAP);
    setPlace({
      left,
      maxHeight: Math.max(120, up ? above : below),
      ...(up ? { bottom: window.innerHeight - a.top + GAP } : { top: a.bottom + GAP }),
    });
  };
  useLayoutEffect(() => put.current(), [anchor, width]);

  useEffect(() => {
    const inside = (e: Event) => {
      const t = e.target as Node;
      return ref.current?.contains(t) || anchor.current?.contains(t);
    };
    const onDown = (e: Event) => {
      if (!inside(e)) closeRef.current();
    };
    const onScroll = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      // Something else scrolled: the menu still sits at its button
      const top = anchor.current?.getBoundingClientRect().top;
      if (top !== undefined && Math.abs(top - anchorTop.current) < 3) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeRef.current();
      anchor.current?.querySelector('button')?.focus();
    };
    // The keyboard of a phone sliding away is a resize too
    const onResize = () => put.current();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [anchor]);

  // React passes events on to the card the menu belongs to, which would open the post or start a swipe
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div
      ref={ref}
      aria-label={label}
      data-origin={origin}
      onClick={stop}
      onDoubleClick={stop}
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
      onPointerDown={stop}
      className="fixed py-1.5 rounded-xl border shadow-xl z-[60] text-xs overflow-y-auto overscroll-contain"
      style={{
        width,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
        visibility: place ? 'visible' : 'hidden',
        ...place,
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
