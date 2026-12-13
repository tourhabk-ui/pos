'use client';

import { Leaf, ShieldCheck, ExternalLink, Info, ChevronDown } from 'lucide-react';
import type { PlaceEco as PlaceEcoData } from './types';

interface Props {
  eco: PlaceEcoData;
  placeName: string;
  locationType?: string | null;
}

const ZONE_LABELS: Record<string, string> = {
  UNESCO:          'Объект Всемирного наследия ЮНЕСКО',
  federal_reserve: 'Государственный заповедник',
  national_park:   'Национальный парк',
  regional_reserve:'Региональный заповедник',
  natural_park:    'Природный парк',
  zakaznik:        'Государственный заказник',
  nature_monument: 'Памятник природы',
};

const ZONE_DESCRIPTIONS: Record<string, string> = {
  UNESCO:
    'Вулканы Камчатки — объект Всемирного природного наследия ЮНЕСКО с 1996 года. ' +
    'Охраняемая экосистема нетронутой дикой природы с уникальными геотермальными процессами.',
  // Описание режима, а не одного места (14.10): до этого здесь стоял рассказ
  // о Кроноцком заповеднике, и с Корякским (миграция 1243) он оказался бы под
  // чужим заповедником. Что за место — говорит его собственное описание.
  federal_reserve:
    'Государственный природный заповедник — охраняемая территория федерального значения ' +
    'с самым строгим режимом: хозяйственная деятельность запрещена, находиться на территории ' +
    'можно только по разрешению заповедника.',
  national_park:
    'Национальный парк — охраняемая территория федерального значения. Она разделена на зоны: ' +
    'в заповедной запрещены любая хозяйственная деятельность и отдых, в других разрешены туризм ' +
    'и традиционное природопользование. Посещение — по разрешению национального парка.',
  regional_reserve:
    'Особо охраняемая природная территория регионального значения.',
  // У природного парка описания режима нет (v2.1): абзац про «регулируемый
  // экотуризм» ничего не сообщал — строка свёртки «Природный парк · Нужен
  // пропуск · Правила» и записанные правила места говорят всё, что известно.
  // Режим по закону об ООПТ (33-ФЗ, ст. 22 и 24), а не по одному месту (14.10,
  // Южно-Камчатский заказник, миграция 1252): прежняя строка «нерест лосося,
  // зимовки медведей» описывала Курильское озеро и встала бы под любым
  // заказником края. Что запрещено в конкретном — говорят его правила.
  zakaznik:
    'Государственный природный заказник — особо охраняемая природная территория, важная ' +
    'для сохранения или восстановления природных комплексов. Деятельность, которая ' +
    'противоречит целям заказника или вредит природе, в нём постоянно или временно ' +
    'запрещена либо ограничена; что именно — записано в положении о заказнике.',
  // Режим по закону об ООПТ (33-ФЗ, ст. 25–27), а не по одному месту (14.10,
  // «Вачкажец», миграция 1244). Нужно ли разрешение — у каждого памятника
  // своё, поэтому здесь о нём ни слова: это говорят правила самого места.
  nature_monument:
    'Памятник природы — особо охраняемая природная территория: уникальный или ценный ' +
    'природный комплекс либо объект. На его территории — и в охранной зоне, если она ' +
    'установлена, — запрещено всё, что нарушает его сохранность; конкретные запреты ' +
    'записаны в положении о памятнике.',
};

/*
 * Шаблонного «Экологического календаря» и шаблонных «Правил посещения» здесь
 * больше нет (15.10, карт-бланш владельца на разбор: «ты уже лучше меня всё
 * знаешь»).
 *
 * Оба были одним списком на режим охраны — без источника и одинаковые для
 * всех мест режима, — и правила места на карточке заменяли, когда своих у
 * места не было. Разбор показал, что это не обобщение, а выдумка о
 * конкретных местах:
 *   - Корякскому заповеднику календарь писал «зимой доступ ограничен, часть
 *     маршрутов закрыта», а туристических маршрутов там нет вовсе;
 *   - Курильскому озеру (заказник) — «в нерест вход только с инспектором»,
 *     а у Кроноцкого заповедника, который им ведает, правило другое:
 *     посещение по заявке и разрешению (kronoki.ru, миграция 1252);
 *   - Налычеву (природный парк) — «зимнее закрытие части маршрутов» и
 *     «лучший сезон июль–сентябрь» без единого источника;
 *   - объекту ЮНЕСКО — «пик сезона, бронируйте заранее»: это реклама, а не
 *     правило охраны;
 *   - в правилах — «лицензированный гид» (лицензии гида в России нет) и
 *     «термальные выходы до 900 °C».
 * Обязательное поле, которому нечем быть, заполняется враньём (§4.0). Теперь
 * правила — только записанные у места (eco_rules, с источником в миграции),
 * а где их нет, карточка так и говорит. Календарь, если понадобится, — данными
 * места по документам (положение о территории, сезон работы кордонов), не
 * шаблоном.
 */

