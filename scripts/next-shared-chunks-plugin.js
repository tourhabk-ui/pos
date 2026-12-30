/**
 * Общие части сайта грузятся из макета, а не из чужой страницы (30.12).
 *
 * Next складывает список клиентских модулей страницы из списков всех её
 * предков, и «предком» считает не только макет, но и саму страницу уровнем
 * выше: для `/articles` — главную (`app/page`). Записи главной ложатся поверх
 * записей макета, а запись — это весь набор кусков своей страницы. Так один
 * крошечный скрипт подвала тянул на КАЖДУЮ страницу сайта главную целиком:
 * замер 30.12 — 447 КБ скриптов у статьи против 296 у каталога, у которого
 * подвал свой. Правка одного модуля не лечит: следующий общий модуль
 * (`next/link` в серверном подвале) приводит туда же.
 *
 * Плагин правит готовый список: модуль, который указывает на куски чужой
 * страницы и при этом лежит в макете (или в экране ошибки) над этой страницей,
 * получает куски макета — они уже загружены. Модуля в макете нет — запись не
 * трогаем: она нужна там, где объявлена.
 *
 * Что правило держится, проверяет по собранному сайту
 * `scripts/check-foreign-chunks.mjs` (шаг CI после сборки): формат списка —
 * внутренний у Next, и после его обновления плагин мог бы молча перестать
 * работать.
 */
const NAME = 'VedarSharedChunksPlugin';
const MANIFEST = /^server\/(app\/.*page)_client-reference-manifest\.js$/;
const PAGE_CHUNK = /static\/chunks\/(app\/(?:.*\/)?page)-[^/]*\.js/;

/** Имя страницы из адреса куска: `app/places/%5Bid%5D/page` → `app/places/[id]/page`. */
const decoded = (name) => { try { return decodeURIComponent(name); } catch { return name; } };

/** Каталог записи без групп и слотов: `app/catalog/(list)/page` → `app/catalog`. */
const dirOf = (entry) => entry.slice(0, entry.lastIndexOf('/')).replace(/\/(\([^/]+\)|@[^/]+)(?=\/|$)/g, '');

/** Лежит ли страница под каталогом макета. */
const isUnder = (page, dir) => dirOf(page) === dir || dirOf(page).startsWith(`${dir}/`);

/** Имя чужой страницы, куски которой назвала запись, или null. */
function foreignPage(chunks, ownPage) {
  for (const c of chunks) {
    const m = typeof c === 'string' ? PAGE_CHUNK.exec(c) : null;
    if (m && decoded(m[1]) !== ownPage) return decoded(m[1]);
  }
  return null;
}

/**
 * Правит список одной страницы на месте. `shared` — макеты и экраны ошибок:
 * `{ name, ids: Set<string>, chunks: string[] }`. Возвращает число правок.
 */
function pointToLayout(manifest, page, shared) {
  const above = shared.filter((s) => isUnder(page, dirOf(s.name)))
    .sort((a, b) => (b.name.endsWith('/layout') ? 1 : 0) - (a.name.endsWith('/layout') ? 1 : 0));
  let fixed = 0;
  for (const mod of Object.values(manifest.clientModules)) {
    if (!foreignPage(mod.chunks, page)) continue;
    const home = above.find((s) => s.ids.has(String(mod.id)));
    if (!home) continue;
    mod.chunks = home.chunks;
    fixed += 1;
  }
  return fixed;
}

class SharedChunksPlugin {
  apply(compiler) {
    const { Compilation, sources } = compiler.webpack;
    compiler.hooks.thisCompilation.tap(NAME, (compilation) => {
      // Список пишет сам Next на этапе ANALYSE; правка — сразу после него.
      compilation.hooks.processAssets.tap({ name: NAME, stage: Compilation.PROCESS_ASSETS_STAGE_ANALYSE + 1 }, () => {
        const main = new Set(compilation.entrypoints.get('main-app')?.getFiles() ?? []);
        const shared = [];
        for (const [name, entry] of compilation.entrypoints) {
          if (!/^app\/(?:.*\/)?(layout|template|error|global-error|not-found|loading)$/.test(name)) continue;
          const ids = new Set();
          const chunks = [];
          for (const chunk of entry.chunks) {
            for (const m of compilation.chunkGraph.getChunkModulesIterable(chunk)) {
              const id = compilation.chunkGraph.getModuleId(m);
              if (id !== null) ids.add(String(id));
            }
            if (chunk.id === null || chunk.id === undefined) continue;
            for (const file of chunk.files) {
              if (!file.endsWith('.js') || main.has(file)) continue;
              chunks.push(String(chunk.id), file.split('/').map(encodeURIComponent).join('/'));
            }
          }
          shared.push({ name, ids, chunks });
        }
        for (const asset of Object.keys(compilation.assets)) {
          if (!MANIFEST.test(asset)) continue;
          const text = compilation.assets[asset].source().toString();
          // globalThis.__RSC_MANIFEST=…;globalThis.__RSC_MANIFEST["/articles/page"]={…}
          const m = /^([\s\S]*?__RSC_MANIFEST\[("(?:[^"\\]|\\.)*")\]=)(\{[\s\S]*\})$/.exec(text);
          if (!m) continue;
          const manifest = JSON.parse(m[3]);
          if (pointToLayout(manifest, `app${JSON.parse(m[2])}`, shared) > 0) {
            compilation.updateAsset(asset, new sources.RawSource(m[1] + JSON.stringify(manifest)));
          }
        }
      });
    });
  }
}

module.exports = { SharedChunksPlugin, pointToLayout, foreignPage, dirOf };
