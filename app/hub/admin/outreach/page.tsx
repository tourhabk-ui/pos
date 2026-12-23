import { Metadata } from 'next';
import OutreachClient from './_OutreachClient';

export const metadata: Metadata = {
  title: 'Архив поиска операторов | Admin',
  robots: 'noindex, nofollow',
};

export default function OutreachPage() {
  return <OutreachClient />;
}
