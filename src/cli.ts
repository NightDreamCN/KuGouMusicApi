/**
 * 命令行启动入口（tjs run dist/cli.js [--port=3000] [--host=...]）。
 * PORT/HOST/env 与 CLI 参数由 env.ts 在模块求值前加载。
 */
import app from './index';
import { startService } from './server';
import { env } from './util/env';

const port = env.PORT ? Number(env.PORT) : 3000;
const host = env.HOST || '';

await startService({ app, port, host });
