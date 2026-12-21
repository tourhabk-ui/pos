'use client';

/**
 * 09 «Какой у вас кабинет?» и 10–12 (гид, оператор, партнёр) — только двери
 * в то, что уже есть: кабинет на сайте во внешнем браузере, чат бота и
 * разделы-ссылки (решение владельца 06.12). Своего входа ролей в приложении
 * нет — он будет отдельным PR после нового маршрута сессии; здесь ничего не
 * проверяется и не обещается («Войти как …», «Сегодня» с числами — нет).
 * Погоды нет: погоду владелец делает сам (05.12).
 */
import { Footprints, Mountain, Home, Mail, Calendar, Map as MapIcon, Users, FileText, Truck, MessageCircle, LogIn, ExternalLink } from 'lucide-react';
import { BotBtn, ExtBtn, Rows, Screen, type RowItem } from './ui';
import { ExtLink } from './links';
import { RegionLine } from './tourist';

const JOIN: Array<[string, string]> = [
  ['Гид', '/guides/join'], ['Туроператор', '/operators/join'], ['Жильё', '/stays/join'],
  ['Трансфер', '/transfers/join'], ['Прокат авто', '/car-rental/join'],
];

export function CabinetScreen() {
  return (
    <Screen title="Кабинет" back="/m">
      <h1 className="t">Какой у вас кабинет?</h1>
      <p className="sub">В MAX работает чат-кабинет Кузьмича: заявки, ответы клиентам и закрытие дат приходят прямо в мессенджер.</p>
      <Rows items={[
        { icon: Footprints, title: 'Гид', href: '/m/cabinet/guide' },
        { icon: Mountain, title: 'Туроператор', href: '/m/cabinet/operator' },
        { icon: Home, title: 'Жильё', sub: 'брони, заезды и календарь', href: '/m/cabinet/stay' },
        { icon: Truck, title: 'Перевозчик и прокат', sub: 'машины на линии и занятость', href: '/m/cabinet/carrier' },
      ]} />
      <ExtBtn href="/auth/login" icon={LogIn} title="Войти в кабинет" sub="на сайте · откроется в браузере" />
      <details className="card" style={{ padding: '0 16px' }}>
        <summary>Работаете на Камчатке? Подключить кабинет</summary>
        {JOIN.map(([n, u]) => (
          <ExtLink key={u} className="rl" href={u}><span><b>{n}</b></span><ExternalLink size={18} aria-hidden className="ic" /></ExtLink>
        ))}
      </details>
    </Screen>
  );
}

function RoleHome({ title, path, first = 'Открыть кабинет на сайте', botHint, sections, note, extra }: {
  title: string; path: string; first?: string; botHint: string; sections: RowItem[]; note?: string; extra?: React.ReactNode;
}) {
  return (
    <Screen title={title} back="/m/cabinet">
      <RegionLine />
      <ExtBtn primary big href={path} icon={ExternalLink} title={first} sub="на сайте · откроется в браузере" />
      {extra}
      <BotBtn icon={MessageCircle} title="Открыть в чате бота" sub={botHint} />
      <Rows items={sections.map((s) => ({ ...s, ext: true }))} />
      {note && <p className="sm">{note}</p>}
    </Screen>
  );
}

export function GuideScreen() {
  return <RoleHome title="Гид" path="/hub/guide" first="Открыть кабинет на сайте" botHint="Чат-кабинет: заявки, расписание и правка туров" sections={[
    { icon: Mail, title: 'Входящие', href: '/hub/guide/inbox' },
    { icon: Calendar, title: 'Расписание', href: '/hub/guide/schedule' },
    { icon: MapIcon, title: 'Мои туры', href: '/hub/guide/tours' },
    { icon: Users, title: 'Клиенты', href: '/hub/guide/clients' },
  ]} />;
}

export function OperatorScreen() {
  return <RoleHome title="Оператор" path="/hub/operator" first="Открыть кабинет на сайте" botHint="Чат-кабинет: входящие, даты и сводка дня" note="Обстановка по выездам приходит оператору в чат бота." sections={[
    { icon: Mail, title: 'Заявки с сайта', href: '/hub/operator/leads' },
    { icon: FileText, title: 'Бронирования', href: '/hub/operator/bookings' },
    { icon: Calendar, title: 'Календарь', href: '/hub/operator/calendar' },
    { icon: MapIcon, title: 'Туры', href: '/hub/operator/tours' },
  ]} />;
}

export function PartnerScreen() {
  return <RoleHome title="Партнёр" path="/hub/stay" first="Кабинет жилья" botHint="Чат-кабинет: заявки жилья, «Беру / Не могу» и парк"
    extra={<ExtBtn href="/hub/carrier" icon={Truck} title="Кабинет перевозчика" sub="на сайте · трансфер и прокат авто" />}
    sections={[
      { icon: Mail, title: 'Жильё: входящие', href: '/hub/stay/inbox' },
      { icon: Calendar, title: 'Жильё: календарь', href: '/hub/stay/calendar' },
      { icon: Mail, title: 'Перевозчик: входящие', href: '/hub/carrier/inbox' },
      { icon: Truck, title: 'Прокат авто', href: '/hub/carrier/rental' },
    ]} />;
}
