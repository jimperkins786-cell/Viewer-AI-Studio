import React, { useEffect, useState } from 'react';
import { Delete, Eye, Lock, ShieldAlert, Timer } from 'lucide-react';
import { useViewerStore } from '../store/viewerStore';

export function PrivacyOverlays() {
  const {
    panicActive,
    togglePanic,
    privacyBlurred,
    setPrivacyBlurred,
    pinLocked,
    unlockWithPin,
    settings,
  } = useViewerStore();

  const [pinEntry, setPinEntry] = useState('');
  const [pinError, setPinError] = useState(false);
  const [focusSec, setFocusSec] = useState(25 * 60);

  useEffect(() => {
    if (!panicActive || settings.panicCoverStyle !== 'timer') return;
    const id = window.setInterval(() => {
      setFocusSec((s) => (s > 0 ? s - 1 : 25 * 60));
    }, 1000);
    return () => window.clearInterval(id);
  }, [panicActive, settings.panicCoverStyle]);

  useEffect(() => {
    if (!pinLocked) {
      setPinEntry('');
      setPinError(false);
    }
  }, [pinLocked]);

  const handleDigit = async (digit: string) => {
    if (pinEntry.length >= 6) return;
    const next = `${pinEntry}${digit}`;
    setPinEntry(next);
    setPinError(false);
    if (next.length >= 4) {
      const ok = await unlockWithPin(next);
      if (ok) {
        setPinEntry('');
        setPinError(false);
      } else if (next.length === 6) {
        setPinError(true);
        setPinEntry('');
      }
    }
  };

  const handleVerifySubmit = async () => {
    if (pinEntry.length < 4) return;
    const ok = await unlockWithPin(pinEntry);
    if (!ok) {
      setPinError(true);
      setPinEntry('');
    }
  };

  // Keyboard support for PIN lock screen
  useEffect(() => {
    if (!pinLocked) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        void handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPinEntry((p) => p.slice(0, -1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void handleVerifySubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (panicActive) {
    const mins = String(Math.floor(focusSec / 60)).padStart(2, '0');
    const secs = String(focusSec % 60).padStart(2, '0');

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Discreet cover screen"
        data-testid="panic-cover-overlay"
        className="fixed inset-0 z-[120] flex flex-col"
        style={{
          backgroundColor: settings.panicCoverStyle === 'notes' ? '#111214' : '#000000',
          color: '#E5E7EB',
        }}
      >
        {settings.panicCoverStyle === 'notes' && (
          <div className="flex-1 max-w-2xl w-full mx-auto px-6 py-10 space-y-6 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-neutral-500 font-mono-tabular">
                  Workspace · Scratchpad
                </p>
                <h1 className="text-xl font-semibold text-neutral-100 mt-0.5">
                  Weekly Operations Notes
                </h1>
              </div>
              <button
                type="button"
                onClick={() => togglePanic(false)}
                className="px-3 py-1.5 rounded-lg text-xs text-neutral-400 hover:text-neutral-200 hover:bg-white/5 transition-colors"
              >
                Resume (B)
              </button>
            </div>
            <div className="space-y-4 text-sm text-neutral-300 leading-relaxed">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-2">
                  Action Items
                </h2>
                <ul className="space-y-2 text-neutral-400">
                  <li>• Finalize Q4 infrastructure migration checklist before Friday standup.</li>
                  <li>• Audit CDN cache hit ratios and confirm gzip/brotli headers on static assets.</li>
                  <li>• Review quarterly budget spreadsheet with finance ops team.</li>
                  <li>• Update documentation links for onboarding engineers.</li>
                </ul>
              </div>
              <div className="pt-4 border-t border-white/10">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-2">
                  Meeting Summary
                </h2>
                <p className="text-neutral-400">
                  Latency benchmarks dropped 18% after moving static bundles to regional edge nodes.
                  Next review scheduled for Tuesday at 10:00 AM.
                </p>
              </div>
            </div>
          </div>
        )}

        {settings.panicCoverStyle === 'timer' && (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-5">
            <Timer className="w-8 h-8 text-neutral-500" />
            <div className="font-mono-tabular text-6xl font-light tracking-tight text-neutral-100">
              {mins}:{secs}
            </div>
            <p className="text-xs text-neutral-500">Deep Focus Session</p>
            <button
              type="button"
              onClick={() => togglePanic(false)}
              className="mt-4 px-4 py-2 rounded-lg border border-white/10 text-xs text-neutral-400 hover:text-neutral-200 hover:bg-white/5"
            >
              Return (B)
            </button>
          </div>
        )}

        {settings.panicCoverStyle === 'obsidian' && (
          <button
            type="button"
            onClick={() => togglePanic(false)}
            aria-label="Resume from obsidian cover"
            className="flex-1 flex flex-col items-center justify-center p-6 text-center cursor-pointer"
          >
            <span className="font-mono-tabular text-xs text-neutral-700">
              Tap anywhere or press B to resume
            </span>
          </button>
        )}
      </div>
    );
  }

  if (pinLocked && settings.enablePinLock && settings.pinHash) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="PIN lock screen"
        data-testid="pin-lock-overlay"
        className="fixed inset-0 z-[115] bg-black flex items-center justify-center p-6"
      >
        <div className="w-full max-w-[300px] space-y-6 text-center">
          <div className="space-y-2">
            <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center border border-white/10 bg-neutral-950">
              <Lock className="w-5 h-5" style={{ color: 'var(--accent)' }} />
            </div>
            <h1 className="font-display text-lg font-bold text-white">Viewer Locked</h1>
            <p className="text-xs text-neutral-400">
              {pinError ? 'Incorrect PIN — try again' : 'Enter your PIN to unlock'}
            </p>
          </div>

          {/* PIN Dots */}
          <div className="flex items-center justify-center gap-3 h-6">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <span
                key={idx}
                className="w-3 h-3 rounded-full border transition-all"
                style={{
                  borderColor: pinError
                    ? '#EF4444'
                    : idx < pinEntry.length
                      ? 'var(--accent)'
                      : 'rgba(255,255,255,0.25)',
                  backgroundColor:
                    idx < pinEntry.length ? 'var(--accent)' : 'transparent',
                  opacity: idx >= 4 && pinEntry.length <= 4 ? 0.3 : 1,
                }}
              />
            ))}
          </div>

          {/* Numeric Keypad */}
          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => void handleDigit(d)}
                className="min-h-[54px] rounded-2xl border border-white/10 bg-neutral-950 text-lg font-mono-tabular font-semibold text-white hover:bg-neutral-900 active:scale-95 transition-all"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPinEntry((p) => p.slice(0, -1))}
              aria-label="Backspace PIN"
              className="min-h-[54px] rounded-2xl border border-white/10 bg-neutral-950 flex items-center justify-center text-neutral-300 hover:bg-neutral-900"
            >
              <Delete className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => void handleDigit('0')}
              className="min-h-[54px] rounded-2xl border border-white/10 bg-neutral-950 text-lg font-mono-tabular font-semibold text-white hover:bg-neutral-900 active:scale-95 transition-all"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => void handleVerifySubmit()}
              disabled={pinEntry.length < 4}
              className="min-h-[54px] rounded-2xl text-xs font-semibold disabled:opacity-30"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
              }}
            >
              Unlock
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (privacyBlurred && settings.autoBlurOnTabSwitch) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Privacy blur curtain"
        data-testid="privacy-blur-overlay"
        className="fixed inset-0 z-[110] bg-black/85 backdrop-blur-2xl flex items-center justify-center p-6"
      >
        <div className="max-w-xs w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center border border-white/15 bg-neutral-950">
            <ShieldAlert className="w-5 h-5" style={{ color: 'var(--accent)' }} />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-white">Screen Shield Active</h2>
            <p className="text-xs text-neutral-400 mt-1">
              Blurred automatically when you left the tab.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPrivacyBlurred(false)}
            className="w-full min-h-[44px] rounded-xl text-sm font-semibold flex items-center justify-center gap-2"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-fg)',
            }}
          >
            <Eye className="w-4 h-4" />
            <span>Resume Viewing</span>
          </button>
        </div>
      </div>
    );
  }

  return null;
}
