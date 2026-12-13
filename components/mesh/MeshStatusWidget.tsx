'use client';

import { Radio, WifiOff, Loader2, Users, Share2, Smartphone } from 'lucide-react';
import type { MeshStatus, MeshPeer } from '@/lib/mesh/types';

interface Props {
  status: MeshStatus;
  peers: Map<string, MeshPeer>;
  relayedCount: number;
  /**
   * Есть ли у экрана координаты. Передача через соседний телефон стартует
   * только с ними: без них карточка не пропадает, а честно говорит, чего ждёт
   * (раньше при status === 'idle' не было ничего — человек не знал, что
   * этот способ вообще есть и почему он не работает).
   */
  geo?: 'ready' | 'waiting' | 'failed';
}

function timeAgo(ts: number): string {
  const min = Math.floor((Date.now() - ts) / 60000);
  if (min < 1) return 'только что';
  if (min === 1) return '1 мин назад';
  return `${min} мин назад`;
}

/** Статус одним предложением и пояснение — человеческим языком, без слова «меш». */
function describe(status: MeshStatus, peerCount: number, geo: 'ready' | 'waiting' | 'failed') {
  if (status === 'connecting') {
    return { title: 'Ищем телефоны рядом…', hint: 'Подключаемся к телефонам вашей группы поблизости.' };
  }
  if (status === 'reconnecting') {
    return { title: 'Восстанавливаем связь с телефонами рядом…', hint: 'Подключаемся к телефонам вашей группы заново.' };
  }
  if (status === 'connected' && peerCount > 0) {
    return {
      title: `${peerCount} ${peerCount === 1 ? 'телефон' : peerCount < 5 ? 'телефона' : 'телефонов'} группы рядом`,
      hint: 'Если твоя связь оборвётся — SOS передаст сосед по группе, у которого она осталась.',
    };
  }
  if (status === 'connected') {
    return {
      title: 'Рядом пока нет телефонов вашей группы',
      hint: 'SOS идёт напрямую; без сети — QR-код ниже.',
    };
  }
  if (status === 'error') {
    return { title: 'Передача через соседний телефон недоступна', hint: 'SOS отправляется стандартным способом.' };
  }
  // idle / no-gps: меш ещё не запускался — нет места.
  if (status === 'no-gps' || geo === 'failed') {
    return {
      title: 'Без определения места не включится',
      hint: 'Не нашли, где вы: передача через соседний телефон не запустится. Позвоните 112 или отправьте SMS.',
    };
  }
  return {
    title: 'Включится, когда определим место',
    hint: 'Пока ищем координаты, передача через соседний телефон ждёт. Звонок 112 и SMS работают уже сейчас.',
  };
}

export function MeshStatusWidget({ status, peers, relayedCount, geo = 'ready' }: Props) {
  const activePeers = Array.from(peers.values()).filter(
    (p) => Date.now() - p.lastSeen < 5 * 60 * 1000
  );
  const peerCount = activePeers.length;

  const isConnecting = status === 'connecting' || status === 'reconnecting';
  const isConnected = status === 'connected';
  const hasRelay = isConnected && peerCount > 0;
  const { title, hint } = describe(status, peerCount, geo);

  // Статусные цвета — токены темы (§2); поверхность непрозрачная, без стекла.
  const accentColor = hasRelay
    ? 'var(--success)'
    : isConnected
    ? 'var(--ocean)'
    : isConnecting || status === 'idle' || status === 'no-gps'
    ? 'var(--warning)'
    : 'var(--text-muted)';

  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: '12px',
        background: 'var(--bg-card)',
        border: `1px solid ${accentColor}`,
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      }}
    >
      <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)' }}>
        SOS через ближайший телефон
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
        {isConnecting && (
          <Loader2 size={16} style={{ color: accentColor, animation: 'kh-spin 1s linear infinite', flexShrink: 0 }} />
        )}
        {!isConnecting && hasRelay && <Radio size={16} style={{ color: accentColor, flexShrink: 0 }} />}
        {!isConnecting && !hasRelay && isConnected && <WifiOff size={16} style={{ color: accentColor, flexShrink: 0 }} />}
        {!isConnecting && !hasRelay && !isConnected && <Smartphone size={16} style={{ color: accentColor, flexShrink: 0 }} />}
        <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {title}
        </span>
      </div>

      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.45 }}>
        {/* Честно: сосед ретранслирует, только пока у НЕГО есть связь (или
            когда она у него появится — store-and-forward). Обещание «даже
            без интернета» браузерный меш дать не может: без сети связи не
            устанавливаются вовсе. Для полностью офлайн-передачи есть
            QR-эстафета на экране SOS. */}
        {hint}
      </p>

      {(peerCount > 0 || relayedCount > 0) && (
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          {peerCount > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Users size={13} style={{ color: 'var(--text-secondary)' }} />
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                {activePeers
                  .slice(0, 3)
                  .map((p) => `·${timeAgo(p.lastSeen)}`)
                  .join(' ')}
              </span>
            </div>
          )}
          {relayedCount > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Share2 size={13} style={{ color: 'var(--success)' }} />
              <span style={{ fontSize: '12px', color: 'var(--success)', fontWeight: 600 }}>
                Передано чужих SOS: {relayedCount}
              </span>
            </div>
          )}
        </div>
      )}

      <style>{`
        @keyframes kh-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
