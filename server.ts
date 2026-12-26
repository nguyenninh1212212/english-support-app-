import dotenv from 'dotenv';
dotenv.config();

import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createStudioApp } from './server/create-app';
import { FileStorageService } from './server/storage-service';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const storage = new FileStorageService({
  dataDir: process.env.DATA_DIR || path.join(process.cwd(), 'data'),
  mode: process.env.DATA_DIR ? 'custom' : 'portable',
  isElectron: false,
  assetsRoot: path.join(process.cwd(), 'src', 'assets', 'images'),
});

async function startServer() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const app = createStudioApp({
    storage,
    staticDir: isProd ? distDir : undefined,
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    storage.logEvent('info', `AI Learning Studio server running on http://localhost:${PORT} (dataDir=${storage.dataDir})`);
    console.log(`AI Learning Studio ready at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AI Learning Studio server:', err);
  process.exit(1);
});
