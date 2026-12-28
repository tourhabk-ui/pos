import { Metadata } from 'next';
import HistoryReviewClient from './_HistoryReviewClient';
export const metadata: Metadata = { title: 'История мест: проверка | Админ', robots: 'noindex, nofollow' };
export default function HistoryReviewPage() { return <HistoryReviewClient />; }
