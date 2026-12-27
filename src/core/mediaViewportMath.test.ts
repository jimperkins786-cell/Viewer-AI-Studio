import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isScrollableFitMode,
  normalizeWheelDelta,
  resolveScrollEdgeSwipe,
  resolveViewportWheelAction,
  scrollAxisForFitMode,
} from './mediaViewportMath';

test('normalizeWheelDelta scales line and page modes to pixels', () => {
  assert.equal(normalizeWheelDelta(100, 0), 100);
  assert.equal(normalizeWheelDelta(3, 1), 48);
  assert.equal(normalizeWheelDelta(1, 2), 400);
  assert.equal(normalizeWheelDelta(0, 0), 0);
});

test('Ctrl+wheel zooms using middle wheel OR Keychron M6 side thumb wheel', () => {
  const zoomIn = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: -100,
    deltaMode: 0,
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'y',
    canScrollX: false,
    canScrollY: true,
    scale: 1,
  });
  assert.equal(zoomIn.kind, 'zoom');
  assert.ok(zoomIn.kind === 'zoom' && zoomIn.factor > 1);

  const zoomOutThumb = resolveViewportWheelAction({
    deltaX: 100,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    scrollable: false,
    scrollAxis: 'both',
    canScrollX: false,
    canScrollY: false,
    scale: 2,
  });
  assert.equal(zoomOutThumb.kind, 'zoom');
  assert.ok(zoomOutThumb.kind === 'zoom' && zoomOutThumb.factor < 1);
});

test('Fit-height (horizontal overflow) scrolls side to side with middle wheel OR side thumb wheel', () => {
  const viaMiddle = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: 120,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'x',
    canScrollX: true,
    canScrollY: false,
    scale: 1,
  });
  assert.deepEqual(viaMiddle, { kind: 'scroll', dx: 120, dy: 0 });

  const viaSideWheel = resolveViewportWheelAction({
    deltaX: -80,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'x',
    canScrollX: true,
    canScrollY: false,
    scale: 1,
  });
  assert.deepEqual(viaSideWheel, { kind: 'scroll', dx: -80, dy: 0 });
});

test('Fit-width (vertical overflow) scrolls up/down with middle wheel OR side thumb wheel', () => {
  const viaMiddle = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: 100,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'y',
    canScrollX: false,
    canScrollY: true,
    scale: 1,
  });
  assert.deepEqual(viaMiddle, { kind: 'scroll', dx: 0, dy: 100 });

  const viaSideWheel = resolveViewportWheelAction({
    deltaX: 90,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'y',
    canScrollX: false,
    canScrollY: true,
    scale: 1,
  });
  assert.deepEqual(viaSideWheel, { kind: 'scroll', dx: 0, dy: 90 });
});

test('Dual-axis overflow (zoomed fit or 1:1) separates vertical middle wheel and horizontal thumb/Shift+wheel', () => {
  const bothAxes = resolveViewportWheelAction({
    deltaX: 45,
    deltaY: 90,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'both',
    canScrollX: true,
    canScrollY: true,
    scale: 2,
  });
  assert.deepEqual(bothAxes, { kind: 'scroll', dx: 45, dy: 90 });

  const shiftWheel = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: 120,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: true,
    scrollable: true,
    scrollAxis: 'both',
    canScrollX: true,
    canScrollY: true,
    scale: 2,
  });
  assert.deepEqual(shiftWheel, { kind: 'scroll', dx: 120, dy: 0 });
});

test('Non-scrollable zoomed mode pans with wheel and does not hijack unzoomed wheel', () => {
  const zoomedPan = resolveViewportWheelAction({
    deltaX: 30,
    deltaY: 60,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: false,
    scrollAxis: 'both',
    canScrollX: false,
    canScrollY: false,
    scale: 2,
  });
  assert.deepEqual(zoomedPan, { kind: 'pan', dx: -30, dy: -60 });

  const unzoomed = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: 100,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: false,
    scrollAxis: 'both',
    canScrollX: false,
    canScrollY: false,
    scale: 1,
  });
  assert.deepEqual(unzoomed, { kind: 'passthrough' });
});

