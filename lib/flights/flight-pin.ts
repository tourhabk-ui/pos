/**
 * Закрепление рейса на табло /flights.
 * Какой рейс выбран, знает только localStorage этого устройства: ни на сервер,
 * ни в запрос, ни в аналитику он не уходит. Статистика получает лишь факт
 * «какой-то рейс закрепили» (шаг `tool_flights`, #4946).
 * Один рейс: новый выбор сменяет предыдущий, повторное нажатие снимает.
 */
export const FLIGHT_PIN_KEY = 'vedar-flights-pin';
export const FLIGHT_PIN_EVENT = 'vedar-flight-pin';

const ID_RE = /^(dep|arr)\|[^|\s]+\|.+$/;

export type FlightPinRef = {
  direction: 'dep' | 'arr';
  flight: string;
  scheduledAt: string;
};

export function flightPinId(f: FlightPinRef): string {
  return `${f.direction}|${f.flight}|${f.scheduledAt}`;
}

export function isFlightPinId(raw: string | null | undefined): raw is string {
  return Boolean(raw && ID_RE.test(raw));
}

export function flightPinLabel(
  p: { flight: string; city: string; time: string },
  pinned: boolean,
): string {
  const who = `рейс ${p.flight}, ${p.city}, ${p.time}`;
  return pinned ? `Открепить ${who}` : `Закрепить ${who}`;
}

export function readFlightPin(): string | null {
  try {
    const raw = localStorage.getItem(FLIGHT_PIN_KEY);
    if (raw == null || raw === '') return null;
    if (!isFlightPinId(raw)) {
      localStorage.removeItem(FLIGHT_PIN_KEY);
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

/** true — запись удалась; false — localStorage недоступен или полон. */
export function writeFlightPin(id: string | null): boolean {
  try {
    if (id == null) localStorage.removeItem(FLIGHT_PIN_KEY);
    else {
      if (!isFlightPinId(id)) return false;
      localStorage.setItem(FLIGHT_PIN_KEY, id);
    }
    return true;
  } catch {
    return false;
  }
}
