import { NextResponse } from 'next/server';
import { recordAgentEntryHit } from '@/lib/analytics/agent-entry-hits';
import { buildLlmsFull } from '@/lib/mcp/llms-full';

const BASE = 'https://vedarai.ru';

export async function GET(request?: Request) {
  // Перепись краулеров по семействам (12.10): кто читает /llms-full.txt.
  recordAgentEntryHit('/llms-full.txt', request?.headers.get('user-agent') ?? null);
  const { content, degraded } = await buildLlmsFull();
  return new NextResponse(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // Сутки кэша — только полному файлу: урезанный без мест или туров
      // модели и обходчики держали бы у себя сутки как настоящий.
      'Cache-Control': degraded ? 'no-store' : 'public, max-age=86400, s-maxage=86400',
    },
  });
}
