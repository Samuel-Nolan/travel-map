import 'dotenv/config';
import path from 'node:path';
import process from 'node:process';
import { createApp } from './app.mjs';

const port = Number(process.env.PORT || 3001);
const dbPath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.resolve('data/travel.db');

const { app, close } = createApp({
  dbPath,
  amapKey: process.env.AMAP_KEY || '',
  amapJsCode: process.env.AMAP_JSCODE || '',
  amapWebKey: process.env.AMAP_WEB_KEY || '',
});

const server = app.listen(port, () => {
  console.log(`[路书地图后端] http://localhost:${port}`);
  console.log(`[SQLite 数据库] ${dbPath}`);
});

function shutdown() {
  server.close(() => {
    close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
