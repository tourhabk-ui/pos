'use client';

import { usePathname } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';

/** Адрес, для которого layout рисует шапку и таб-бар. Подстраницы — со своей шапкой. */
export const SAFETY_INDEX_PATH = '/safety';

function isSafetyIndex(pathname: string | null): boolean {
  return (pathname ?? '').replace(/\/+$/, '') === SAFETY_INDEX_PATH;
}

/** Настоящая шапка с SOS — одна на /safety, в том числе во время перехода. */
export function SafetyIndexHeader() {
  return isSafetyIndex(usePathname()) ? <Header /> : null;
}

/** Единый таб-бар платформы на /safety — тоже над границей загрузки. */
export function SafetyIndexTabBar() {
  return isSafetyIndex(usePathname()) ? <BottomNav activePath={SAFETY_INDEX_PATH} /> : null;
}
