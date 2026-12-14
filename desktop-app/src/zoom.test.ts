import { afterEach, describe, expect, it } from 'vitest';
import {
  ZOOM_KEY,
  applyZoom,
  cssWidth,
  currentZoom,
  nearestLevel,
  readZoom,
  restoreZoom,
  stepZoom,
  subscribeZoom,
  zoomBy,
} from './zoom.js';

afterEach(() => {
  localStorage.clear();
  applyZoom(100);
});

describe('zoom', () => {
  it('steps through the levels and stops at 70 and 200', () => {
    expect(stepZoom(100, 'in')).toBe(110);
    expect(stepZoom(100, 'out')).toBe(90);
    expect(stepZoom(200, 'in')).toBe(200);
    expect(stepZoom(70, 'out')).toBe(70);
    expect(stepZoom(70, 'reset')).toBe(100);
    expect(nearestLevel(130)).toBe(125);
  });

  it('reads a stored level, and falls back to 100 for junk', () => {
    expect(readZoom({ getItem: () => '150' })).toBe(150);
    expect(readZoom({ getItem: () => 'x' })).toBe(100);
    expect(readZoom({ getItem: () => null })).toBe(100);
    expect(readZoom(null)).toBe(100);
  });

  it('persists the level and restores it at launch', () => {
    zoomBy('in');
    zoomBy('in');
    expect(localStorage.getItem(ZOOM_KEY)).toBe('125');
    applyZoom(100);
    localStorage.setItem(ZOOM_KEY, '175');
    expect(restoreZoom()).toBe(175);
    expect(document.documentElement.style.fontSize).toBe('28px');
  });

  it('measures the layout width in CSS pixels at the current zoom', () => {
    window.innerWidth = 1920;
    expect(cssWidth()).toBe(1920);
    applyZoom(200);
    expect(cssWidth()).toBe(960);
    applyZoom(70);
    expect(Math.round(cssWidth())).toBe(2743);
  });

  it('tells subscribers when the level changes', () => {
    let n = 0;
    const off = subscribeZoom(() => n++);
    zoomBy('in');
    off();
    zoomBy('in');
    expect(n).toBe(1);
    expect(currentZoom()).toBe(125);
  });
});
