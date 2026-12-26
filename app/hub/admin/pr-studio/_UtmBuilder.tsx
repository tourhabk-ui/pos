'use client';

/** Сборщик ссылки на сайт с тремя метками площадки. */
import { useMemo, useState } from 'react';
import { PR_PLATFORM_RULES, PR_PLATFORMS, isPrPlatform, type PrPlatform } from '@/lib/pr-studio/platforms';
import { buildVedarUtmUrl, isVedarUrl, normalizeUtmSlug, validateVedarUtmUrl } from '@/lib/pr-studio/utm';
import { BTN, CARD, INPUT, LABEL } from './_ui';

export default function UtmBuilder({ say }: { say: (t: string) => void }) {
  const [url, setUrl] = useState('https://vedarai.ru/');
  const [platform, setPlatform] = useState<PrPlatform>('dzen');
  const [campaign, setCampaign] = useState('');
  const medium = PR_PLATFORM_RULES[platform].medium;
  const result = useMemo(() => {
    if (!medium) return { link: null, why: 'Статье на самом сайте метки не нужны.' };
    if (!isVedarUrl(url.trim())) return { link: null, why: 'Нужна ссылка на vedarai.ru, начиная с https://.' };
    if (!normalizeUtmSlug(campaign)) return { link: null, why: 'Назовите кампанию латиницей или кириллицей.' };
    const link = buildVedarUtmUrl({ url: url.trim(), platform, medium, campaign });
    const check = validateVedarUtmUrl(link);
    return check.ok ? { link, why: null } : { link: null, why: check.problems.join('; ') };
  }, [url, platform, campaign, medium]);
  const copy = async () => {
    if (!result.link) return;
    try {
      await navigator.clipboard.writeText(result.link);
      say('Ссылка с метками скопирована.');
    } catch {
      say('Скопировать не удалось: выделите ссылку и скопируйте вручную.');
    }
  };
  return (
    <section aria-label="Ссылка с UTM" className={`${CARD} space-y-4 p-5`}>
      <h2 className="ds-h2">Ссылка с UTM</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <label className={LABEL}>
          Страница сайта
          <input className={`${INPUT} mt-1 font-normal`} value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" />
        </label>
        <label className={LABEL}>
          Площадка
          <select className={`${INPUT} mt-1 font-normal`} value={platform} onChange={(e) => { if (isPrPlatform(e.target.value)) setPlatform(e.target.value); }}>
            {PR_PLATFORMS.map((p) => <option key={p} value={p}>{PR_PLATFORM_RULES[p].label}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          Кампания
          <input className={`${INPUT} mt-1 font-normal`} value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="zimnyaya-rybalka" />
        </label>
      </div>
      {result.link
        ? <p className="break-all rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3 font-mono text-sm">{result.link}</p>
        : <p className="text-sm text-[var(--text-secondary)]">{result.why}</p>}
      <button type="button" className={BTN} aria-disabled={!result.link} onClick={() => void copy()}>Скопировать ссылку</button>
    </section>
  );
}
