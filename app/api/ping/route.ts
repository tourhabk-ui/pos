/**
 * Простейший API endpoint для проверки
 */
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Вход: Edge пускает сюда только вошедших — роута нет в реестре публичных API
// (lib/auth/public-api-routes, зона §7); пометка «открыт гостю», стоявшая
// здесь, была неверна (проверка пишущих маршрутов 02.12). Вызывающих в
// репозитории нет; проверки живости зовут /api/health.
export async function GET() {
  return NextResponse.json({
    status: 'ok',
    message: 'pong',
    timestamp: new Date().toISOString(),
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PORT: process.env.PORT,
    }
  });
}
