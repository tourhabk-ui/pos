import { Fragment, type ReactNode } from 'react';
import type { Metadata } from 'next';
import { Shield, AlertTriangle, Phone, MapPin, Thermometer, Wind, Navigation, Eye, Clock, CheckCircle, Activity, Waves, type LucideIcon } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { SectionSwipeBar, SAFETY_SECTION_ITEMS } from '@/components/layout/SectionSwipeBar';
import MarineMammalRules from '@/components/safety/MarineMammalRules';
import { EMERGENCY_NUMBERS } from '@/lib/safety/emergency-numbers';
import { pageContainer } from '@/lib/layout/page-width';

export const metadata: Metadata = {
  alternates: { canonical: '/safety/offline' },
  title: 'Выживание на Камчатке — офлайн-инструкции',
  description: 'Экстренные инструкции для туристов на Камчатке. Медведи, вулканы, землетрясения, цунами, гипотермия, потерялся в тайге. Работает без интернета.',
};

// Полностью статическая страница — нет fetch, нет DB.
// Добавлена в PRECACHE_URLS → доступна офлайн сразу после установки PWA.

interface Section {
  id: string;
  icon: LucideIcon;
  color: string;
  title: string;
  urgent: string;
  steps: string[];
  /**
   * Чей это текст. Разделы о землетрясении и цунами (08.10, вопрос владельца
   * «у нас есть эти инструкции?» — не было) пересказывают памятки
   * Камчатского филиала ЕГС РАН шагами для туриста, без своих добавлений:
   * под разделом — ссылка на полную памятку.
   */
  source?: { label: string; href: string };
}

