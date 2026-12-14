# CLAUDE.md

> KuGouMusicApi 项目指南 — 酷狗音乐 TypeScript / ESM / Hono API（运行时目标 txiki.js）

## 项目概述

本项目是酷狗音乐的非官方 API 服务，通过伪造请求头和调用官方 API 实现酷狗音乐的全部功能。源码为 TypeScript + ESM，HTTP 层使用 Hono，运行时目标是 txiki.js（`tjs`），运行阶段不依赖 Node.js 或 node_modules。支持两种使用方式：HTTP 服务模式（`tjs serve` / `tjs run dist/cli.js`）和编程式调用模式（库引入）。

- **作者**: Lines（基于 MakcRe 的项目）
- **版本**: 1.6.3
- **构建要求**: Node.js（建议 >= 20）+ pnpm + tsdown
- **运行要求**: txiki.js（推荐 v26.11.0+）
- **License**: MIT

## 技术栈

- **语言 / 模块**: TypeScript + ESM
- **HTTP 框架**: Hono 5（default export Hono 实例，兼容 `tjs serve`）
- **HTTP 客户端**: 纯 JS fetch axios 兼容层（src/util/http.ts）
- **加密**: crypto-js（AES/MD5/SHA）+ node-forge（RSA）+ 自写纯 JS node:crypto 兼容层
- **压缩**: pako（zlib）
- **大整数**: big-integer（MID 计算）
- **构建 / 打包**: tsdown（单文件自包含 bundle）、TypeScript
- **运行时**: txiki.js（QuickJS-ng）

## 项目结构

```
KuGouMusicApi/
├── src/
│   ├── index.ts            # 默认导出 Hono app（tjs serve 入口），并导出 api/startService 等
│   ├── main.ts             # 库模式入口（default export 扁平 API 对象）
│   ├── cli.ts              # 命令行启动入口（tjs run dist/cli.js）
│   ├── server.ts           # Hono 服务核心（CORS/Cookie/缓存/静态/路由）
│   ├── api.ts              # 编程式 API 扁平对象
│   ├── static.ts           # 内嵌静态资源服务
│   ├── registry.ts         # 构建期生成：全部公开模块的静态导入表
│   ├── generated/assets.ts # 构建期生成：public/ 与 docs/ 内嵌资源
│   ├── module/             # API 模块（*.ts，默认导出一个处理函数）
│   └── util/               # 工具库（ESM 具名导出）
│       ├── index.ts        # 统一导出入口
│       ├── config.ts       # 平台配置（appid、clientver 等）
│       ├── env.ts          # tjs.env/process.env 抽象、.env 加载、CLI 参数覆盖
│       ├── crypto.ts       # AES/RSA/MD5/SHA1 等加密函数
│       ├── node-crypto.ts  # 纯 JS 的 node:crypto 兼容层
│       ├── helper.ts       # 签名函数
│       ├── http.ts         # 纯 JS fetch 的 axios 兼容层
│       ├── request.ts      # HTTP 请求封装（签名、响应处理、SSA）
│       ├── runtime.ts      # CLI 参数、代理解析
│       ├── util.ts         # 通用工具（Cookie、歌词解码、MID、WebGL 指纹）
│       ├── generate_simulate.ts # 行为指纹模拟生成
│       ├── discovery_cards.ts   # 概念版发现页卡片协议
│       ├── zlib.ts / net.ts / qr.ts / fs.ts
├── scripts/                # 构建脚本（生成 registry/assets、清理 dist）
├── public/                 # 前端页面（构建期内嵌）
├── docs/                   # 接口文档（构建期内嵌，/docs 访问）
├── dist/                   # 构建产物：index.js / main.js / cli.js（自包含 ESM）
├── COMPATIBILITI.md        # 接口兼容性文档（必读）
├── tsdown.config.js
├── tsconfig.json
├── Dockerfile
└── package.json
```

## 核心架构

### 请求流程

```
客户端请求 → Hono 中间件（CORS/OPTIONS → Cookie 解析与平台标识注入 → 内嵌静态资源）
  → 路由处理器（GET 2 分钟缓存查询 → query/body/cookie/Authorization 参数合并）
  → API 模块函数（构建请求参数 → 生成签名 → 调用 createRequest）
  → createRequest（注入设备标识 → 签名 → fetch（代理由 tjs 环境变量处理）→ 响应处理）
  → 酷狗服务器
```

### 关键约束

- txiki.js 不能直接运行 TypeScript，也不从 node_modules 加载模块：必须先 `pnpm build`，用 tsdown 打成自包含 ESM 后再用 `tjs` 运行。
- `src/registry.ts` 与 `src/generated/assets.ts` 是构建期生成文件；新增/删除模块或修改 public/docs 后重新构建即可。
- 运行时代码不得 import 任何 `node:*` 内置模块；纯 JS 依赖由 tsdown 内联。仅构建脚本（scripts/、tsdown.config.js）可以使用 Node API。
- 多 `Set-Cookie` 会被 txiki.js 合并为单个逗号分隔 header；其余细节与限制见 COMPATIBILITI.md。

### 签名机制

