// @vitest-environment node
/**
 * Совпадение по другому написанию адреса запирает строку и сверяет её снова:
 * если к замку адрес уже другой или строки нет, запись не цепляется к чужой
 * публикации.
 */
import { describe, it, expect } from 'vitest';
import { matchExisting, type Db } from '@/lib/pr-studio/registry-import';
import { publicationSourceKey, type ImportedPublication } from '@/lib/pr-studio/publications-import';

const url = 'https://habr.com/ru/articles/agent-lock-recheck/';
const other = 'https://habr.com/ru/articles/agent-lock-other-now/';

const record = (): ImportedPublication => ({
  sourceKey: publicationSourceKey(url),
  title: 'Сверка после замка',
  platform: 'habr',
  platformLabel: 'Хабр',
  status: 'published',
  publishedDate: null,
  url,
  extraUrls: [],
  canonicalUrl: null,
  utmSets: [],
  notes: null,
  section: '',
  line: 1,
});

const row = (storedUrl: string) => ({
  id: '17',
  source_key: 'publications-list:old:agent-lock-recheck',
  mark: 'ручная строка',
  title: 'Сверка после замка',
  platform: 'habr',
  platform_label: 'Хабр',
  status: 'published',
  day: null,
  url: storedUrl,
  canonical_url: null,
  utm_sets: [],
  import_snapshot: null,
});

function dbOf(lockRow: ReturnType<typeof row> | null): Db {
  let locked = false;
  return {
    async query<T extends object>(sql: string) {
      if (sql.includes('FOR UPDATE') && sql.includes('ANY($1::bigint[])')) {
        locked = true;
        return { rows: (lockRow ? [lockRow] : []) as T[], rowCount: lockRow ? 1 : 0 };
      }
      if (sql.includes('WHERE url IS NOT NULL')) {
        const current = locked ? lockRow : row(url);
        return { rows: (current ? [current] : []) as T[], rowCount: current ? 1 : 0 };
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };
}

describe('совпадение после замка', () => {
  it('строка с тем же адресом остаётся совпадением', async () => {
    const found = await matchExisting(dbOf(row(url)), [record()], true);
    expect(found.get(publicationSourceKey(url))?.id).toBe(17);
  });

  it('если к замку адрес сменили, строка больше не считается той же публикацией', async () => {
    const found = await matchExisting(dbOf(row(other)), [record()], true);
    expect(found.has(publicationSourceKey(url))).toBe(false);
  });

  it('если к замку строку удалили, совпадения нет', async () => {
    const found = await matchExisting(dbOf(null), [record()], true);
    expect(found.has(publicationSourceKey(url))).toBe(false);
  });
});
