'use client';

/**
 * ThemeContext -- управление светлой/темной темой.
 *
 * Тема применяется двумя способами для совместимости:
 *   1. Атрибут data-theme="dark"|"light" на <html> -- для CSS variables
 *   2. Класс `dark` на <html> -- для Tailwind darkMode: 'class'
 *
 * Значение по умолчанию и ключ хранилища — lib/theme.ts, одни на скрипт
 * против вспышки (app/layout.tsx) и на этот провайдер. Первый кадр красит
 * скрипт; провайдер после гидрации согласовывает тему с явным выбором или
 * умолчанием пути (на /weather без выбора — тёмная, 07.12), а не выводит
 * свою (до 24.09 выводил 'dark' и перекрашивал страницу новому посетителю,
 * #6/#103).
 *
 * localStorage[THEME_STORAGE_KEY] пишется только в toggleTheme — когда человек сам
 * выбрал тему. Провайдер всегда отдаёт Provider: замена Fragment на Provider
 * после монтирования меняла тип корня и перемонтировала всё дерево.
 *
 * Смена пути (клиентский переход на /weather и обратно) обрабатывается до
 * отрисовки кадра, чтобы не было вспышки чужого умолчания.
 */

import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  defaultThemeForPath,
  readDomTheme,
  readStoredTheme,
  type Theme,
} from '@/lib/theme';

function applyThemeToDOM(theme: Theme): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
  isDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  toggleTheme: () => {},
  isDark: DEFAULT_THEME === 'dark',
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Сервер и первый клиентский рендер обязаны совпасть: стартуем с
  // умолчания пути (без чтения localStorage — его на сервере нет).
  // Явный выбор подхватываем после монтирования, до отрисовки кадра.
  const pathname = usePathname() ?? '';
  const [theme, setTheme] = useState<Theme>(() => defaultThemeForPath(pathname));

  useLayoutEffect(() => {
    const next = readStoredTheme() ?? defaultThemeForPath(pathname);
    applyThemeToDOM(next);
    setTheme(next);
  }, [pathname]);

  const toggleTheme = useCallback(() => {
    // От того, что реально на странице, а не от состояния провайдера:
    // тему может переключить и мобильная главная (HomeV8), мимо провайдера.
    const next: Theme = readDomTheme() === 'light' ? 'dark' : 'light';
    applyThemeToDOM(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Хранилище закрыто (приватное окно): выбор живёт до перезагрузки.
      console.error('[theme] выбор темы не сохранён — хранилище недоступно');
    }
    setTheme(next);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, isDark: theme === 'dark' }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
