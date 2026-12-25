import React from 'react';
import { Bookmark, Home, Inbox, Search, Settings } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';
import { AppLink } from './AppLink';
import { sectionPath } from '../core/appLinks';

export function MobileBottomNav() {
  const { section, setSection, setCommandOpen, account, chromeHidden } = useViewerStore();

  const items = [
    {
      id: 'feed',
      label: 'Feed',
      to: sectionPath('feed'),
      icon: Home,
      active: section === 'feed',
      onClick: () => setSection('feed'),
    },
    {
      id: 'search',
      label: 'Explore',
      to: undefined as string | undefined,
      icon: Search,
      active: false,
      onClick: () => setCommandOpen(true),
    },
    {
      id: 'library',
      label: 'Library',
      to: sectionPath('library'),
      icon: Bookmark,
      active: section === 'library',
      onClick: () => setSection('library'),
    },
    {
      id: 'inbox',
      label: 'Inbox',
      to: sectionPath('inbox'),
      icon: Inbox,
      active: section === 'inbox',
      badge: account.inboxCount > 0 ? account.inboxCount : undefined,
      onClick: () => setSection('inbox'),
    },
    {
      id: 'settings',
      label: 'Settings',
      to: sectionPath('settings'),
      icon: Settings,
      active: section === 'settings' || section === 'account',
      onClick: () => setSection('settings'),
    },
  ];

  return (
    <nav
      data-bottom-nav
      aria-label="Mobile navigation"
      data-testid="mobile-bottom-nav"
      data-chrome-hidden={chromeHidden ? 'true' : 'false'}
      aria-hidden={chromeHidden || undefined}
      className={`md:hidden fixed bottom-0 left-0 right-0 z-40 border-t backdrop-blur-md pb-safe transition-transform duration-200 ease-out ${
        chromeHidden ? 'translate-y-full pointer-events-none' : 'translate-y-0'
      }`}
      style={{
        backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="grid grid-cols-5 h-[50px]">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <AppLink
              key={item.id}
              to={item.to}
              onClick={item.onClick}
              aria-label={item.label}
              aria-current={item.active ? 'page' : undefined}
              className="relative flex flex-col items-center justify-center gap-0.5 min-h-[40px] transition-colors"
              style={{
                color: item.active ? 'var(--accent)' : 'var(--text-muted)',
              }}
            >
              <Icon className="w-[17px] h-[17px]" strokeWidth={item.active ? 2.2 : 1.8} />
              <span className="text-[10px] font-medium leading-none">{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className="absolute top-1 right-[24%] font-mono-tabular text-[9.5px] font-semibold"
                  style={{ color: 'var(--accent)' }}
                >
                  {item.badge}
                </span>
              )}
            </AppLink>
          );
        })}
      </div>
    </nav>
  );
}
