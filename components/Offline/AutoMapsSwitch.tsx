'use client';

/** Переключатель «Сохранять карты последних маршрутов» — один на карточку маршрута и «Офлайн-карты» (#5022). */
import { useState } from 'react';
import { MapPinned } from 'lucide-react';
import { AUTO_MAPS_LIMIT_MB, AUTO_MAPS_MAX, writeAutoMaps } from '@/lib/offline/auto-maps';
import { requestPersistentStorage } from '@/lib/offline/saved-map';

export function AutoMapsSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const [note, setNote] = useState<string | null>(null);
  const toggle = async () => {
    const next = !on;
    if (!writeAutoMaps(next ? 'on' : 'off')) {
      setNote('Выбор не записался: браузер закрыл хранилище.');
      return;
    }
    onChange(next);
    setNote(next && !(await requestPersistentStorage())
      ? 'Этот браузер может стереть сохранённое, если в телефоне кончится место.'
      : null);
  };
  return (
    <div>
      <button type="button" role="switch" aria-checked={on} onClick={() => void toggle()}
        className="w-full min-h-[44px] flex items-center gap-2.5 text-left text-sm font-medium text-[var(--text-primary)]">
        <MapPinned className={`w-4 h-4 shrink-0 ${on ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}`} aria-hidden="true" />
        <span className="flex-1 min-w-0">Сохранять карты последних маршрутов</span>
        <span className="text-xs shrink-0 text-[var(--text-secondary)]">{on ? 'включено' : 'выключено'}</span>
      </button>
      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
        {`Задержались на маршруте — его карта ляжет в телефон сама. Хранятся ${AUTO_MAPS_MAX} последние, вместе до ${AUTO_MAPS_LIMIT_MB} МБ. `}
        По мобильной связи не качаем, но iPhone не говорит, Wi-Fi это или нет.
      </p>
      {note && <p role="status" className="mt-1 text-xs text-[var(--text-secondary)]">{note}</p>}
    </div>
  );
}
