/**
 * AI Спасатель на /sos (владелец 04.10: «в сос нет ai спасателя»).
 *
 * Раньше с /sos вела ссылка в хаб — человеку в беде предлагали уйти со
 * страницы с координатами и 112. Теперь чат на самом экране, общий с
 * радаром, и стоит НИЖЕ звонка, координат, отправки и шагов.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getLocalProtocol, LOCAL_PROTOCOLS, OFFLINE_NO_PROTOCOL } from '@/lib/safety/rescue-protocols';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SOS = read('app/sos/page.tsx');

describe('/sos: чат на экране', () => {
  it('есть, на токенах светлой темы экрана SOS — без острова темы, который переопределил бы --accent/--danger', () => {
    expect(SOS).toContain("import RescueChat from '@/components/safety/RescueChat'");
    expect(SOS).toContain('<RescueChat surface="sos" />');
    expect(SOS).not.toMatch(/<[a-z]+[^>]*\sdata-theme="dark"/);
  });

  it('в блоке инструментов наверху — ниже звонка и SMS, выше «Если связи нет» и шагов «Что делать» (владелец 04.10: «сложно найти»; макет 12.12: всё оффлайн-спасение компактно наверху)', () => {
    const chat = SOS.indexOf('<RescueChat surface="sos" />');
    expect(chat).toBeLessThan(SOS.indexOf('Если связи нет'));
    for (const before of ['Позвонить', 'sosSmsHref(coords)']) {
      const at = SOS.indexOf(before);
      expect(at, `не найдено «${before.trim()}»`).toBeGreaterThan(-1);
      expect(at, `«${before.trim()}» должно стоять выше чата`).toBeLessThan(chat);
    }
    expect(SOS.indexOf('Что делать\n'), '«Что делать» ниже инструментов').toBeGreaterThan(chat);
  });

  it('радар использует тот же чат, своего нет', () => {
    const radar = read('app/safety/_SafetyClient.tsx');
    expect(radar).toContain('<RescueChat');
    expect(radar).not.toContain('sendRescueMessage');
  });
});

describe('офлайн-ответы', () => {
  it('медведь, заблудились, травма, холод, землетрясение, вулкан, кража, нет связи — каждый с 112', () => {
    for (const q of ['медведь рядом', 'заблудились', 'сильная травма', 'гипотермия', 'землетрясение', 'пепел вулкана', 'украли кошелёк', 'нет связи']) {
      const r = getLocalProtocol(q);
      expect(r, q).not.toBeNull();
      expect(r!).toContain('112');
    }
    // Список до #2527 — семь протоколов; утеря вещей отвечает отдельно, до него.
    expect(LOCAL_PROTOCOLS.length).toBe(7);
  });

  it('нет протокола и нет сети — «позвоните 112», без выдумки', () => {
    expect(getLocalProtocol('какая-то другая беда')).toBeNull();
    expect(OFFLINE_NO_PROTOCOL).toContain('112');
    expect(read('components/safety/RescueChat.tsx')).toContain('local ?? OFFLINE_NO_PROTOCOL');
  });
});
