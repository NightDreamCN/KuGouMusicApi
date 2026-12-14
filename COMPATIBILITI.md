# 接口兼容性文档（txiki.js + Hono + TypeScript）

> 本文件对应本次重构：源码由 CommonJS/JavaScript 迁移为 TypeScript + ESM，HTTP 层由 Express 迁移为 Hono，运行时目标为 txiki.js（tjs）。
> 重构前基线：KuGouMusicApi 1.6.3 795b67b（Node.js + Express + axios）。

## 0. 结论速览

- 模块接口：构建期静态注册 **253 个公开 API 路由**（src/module/*.ts，文件名下划线转路径斜线，例如 user_detail → /user/detail）。
  另有 3 个以下划线开头的内部辅助模块（_comment、_ai_free_listen_common、_listen_together_common），不注册路由。
- 运行入口：dist/index.js（default export 为 Hono 实例，供 tjs serve 使用）、dist/cli.js（自包含启动器，供 tjs run 使用）、dist/main.js（库模式，default export 为扁平 API 对象）。三个文件均为 tsdown 产出的自包含 ESM，**运行时不读取 node_modules**。
- 接口可用性：**没有接口被标记为「完全不可用」**；所有 253 个路由都完成了运行时适配。差异集中在协议/运行时层（多 Set-Cookie 合并、query 嵌套解析、静态资源、缓存策略、CLI/端口/主机参数等），详见第 2 节；逐接口备注见第 3 节。
- 说明：未对所有 253 个接口逐个做真实账号/上游联调；已完成的是「注册表完整性 + 代表性接口实测 + 加密算法对拍」。仍建议按业务逐一回归上游接口。

## 1. 构建与运行

构建仍需要 Node.js + pnpm（tsdown 是构建工具）；**运行时不需要 Node.js**。

    pnpm install
    pnpm build        # 生成 src/registry.ts、src/generated/assets.ts 并打包到 dist/

    # 方式 A：推荐的 tjs serve（Hono 实例作为 default export）
    tjs serve dist/index.js -p 3000

    # 方式 B：自包含 CLI（支持 PORT/HOST 与 --port/--host/--platform/--proxy 等）
    PORT=3000 HOST=127.0.0.1 tjs run dist/cli.js

    # 方式 C：库模式（ESM）
    # import api from './dist/main.js';       // 默认导出扁平 API 对象
    # import { api } from './dist/index.js';   // 命名导出 api；default 是 Hono app

- tjs 不支持直接执行 TypeScript、也不从 node_modules 解析模块，因此必须先 pnpm build。
  dist/index.js / dist/cli.js / dist/main.js 都是单文件 bundle（tsdown codeSplitting: false），避免相对 import 依赖。
- 构建产物会内嵌 public/ 与 docs/ 全部文件，可直接把 dist/*.js 拷到只有 tjs 的机器上运行。
- 已验证环境：txiki.js **v26.11.0**（Windows x86_64）。Hono 5.0.2，tsdown 0.22.3，TypeScript 6.0.3。

### 环境变量与 .env

- 支持与原项目相同的环境变量：platform（lite）、PORT、HOST、KUGOU_API_PROXY、KUGOU_API_GUID、KUGOU_API_DEV、KUGOU_API_MAC、KUGOU_API_WEBGL、CORS_ALLOW_ORIGIN、KUGOU_API_UPLOAD_FILE_ROOT、CMT_VER 等。
- 在 txiki.js 下，src/util/env.ts 会在模块求值前（顶层 await）尝试用 tjs.readFile('.env') 读取**当前工作目录**的 .env；已存在的环境变量不会被覆盖。
- 支持 --key=value 与 --key value 形式的 CLI 覆盖（--port、--host、--platform、--proxy、--guid、--dev、--mac、--webgl），主要供 tjs run dist/cli.js 使用。
- 受限：.env 解析器是简化实现（支持注释、export 前缀、单双引号、换行转义；不支持变量展开、多行值等 dotenv 全部语法）；库模式在 Node 下不会自动读取 .env（需自行设置 process.env）。

### 代理

- KUGOU_API_PROXY 会被映射为 txiki.js fetch 识别的 http_proxy / https_proxy 环境变量，因此 tjs serve、tjs run dist/cli.js 均可通过代理访问上游（已实测：把代理指向不可用地址时请求失败，未设置时成功）。
- 差异：txiki.js 的代理是**进程级、所有 fetch 请求生效**；旧实现是按请求传 axios 的 proxy 配置，因此旧实现中未传代理的第三方登录请求现在也会走代理。Node 库模式的 fetch 不读取这些代理环境变量。

## 2. 全局限制与行为差异（txiki.js / Hono 导致）

### 2.1 多 Set-Cookie 合并（运行时级限制，影响所有响应）

txiki.js v26.11.0 的 HTTP 服务器会把响应中多个同名 Set-Cookie 头合并成**一个逗号分隔的 header**。最小复现已确认：

    set-cookie: a=1; Path=/, b=2; Path=/

影响：

1. 服务端每次响应都会注入 6 个平台 Cookie（KUGOU_API_PLATFORM/MID/GUID/DEV/MAC/WEBGL），在浏览器里可能只会按单个 Set-Cookie 解析的第一个生效；由于服务端会稳定生成 MID/GUID/DEV，主要受影响的是 KUGOU_API_WEBGL 可能每次请求重新生成。
2. 登录类接口会同时返回 token、userid、vip_type、vip_token 等多个 Cookie（见第 3 节标注），浏览器 Cookie jar 可能只保存第一个。
3. 用能拆分合并 Set-Cookie 的 HTTP 客户端（或先从响应头/响应体解析 Cookie）可正常工作。

**缓解建议**：客户端通过 cookie query/body 参数或 Authorization 头传递平台标识与登录态；登录后从响应体字段读取 token/userid，后续请求显式携带。这是 txiki.js 服务器层的限制，应用侧无法把合并后的头恢复为多个独立头。

### 2.2 Query 解析（行为差异）

- 只支持**扁平键值**（URLSearchParams）。重复 key 会变成数组，与原 Express/qs 在重复 key 上的结果一致。
- 不支持 Express 默认（extended / qs）的嵌套语法（?a[b]=1、?a.b=1 不会再被解析成对象，而会作为字面 key）。复杂对象请走 JSON body。
- __proto__ / constructor / prototype 等危险键会被忽略；JSON body 中的 __proto__ 会被递归丢弃（与原 reviver 行为一致）。

### 2.3 请求体解析（行为差异）

- 支持原实现的三类：application/json（含 +json）、application/x-www-form-urlencoded、application/octet-stream（作为 Buffer 传给模块的 data）。
- 大小限制沿用原值：JSON 16MB、urlencoded 5MB、二进制 100MB（超限返回 413）。
- 错误格式差异：非法 JSON 返回 400 {"status":0,"msg":"Invalid JSON body"}；原 Express/body-parser 返回 HTML 错误页。超限同样返回 JSON 413。
- 入站 multipart/form-data 仍不做解析（与原实现一致）；头像/歌单封面等接口使用 JSON base64/dataURL 或二进制 application/octet-stream 入参，或直接传本地文件路径。

### 2.4 路由匹配（行为差异）

- 使用 Hono app.all(route) + strict: false：精确匹配路由，并兼容尾部斜杠。
- 原 Express app.use(route) 是前缀匹配，父模块可能「兜底」任意子路径（例如 /search/xxx 会进入 search 模块），而且依赖模块的倒序注册顺序。新实现**不再让父模块处理任意子路径**；未注册子路径进入 404。这样可以避免 /user/cloud 与 /user/cloud/upload 这类前缀路由的相互遮蔽。
- 未匹配到的路由统一返回 JSON：404 {"code":404,"data":null,"msg":"Not Found"}；原 Express 未匹配路由返回默认 HTML 404。模块内部抛错且无 body 时仍保持原 JSON 404。

### 2.5 响应缓存（行为差异，非缺失）

- 继续使用 2 分钟内存缓存，缓存键为 hostname + originalUrl，只缓存 **GET 且最终状态 200** 的响应；并保留响应头 Cache-Control: max-age=120（非 200 或非 GET 的 API 响应设为 no-cache, no-store, must-revalidate）。
- 原 apicache 默认不区分 method，POST 等写操作也可能被缓存 2 分钟（键里也没有 method）。新实现为避免缓存写操作，**只缓存 GET**。如果需要强制绕过：请求头 x-apicache-bypass 或 x-apicache-force-fetch（保留原行为）。
- 缓存是单进程内存，重启清空；不包含原 apicache 的 Redis 分支（原服务器实际也未启用 Redis）。缓存中会保存响应头（含 Set-Cookie），与原 apicache 行为类似。

### 2.6 静态资源（行为差异）

- public/ 与 docs/ 在构建期通过 scripts/generate-assets.mjs 以 UTF-8/base64 内嵌进 src/generated/assets.ts，运行时不访问文件系统。
- / 映射到 public/index.html；/docs 301 重定向到 /docs/；/docs/ 映射到 docs/index.html；docs/ 下实际文件保持可访问；MIME 按扩展名设置。
- 不支持 Range（不会返回 206，始终返回完整 200）、ETag、Last-Modified 协商缓存；Cache-Control 为 public, max-age=0。若依赖 Range 播放大文件，请改用外部静态服务。
- 修改 public/ 或 docs/ 后必须重新 pnpm build。

### 2.7 CLI / 端口 / 主机

- tjs serve dist/index.js -p 3000：沿用 tjs 子命令参数；txiki.js 的 serve 只提供 -p/--port 与 TLS 选项，**不读取原项目的 PORT/HOST 环境变量，也不支持指定绑定地址**；默认端口是 tjs 的 8000（不是原 3000）。仓库脚本 pnpm serve 固定了 -p 3000。
- tjs run dist/cli.js：由应用调用 tjs.serve({ port, listenIp })，支持 PORT/HOST 环境变量和 --port/--host 参数，默认 0.0.0.0:3000（与原实现默认监听行为一致）。HOST=127.0.0.1 已实测。
- tjs serve 下无法通过命令行向应用传项目自己的参数（如 --platform=lite）；请用环境变量或 .env。tjs run dist/cli.js 支持 --platform=lite（已实测）。
- 原 node app.js --proxy=... 形式不再使用；等价方式是 KUGOU_API_PROXY 环境变量或 tjs run dist/cli.js --proxy=...。

### 2.8 运行时替换清单（不再依赖 Node.js）

| 原依赖 / API | 新实现 | 状态 |
| --- | --- | --- |
| Express | Hono 5（fetch 标准接口） | 已替换，Hono 实例 default export 给 tjs serve |
| axios | 纯 JS fetch shim（src/util/http.ts） | 已替换，覆盖项目使用的 config/语法/响应形态 |
| node:crypto | src/util/node-crypto.ts（crypto-js + node-forge + WebCrypto random） | 已替换；MD5/SHA1/AES-256-CBC/RSA_NO_PADDING 与 Node 输出逐字节对拍一致；RSA_PKCS1/RSA-OAEP 由 node-forge 实现 |
| node:zlib | src/util/zlib.ts（pako） | 已替换；deflateSync/gzipSync/inflateSync/gunzipSync |
| node:net | src/util/net.ts（纯 JS IP 校验） | 已替换 |
| node:fs / node:path | src/util/fs.ts（tjs.readFile/tjs.stat） + 静态资源内嵌 | 已替换；本地文件上传路径仅 tjs 运行时可用 |
| Buffer | npm buffer 包，随 bundle 内嵌 | 已替换（模块内显式 import） |
| process.env / process.argv | src/util/env.ts（tjs.env/tjs.args，Node 下回退 process） | 已替换 |
| dotenv | env.ts 的简化 .env 解析（tjs.readFile） | 已替换（语法子集，见 2 节） |
| form-data | 手写 multipart 编码（头像上传） | 已替换 |
| qrcode | qrcode-generator + 自写 PNG 编码 | 已替换；输出为等价 PNG dataURL（非原包字节级一致） |
| safe-decode-uri-component | safeDecode 纯 JS 实现 | 已替换 |
| url / pako / crypto-js / node-forge / big-integer / hono | 保留并打包 | 纯 JS，已内联 |

### 2.9 库模式与 Node.js

- dist/main.js 默认导出扁平 API 对象（命名导出 api），与旧 main.js 用法对齐；dist/index.js 默认导出 Hono 实例，同时命名导出 api/createApp/startService/createRequest/createCloudRequest/moduleDefinitions/getModulesDefinitions。
- startService() 依赖 tjs.serve，只能在 txiki.js 中运行；在 Node.js 中没有内置 HTTP 启动器（但可以自行用 Node 的 HTTP 适配器调用 Hono app.fetch，或继续用 tjs）。
- 在 Node.js（实测 v26.15，需要内置 fetch）中 import 并调用 API 函数已实测（搜索接口 200）；但 Node 下不会自动加载 .env，代理映射也不生效（代理仅对 tjs fetch 生效）。
- 部署：旧 app.js/Node 入口已删除；Vercel Node serverless 不再适用（vercel.json 已移除）。Docker 已改为多阶段构建（Node 构建产物 + 从源码编译 tjs，运行阶段只含 tjs 与 dist）。
- txiki.js v26.11.0 的 tjs run 在传入**相对路径入口**时解析入口内相对 import 有异常；本项目三个入口都是自包含 bundle，已规避该问题（tjs run dist/cli.js 已实测）。

## 3. 接口清单（共 253 个）

状态说明：

- **完全可用**：逻辑与旧实现等价，无额外的运行时适配说明。
- **可用（运行时适配）**：内部已替换 Node/第三方依赖，接口可用；备注列出适配点。
- **可用（注意 Cookie 合并）**：接口本身可用，但该接口会写出登录 Cookie，受 2.1 节 txiki.js 多 Set-Cookie 合并影响。

| 路由 | 模块 | 状态 | 说明 |
| --- | --- | --- | --- |
| /ai/free/config | ai_free_config | 完全可用 | — |
| /ai/free/copywriting | ai_free_copywriting | 完全可用 | — |
| /ai/free/radio/song | ai_free_radio_song | 完全可用 | — |
| /ai/free/recommend | ai_free_recommend | 完全可用 | — |
| /ai/free/scene | ai_free_scene | 完全可用 | — |
| /ai/free/scene/song | ai_free_scene_song | 完全可用 | — |
| /ai/recommend | ai_recommend | 完全可用 | — |
| /ai/recommend/song | ai_recommend_song | 完全可用 | — |
| /album | album | 完全可用 | — |
| /album/detail | album_detail | 完全可用 | — |
| /album/dycover | album_dycover | 完全可用 | — |
| /album/shop | album_shop | 完全可用 | — |
| /album/songs | album_songs | 完全可用 | — |
| /artist/albums | artist_albums | 完全可用 | — |
| /artist/audios | artist_audios | 完全可用 | — |
| /artist/audios/new | artist_audios_new | 完全可用 | — |
| /artist/detail | artist_detail | 完全可用 | — |
| /artist/follow | artist_follow | 完全可用 | — |
| /artist/follow/newsongs | artist_follow_newsongs | 完全可用 | — |
| /artist/honour | artist_honour | 完全可用 | — |
| /artist/lists | artist_lists | 完全可用 | — |
| /artist/unfollow | artist_unfollow | 完全可用 | — |
| /artist/videos | artist_videos | 完全可用 | — |
| /audio | audio | 完全可用 | — |
| /audio/accompany/matching | audio_accompany_matching | 完全可用 | — |
| /audio/ktv/total | audio_ktv_total | 完全可用 | — |
| /audio/match | audio_match | 完全可用 | — |
| /audio/related | audio_related | 完全可用 | — |
| /blacklist | blacklist | 完全可用 | — |
| /blacklist/list | blacklist_list | 完全可用 | — |
| /brush | brush | 完全可用 | — |
| /captcha/sent | captcha_sent | 完全可用 | — |
| /comment/album | comment_album | 完全可用 | — |
| /comment/album/send | comment_album_send | 完全可用 | — |
| /comment/count | comment_count | 完全可用 | — |
| /comment/floor | comment_floor | 完全可用 | — |
| /comment/floor/send | comment_floor_send | 完全可用 | — |
| /comment/music | comment_music | 完全可用 | — |
| /comment/music/classify | comment_music_classify | 完全可用 | — |
| /comment/music/del | comment_music_del | 完全可用 | — |
| /comment/music/hotword | comment_music_hotword | 完全可用 | — |
| /comment/music/send | comment_music_send | 完全可用 | — |
| /comment/playlist | comment_playlist | 完全可用 | — |
| /comment/playlist/send | comment_playlist_send | 完全可用 | — |
| /discovery/card/channel | discovery_card_channel | 完全可用 | — |
| /discovery/card/lab | discovery_card_lab | 完全可用 | — |
| /discovery/card/longaudio | discovery_card_longaudio | 完全可用 | — |
| /discovery/card/recommend | discovery_card_recommend | 完全可用 | — |
| /discovery/card/single | discovery_card_single | 完全可用 | — |
| /discovery/card/tag | discovery_card_tag | 完全可用 | — |
| /effects/artist | effects_artist | 完全可用 | — |
| /effects/brand | effects_brand | 完全可用 | — |
| /effects/brand/detail | effects_brand_detail | 完全可用 | — |
| /effects/car/brand | effects_car_brand | 完全可用 | — |
| /effects/car/brand/lists | effects_car_brand_lists | 完全可用 | — |
| /effects/match | effects_match | 完全可用 | — |
| /everyday/friend | everyday_friend | 完全可用 | — |
| /everyday/history | everyday_history | 完全可用 | — |
| /everyday/recommend | everyday_recommend | 完全可用 | — |
| /everyday/style/recommend | everyday_style_recommend | 完全可用 | — |
| /favorite/count | favorite_count | 完全可用 | — |
| /fm/class | fm_class | 完全可用 | — |
| /fm/image | fm_image | 完全可用 | — |
| /fm/recommend | fm_recommend | 完全可用 | — |
| /fm/songs | fm_songs | 完全可用 | — |
| /get/mode/info | get_mode_info | 完全可用 | — |
| /get/model | get_model | 完全可用 | — |
| /get/verify/info | get_verify_info | 完全可用 | — |
| /home/discover | home_discover | 完全可用 | — |
| /images | images | 完全可用 | — |
| /images/audio | images_audio | 完全可用 | — |
| /import/playlist | import_playlist | 完全可用 | — |
| /ip | ip | 完全可用 | — |
| /ip/dateil | ip_dateil | 完全可用 | — |
| /ip/playlist | ip_playlist | 完全可用 | — |
| /ip/zone | ip_zone | 完全可用 | — |
| /ip/zone/home | ip_zone_home | 完全可用 | — |
| /kmr/audio/mv | kmr_audio_mv | 完全可用 | — |
| /krm/audio | krm_audio | 完全可用 | — |
| /lastest/songs/listen | lastest_songs_listen | 完全可用 | — |
| /listen/together/chat | listen_together_chat | 完全可用 | — |
| /listen/together/discovery | listen_together_discovery | 完全可用 | — |
| /listen/together/music | listen_together_music | 完全可用 | — |
| /listen/together/room | listen_together_room | 完全可用 | — |
| /listen/together/study | listen_together_study | 完全可用 | — |
| /login | login | 可用（注意 Cookie 合并） | 登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /login/cellphone | login_cellphone | 可用（注意 Cookie 合并） | 登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /login/device | login_device | 完全可用 | — |
| /login/device/kick | login_device_kick | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /login/openplat | login_openplat | 可用（注意 Cookie 合并） | axios → fetch shim；登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /login/qq | login_qq | 可用（注意 Cookie 合并） | 登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /login/qq/qr/check | login_qq_qr_check | 可用（注意 Cookie 合并） | axios → fetch shim；登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /login/qq/qr/create | login_qq_qr_create | 可用（运行时适配） | axios → fetch shim |
| /login/qr/authorize | login_qr_authorize | 完全可用 | — |
| /login/qr/check | login_qr_check | 可用（注意 Cookie 合并） | 登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /login/qr/create | login_qr_create | 可用（运行时适配） | qrcode → qrcode-generator + 自写 PNG 编码 |
| /login/qr/key | login_qr_key | 完全可用 | — |
| /login/token | login_token | 可用（注意 Cookie 合并） | 登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /login/wx/check | login_wx_check | 可用（运行时适配） | axios → fetch shim |
| /login/wx/create | login_wx_create | 可用（运行时适配） | axios → fetch shim |
| /longaudio/album/audios | longaudio_album_audios | 完全可用 | — |
| /longaudio/album/detail | longaudio_album_detail | 完全可用 | — |
| /longaudio/album/list | longaudio_album_list | 完全可用 | — |
| /longaudio/daily/recommend | longaudio_daily_recommend | 完全可用 | — |
| /longaudio/rank/recommend | longaudio_rank_recommend | 完全可用 | — |
| /longaudio/search | longaudio_search | 完全可用 | — |
| /longaudio/tag/list | longaudio_tag_list | 完全可用 | — |
| /longaudio/vip/recommend | longaudio_vip_recommend | 完全可用 | — |
| /longaudio/week/recommend | longaudio_week_recommend | 完全可用 | — |
| /lyric | lyric | 完全可用 | — |
| /mv/collect | mv_collect | 完全可用 | — |
| /mv/collect/del | mv_collect_del | 完全可用 | — |
| /newsong/recommend | newsong_recommend | 完全可用 | — |
| /pc/diantai | pc_diantai | 完全可用 | — |
| /personal/fm | personal_fm | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /playhistory/upload | playhistory_upload | 完全可用 | — |
| /playlist/add | playlist_add | 完全可用 | — |
| /playlist/del | playlist_del | 完全可用 | — |
| /playlist/detail | playlist_detail | 完全可用 | — |
| /playlist/effect | playlist_effect | 完全可用 | — |
| /playlist/pic | playlist_pic | 完全可用 | — |
| /playlist/pic/upload | playlist_pic_upload | 可用（运行时适配） | axios → fetch shim；本地 file 依赖 tjs 文件系统；二进制 data 完全可用 |
| /playlist/share/official | playlist_share_official | 完全可用 | — |
| /playlist/similar | playlist_similar | 完全可用 | — |
| /playlist/sort | playlist_sort | 完全可用 | — |
| /playlist/tags | playlist_tags | 完全可用 | — |
| /playlist/track/all | playlist_track_all | 完全可用 | — |
| /playlist/track/all/new | playlist_track_all_new | 完全可用 | — |
| /playlist/tracks/add | playlist_tracks_add | 完全可用 | — |
| /playlist/tracks/del | playlist_tracks_del | 完全可用 | — |
| /playlist/tracks/sort | playlist_tracks_sort | 完全可用 | — |
| /playlist/update | playlist_update | 完全可用 | — |
| /privilege/lite | privilege_lite | 完全可用 | — |
| /rank/audio | rank_audio | 完全可用 | — |
| /rank/info | rank_info | 完全可用 | — |
| /rank/list | rank_list | 完全可用 | — |
| /rank/top | rank_top | 完全可用 | — |
| /rank/vol | rank_vol | 完全可用 | — |
| /recommend/songs | recommend_songs | 完全可用 | — |
| /register/dev | register_dev | 可用（注意 Cookie 合并） | 登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /scene/audio/list | scene_audio_list | 完全可用 | — |
| /scene/collection/list | scene_collection_list | 完全可用 | — |
| /scene/lists | scene_lists | 完全可用 | — |
| /scene/lists/v2 | scene_lists_v2 | 完全可用 | — |
| /scene/module | scene_module | 完全可用 | — |
| /scene/module/info | scene_module_info | 完全可用 | — |
| /scene/music | scene_music | 完全可用 | — |
| /scene/video/list | scene_video_list | 完全可用 | — |
| /search | search | 完全可用 | — |
| /search/complex | search_complex | 完全可用 | — |
| /search/default | search_default | 完全可用 | — |
| /search/hot | search_hot | 完全可用 | — |
| /search/lyric | search_lyric | 完全可用 | — |
| /search/mixed | search_mixed | 完全可用 | — |
| /search/suggest | search_suggest | 完全可用 | — |
| /server/now | server_now | 完全可用 | — |
| /sheet/collection | sheet_collection | 完全可用 | — |
| /sheet/detail | sheet_detail | 完全可用 | — |
| /sheet/explore | sheet_explore | 完全可用 | — |
| /sheet/rank | sheet_rank | 完全可用 | — |
| /sheet/song | sheet_song | 完全可用 | — |
| /sheet/tags | sheet_tags | 完全可用 | — |
| /sidedt | sidedt | 可用（运行时适配） | 行为指纹 → node-forge / CryptoJS |
| /singer/list | singer_list | 完全可用 | — |
| /song/auth | song_auth | 完全可用 | — |
| /song/barrage | song_barrage | 完全可用 | — |
| /song/barrage/send | song_barrage_send | 完全可用 | — |
| /song/climax | song_climax | 完全可用 | — |
| /song/ranking | song_ranking | 完全可用 | — |
| /song/ranking/filter | song_ranking_filter | 完全可用 | — |
| /song/url | song_url | 完全可用 | — |
| /song/url/auth | song_url_auth | 完全可用 | — |
| /song/url/auth/merge | song_url_auth_merge | 完全可用 | — |
| /song/url/new | song_url_new | 完全可用 | — |
| /team/history | team_history | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /team/join | team_join | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /team/my | team_my | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /team/my/info | team_my_info | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /team/my/status | team_my_status | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /team/period/info | team_period_info | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /theme/music | theme_music | 完全可用 | — |
| /theme/music/detail | theme_music_detail | 完全可用 | — |
| /theme/playlist | theme_playlist | 完全可用 | — |
| /theme/playlist/track | theme_playlist_track | 完全可用 | — |
| /top/album | top_album | 完全可用 | — |
| /top/card | top_card | 完全可用 | — |
| /top/card/youth | top_card_youth | 完全可用 | — |
| /top/ip | top_ip | 完全可用 | — |
| /top/playlist | top_playlist | 完全可用 | — |
| /top/song | top_song | 完全可用 | — |
| /user/batch/union/vipinfo | user_batch_union_vipinfo | 完全可用 | — |
| /user/batch/union/vipinfo/v1 | user_batch_union_vipinfo_v1 | 完全可用 | — |
| /user/cloud | user_cloud | 完全可用 | — |
| /user/cloud/del | user_cloud_del | 完全可用 | — |
| /user/cloud/match | user_cloud_match | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /user/cloud/upload | user_cloud_upload | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim；axios → fetch shim |
| /user/cloud/url | user_cloud_url | 完全可用 | — |
| /user/detail | user_detail | 完全可用 | — |
| /user/fans | user_fans | 完全可用 | — |
| /user/follow | user_follow | 完全可用 | — |
| /user/follow/add | user_follow_add | 完全可用 | — |
| /user/follow/chat | user_follow_chat | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim；axios → fetch shim |
| /user/follow/del | user_follow_del | 完全可用 | — |
| /user/follow/message | user_follow_message | 完全可用 | — |
| /user/friends | user_friends | 完全可用 | — |
| /user/grade/info | user_grade_info | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /user/history | user_history | 完全可用 | — |
| /user/info | user_info | 完全可用 | — |
| /user/listen | user_listen | 完全可用 | — |
| /user/listen/report | user_listen_report | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim；zlib/net → pako / 纯 JS isIP |
| /user/playlist | user_playlist | 完全可用 | — |
| /user/preference | user_preference | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /user/preference/update | user_preference_update | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /user/purchased/albums | user_purchased_albums | 完全可用 | — |
| /user/purchased/songs | user_purchased_songs | 完全可用 | — |
| /user/update | user_update | 完全可用 | — |
| /user/update/avatar | user_update_avatar | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim；axios → fetch shim |
| /user/verify | user_verify | 可用（注意 Cookie 合并） | 登录响应 Cookie 受 tjs Set-Cookie 合并影响 |
| /user/video/collect | user_video_collect | 完全可用 | — |
| /user/video/love | user_video_love | 完全可用 | — |
| /user/vip/detail | user_vip_detail | 完全可用 | — |
| /user/visitors | user_visitors | 可用（运行时适配） | node:crypto → 纯 JS 加密 shim |
| /verify/user/info | verify_user_info | 完全可用 | — |
| /video/barrage | video_barrage | 完全可用 | — |
| /video/barrage/send | video_barrage_send | 完全可用 | — |
| /video/detail | video_detail | 完全可用 | — |
| /video/privilege | video_privilege | 完全可用 | — |
| /video/url | video_url | 完全可用 | — |
| /youth/channel/all | youth_channel_all | 完全可用 | — |
| /youth/channel/amway | youth_channel_amway | 完全可用 | — |
| /youth/channel/detail | youth_channel_detail | 完全可用 | — |
| /youth/channel/similar | youth_channel_similar | 完全可用 | — |
| /youth/channel/song | youth_channel_song | 完全可用 | — |
| /youth/channel/song/detail | youth_channel_song_detail | 完全可用 | — |
| /youth/channel/song/list | youth_channel_song_list | 完全可用 | — |
| /youth/channel/sub | youth_channel_sub | 完全可用 | — |
| /youth/day/vip | youth_day_vip | 完全可用 | — |
| /youth/day/vip/upgrade | youth_day_vip_upgrade | 完全可用 | — |
| /youth/dynamic | youth_dynamic | 完全可用 | — |
| /youth/dynamic/recent | youth_dynamic_recent | 完全可用 | — |
| /youth/listen/level/rank | youth_listen_level_rank | 完全可用 | — |
| /youth/listen/rank | youth_listen_rank | 完全可用 | — |
| /youth/listen/rank/total | youth_listen_rank_total | 完全可用 | — |
| /youth/listen/song | youth_listen_song | 完全可用 | — |
| /youth/month/vip/record | youth_month_vip_record | 完全可用 | — |
| /youth/playhistory/get | youth_playhistory_get | 完全可用 | — |
| /youth/playhistory/upload | youth_playhistory_upload | 完全可用 | — |
| /youth/union/vip | youth_union_vip | 完全可用 | — |
| /youth/user/song | youth_user_song | 完全可用 | — |
| /youth/vip | youth_vip | 完全可用 | — |
| /yueku | yueku | 完全可用 | — |
| /yueku/banner | yueku_banner | 完全可用 | — |
| /yueku/fm | yueku_fm | 完全可用 | — |

## 4. 本次实测记录（txiki.js v26.11.0）

- pnpm build：通过；tsdown 生成 dist/index.js / dist/main.js / dist/cli.js（各约 2.32MB，自包含）。
- tsc --noEmit：通过（86 个历史动态参数较多的模块加了 // @ts-nocheck，其余核心服务/工具为类型检查；详见源码）。
- tjs serve dist/index.js -p 18081：/ 静态首页 200、/docs/README.md 200、OPTIONS /search 204 + CORS 头、/search?keywords=test&pagesize=1 200 返回真实酷狗数据、未知路由 JSON 404。
- 缓存：同一 GET 请求连续两次，日志中仅第一次 [OK]，响应体一致。
- POST JSON / x-www-form-urlencoded 调用 /search 均 200。
- /login/qr/create?key=abc&qrimg=1 返回 PNG dataURL（data:image/png;base64,...）。
- tjs run dist/cli.js --platform=lite --port=18092：启动成功，响应 Cookie 中 KUGOU_API_PLATFORM=lite。
- .env（platform=lite、KUGOU_API_DEV=ABCDEFGHIJ）：tjs serve 启动后 Cookie 生效。
- KUGOU_API_PROXY=http://127.0.0.1:1：/search 变为 502/网络错误（证明代理映射生效）；未设置时正常 200。
- /playlist/pic/upload：不存在的 file 返回 400；有效路径读取成功并向上游上传（上游返回 Bad image format，说明本地 fs 与上传路径已走通）；二进制 data 请求同样走通。
- 加密 shim 对拍：AES-256-CBC、MD5、SHA1、RSA_NO_PADDING 与 Node.js crypto 输出一致；/login/device/kick 能构造 RSA 请求并到达上游（上游返回参数错误）。
- 库模式：import api from './dist/main.js'; api.search(...) 在 tjs 与 Node（v26.15）均返回 200。

> 备注：以上「接口可用」是就代码迁移与运行时适配而言；酷狗上游接口本身可能因账号、地区、版权、风控或官方变更而失败，这不是本次 txiki.js 迁移引入的限制。
