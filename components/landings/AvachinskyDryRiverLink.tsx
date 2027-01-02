import './avachinsky-dry-river.css';

/** Ссылка на дорогу через Сухую речку: рядом с плашкой, не внутри неё. */
export function AvachinskyDryRiverLink() {
  return (
    <a className="avacha-dry-river-link" href="#kak-dobratsya-do-avachinskogo-vulkana" data-avacha-dry-river="">
      Дорога через Сухую речку <span aria-hidden="true">↓</span>
    </a>
  );
}
