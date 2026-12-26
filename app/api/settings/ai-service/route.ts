import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { aiFetch, aiServiceConfig } from '@/lib/ai-service';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';

/**
 * Admin-only AI status. There is deliberately no URL tester and no
 * configuration write here: the AI URL/secret come from server env
 * only and are never returned to any client.
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  if (session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  let configured = true;
  try {
    aiServiceConfig();
  } catch {
    configured = false;
  }
  if (!configured) {
    return NextResponse.json({ configured: false, connectionStatus: 'unconfigured' });
  }
  if (new URL(request.url).searchParams.get('test') === 'true') {
    const limited = await consumeRateLimit({
      action: 'ai-health', identifiers: [`user:${session.userId}`, 'global'],
      limit: 30, windowSeconds: 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);
  }
  if (new URL(request.url).searchParams.get('test') !== 'true') {
    return NextResponse.json({ configured: true });
  }
  try {
    const response = await aiFetch('/', { method: 'GET' }, 5_000);
    return NextResponse.json({
      configured: true,
      connectionStatus: response.ok ? 'connected' : 'error',
    });
  } catch {
    return NextResponse.json({ configured: true, connectionStatus: 'disconnected' });
  }
}

export async function PUT() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}
