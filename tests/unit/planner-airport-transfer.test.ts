import { describe, it, expect } from 'vitest';
import {
  parseKiwitaxiPartnerUrl, parseDisclosure, plannerTransferOffer, transferLegsForDay,
} from '@/lib/planner/planner-transfer';

// Ссылка-образец для теста формы: erid здесь условный, в коде и env его нет.
const SAMPLE = 'https://kiwitaxi.tpk.lu/AbCd1234?erid=TESTERID01';

describe('партнёрская ссылка Kiwitaxi', () => {
  it('принимает короткую ссылку Travelpayouts с erid', () => {
    expect(parseKiwitaxiPartnerUrl(SAMPLE)).toEqual({ href: SAMPLE, erid: 'TESTERID01' });
  });
  it('без erid, не https или чужой хост — null', () => {
    expect(parseKiwitaxiPartnerUrl('https://kiwitaxi.tpk.lu/AbCd1234')).toBeNull();
    expect(parseKiwitaxiPartnerUrl('http://kiwitaxi.tpk.lu/AbCd1234?erid=TESTERID01')).toBeNull();
    expect(parseKiwitaxiPartnerUrl('https://example.com/?erid=TESTERID01')).toBeNull();
    expect(parseKiwitaxiPartnerUrl('https://kiwitaxi.ru.evil.com/?erid=TESTERID01')).toBeNull();
    expect(parseKiwitaxiPartnerUrl('')).toBeNull();
    expect(parseKiwitaxiPartnerUrl(undefined)).toBeNull();
  });
  it('вырезает параметры с данными туриста', () => {
    const r = parseKiwitaxiPartnerUrl(SAMPLE + '&email=a%40b.c&phone=123&name=x&sub_id=planner');
    expect(r?.href).toBe(SAMPLE + '&sub_id=planner');
  });
});

describe('маркировка', () => {
  it('нужна строка, начинающаяся с «Реклама»', () => {
    expect(parseDisclosure('Реклама. Пример.')).toBe('Реклама. Пример.');
    expect(parseDisclosure('Пример')).toBeNull();
    expect(parseDisclosure('')).toBeNull();
  });
});

describe('ворота показа', () => {
  const full = { PLANNER_TRANSFER_ENABLED: 'true', KIWITAXI_PARTNER_URL: SAMPLE, KIWITAXI_AD_DISCLOSURE: 'Реклама. Пример.' };
  it('по умолчанию выключено', () => {
    expect(plannerTransferOffer({})).toBeNull();
    expect(plannerTransferOffer({ ...full, PLANNER_TRANSFER_ENABLED: undefined })).toBeNull();
  });
  it('без ссылки с erid или без маркировки блока нет', () => {
    expect(plannerTransferOffer({ ...full, KIWITAXI_PARTNER_URL: undefined })).toBeNull();
    expect(plannerTransferOffer({ ...full, KIWITAXI_PARTNER_URL: 'https://kiwitaxi.tpk.lu/AbCd1234' })).toBeNull();
    expect(plannerTransferOffer({ ...full, KIWITAXI_AD_DISCLOSURE: undefined })).toBeNull();
  });
  it('всё задано — предложение с erid из ссылки', () => {
    expect(plannerTransferOffer(full)).toEqual({ href: SAMPLE, erid: 'TESTERID01', disclosure: 'Реклама. Пример.' });
  });
});

describe('первый и последний день', () => {
  it('первый — прилёт, последний — отъезд, средние — ничего', () => {
    expect(transferLegsForDay(0, 5)).toEqual(['arrival']);
    expect(transferLegsForDay(4, 5)).toEqual(['departure']);
    expect(transferLegsForDay(2, 5)).toEqual([]);
  });
  it('план из одного дня — обе строки', () => {
    expect(transferLegsForDay(0, 1)).toEqual(['arrival', 'departure']);
  });
  it('пустой план — ничего', () => {
    expect(transferLegsForDay(0, 0)).toEqual([]);
  });
});
