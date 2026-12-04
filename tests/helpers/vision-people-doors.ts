/**
 * Двери, через которые снимок шлёт человек: каждая берёт место в общем
 * суточном счёте распознавания (lib/ai/vision-daily-cap).
 *
 * Один список на два сторожа (ревью безопасности #4058: проверка двери по
 * устройству кода не судила, держит ли она отказ на деле):
 *  - перепись tests/unit/vision-doors-census.test.ts требует, чтобы каждый
 *    вызывающий зрения был здесь или среди вызывающих «не человек»;
 *  - суд вызовом tests/unit/ai-vision-daily-caps.test.ts зовёт каждую дверь
 *    из этого списка при каждом отказе счёта и требует, чтобы платного вызова
 *    не было. Сцена на каждую дверь обязательна: без неё не собирается тип.
 */
export const VISION_PEOPLE_DOORS = [
  'app/api/ai/vision/route.ts',
  'lib/kuzmich/photo-vision.ts',
] as const;

export type VisionPeopleDoor = (typeof VISION_PEOPLE_DOORS)[number];
