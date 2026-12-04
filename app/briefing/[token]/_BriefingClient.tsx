'use client';

/**
 * Страница брифинга — то, что видит человек вне маршрута (план FCN, этап 5).
 *
 * Одна задача: он должен понять, кого и когда ждать и что делать, если не
 * дождался. Поэтому главная цифра — время возврата, а не красивая карточка
 * маршрута. Никакой карты с точкой «где сейчас»: положения мы не знаем и
 * знать не обещаем.
 *
 * Страница честна в трёх местах: возраст снимка виден; «время возврата
 * прошло» говорится словами вместе с инструкцией; просроченная и отозванная
 * ссылки различаются, а не сваливаются в общий 404.
 *
 * Время здесь — момент, и пояс назван словами (02.12): поход идёт на
 * Камчатке, а контакт может сидеть в Москве. Раньше страница читала время
 * возврата в поясе того, кто смотрит, и «время возврата прошло» загоралось у
 * него на девять часов позже. Теперь число показано по Камчатке, а тому, у
 * кого часы идут иначе, рядом названо то же время по его устройству.
 *
 * Страницу открывают заранее и оставляют вкладкой. Поэтому она сама
 * перечитывает часы к моменту возврата и когда к вкладке вернулись: подсказка
 * «время возврата прошло» загорается без обновления страницы.
 */

import { useEffect, useState } from 'react';
import { AlertTriangle, Clock, Info, MapPin, Phone, Users } from 'lucide-react';
import {
  briefingInstant, dispatcherFacts, formatBriefingMoment, msUntilOverdue, overdueGuidance, type BriefingSnapshot,
} from '@/lib/preparation/briefing';
import { EmergencyAction } from '@/components/shared/EmergencyAction';

const DURATION_LABEL: Record<string, string> = {
  under_4h: 'до 4 часов', day: 'один день', overnight: 'с ночёвкой', multi_day: 'несколько дней',
};
const PARTY_LABEL: Record<string, string> = {
  solo: 'один', group: 'группа', guided: 'с гидом',
};
const PACK_LABEL: Record<BriefingSnapshot['packReadiness'], string> = {
  ready: 'карта и точки сохранены в телефоне',
  partial: 'полевой пакет сохранён не полностью',
  not_ready: 'полевой пакет не сохранён',
  unknown: 'о полевом пакете данных нет',
};

/** Момент по времени Камчатки; null — времени нет или оно не читается. */
function fmtDateTime(iso: string | null): string | null {
  const ts = briefingInstant(iso);
  return ts === null ? null : formatBriefingMoment(ts);
}

