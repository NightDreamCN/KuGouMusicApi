/**
 * 默认入口：default export 为 Hono 实例，供 `tjs serve dist/index.js` 使用。
 * 同时导出编程式 API、createApp/startService 等。
 */
import { createApp, startService, getModulesDefinitions, consturctServer } from './server';
import { moduleDefinitions } from './registry';
import { api } from './api';
import { createRequest, createCloudRequest } from './util/request';

export const app = createApp();

export {
  createApp,
  consturctServer,
  startService,
  getModulesDefinitions,
  moduleDefinitions,
  api,
  createRequest,
  createCloudRequest,
};

export default app;
