/**
 * Список ленивых файлов карты для service worker'а: public/offline-assets.json.
 *
 * Карта на /map и «На маршруте» приходит через next/dynamic. В HTML страницы её
 * файлов нет, и воркер, который кладёт в память файлы из HTML, о них не знал.
 * При связи рисует своя карта, без сети экран берёт запасную (Leaflet) — её
 * кода телефон не видел ни разу, и экран падал целиком (28.12).
 *
 * Имена файлов содержат хеш сборки, поэтому список пишет сама сборка: запуск —
 * после `next build` (package.json, Dockerfile). Читает его public/sw.js.
 */
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

/** Чьи ленивые файлы нужны без сети: экраны прекэша с картой и сами карты. */
const OFFLINE_OWNERS = ['app/map/', 'app/planning/', 'app/offline/', 'components/shared/LeafletMap.tsx', 'components/shared/VedarMap.tsx'];
/** Без любой из этих записей карта без сети не поднимется — сборка краснеет. */
const REQUIRED = [
  'app/map/_MapPageClient.tsx -> @/components/shared/LeafletMap',
  'app/map/_MapPageClient.tsx -> @/components/shared/VedarMap',
  'components/shared/LeafletMap.tsx -> leaflet',
  'components/shared/VedarMap.tsx -> maplibre-gl',
];

function offlineAssets(manifest) {
  const missing = REQUIRED.filter((key) => !manifest[key] || manifest[key].files.length === 0);
  if (missing.length > 0) throw new Error(`в сборке нет ленивых файлов: ${missing.join('; ')}`);
  const files = new Set();
  for (const [key, entry] of Object.entries(manifest)) {
    if (OFFLINE_OWNERS.some((owner) => key.startsWith(owner))) entry.files.forEach((f) => files.add(`/_next/${f}`));
  }
  return [...files].sort();
}

module.exports = { offlineAssets };

if (require.main === module) {
  const root = join(__dirname, '..');
  const files = offlineAssets(JSON.parse(readFileSync(join(root, '.next', 'react-loadable-manifest.json'), 'utf8')));
  writeFileSync(join(root, 'public', 'offline-assets.json'), JSON.stringify({ files }));
  process.stdout.write(`offline-assets.json: ${files.length} файлов\n`);
}
