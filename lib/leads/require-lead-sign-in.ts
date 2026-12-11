/**
 * Серверная половина правила «заявка — только после входа» (слово владельца
 * 11.12, lib/leads/sign-in-gate). Двери заявок зовут её первой после
 * ограничения частоты: анониму — 401 с понятными словами и кодом, вошедшему —
 * его JWT.
 *
 * Сервисных вызывающих у этих дверей нет: MCP, A2A, чат-боты и прокат пишут
 * заявку общим createLead() напрямую, мимо HTTP, — их правило не касается.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getUserFromRequest, type JWTPayload } from '@/lib/auth/jwt';
import { LEAD_SIGN_IN_CODE, LEAD_SIGN_IN_ERROR } from '@/lib/leads/sign-in-gate';

export async function requireLeadSignIn(req: NextRequest): Promise<JWTPayload | NextResponse> {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json(
      { success: false, error: LEAD_SIGN_IN_ERROR, code: LEAD_SIGN_IN_CODE },
      { status: 401 },
    );
  }
  return user;
}
