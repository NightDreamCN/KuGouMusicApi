import { apiver } from '../util';
// 推荐专辑


export default (params, useAxios) => {
  const dataMap = {
    apiver,
    token: params?.token || params?.cookie?.token || '',
    page: params?.page || 1,
    pagesize: params?.pagesize || 30,
    withpriv: 1,
  };

  return useAxios({
    url: '/musicadservice/v1/mobile_newalbum_sp',
    method: 'POST',
    data: dataMap,
    encryptType: 'android',
    cookie: params?.cookie || {},
  });
};