// 上传图片（用于修改「我的歌单」自定义封面）
// 直连图片上传服务（imgphp.kugou.com/imageupload/stream.php）
// type: 图片类型，自定义歌单封面用 custom
// extendName: 扩展名，默认 .jpg
// file: 上传的文件路径（本地文件，txiki.js 下通过 tjs.readFile 读取），也可通过二进制请求体 data 直接传入图片
// md5: 上传校验值，默认 MD5(日期yyyyMMdd + 盐值)，可省略
import axios from '../util/http';
import { cryptoMd5 } from '../util/crypto';
import { resolveProxy } from '../util/runtime';
import { env } from '../util/env';
import { Buffer } from 'buffer';
import { hasFileSystem, resolvePath, statFile, readFileBytes, normalizeForCompare } from '../util/fs';

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp)$/i;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const UPLOAD_FILE_ROOT = env.KUGOU_API_UPLOAD_FILE_ROOT
  ? normalizeForCompare(resolvePath(env.KUGOU_API_UPLOAD_FILE_ROOT))
  : null;

const isImage = (buffer: Buffer): boolean => {
  if (!buffer || buffer.length < 12) return false;
  const head = buffer.subarray(0, 12).toString('hex').toLowerCase();
  return (
    head.startsWith('89504e47') ||
    head.startsWith('ffd8ff') ||
    head.startsWith('47494638') ||
    head.startsWith('424d') ||
    (head.startsWith('52494646') && buffer.subarray(8, 12).toString('latin1') === 'WEBP')
  );
};

export default async (params: any, useAxios: any) => {
  let image: Buffer | null = Buffer.isBuffer(params?.data) ? params.data : null;
  if (!image) {
    const file = params?.file;
    const filePath = typeof file === 'string' && file !== '' ? resolvePath(file) : '';
    const stat = filePath && hasFileSystem ? await statFile(filePath) : null;
    const normalizedFile = filePath ? normalizeForCompare(filePath) : '';
    const rootPrefix = UPLOAD_FILE_ROOT ? (UPLOAD_FILE_ROOT.endsWith('/') ? UPLOAD_FILE_ROOT : UPLOAD_FILE_ROOT + '/') : null;
    const allowed =
      stat &&
      stat.isFile &&
      stat.size > 0 &&
      stat.size <= MAX_IMAGE_BYTES &&
      IMAGE_EXT.test(filePath) &&
      (!rootPrefix || normalizedFile.startsWith(rootPrefix));
    if (!allowed) {
      return Promise.reject({ status: 400, body: { status: 0, msg: '文件不存在或不是有效图片' } });
    }
    try {
      image = await readFileBytes(filePath);
    } catch {
      return Promise.reject({ status: 400, body: { status: 0, msg: '文件不存在或不是有效图片' } });
    }
    if (!isImage(image)) {
      return Promise.reject({ status: 400, body: { status: 0, msg: '文件不存在或不是有效图片' } });
    }
  }

  const date = new Date();
  const dateStr = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;

  const queryParams = {
    type: params?.type || 'custom',
    extendName: params?.extendName || '.jpg',
    md5: params?.md5 || cryptoMd5(`${dateStr}hewry678WEK23D`),
    jsonResponse: 1,
  };

  const requestOptions: any = {
    method: 'post',
    baseURL: 'http://imgphp.kugou.com/imageupload',
    url: '/stream.php',
    params: queryParams,
    data: image,
    headers: { 'Content-Type': 'application/octet-stream' },
    timeout: 30000,
  };

  const proxyConfig = resolveProxy();
  if (proxyConfig) requestOptions.proxy = proxyConfig;

  try {
    const response = await axios(requestOptions);
    const body = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
    if (body?.IsSuccess) {
      return { status: 200, body: { status: 1, FileName: body.FileName } };
    }
    return { status: 502, body: { status: 0, msg: body?.Message || '上传失败' } };
  } catch (err: any) {
    throw { status: 502, body: { status: 0, msg: err?.message || '上传失败' } };
  }
};
