import type { ReactNode } from 'react';
import { SafetyIndexHeader, SafetyIndexTabBar } from './_SafetyChrome';

/**
 * Шапка с SOS и таб-бар /safety — над границей `loading.tsx`, а не внутри
 * страницы и не в скелете (Эскиз, 07.12, план Firecrawl).
 *
 * До 07.12 их рисовали и page.tsx, и loading.tsx. Next.js оставляет скелет
 * перехода в документе, пока не допишет страницу, поэтому в HTML без JS
 * было ДВЕ шапки и два таб-бара, а между ними «Загрузка обстановки…».
 * Теперь шапка одна и настоящая во всех состояниях: SOS видна и пока идёт
 * переход, и на готовой странице. Скелет — только серый радар без слов.
 *
 * Подстраницы (/safety/offline, /incidents, /communication) рисуют свою
 * шапку сами, поэтому здесь шапка только для самой /safety — см. _SafetyChrome.
 */
export default function SafetyLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SafetyIndexHeader />
      {children}
      <SafetyIndexTabBar />
    </>
  );
}
