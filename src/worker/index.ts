import { MARKET_API_PATHS, handleMarketApiRequest } from '../server/marketApi.ts';

interface WorkerEnv {
  GEMINI_API_KEY?: string;
}

const MAX_BODY_BYTES = 64 * 1024;
const MARKET_API_SET: ReadonlySet<string> = new Set(MARKET_API_PATHS);

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!MARKET_API_SET.has(pathname)) {
      return Response.json({ error: 'Not Found' }, { status: 404 });
    }

    if (request.method !== 'POST') {
      return Response.json(
        { error: 'Method Not Allowed' },
        { status: 405, headers: { Allow: 'POST' } }
      );
    }

    const contentLength = Number(request.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return Response.json({ error: 'リクエストサイズが大きすぎます。' }, { status: 413 });
    }

    let reqBody: Record<string, unknown> = {};
    try {
      const rawText = await request.text();
      if (rawText.length > MAX_BODY_BYTES) {
        return Response.json({ error: 'リクエストサイズが大きすぎます。' }, { status: 413 });
      }
      if (rawText.trim().length > 0) {
        const parsed: unknown = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          reqBody = parsed as Record<string, unknown>;
        }
      }
    } catch {
      return Response.json({ error: 'JSON 形式が不正です。' }, { status: 400 });
    }

    const startedAt = Date.now();
    try {
      const result = await handleMarketApiRequest(pathname, reqBody, {
        geminiApiKey: env.GEMINI_API_KEY,
      });

      if (!result) {
        return Response.json({ error: 'Not Found' }, { status: 404 });
      }

      console.log(
        JSON.stringify({
          level: 'info',
          method: request.method,
          path: pathname,
          status: result.status,
          durationMs: Date.now() - startedAt,
        })
      );

      return Response.json(result.body, {
        status: result.status,
        headers: {
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        JSON.stringify({
          level: 'error',
          method: request.method,
          path: pathname,
          error: message,
          durationMs: Date.now() - startedAt,
        })
      );
      return Response.json(
        { error: 'サーバー内部エラーが発生しました。時間をおいて再試行してください。' },
        { status: 500 }
      );
    }
  },
} satisfies ExportedHandler<WorkerEnv>;
