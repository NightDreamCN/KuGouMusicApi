// 修改头像
// 头像不是直传，分两步：
//   1. multipart 上传图片到图床 imgphp.kugou.com，拿到 FileName
//   2. 把 FileName 作为 photo 字段调 /v1/update_userinfo 落库
//
// 图床的 md5 字段是防盗链校验，算法为 md5(yyyyMMdd + 固定盐)，日期取当天。
// 最终头像 URL 为 http://c1.kgimg.com/v2/kugouicon/<FileName>。
import axios from '../util/http';
import crypto from '../util/node-crypto';
import { resolveProxy } from '../util/runtime';
import userUpdate from './user_update';
import { Buffer } from 'buffer';

const UPLOAD_URL = 'http://imgphp.kugou.com/imageupload/post.php';
const UPLOAD_SALT = 'hewry678WEK23D';
const ICON_BASE_URL = 'http://c1.kgimg.com/v2/kugouicon/';

const uploadToken = (date = new Date()) => {
  const ymd = `${date.getFullYear()}${`${date.getMonth() + 1}`.padStart(2, '0')}${`${date.getDate()}`.padStart(2, '0')}`;
  return crypto.createHash('md5').update(`${ymd}${UPLOAD_SALT}`).digest('hex');
};

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const isImage = (buf: Buffer) =>
  (buf[0] === 0xff && buf[1] === 0xd8) ||
  (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
  (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) ||
  (buf[0] === 0x42 && buf[1] === 0x4d) ||
  (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');

const normalizeImage = (input: any): Buffer | null => {
  if (Buffer.isBuffer(input)) return isImage(input) ? input : null;
  if (typeof input !== 'string' || input === '') return null;
  const base64 = (input.startsWith('data:') ? input.slice(input.indexOf(',') + 1) : input).replace(/\s/g, '');
  if (base64 === '' || base64.length % 4 !== 0 || !BASE64_RE.test(base64)) return null;
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length < 4 || !isImage(buffer)) return null;
  return buffer;
};

const buildMultipart = (image: Buffer, filename: string, md5: string) => {
  const boundary = '----KuGouMusicApi' + Date.now().toString(16) + Math.floor(Math.random() * 0xffffffff).toString(16);
  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  const chunks: Buffer[] = [];
  const field = (name: string, value: string) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  chunks.push(field('type', 'kugouicon'));
  chunks.push(field('md5', md5));
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
  chunks.push(image);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
};

export default async (params: any, useAxios: any) => {
  const image = normalizeImage(params?.imgFile ?? params?.img ?? params?.file);
  if (!image) {
    return Promise.reject({
      status: 400,
      body: { status: 0, msg: '图片数据无效（imgFile 需为 Buffer / base64 / dataURL，且为 JPEG/PNG/GIF/BMP/WEBP 格式）' },
      cookie: [],
    });
  }

  const { body, contentType } = buildMultipart(image, params?.filename || 'avatar.jpg', uploadToken());
  let fileName = '';
  try {
    const proxyConfig = resolveProxy();
    const response = await axios({
      url: UPLOAD_URL,
      method: 'post',
      data: body,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(body.length),
      },
      ...(proxyConfig ? { proxy: proxyConfig } : {}),
    });
    const bodyData = response.data || {};
    fileName = Array.isArray(bodyData.FileName) ? bodyData.FileName[0] : '';
    if (!bodyData.IsSuccess || !fileName) {
      const msg = (Array.isArray(bodyData.Message) && bodyData.Message[0]) || '图床上传失败';
      return Promise.reject({ status: 502, body: { status: 0, msg }, cookie: [] });
    }
  } catch (e: any) {
    return Promise.reject({ status: 502, body: { status: 0, msg: e?.message || '图床上传失败' }, cookie: [] });
  }

  const result = await userUpdate({ ...params, photo: fileName }, useAxios);
  result.body = Object.assign({}, result.body, { photo: fileName, pic: `${ICON_BASE_URL}${fileName}` });
  return result;
};
