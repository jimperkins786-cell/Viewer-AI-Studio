import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMediaFailure,
  extractHostLabel,
  resolveVideoTapAction,
} from './mediaHealth';
import {
  DEFAULT_UI_SCALE,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  clampUiScale,
  computeRootFontSizePx,
  formatUiScalePercent,
  stepUiScale,
} from './uiScale';

test('classifyMediaFailure identifies deleted/404, timeout, decode, and network errors accurately', () => {
  const removed = classifyMediaFailure({ httpStatus: 404, hostLabel: 'Reddit' });
  assert.equal(removed.reason, 'deleted_or_removed');
  assert.match(removed.headline, /unavailable or removed/i);
  assert.equal(removed.canRetry, false);

  const gone = classifyMediaFailure({ httpStatus: 410, hostLabel: 'RedGIFs' });
  assert.equal(gone.reason, 'deleted_or_removed');

  const blocked = classifyMediaFailure({ httpStatus: 403, hostLabel: 'Streamable' });
  assert.equal(blocked.reason, 'deleted_or_removed');

  const timedOut = classifyMediaFailure({ timedOut: true, hostLabel: 'Streamable' });
  assert.equal(timedOut.reason, 'timeout');
  assert.match(timedOut.detail, /Streamable/);
  assert.equal(timedOut.canRetry, true);

  const unsupported = classifyMediaFailure({ mediaErrorCode: 4, hostLabel: 'Reddit' });
  assert.equal(unsupported.reason, 'deleted_or_removed');

  const decode = classifyMediaFailure({ mediaErrorCode: 3, hostLabel: 'Imgur' });
  assert.equal(decode.reason, 'format_unsupported');

  const network = classifyMediaFailure({ mediaErrorCode: 2, hostLabel: 'Reddit' });
  assert.equal(network.reason, 'network_error');
});

test('extractHostLabel maps known media hosts and falls back cleanly on invalid URLs', () => {
  assert.equal(extractHostLabel('https://www.youtube.com/watch?v=abc'), 'YouTube');
  assert.equal(extractHostLabel('https://v.redd.it/xyz/DASH_720.mp4'), 'Reddit');
  assert.equal(extractHostLabel('/api/redgifs-video/swiftfox'), 'RedGIFs');
  assert.equal(extractHostLabel('/api/streamable-video/abc123'), 'Streamable');
  assert.equal(extractHostLabel('https://cdn.example.org/clip.mp4'), 'cdn.example.org');
  assert.equal(extractHostLabel('not-a-url'), 'the source host');
});

test('resolveVideoTapAction reveals overlay on touch instead of toggling play or jumping fullscreen', () => {
  assert.equal(
    resolveVideoTapAction({ isTouchInteraction: true, controlsVisible: false }),
    'show_overlay',
  );
  assert.equal(
    resolveVideoTapAction({ isTouchInteraction: true, controlsVisible: true }),
    'hide_overlay',
  );
  assert.equal(
    resolveVideoTapAction({ isTouchInteraction: false, controlsVisible: false }),
    'toggle_play',
  );
});

test('uiScale helpers clamp, step, format, and compute root font size reliably', () => {
  assert.equal(clampUiScale(undefined), DEFAULT_UI_SCALE);
  assert.equal(clampUiScale(0.5), MIN_UI_SCALE);
  assert.equal(clampUiScale(2.0), MAX_UI_SCALE);
  assert.equal(clampUiScale(1.07), 1.07);

  assert.equal(stepUiScale(1, 1), 1.05);
  assert.equal(stepUiScale(1, -1), 0.95);
  assert.equal(stepUiScale(MAX_UI_SCALE, 1), MAX_UI_SCALE);
  assert.equal(stepUiScale(MIN_UI_SCALE, -1), MIN_UI_SCALE);

  assert.equal(formatUiScalePercent(1.1), '110%');
  assert.equal(computeRootFontSizePx(1), 16);
  assert.equal(computeRootFontSizePx(1.1), 17.6);
  assert.equal(computeRootFontSizePx(0.9), 14.4);
});

test('nextVideoRecoveryStage steps RedGIFs/Streamable through SD direct and SD proxy before failing', async () => {
  const { nextVideoRecoveryStage, getLowBandwidthPreviewUrl, buildScrubberPreviewMetrics } =
    await import('./mediaHealth');

  assert.equal(nextVideoRecoveryStage('primary', { hasRedgifsId: true, isNative: false }), 'sd_direct');
  assert.equal(nextVideoRecoveryStage('sd_direct', { hasRedgifsId: true, isNative: false }), 'sd_proxy');
  assert.equal(nextVideoRecoveryStage('sd_proxy', { hasRedgifsId: true, isNative: false }), 'exhausted');
  assert.equal(nextVideoRecoveryStage('sd_direct', { hasRedgifsId: true, isNative: true }), 'exhausted');
  assert.equal(nextVideoRecoveryStage('primary', { hasRedgifsId: false, isStreamable: false }), 'exhausted');

  assert.equal(
    getLowBandwidthPreviewUrl({ redgifsId: 'abc123', mp4Url: '/api/redgifs-video/abc123' }),
    '/api/redgifs-video/abc123?quality=sd',
  );
  assert.equal(
    getLowBandwidthPreviewUrl({ mp4Url: '/api/streamable-video/xyz' }),
    '/api/streamable-video/xyz?quality=sd',
  );

  const mid = buildScrubberPreviewMetrics({ clientX: 250, rectLeft: 100, rectWidth: 300, duration: 60 });
  assert.ok(mid);
  assert.equal(mid.ratio, 0.5);
  assert.equal(mid.timeSec, 30);
  assert.equal(mid.clampedLeftPct, 50);

  const edge = buildScrubberPreviewMetrics({ clientX: 90, rectLeft: 100, rectWidth: 300, duration: 60 });
  assert.ok(edge);
  assert.equal(edge.ratio, 0);
  assert.equal(edge.timeSec, 0);
  assert.equal(edge.clampedLeftPct, 12);
});

