import Link from 'next/link';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';

const SRC = '/api/images/s3/photos/tours/bystraya-rafting/01-river-volcanoes.jpg';
const ALT = 'Река среди сопок, вдали вулканы';

export function FishRiverStrip() {
  const srcSet = photoSrcSet(SRC);
  return (
    <figure className="fish-strip">
      <img
        src={photoSrc(SRC, 640)}
        srcSet={srcSet}
        sizes="(min-width: 900px) 720px, 100vw"
        width={1280}
        height={400}
        alt={ALT}
        fetchPriority="high"
      />
      <figcaption>
        Река Быстрая, вид на вулканы с реки. Фото:{' '}
        <Link href="/operators/kamchatka-rafting">Камчатка Семейный Рафтинг</Link>
      </figcaption>
    </figure>
  );
}