function parseRules(rules: string): string[] {
  return rules
    .split(/\.\s+|\n/)
    .map(s => s.trim().replace(/^[-•·]\s*/, ''))
    .filter(s => s.length > 8);
}

export default function PlaceEco({ eco, placeName }: Props) {
  if (!eco.zone || eco.zone === 'none') return null;

  const label    = ZONE_LABELS[eco.zone] ?? eco.zone;
  const desc     = ZONE_DESCRIPTIONS[eco.zone];
  const isStrict = eco.zone === 'UNESCO' || eco.zone === 'federal_reserve';

  // Только правила, записанные у места. Шаблона по режиму нет (см. выше).
  const ruleList: string[] = eco.rules ? parseRules(eco.rules) : [];
  const hasPermitHelp = Boolean(eco.permitRequired);
  const hasBody = Boolean(desc) || ruleList.length > 0 || hasPermitHelp;

  // v2.1 (Эскиз, Сыщик): режим и правила — ОДНА строка-свёртка на нативном
  // <details>: «Природный парк · Нужен пропуск · Правила ▾». Текст внутри —
  // в серверном HTML (компонент без ssr:false), без JS читается и поисковиком.
  // Пустых заглушек «правила не записаны» нет: нет правил — нет слова «Правила».
  const summaryParts = [label, eco.permitRequired ? 'Нужен пропуск' : null, ruleList.length > 0 ? 'Правила' : null]
    .filter((x): x is string => Boolean(x));
  const iconCls = isStrict ? 'text-[var(--success)]' : 'text-[var(--ocean)]';
  const rowCls = 'flex min-h-[44px] items-center gap-2 px-3 py-2 text-sm font-semibold text-[var(--text-primary)]';

  if (!hasBody) {
    return (
      <section data-place-eco aria-label={`Режим территории: ${placeName}`}>
        <p className={`rounded-lg border border-[var(--border)] ${rowCls}`}>
          <Leaf size={16} strokeWidth={2} className={`shrink-0 ${iconCls}`} aria-hidden />
          <span>{summaryParts.join(' · ')}</span>
        </p>
      </section>
    );
  }

  return (
    <section data-place-eco aria-label={`Режим территории: ${placeName}`}>
      <details className="group rounded-lg border border-[var(--border)] bg-[var(--bg-card)]">
        <summary className={`${rowCls} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
          <Leaf size={16} strokeWidth={2} className={`shrink-0 ${iconCls}`} aria-hidden />
          <span className="min-w-0 flex-1">{summaryParts.join(' · ')}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" aria-hidden />
        </summary>

        <div className="space-y-3 border-t border-[var(--border)] px-3 py-3">
          {desc && (
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">{desc}</p>
          )}

          {ruleList.length > 0 && (
            <ul className="space-y-1.5" data-place-eco-rules>
              {ruleList.map((rule, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-[var(--text-secondary)]">
                  <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[var(--success)]" aria-hidden />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          )}

          {eco.permitRequired && eco.permitUrl && (
            <a
              href={eco.permitUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[var(--ocean)] hover:underline"
            >
              <ExternalLink size={14} aria-hidden />
              {/* Не «онлайн»: у Кроноцкого заповедника это форма заявки на почту
                  (kronoki.ru), и обещание онлайн-пропуска было неправдой. */}
              Как получить разрешение
            </a>
          )}

          {eco.permitRequired && !eco.permitUrl && (
            <p className="flex items-start gap-2 text-sm text-[var(--text-secondary)]">
              <Info size={14} className="mt-0.5 shrink-0 text-[var(--warning)]" aria-hidden />
              <span>Требуется разрешение на посещение. Уточните у гида или местной администрации.</span>
            </p>
          )}
        </div>
      </details>
    </section>
  );
}
