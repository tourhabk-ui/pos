'use client';

/**
 * Выгрузка журнала по датам на страницах A2A и MCP (слово владельца 24.12). Файл забирается
 * запросом, а не прямой ссылкой: отказ и «за эти дни пусто» говорятся словами
 * на экране, а не пустым или сломанным файлом (§4.0).
 * Сторож: tests/unit/journal-export.test.tsx.
 */
import { useState } from 'react';
import { Download } from 'lucide-react';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';

/** Файл: адрес выгрузки (со знаком «?», даты дописываются), имя файла и подпись кнопки. */
export interface ExportFile { url: string; name: string; label: string }

export default function JournalExport({ files, note: about }: { files: ExportFile[]; note: string }) {
  const [today] = useState(() => kamchatkaDate(new Date()));
  const [from, setFrom] = useState(() => shiftDate(today, -6));
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null);

  const problem = !from || !to ? 'Укажите обе даты.' : from > to ? 'Первый день позже последнего.' : null;

  const download = async (file: ExportFile): Promise<void> => {
    setBusy(file.name);
    setNote(null);
    try {
      const res = await fetch(`${file.url}from=${from}&to=${to}`, { cache: 'no-store' });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof json?.error === 'string' ? json.error : `сервер ответил ${res.status}`);
      }
      const rows = Number(res.headers.get('X-Rows') ?? NaN);
      if (rows === 0) {
        const since = res.headers.get('X-Since');
        setNote({ failed: false, text: `За эти дни записей нет, файл не создан. ${since ? `Самая ранняя запись — ${since}.` : 'Журнал пока пуст.'}` });
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `vedar-${file.name}-${from}_${to}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Браузеру нужно время начать скачивание: сразу отозванный адрес обрывает его.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNote({
        failed: false,
        text: res.headers.get('X-Truncated') === 'true'
          ? `Файл неполный: в нём первые ${rows} строк периода. Выберите меньше дней.`
          : `Готово, строк в файле: ${Number.isFinite(rows) ? rows : 'не названо'}.`,
      });
    } catch (e) {
      setNote({ failed: true, text: `Не выгрузилось: ${e instanceof Error ? e.message : 'запрос не дошёл до сервера'}` });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="ds-card p-4 space-y-3" aria-label="Выгрузка по датам">
      <h2 className="ds-h2">Выгрузка по датам</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-[var(--text-secondary)]">
          С какого дня
          <input type="date" className="ds-input mt-1 block" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-sm text-[var(--text-secondary)]">
          По какой день
          <input type="date" className="ds-input mt-1 block" value={to} max={today} onChange={(e) => setTo(e.target.value)} />
        </label>
        {files.map((file) => (
          <button
            key={file.name}
            type="button"
            onClick={() => void download(file)}
            disabled={busy !== null || problem !== null}
            className="ds-btn ds-btn-secondary inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" aria-hidden />
            {busy === file.name ? 'Готовлю файл' : file.label}
          </button>
        ))}
      </div>
      <p role="status" className={`text-sm ${problem || note?.failed ? 'text-[var(--warning)]' : 'text-[var(--text-primary)]'}`}>
        {problem ?? note?.text ?? ''}
      </p>
      <p className="text-xs text-[var(--text-muted)] max-w-2xl">
        Дни камчатские, оба включительно. {about} IP и User-Agent в файл не входят.
      </p>
    </section>
  );
}
