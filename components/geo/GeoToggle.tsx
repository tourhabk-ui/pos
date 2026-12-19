'use client';

/**
 * GeoToggle — кнопка "Я на Камчатке" в хедере.
 *
 * Нажатие запрашивает геолокацию (Permission prompt).
 * Если координаты в пределах Камчатки — переключает в режим on-site.
 * Если уже on-site — нажатие возвращает в режим planning.
 */

import { MapPin } from 'lucide-react';
import { useGeo } from '@/contexts/GeoContext';

const iconBtnStyle: React.CSSProperties = {
  width: '32px',
  height: '32px',
  borderRadius: '50%',
  border: 'none',
  background: 'transparent',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  color: 'var(--on-header)',
  transition: 'color 0.2s, background 0.2s',
  flexShrink: 0,
};

// 44 px — норма касания, как у соседних кнопок шапки; значок прежний, 18 px.
// До 10.11 кнопка была 32×32, единственная в шапке меньше нормы.
const btnStyle: React.CSSProperties = {
  width: '44px',
  height: '44px',
  borderRadius: '50%',
  border: 'none',
  background: 'transparent',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  color: 'var(--on-header)',
  transition: 'color 0.2s, background 0.2s',
  flexShrink: 0,
};

export function GeoToggle() {
  const { mode, enableOnSite, disableOnSite } = useGeo();
  const isActive = mode === 'on-site';

  const handleClick = () => {
    if (isActive) {
      disableOnSite();
    } else {
      enableOnSite();
    }
  };

  return (
    <button
      onClick={handleClick}
      aria-label={isActive ? 'Выйти из режима «На Камчатке»' : 'Включить режим «Я на Камчатке»'}
      style={{
        ...btnStyle,
        color: isActive ? 'var(--badge)' : 'var(--on-header)',
        // `var(--accent)/10` — запись Tailwind, во встроенном стиле браузер её
        // отбрасывал, и включённый режим подложки не имел.
        background: isActive ? 'color-mix(in srgb, var(--accent) 10%, transparent)' : 'transparent',
      }}
      className="hover:bg-white/10"
      title={isActive ? 'Режим: На Камчатке (нажмите для выхода)' : 'Я на Камчатке'}
    >
      <MapPin size={18} />
    </button>
  );
}
