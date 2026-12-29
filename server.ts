import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { MARKET_API_PATHS, handleMarketApiRequest } from './src/server/marketApi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  for (const routePath of MARKET_API_PATHS) {
    app.post(routePath, async (req, res) => {
      try {
        const result = await handleMarketApiRequest(
          routePath,
          (req.body ?? {}) as Record<string, unknown>,
          { geminiApiKey: process.env.GEMINI_API_KEY }
        );
        if (!result) {
          res.status(404).json({ error: 'Not Found' });
          return;
        }
        res.status(result.status).json(result.body);
      } catch (err) {
        console.error(
          JSON.stringify({
            level: 'error',
            path: routePath,
            error: err instanceof Error ? err.message : String(err),
          })
        );
        res.status(500).json({
          error: 'サーバー内部エラーが発生しました。時間をおいて再試行してください。',
        });
      }
    });
  }

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    process.env.EXPRESS_DEV = '1';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer();