test('One-handed wheel zoom and middle-hold wheel zoom resolve 5% steps and carousel side-wheel slide stepping', () => {
  // Middle-hold + main wheel zooms 5% anywhere
  const midZoomIn = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: -100,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'both',
    canScrollX: true,
    canScrollY: true,
    scale: 1.5,
    middleHeld: true,
  });
  assert.equal(midZoomIn.kind, 'zoom');
  assert.equal(midZoomIn.stepDelta, 0.05);

  // Fit-width with oneHandedWheelZoom: main wheel scrolls Y, side wheel zooms 5%
  const fwScroll = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: 120,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'y',
    canScrollX: false,
    canScrollY: true,
    scale: 1,
    oneHandedWheelZoom: true,
  });
  assert.deepEqual(fwScroll, { kind: 'scroll', dx: 0, dy: 120 });

  const fwSideZoom = resolveViewportWheelAction({
    deltaX: -120,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'y',
    canScrollX: false,
    canScrollY: true,
    scale: 1,
    oneHandedWheelZoom: true,
  });
  assert.equal(fwSideZoom.kind, 'zoom');
  assert.equal(fwSideZoom.stepDelta, 0.05);

  // Fit-height with oneHandedWheelZoom: side wheel pans X, main wheel zooms 5%
  const fhSidePan = resolveViewportWheelAction({
    deltaX: 100,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'x',
    canScrollX: true,
    canScrollY: false,
    scale: 1,
    oneHandedWheelZoom: true,
  });
  assert.deepEqual(fhSidePan, { kind: 'scroll', dx: 100, dy: 0 });

  const fhMainZoom = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: 100,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'x',
    canScrollX: true,
    canScrollY: false,
    scale: 1,
    oneHandedWheelZoom: true,
  });
  assert.equal(fhMainZoom.kind, 'zoom');
  assert.equal(fhMainZoom.stepDelta, -0.05);

  // Carousel mode at 1x: side wheel steps slides
  const slideNext = resolveViewportWheelAction({
    deltaX: 120,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: false,
    scrollAxis: 'both',
    canScrollX: false,
    canScrollY: false,
    scale: 1,
    canSlideHorizontally: true,
  });
  assert.deepEqual(slideNext, { kind: 'slide', dir: 'next' });

  // One-handed mode stays consistent even when zoomed in (both axes overflowing) or when HUD toggles!
  const fwZoomedSideZoom = resolveViewportWheelAction({
    deltaX: -120,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'y',
    canScrollX: true,
    canScrollY: true,
    scale: 1.5,
    oneHandedWheelZoom: true,
  });
  assert.equal(fwZoomedSideZoom.kind, 'zoom');
  assert.equal(fwZoomedSideZoom.stepDelta, 0.05);

  // Shift + main wheel in one-handed fit-width pans horizontally when zoomed in
  const fwZoomedShiftPan = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: 120,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: true,
    scrollable: true,
    scrollAxis: 'y',
    canScrollX: true,
    canScrollY: true,
    scale: 1.5,
    oneHandedWheelZoom: true,
  });
  assert.deepEqual(fwZoomedShiftPan, { kind: 'scroll', dx: 120, dy: 0 });

  // Fit-height in one-handed mode: main wheel still zooms even when zoomed in (canScrollY=true)
  const fhZoomedMainZoom = resolveViewportWheelAction({
    deltaX: 0,
    deltaY: -100,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'x',
    canScrollX: true,
    canScrollY: true,
    scale: 1.4,
    oneHandedWheelZoom: true,
  });
  assert.equal(fhZoomedMainZoom.kind, 'zoom');
  assert.equal(fhZoomedMainZoom.stepDelta, 0.05);

  // Fit-height in one-handed mode with narrow gallery image (no X overflow at 1x): side wheel steps slides
  const fhNarrowSlide = resolveViewportWheelAction({
    deltaX: 120,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    scrollable: true,
    scrollAxis: 'x',
    canScrollX: false,
    canScrollY: false,
    scale: 1,
    oneHandedWheelZoom: true,
    canSlideHorizontally: true,
  });
  assert.deepEqual(fhNarrowSlide, { kind: 'slide', dir: 'next' });
});

test('resolveScrollEdgeSwipe only triggers navigation when already pinned at the scroll edge', () => {
  // Mid-scroll horizontally: must NOT swipe to next slide!
  assert.equal(
    resolveScrollEdgeSwipe({
      startScrollLeft: 200,
      startScrollTop: 0,
      maxScrollLeft: 500,
      maxScrollTop: 0,
      dx: -120,
      dy: 5,
    }),
    null,
  );
  // Already at right edge and pulling left -> 'left' (next slide)
  assert.equal(
    resolveScrollEdgeSwipe({
      startScrollLeft: 499,
      startScrollTop: 0,
      maxScrollLeft: 500,
      maxScrollTop: 0,
      dx: -120,
      dy: 5,
    }),
    'left',
  );
  // Already at left edge and pulling right -> 'right' (prev slide)
  assert.equal(
    resolveScrollEdgeSwipe({
      startScrollLeft: 0,
      startScrollTop: 0,
      maxScrollLeft: 500,
      maxScrollTop: 0,
      dx: 120,
      dy: 0,
    }),
    'right',
  );
});

test('isScrollableFitMode and scrollAxisForFitMode map all fit modes', () => {
  assert.equal(isScrollableFitMode('fit'), false);
  assert.equal(isScrollableFitMode('fit-width'), true);
  assert.equal(isScrollableFitMode('fit-height'), true);
  assert.equal(isScrollableFitMode('actual'), true);
  assert.equal(scrollAxisForFitMode('fit-height'), 'x');
  assert.equal(scrollAxisForFitMode('fit-width'), 'y');
  assert.equal(scrollAxisForFitMode('actual'), 'both');
});