所有 API 请求都需要签名验证，支持三种签名类型：
- **Android 签名**（默认）: `MD5(盐值 + 排序参数 + 请求体 + 盐值)`
- **Web 签名**: `MD5(盐值 + 排序参数 + 盐值)`
- **Register 签名**: `MD5("1014" + 排序值 + "1014")`

区分标准版和概念版（lite），使用不同的盐值和 appid。

### 行为指纹（SID/EDT）

酷狗服务端会检测请求的行为指纹，需要生成模拟数据：
- **SID**: RSA-OAEP 加密的 AES 密钥（Base64）
- **EDT**: AES-128-CBC 加密的行为数据（Base64）
- 行为数据包括：鼠标轨迹（贝塞尔曲线）、滚动事件、窗口事件、WebGL 指纹

### 双平台支持

通过 `.env` 或环境变量中的 `platform` 切换：
- **标准版**（默认）: `appid=1005`, `clientver=20489`
- **概念版 lite**: `appid=3116`, `clientver=11440`

## 常用命令

```bash
# 安装依赖（构建需要 Node + pnpm）
pnpm install

# 构建（生成 registry/assets 并打包到 dist/）
pnpm run build

# 类型检查
pnpm run typecheck

# 推荐：tjs serve 加载 Hono 实例
tjs serve dist/index.js -p 3000
pnpm serve   # 等价

# 自包含 CLI（支持 PORT/HOST 与 --port/--host/--platform/--proxy）
tjs run dist/cli.js
PORT=4000 HOST=127.0.0.1 tjs run dist/cli.js
pnpm start   # 等价于 tjs run dist/cli.js
pnpm dev     # build 后启动 CLI

# 代理
KUGOU_API_PROXY=http://127.0.0.1:7890 tjs serve dist/index.js -p 3000
tjs run dist/cli.js --proxy=http://127.0.0.1:7890 --platform=lite
```

## 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `platform` | 平台类型：`lite`（概念版）或空（标准版） | 空 |
| `PORT` | 服务端口（CLI 模式） | 3000 |
| `HOST` | 监听地址（CLI 模式） | 空（所有地址） |
| `KUGOU_API_PROXY` | HTTP 代理地址（映射为 tjs fetch 代理环境变量） | 空 |
| `KUGOU_API_GUID` | 设备 GUID（建议 UUID v4） | 自动生成 |
| `KUGOU_API_DEV` | 开发设备标识（10位大写字符串） | 自动生成 |
| `KUGOU_API_MAC` | 设备 MAC 地址 | 02:00:00:00:00:00 |
| `KUGOU_API_WEBGL` | WebGL 指纹哈希 | 自动生成随机值 |

注意：`tjs serve` 只接受自己的 `-p/--port` 与 TLS 选项，不读取 PORT/HOST 环境变量，也不能传入项目自定义 CLI 参数；需要 HOST 或 CLI 参数时用 `tjs run dist/cli.js`。

## 开发规范

### 添加新接口

1. 在 `src/module/` 目录下创建新的 `.ts` 文件
2. 文件名即路由路径（`_` 替换为 `/`），如 `user_detail.ts` → `/user/detail`
3. 模块默认导出函数：`(params, useAxios) => Promise`
   - `params`: 合并后的请求参数（含 cookie、query、body）
   - `useAxios`: 请求工厂函数，调用 `createRequest` 发送请求
4. ESM 导入示例：`import { appid } from '../util';`、`import { env } from '../util/env';`；不要使用 `require` / `module.exports`
5. 重新 `pnpm build`，`scripts/generate-registry.mjs` 会自动把新模块加入 `src/registry.ts`

```typescript
// src/module/example.ts
export default (params, useAxios) => {
  return useAxios({
    baseURL: 'https://gateway.kugou.com',
    url: '/v1/example',
    method: 'GET',
    params: { keyword: params.keyword },
    cookie: params.cookie,
  });
};
```

注意：大量历史模块保留了动态参数/动态对象写法，带有 `// @ts-nocheck`；新增或重构模块时尽量写类型。需要 Node API 时请改为纯 JS 实现或 tjs API，再重新打包。

### 签名选择

- 大多数接口使用 `android` 签名（默认）
- Web 相关接口使用 `web` 签名
- 设备注册接口使用 `register` 签名

### Cookie 传递

Cookie 通过以下方式传递：
- URL 查询参数: `?cookie=token%3Dxxx%3Buserid%3Dxxx`
- 请求体: `{ cookie: "token=xxx;userid=xxx" }`
- Authorization 头: `Authorization: token=xxx;userid=xxx`

服务端会自动将 Cookie 字符串转换为 JSON 对象并合并。

## 代码风格

- 除了 json 用 2 空格缩进外全都用 tab 缩进
- 单引号

## 部署

- **Docker**: 使用项目根目录的 `Dockerfile`（Node 构建 + 从源码编译 tjs，运行镜像只含 tjs 与 dist）
- **Vercel**: 不再支持 Node serverless 部署（`vercel.json` 已移除）
- **打包**: `pnpm run build`（tsdown 自包含 ESM）
