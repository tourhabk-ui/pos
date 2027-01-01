// @vitest-environment jsdom
/**
 * Отказ GPS виден над полосой экрана (02.01.2027): на скачанной карте без
 * связи «Своё положение не определено» лежало под нижней полосой /map, и
 * «координат нет» было не отличить от «вот вы».
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

vi.mock('maplibre-gl', () => {
  const any = (own: Record<string, unknown>) => new Proxy(own, { get: (t, k) => (k in t ? t[k as string] : k === 'then' ? undefined : () => undefined) });
  return {
    addProtocol: () => {}, setWorkerUrl: () => {}, getWorkerUrl: () => '',
    AttributionControl: class {}, Marker: class {},
    Map: class { constructor() { return any({
      on: (event: string, cb: () => void) => { if (event === 'load') setTimeout(cb, 0); },
      getZoom: () => 8, getCenter: () => ({ lat: 53, lng: 158.6 }), getCanvas: () => document.createElement('canvas'),
      getBounds: () => ({ getWest: () => 158, getEast: () => 159, getSouth: () => 52, getNorth: () => 54 }),
      touchZoomRotate: { disableRotation: () => undefined },
      getStyle: () => ({ layers: [], sources: {} }), queryRenderedFeatures: () => [],
    }) as never; } },
  };
});
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {}; } }));

import VedarMap from '@/components/shared/VedarMap';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('своя карта: положение не определено', () => {
  it('сказано словами и поднято над тем, что закрывает низ', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null, getParameter: () => 'GPU', RENDERER: 1 } as never);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      geolocation: { watchPosition: (_ok: unknown, no: () => void) => { no(); return 1; }, clearWatch: () => undefined },
    }));
    const map = (bottomInset?: number, outside?: boolean) => (
      <VedarMap center={[53, 158.6]} sources={{ terrainUrl: 'pmtiles://https://packs.example/t.pmtiles', contoursUrl: 'https://packs.example/c.json' }} showUserLocation bottomInset={bottomInset} positionNoteOutside={outside} />
    );
    const { rerender } = render(map(166));
    const note = await screen.findByText('Своё положение не определено');
    expect(note.style.bottom).toBe('178px');
    await act(async () => { rerender(map()); });
    expect(screen.getByText('Своё положение не определено').style.bottom).toBe('12px');
    // Экран сам называет место — карта ему не противоречит.
    await act(async () => { rerender(map(166, true)); });
    expect(screen.queryByText('Своё положение не определено')).toBeNull();
  });
});
