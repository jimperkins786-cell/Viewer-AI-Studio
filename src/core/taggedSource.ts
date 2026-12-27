import { isNativeCapacitor } from './apiClient';
import { pictureModelsSupported } from './pictureHelpers';

export type TaggedSourceId = 'rule34';

export interface TaggedSourceStatus {
  id: TaggedSourceId;
  configured: boolean;
  keyFilePath: string;
  backoffSec: number;
}

const RULE34_ON_KEY = 'viewer_source_rule34_on';
const RULE34_HIDE_AI_KEY = 'viewer_source_rule34_hide_ai';

const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function onTaggedSourceChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tagged booru sources stay PC-only (hidden on Android/native Capacitor and mobile browsers) and require visual safety support. */
export function taggedSourcesSupported(): boolean {
  if (typeof window === 'undefined' || isNativeCapacitor()) return false;
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) return false;
  return pictureModelsSupported();
}

export function isRule34Enabled(): boolean {
  try {
    return taggedSourcesSupported() && localStorage.getItem(RULE34_ON_KEY) === '1';
  } catch {
    return false;
  }
}

export function setRule34Enabled(on: boolean): void {
  try {
    if (on && !taggedSourcesSupported()) return;
    if (on) localStorage.setItem(RULE34_ON_KEY, '1');
    else localStorage.removeItem(RULE34_ON_KEY);
  } catch {
    // ignore storage failures
  }
  notify();
}

/** Hide AI-made posts on Rule34. On by default. */
export function isRule34HideAiMade(): boolean {
  try {
    const val = localStorage.getItem(RULE34_HIDE_AI_KEY);
    return val === null ? true : val !== '0';
  } catch {
    return true;
  }
}

export function setRule34HideAiMade(hide: boolean): void {
  try {
    localStorage.setItem(RULE34_HIDE_AI_KEY, hide ? '1' : '0');
  } catch {
    // ignore storage failures
  }
  notify();
}
