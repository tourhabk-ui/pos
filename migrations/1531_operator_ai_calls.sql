-- Дневной счёт вызовов ИИ из кабинета оператора (#3961, шаг 3).
--
-- Заполнение тура, разбор PDF и теги фото до этой миграции держал только
-- общий дневной стоп расхода на модели — тот же, что у Кузьмича. Один
-- оператор в цикле мог выбрать его до конца дня, и Кузьмич для туристов
-- «отдыхал». Теперь у каждой компании свой предел вызовов за камчатские
-- сутки и у всех кабинетов вместе — общий потолок (lib/operators/ai-quota.ts).
--
-- Одна строка-счётчик на сутки, компанию и вид вызова. Ни текста, ни
-- человека: только сколько раз.
CREATE TABLE IF NOT EXISTS operator_ai_calls (
  day        date    NOT NULL,
  partner_id uuid    NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  kind       text    NOT NULL CHECK (kind IN ('auto_fill', 'pdf_import', 'photo_tags')),
  n          integer NOT NULL DEFAULT 1 CHECK (n > 0),
  PRIMARY KEY (day, partner_id, kind)
);