/** Тот же момент по часам устройства того, кто смотрит. */
function fmtDeviceDateTime(iso: string | null): string | null {
  const ts = briefingInstant(iso);
  if (ts === null) return null;
  return new Date(ts).toLocaleString('ru-RU', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

/** Голая дата — календарный день: пояса у неё нет, и по поясу устройства она не сдвигается. */
function fmtDate(isoDate: string | null): string | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const ts = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' });
}

export default function BriefingClient({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<BriefingSnapshot | null>(null);
  const [meta, setMeta] = useState<{ sharedAt: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<{ text: string; reason?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  /** Часы страницы: по ним решается, прошло ли время возврата. */
  const [now, setNow] = useState(() => Date.now());

  // Перечитать часы к моменту возврата и при возвращении к вкладке: фоновой
  // вкладке браузер таймеры придерживает, а человек смотрит на неё именно
  // тогда, когда начал волноваться.
  const returnBy = snapshot?.returnBy ?? null;
  useEffect(() => {
    const wait = msUntilOverdue(returnBy, now);
    const reread = () => setNow(Date.now());
    document.addEventListener('visibilitychange', reread);
    const timer = wait === null ? null : setTimeout(reread, wait);
    return () => {
      document.removeEventListener('visibilitychange', reread);
      if (timer !== null) clearTimeout(timer);
    };
  }, [returnBy, now]);

  useEffect(() => {
    fetch(`/api/preparation/share/${token}`)
      .then(async r => ({ ok: r.ok, body: await r.json() as Record<string, unknown> }))
      .then(({ ok, body }) => {
        if (!ok || body.success !== true) {
          setError({
            text: typeof body.error === 'string' ? body.error : 'Брифинг недоступен',
            reason: typeof body.reason === 'string' ? body.reason : undefined,
          });
          return;
        }
        const data = body.data as { snapshot: BriefingSnapshot; sharedAt: string; expiresAt: string };
        // Часы перечитываются вместе с данными: страница могла грузиться
        // долго, и «прошло ли время возврата» решается по часам на сейчас, а
        // не на момент открытия вкладки.
        setNow(Date.now());
        setSnapshot(data.snapshot);
        setMeta({ sharedAt: data.sharedAt, expiresAt: data.expiresAt });
      })
      .catch(() => setError({ text: 'Не удалось загрузить брифинг — проверьте связь' }))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div className="ds-page max-w-lg mx-auto px-4 py-10">
        <div className="ds-skeleton h-6 w-48 mb-3" />
        <div className="ds-skeleton h-24 w-full" />
      </div>
    );
  }

  if (error || !snapshot) {
    return (
      <div className="ds-page max-w-lg mx-auto px-4 py-10">
        <h1 className="ds-h2 mb-2">Брифинг недоступен</h1>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          {error?.text ?? 'Брифинг не найден'}
        </p>
        {error?.reason === 'expired' && (
          <p className="text-sm mt-3" style={{ color: 'var(--text-muted)' }}>
            Ссылки на брифинг живут ограниченное время. Если поход ещё предстоит,
            попросите участника создать новую.
          </p>
        )}
        <p className="text-sm mt-4" style={{ color: 'var(--text-secondary)' }}>
          Если вы беспокоитесь о человеке прямо сейчас — экстренный телефон 112.
        </p>
      </div>
    );
  }

  const overdue = overdueGuidance(snapshot.returnBy, now, snapshot.departureAt);
  const returnAt = fmtDateTime(snapshot.returnBy);
  // У кого часы идут не по Камчатке, тому то же время названо и по его устройству.
  const returnAtDevice = fmtDeviceDateTime(snapshot.returnBy);
  const departure = fmtDate(snapshot.departureAt);
  const takenAt = fmtDateTime(snapshot.takenAt);

  return (
    <div className="ds-page max-w-lg mx-auto px-4 py-6 pb-16">
      <p className="ds-label mb-1">Брифинг похода</p>
      <h1 className="ds-h1 mb-1">{snapshot.routeTitle}</h1>
      <p className="text-sm mb-5" style={{ color: 'var(--text-secondary)' }}>
        {[departure && `выход ${departure}`,
          snapshot.duration ? DURATION_LABEL[snapshot.duration] : null,
          snapshot.party ? PARTY_LABEL[snapshot.party] : null,
        ].filter(Boolean).join(' · ')}
      </p>

      {/* Главное число брифинга — время возврата. По нему человек снаружи
          принимает единственное решение, которое от него зависит. */}
      <div className="ds-card p-4 mb-4">
        <div className="flex items-center gap-2 mb-1">
          <Clock className="w-4 h-4" style={{ color: 'var(--ocean)' }} />
          <p className="ds-label" style={{ margin: 0 }}>Ждать обратно</p>
        </div>
        {returnAt ? (
          <>
            <p className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>{returnAt}</p>
            <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
              по времени Камчатки
              {returnAtDevice && returnAtDevice !== returnAt && ` · по времени вашего устройства — ${returnAtDevice}`}
            </p>
          </>
        ) : (
          <p className="text-sm" style={{ color: 'var(--warning)' }}>
            Время возврата не указано — уточните у участника
          </p>
        )}
      </div>

      {overdue && (
        <div className="ds-card p-4 mb-4"
          style={{ borderColor: 'var(--danger)', background: 'color-mix(in srgb, var(--danger) 8%, var(--bg-card))' }}>
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
            <p className="text-sm" style={{ color: 'var(--text-primary)' }}>{overdue}</p>
          </div>
        </div>
      )}

      <div className="ds-card p-4 mb-4 space-y-2 text-sm">
        <div className="flex items-start gap-2">
          <MapPin className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} />
          <span style={{ color: 'var(--text-secondary)' }}>
            {snapshot.routeGrade} · {snapshot.waypointsCount} точек · редакция маршрута v{snapshot.routeVersion}
          </span>
        </div>
        <div className="flex items-start gap-2">
          <Users className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} />
          <span style={{ color: 'var(--text-secondary)' }}>
            Подготовка: {snapshot.preparedDomains} из {snapshot.totalDomains} доменов · {PACK_LABEL[snapshot.packReadiness]}
          </span>
        </div>
        {snapshot.openActions.length > 0 && (
          <div className="flex items-start gap-2">
            <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} />
            <span style={{ color: 'var(--text-secondary)' }}>
              На момент отправки не закрыто: {snapshot.openActions.join(', ')}
            </span>
          </div>
        )}
      </div>

      {/* Граница обещания. Без этой строки страница читается как трекер. */}
      <div className="ds-card p-4 mb-4">
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Это <strong>снимок плана</strong>, а не слежение: положение участника здесь не
          показывается и платформе неизвестно. Данные
          на {takenAt ? `${takenAt} по времени Камчатки` : 'момент отправки'} и с тех пор не менялись.
        </p>
      </div>

      <EmergencyAction className="ds-btn ds-btn-danger w-full flex items-center justify-center gap-2">
        <Phone className="w-4 h-4" /> 112 — экстренный вызов
      </EmergencyAction>
      <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
        Сообщите диспетчеру {dispatcherFacts(snapshot)} с этой страницы.
      </p>
      {meta && (
        <p className="text-xs mt-4" style={{ color: 'var(--text-muted)' }}>
          Ссылка действует до {fmtDateTime(meta.expiresAt)} по времени Камчатки
        </p>
      )}
    </div>
  );
}