const SECTIONS: Section[] = [
  {
    id: 'bear',
    icon: Eye,
    color: 'var(--danger)',
    title: 'Встреча с медведем',
    urgent: 'Никогда не бегите — инстинкт преследования сработает мгновенно',
    // Тактика при нападении выправлена 01.08.2026 по разбору экспертов проекта
    // «Земля медведя» (Фонд защитников природы; охотовед Кроноцкого заповедника):
    // «бей в нос и глаза, не ложись» — миф из доктрины чёрных медведей, которых на
    // Камчатке нет. Для бурого при неизбежном контакте — сгруппироваться, защитить
    // голову/шею/живот и НЕ сопротивляться; активная драка уместна только против
    // явного хищнического нападения (крайне редкий случай — шатун).
    steps: [
      'Не заметил вас — тихо уйдите по большой дуге, не привлекая внимания.',
      'Заметил — остановитесь. Говорите спокойным низким голосом: дайте понять, что вы человек.',
      'Выглядите крупнее: поднимите руки или рюкзак над головой. Держите антизверь наготове.',
      'Медленно отступайте боком, не поворачивайтесь спиной.',
      'Признаки агрессии: мотание головой, фырканье, слюнотечение, ложные выпады. Встал на задние лапы — любопытство, не атака.',
      'Сближается — распыляйте антизверь навстречу. Контакта не избежать: сгруппируйтесь, защитите голову, шею и живот, не сопротивляйтесь.',
      'Медвежата — рядом медведица: уходите немедленно, не приближайтесь и не фотографируйте.',
    ],
  },
  {
    id: 'volcano',
    icon: Wind,
    color: 'var(--level-high)',
    title: 'Вулканическая опасность',
    urgent: 'Запах серы + тремор земли = уходите немедленно, не ждите',
    steps: [
      'Признаки активизации: запах серы, подземный гул, мелкий тремор, гибель птиц.',
      'Пепловое облако: закройте рот и нос любой тканью, двигайтесь перпендикулярно ветру.',
      'Лавовый поток медленный — уходите вверх по склону и в сторону от потока.',
      'Пирокластический поток (раскалённый газ) — спасения нет, не допускайте такой ситуации.',
      'Сильный пепел: не снимайте одежду, пепел режет лёгкие. Укрыться в здании, заткнуть щели.',
      'Термальные поля: никогда не ступайте на белую/жёлтую землю — корка тонкая, под ней кипяток.',
    ],
  },
  {
    id: 'earthquake',
    icon: Activity,
    color: 'var(--level-high)',
    title: 'Сильное землетрясение',
    urgent: 'До самых сильных толчков обычно 15–20 секунд — успейте выйти или укрыться',
    steps: [
      'В здании: успеваете выйти в первые 15–20 секунд — выходите и сразу отойдите от здания на открытое место.',
      'Не успеваете — встаньте в проём капитальной внутренней стены или в угол капитальных стен, от падающего — под прочный стол. Дальше от окон и стеклянных перегородок.',
      'Не пользуйтесь лифтом, не прыгайте в окно выше первого этажа, не создавайте давку в дверях.',
      'На улице: отойдите на открытое место, дальше от зданий и линий электропередачи, бойтесь оборванных проводов. Не входите в здания — опасны падающие обломки.',
      'Землетрясение вызывает обвалы, камнепады, оползни, снежные лавины и сели — в горах уходите на открытое место, дальше от крутых склонов.',
      'В машине: остановитесь на открытом месте (мост проезжайте) и не выходите до конца толчков. В автобусе безопаснее остаться на месте.',
      'После: помогите пострадавшим, не входите в повреждённые здания, не пользуйтесь открытым огнём. Запах газа — уходите поперёк ветра.',
      'Будьте готовы к повторным толчкам: первые 2–3 часа без нужды в здания не входите. Телефон не занимайте без крайней нужды — сеть перегружена.',
      'На берегу океана сильное долгое землетрясение — сигнал цунами: сразу после толчков уходите вверх (раздел «Цунами»).',
    ],
    source: { label: 'Памятка КФ ФИЦ ЕГС РАН «Сильные землетрясения»', href: 'https://emsd.ru/library/silnye-zemletryaseniya-pamyatka' },
  },
  {
    id: 'tsunami',
    icon: Waves,
    color: 'var(--danger)',
    title: 'Цунами',
    urgent: 'Сильное землетрясение на берегу — сигнал цунами: первая волна может прийти через 15–20 минут',
    steps: [
      'Опасно, если вы на тихоокеанском берегу ниже 30–40 м над морем или у замкнутой бухты, большого озера ниже 5 м. На Халактырском пляже вода поднималась до 15 м.',
      'Признаки: сильное землетрясение (трудно идти, сильные колебания 20 секунд и дольше), быстрый отход воды от берега — смолкает шум прибоя. Не спускайтесь к воде проверять.',
      'Не ждите сирены — её может быть не слышно. После сильных толчков сразу уходите вверх по склону на 30–40 м над морем (у замкнутой бухты — не ниже 5 м).',
      'Не уходите долинами рек и ручьёв: по ним волна проникает дальше всего вглубь суши.',
      'Возвышенности рядом нет — уходите от берега на 2–3 км.',
      'Волн бывает несколько, с интервалами от минут до часа; самой сильной может быть вторая или третья. Не возвращайтесь к берегу раньше чем через 3 часа после первой волны.',
      'Берега не видно — выждите 3 часа после сильных толчков. Где есть оповещение — дождитесь сигнала отбоя.',
      'В лодке у берега или в бухте — уходите в море, на глубину больше 50 м, курсом перпендикулярно берегу.',
      'Цунами от далёкого землетрясения приходит без толчков, иногда через сутки (от Чили в 1960 году — через 22–25 часов): тогда тревогу объявляют сиреной, громкоговорителями и по радио.',
    ],
    source: { label: 'Памятка КФ ФИЦ ЕГС РАН «Цунами»', href: 'https://emsd.ru/library/tsunami-pamyatka-naseleniyu' },
  },
  {
    id: 'hypothermia',
    icon: Thermometer,
    color: 'var(--ocean)',
    title: 'Гипотермия',
    urgent: 'Дрожь прекратилась, человек вялый и хочет спать — критическая стадия',
    steps: [
      'Лёгкая (дрожь, бледность): уберите от ветра, снимите мокрое, укутайте в спальник + поделитесь теплом тела.',
      'Средняя (нет дрожи, спутанность): горизонтально, не двигайте — может остановить сердце.',
      'Тёплое питьё только если человек в сознании и глотает сам. Алкоголь запрещён.',
      'Отогревайте тело (грудь, подмышки, пах), не конечности — кровь с холодной периферии убивает.',
      'Мокрая одежда забирает тепло в 25× быстрее сухой. Приоритет — сухость.',
      'Звоните 112. Передайте координаты. Не оставляйте человека одного.',
    ],
  },
  {
    id: 'lost',
    icon: Navigation,
    color: 'var(--success)',
    title: 'Потерялся в тайге',
    urgent: 'СТОП — стойте где стоите, не паникуйте, сигнализируйте',
    steps: [
      'S.T.O.P.: Stop (стойте), Think (думайте), Observe (осмотритесь), Plan (план).',
      'Не идите наугад — каждый шаг удаляет вас от зоны поиска.',
      'Признаки реки: идите вниз по склону — выведет к воде, затем к людям.',
      'Костёр: три костра треугольником — международный сигнал бедствия.',
      'Ночлег: лапник на земле 15 см — утеплитель от холода снизу важнее укрытия сверху.',
      'Берегите заряд телефона: авиарежим + геолокацию включайте только для звонка.',
      'Сообщите координаты в МЧС: широта __ градусов __ минут, долгота __ градусов __ минут.',
    ],
  },
  {
    id: 'signal',
    icon: AlertTriangle,
    color: 'var(--warning)',
    title: 'Сигнализация спасателям',
    urgent: '3 сигнала с паузой — международный знак бедствия',
    steps: [
      'Три костра треугольником (50 м между кострами) — видны с вертолёта.',
      'Зеркало / фольга / телефонный экран: отражайте солнце на вертолёт — луч виден на 10+ км.',
      'Три свистка с паузой, три крика, три выстрела — повторяйте каждые 10 минут.',
      'Открытое место: выйдите на поляну, выложите знак SOS из камней/ветвей (5+ метров высотой буквы).',
      'Яркая одежда: разложите на камнях или снегу — заметна с воздуха.',
      'При звуке вертолёта: разожгите костёр с дымом (сырые ветки, листья, резина).',
    ],
  },
  {
    id: 'water',
    icon: MapPin,
    color: 'var(--success)',
    title: 'Вода и еда',
    urgent: 'Без воды — 3 дня. Без еды — 3 недели. Вода — приоритет',
    steps: [
      'Горные ручьи выше населённых пунктов и термальных источников — можно пить.',
      'Термальные источники: вода может содержать мышьяк и сероводород — не пить.',
      'Кипячение 1 минута убивает всё биологическое. Химию не убивает.',
      'Роса: утром собирайте тканью с растений — 0.5 л/час при хорошей росе.',
      'Ягоды Камчатки: жимолость (синяя), шикша (чёрная), голубика — съедобны. Красные незнакомые — не трогайте.',
      'Рыба в реках: голыми руками не поймать, нужна снасть или острога из ветки.',
    ],
  },
];

