/**
 * 编程式 API 入口（等价于旧的 main.js 扁平对象导出）。
 */
import { moduleDefinitions } from './registry';
import { createRequest, createCloudRequest } from './util/request';
import { cookieToJson } from './util/util';
import { createApp, startService, getModulesDefinitions } from './server';

const wrapModule = (handler: (params: any, useAxios: any) => any) => {
  return (data: Record<string, any> = {}) => {
    if (typeof data.cookie === 'string') data.cookie = cookieToJson(data.cookie);
    return handler(
      { ...data, cookie: data.cookie ? data.cookie : {} },
      (config: any) => createRequest(config),
    );
  };
};

export const api: Record<string, any> = {
  createApp,
  consturctServer: createApp,
  startService,
  getModulesDefinitions,
  createRequest,
  createCloudRequest,
};

for (const def of moduleDefinitions) {
  api[def.identifier] = wrapModule(def.module);
}

export default api;
