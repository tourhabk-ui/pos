import './halaktyr-directions.css';

/**
 * Как добраться до Халактырского пляжа — только эта страница места
 * (макет Эскиза 01.01). Покрытие дороги, автобусы и цены такси не называем:
 * в источнике их нет.
 */
const STEPS = [
  {
    lead: 'Расстояние.',
    text: 'От Петропавловска-Камчатского до пляжа около 15 км по прямой.',
  },
  {
    lead: 'На машине.',
    text: 'Путь занимает примерно полчаса. Точка для навигатора — на этой странице.',
  },
  {
    lead: 'На такси или с экскурсией.',
    text: 'Можно заказать такси или поехать с организованной экскурсией — туры операторов есть ниже на странице.',
  },
] as const;

const SOURCE = 'https://visitkamchatka.ru/places/khalaktyrskiy-plyazh/';

export function HalaktyrDirections() {
  return (
    <section
      id="kak-dobratsya"
      className="halaktyr-directions"
      data-halaktyr-directions=""
      aria-labelledby="halaktyr-directions-title"
    >
      <h2 id="halaktyr-directions-title">Как добраться до Халактырского пляжа из Петропавловска-Камчатского</h2>
      <ol>
        {STEPS.map((step, i) => (
          <li key={step.lead}>
            <span className="halaktyr-num" aria-hidden="true">{i + 1}</span>
            <p><strong>{step.lead}</strong> {step.text}</p>
          </li>
        ))}
      </ol>
      <p className="halaktyr-source">
        По материалам портала{' '}
        <a href={SOURCE} target="_blank" rel="noopener noreferrer">Visit Kamchatka</a>
        {' '}· проверено 1 января 2027
      </p>
    </section>
  );
}