export default function OfflineSurvivalPage() {
  return (
    <div className="bg-[var(--bg-primary)] text-[var(--text-primary)] min-h-[100dvh]">
      <Header />

      <main className="pt-16 pb-24">
        <SectionSwipeBar items={SAFETY_SECTION_ITEMS} label="Разделы безопасности" />
        {/* Hero */}
        <section className="ds-section border-b border-[var(--border)]">
          <div className={`${pageContainer('reading')} flex items-start gap-4`}>
            <div className="p-3 rounded-xl flex-shrink-0" style={{ background: 'color-mix(in srgb, var(--danger) 12%, transparent)' }}>
              <Shield className="w-7 h-7" style={{ color: 'var(--danger)' }} />
            </div>
            <div>
              <p className="text-xs uppercase tracking-widest text-[var(--text-muted)] mb-2">Офлайн-инструкции</p>
              <h1 className="font-playfair text-3xl font-bold mb-3">Выживание на Камчатке</h1>
              <p className="text-[var(--text-secondary)] leading-relaxed">
                Эта страница работает без интернета. Прочитайте до выхода на маршрут.
                В экстренной ситуации действуйте по инструкции — не импровизируйте.
              </p>
            </div>
          </div>
        </section>

        {/* ── Инструкция по приложению ──────────────────────────────────── */}
        <section className="ds-section border-b border-[var(--border)]">
          <div className={`${pageContainer('reading')} space-y-5`}>

            {/* Перед выходом */}
            <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}>
              <div className="flex items-center gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <CheckCircle className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--success)' }} />
                <h2 className="font-semibold text-[var(--text-primary)]">Перед выходом на маршрут</h2>
              </div>
              <ol className="px-5 py-4 space-y-3">
                {([
                  <>
                    <a href="/register" className="underline underline-offset-2 text-[var(--ocean)]">Зарегистрируйте маршрут в разделе „Регистрация маршрута“</a>. Укажите название, даты, контрольное время возврата и экстренный контакт. Регистрация даёт спасателям точку отсчёта — не гарантирует спасение, но ускоряет поиск.
                  </>,
                  <>
                    <a href="/offline/manage" className="underline underline-offset-2 text-[var(--ocean)]">Скачайте офлайн-карту в разделе „Офлайн-карты“</a>. Камчатка — зона нестабильной связи. Карта и GPS-чип работают без интернета.
                  </>,
                  'Убедитесь, что экстренный контакт — реальный человек, который поднимет тревогу, если вы не вышли на связь.',
                ] as ReactNode[]).map((text, i) => (
                  <li key={i} className="flex gap-3 text-sm">
                    <span className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold mt-0.5"
                      style={{ background: 'color-mix(in srgb, var(--success) 15%, transparent)', color: 'var(--success)' }}>
                      {i + 1}
                    </span>
                    <span className="text-[var(--text-secondary)] leading-relaxed">{text}</span>
                  </li>
                ))}
              </ol>
            </div>

            {/* На маршруте */}
            <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}>
              <div className="flex items-center gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <Clock className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--ocean)' }} />
                <h2 className="font-semibold text-[var(--text-primary)]">На маршруте</h2>
              </div>
              <div className="px-5 py-4 space-y-3 text-sm text-[var(--text-secondary)] leading-relaxed">
                <p>
                  Приложение автоматически следит за возвратом по контрольному времени.
                  При просрочке срабатывает лестница эскалации:
                </p>
                <div className="rounded-lg overflow-hidden border" style={{ borderColor: 'var(--border)' }}>
                  <table className="w-full text-xs">
                    <thead>
                      <tr style={{ background: 'var(--bg-hover)' }}>
                        <th className="text-left px-3 py-2 text-[var(--text-muted)] font-medium">Просрочка</th>
                        <th className="text-left px-3 py-2 text-[var(--text-muted)] font-medium">Однодневный</th>
                        <th className="text-left px-3 py-2 text-[var(--text-muted)] font-medium">Многодневный</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ['Напоминание (soft)', '1 ч', '3 ч'],
                        ['Тревога экстренному контакту', '3 ч', '6 ч'],
                        ['Передача в МЧС', '8 ч', '18 ч'],
                      ].map(([label, day, multi]) => (
                        <tr key={label} className="border-t" style={{ borderColor: 'var(--border)' }}>
                          <td className="px-3 py-2 text-[var(--text-secondary)]">{label}</td>
                          <td className="px-3 py-2 font-medium text-[var(--text-primary)]">{day}</td>
                          <td className="px-3 py-2 font-medium text-[var(--text-primary)]">{multi}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p>
                  Вернулись раньше — нажмите «Я вернулся» на /return или на карте. Это останавливает эскалацию.
                </p>
                <p>
                  Геофенсинг предупредит, если вы приближаетесь к зоне вулканической активности,
                  термальных источников или гейзеров. Работает без интернета (зоны загружены заранее).
                </p>
              </div>
            </div>

            {/* Экстренная ситуация — 4 шага */}
            <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}>
              <div className="flex items-center gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <AlertTriangle className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--danger)' }} />
                <h2 className="font-semibold text-[var(--text-primary)]">Экстренная ситуация — 4 шага</h2>
              </div>
              <ol className="px-5 py-4 space-y-3">
                {[
                  { text: 'Откройте /sos и нажмите кнопку «Отправить координаты» — координаты уйдут в систему и экстренным контактам.', color: 'var(--danger)' },
                  { text: 'Позвоните 112. Назовите координаты — они на экране SOS. Работает без интернета, нужен сотовый сигнал.', color: 'var(--danger)' },
                  { text: 'Нет голосового сигнала — отправьте SMS кнопкой «Без интернета» на экране SOS. SMS проходит там, где голос нет.', color: 'var(--warning)' },
                  { text: 'Стойте на месте. Если зарегистрировали маршрут — спасатели знают ваш маршрут. Хаотичное движение усложняет поиск.', color: 'var(--warning)' },
                ].map(({ text, color }, i) => (
                  <li key={i} className="flex gap-3 text-sm">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold mt-0.5"
                      style={{ background: `color-mix(in srgb, ${color} 15%, transparent)`, color }}>
                      {i + 1}
                    </span>
                    <span className="text-[var(--text-secondary)] leading-relaxed">{text}</span>
                  </li>
                ))}
              </ol>
            </div>

            {/* Что система НЕ умеет — самая важная секция, визуально выделена */}
            <div className="rounded-xl border-2 overflow-hidden" style={{ borderColor: 'var(--warning)' }}>
              <div className="flex items-center gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--warning)', background: 'color-mix(in srgb, var(--warning) 8%, transparent)' }}>
                <AlertTriangle className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--warning)' }} />
                <h2 className="font-semibold" style={{ color: 'var(--warning)' }}>Честно: что система не умеет</h2>
              </div>
              <ul className="px-5 py-4 space-y-3" style={{ background: 'color-mix(in srgb, var(--warning) 4%, transparent)' }}>
                {[
                  'Не заменяет спутниковый коммуникатор. Garmin inReach или SPOT работают без сотовой сети — приложение нет.',
                  'SMS и SOS-сигнал уйдут только при наличии сотового сигнала. В горах покрытие фрагментарное.',
                  'Геофенсинг — инструмент, не страховка. Радиусы опасных зон — инженерные оценки, не данные KVERT. При активном извержении опасная зона шире.',
                  'Регистрация маршрута даёт спасателям точку отсчёта, не гарантирует спасение.',
                  'Офлайн-карта не заменяет бумажную. Телефон разряжается — возьмите распечатку для длинных маршрутов.',
                ].map((text, i) => (
                  <li key={i} className="flex gap-3 text-sm">
                    <span className="flex-shrink-0 mt-1.5 w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: 'var(--warning)' }} />
                    <span className="text-[var(--text-secondary)] leading-relaxed">{text}</span>
                  </li>
                ))}
              </ul>
            </div>

          </div>
        </section>

        {/* Экстренные контакты — первыми, на видном месте */}
        <section className="ds-section border-b border-[var(--border)]">
          <div className={pageContainer('reading')}>
            <p className="text-xs uppercase tracking-widest text-[var(--text-muted)] mb-4">Экстренные контакты</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Единый источник номеров (см. lib/safety/emergency-numbers.ts). */}
              {EMERGENCY_NUMBERS.map((c) => ({ label: c.name, number: c.phone, note: c.hint ?? c.type })).map(({ label, number, note }) => (
                <a
                  key={number + label}
                  href={`tel:${number.replace(/\D/g, '')}`}
                  className="flex items-center gap-3 p-4 rounded-xl border transition-all hover:shadow-sm active:scale-95"
                  style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                >
                  <div className="p-2 rounded-lg flex-shrink-0" style={{ background: 'color-mix(in srgb, var(--danger) 12%, transparent)' }}>
                    <Phone className="w-4 h-4" style={{ color: 'var(--danger)' }} />
                  </div>
                  <div>
                    <p className="text-xs text-[var(--text-muted)]">{label}</p>
                    <p className="font-bold text-[var(--text-primary)] text-lg leading-tight">{number}</p>
                    <p className="text-xs text-[var(--text-secondary)]">{note}</p>
                  </div>
                </a>
              ))}
            </div>
          </div>
        </section>

        {/* Инструкции */}
        <section className="ds-section">
          <div className={`${pageContainer('reading')} space-y-6`}>
            {SECTIONS.map((section) => {
              const Icon = section.icon;
              return (
                <Fragment key={section.id}>
                <div
                  className="rounded-xl border overflow-hidden"
                  style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}
                >
                  {/* Заголовок */}
                  <div className="flex items-center gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
                    <div className="p-2 rounded-lg flex-shrink-0" style={{ background: `color-mix(in srgb, ${section.color} 12%, transparent)` }}>
                      <Icon className="w-4 h-4" style={{ color: section.color }} />
                    </div>
                    <div>
                      <h2 className="font-semibold text-[var(--text-primary)]">{section.title}</h2>
                    </div>
                  </div>

                  {/* Urgent */}
                  <div className="px-5 py-3 border-b" style={{ borderColor: 'var(--border)', background: `color-mix(in srgb, ${section.color} 6%, transparent)` }}>
                    <p className="text-sm font-medium" style={{ color: section.color }}>{section.urgent}</p>
                  </div>

                  {/* Шаги */}
                  <ol className="px-5 py-4 space-y-3">
                    {section.steps.map((step, i) => (
                      <li key={i} className="flex gap-3 text-sm">
                        <span className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold mt-0.5"
                          style={{ background: `color-mix(in srgb, ${section.color} 15%, transparent)`, color: section.color }}>
                          {i + 1}
                        </span>
                        <span className="text-[var(--text-secondary)] leading-relaxed">{step}</span>
                      </li>
                    ))}
                  </ol>

                  {/* Источник: шаги — пересказ официальной памятки, полная — по ссылке */}
                  {section.source && (
                    <p className="px-5 pb-4 text-xs text-[var(--text-muted)]">
                      По тексту: <a href={section.source.href} target="_blank" rel="noopener noreferrer" className="text-[var(--ocean)]">{section.source.label}</a>
                    </p>
                  )}
                </div>
                {/* Лежбища — правила поведения со зверями, рядом с медведем */}
                {section.id === 'bear' && <MarineMammalRules />}
                </Fragment>
              );
            })}
          </div>
        </section>

        {/* Footer note */}
        <section className="ds-section">
          <div className={`${pageContainer('reading')} p-4 rounded-xl border`} style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Эта страница сохранена на вашем устройстве и работает без интернета.
              Перед каждым выходом на маршрут сообщите кому-то маршрут и дату возвращения.
              Зарегистрируйте группу в МЧС на маршрутах с обязательной регистрацией.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
