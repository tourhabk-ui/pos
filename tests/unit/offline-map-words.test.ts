/** Без связи заменяется только сетевой отказ слоя; настоящий сбой карты виден (ревью #4545). */
import { describe, it, expect } from 'vitest';
import { mapDiagnosticWords, OFFLINE_PARTIAL_MAP_WORDS } from '@/lib/map/offline-map-words';
import { mapErrorText } from '@/components/shared/VedarMap';

const layer = mapErrorText({
  message: 'AJAXError: Failed to fetch (0): /map-packs/x', sourceId: 'places', file: 'mutnovsky-gorely.places.geojson', mapLoaded: true,
} as Parameters<typeof mapErrorText>[0]);

describe('слова карты без связи', () => {
  it('слой соседнего района не пришёл — человеческие слова', () => {
    expect(mapDiagnosticWords(layer, true)).toBe(OFFLINE_PARTIAL_MAP_WORDS);
  });
  it('старый Safari называет отсутствие связи по-своему — слова те же', () => {
    expect(mapDiagnosticWords('Слой карты не пришёл — a.geojson: The Internet connection appears to be offline.', true)).toBe(OFFLINE_PARTIAL_MAP_WORDS);
  });
  it('та же строка при связи — как есть', () => {
    expect(mapDiagnosticWords(layer, false)).toBe(layer);
  });
  it('настоящий сбой и подсказки о виде без связи не прячутся', () => {
    for (const s of [
      'Своя карта не отрисовалась: стиль не загрузился',
      'сбой кадра: shader compile error',
      'гипсометрия отключена, рельеф тенью — GPU не собрал шейдер: x',
      'вид вне всех районов реестра (зум 12) — здесь пакета карты нет',
      'Слой карты не пришёл — a.pmtiles: HTTP 403',
    ]) expect(mapDiagnosticWords(s, true)).toBe(s);
  });
});
