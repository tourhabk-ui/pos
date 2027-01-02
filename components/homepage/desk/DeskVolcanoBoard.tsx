import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { Svodka } from '@/lib/svodka/svodka';

/**
 * Табло вулканов — тёмная панель рядом с лентой (доска «Десктоп — сводка
 * дня», 30.09). Два кода рядом, потому что они про разное: пепел — KVERT
 * (авиационный код), сейсмика — КФ ЕГС. Строки — `elevatedVolcanoes` через
 * сводку: тот же отбор и порядок, что у Кузьмича и MCP.
 *
 * Нет кода — пустой кружок и «нет», а не зелёный: «не знаем» и «спокоен»
 * разные состояния (§4.0).
 *
 * Панель тёмная при любой теме страницы, поэтому и токены в ней тёмные
 * (`data-theme="dark"`): янтарный и оранжевый светлой темы подобраны под белую
 * карточку и на чёрном сливались — «жёлтый» код выглядел оранжевым.
 */

const DOT: Record<string, { color: string; word: string }> = {
  green: { color: 'var(--success)', word: 'зелёный' },
  yellow: { color: 'var(--warning)', word: 'жёлтый' },
  orange: { color: 'var(--level-high)', word: 'оранж.' },
  red: { color: 'var(--danger)', word: 'красный' },
};

function Code({ code }: { code: string | null }) {
  const d = code ? DOT[code] : undefined;
  if (!d) {
    return (
      <span className="fx-dark-muted flex items-center gap-1.5 text-[13px]">
        <span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-current" aria-hidden />
        нет
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-[13px]">
      <span className="h-2.5 w-2.5 rounded-full transition-colors duration-500 motion-reduce:transition-none" style={{ background: d.color }} aria-hidden />
      {d.word}
    </span>
  );
}

const ROW = 'grid grid-cols-[minmax(0,1fr)_88px_88px] items-center gap-2';
/** Столбец уже назван «Вулкан»: слово в строке съедало место у самого имени. */
const shortName = (name: string) => name.replace(/^вулкан\s+/i, '');

const LINE = { borderColor: 'rgba(255,255,255,0.08)' };

export function DeskVolcanoBoard({ volcanoes }: { volcanoes: Svodka['volcanoes'] }) {
  return (
    <div data-theme="dark" className="fx-dark-panel flex flex-col rounded-2xl p-7">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="font-playfair text-[28px] font-bold">Табло вулканов</h2>
        <span className="fx-dark-muted text-xs">KVERT · КФ ЕГС</span>
      </div>

      {volcanoes === null ? (
        <p className="fx-dark-muted py-4 text-sm leading-relaxed">
          Сводку вулканов сейчас получить не удалось. Это не значит, что активности нет.
        </p>
      ) : volcanoes.items.length === 0 ? (
        <p className="py-4 text-[15px] leading-relaxed">
          {volcanoes.complete
            ? 'Повышенной активности нет ни у одного вулкана.'
            : 'По доступным данным повышенной активности нет, но проверены не все источники.'}
        </p>
      ) : (
        <div role="table" aria-label="Вулканы выше фона">
          <div role="row" className={`${ROW} fx-dark-muted border-b pb-2 text-xs uppercase tracking-[0.1em]`} style={{ borderColor: 'rgba(255,255,255,0.1)' }}>
            {/* sr-only разделители (план Firecrawl 07.12): ячейки сетки без
                них читались «Шивелучпепел до 12 кморанж.оранж.». absolute —
                в ячейки сетки не входят, вид табло тот же. */}
            <span role="columnheader">Вулкан</span>
            <span className="sr-only">; </span>
            <span role="columnheader">Пепел</span>
            <span className="sr-only">; </span>
            {/* Цвет КФ ЕГС — общая шкала сводки (сейсмичность, газ, термоаномалии,
                пепел), а не одна сейсмика (#3138). */}
            <span role="columnheader">КФ ЕГС</span>
            <span className="sr-only">. </span>
          </div>
          {volcanoes.items.slice(0, 5).map((v, i, arr) => (
            <div role="row" key={v.name} className={`${ROW} gap-y-1 py-3 ${i < arr.length - 1 ? 'border-b' : ''}`} style={LINE}>
              {/* На телефоне и в узкой панели (1024–1279 px) имя занимает всю строку, коды — под ним в своих
                  столбцах: рядом с ними имени оставалось 64–126 px. */}
              <span role="cell" className="col-span-3 flex min-w-0 flex-col gap-0.5 sm:col-span-1 lg:col-span-3 xl:col-span-1">
                <span className="break-words font-playfair text-lg font-semibold">{shortName(v.name)}<span className="sr-only">, </span></span>
                {v.ashKm != null && <span className="fx-dark-muted text-xs">пепел до {v.ashKm} км<span className="sr-only">, </span></span>}
              </span>
              <span role="cell" className="col-start-2 sm:col-start-auto lg:col-start-2 xl:col-start-auto"><span className="sr-only">пепел: </span><Code code={v.ashCode} /><span className="sr-only">; </span></span>
              <span role="cell"><span className="sr-only">КФ ЕГС: </span><Code code={v.tremorCode} /><span className="sr-only">. </span></span>
            </div>
          ))}
          {volcanoes.items.length + volcanoes.more > 5 && (
            <p className="fx-dark-muted border-t pt-3 text-xs" style={LINE}>
              и ещё {volcanoes.items.length + volcanoes.more - 5} выше фона
            </p>
          )}
        </div>
      )}

      <p className="fx-dark-muted mt-4 text-xs leading-relaxed">
        Код — об активности вулкана, а не разрешение на выход. {volcanoes?.sources ?? ''}
      </p>
      <Link href="/safety#radar" className="fx-dark-ocean group mt-4 inline-flex items-center gap-1.5 text-sm font-semibold no-underline hover:no-underline">
        Радар угроз
        <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
      </Link>
    </div>
  );
}
