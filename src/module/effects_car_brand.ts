
// 音效 - 汽车列表

export default (params, useAxios) => {
  return useAxios({
    baseURL: 'http://mobilecdngz.kugou.com',
    url: '/api/v5/car_sound/get_brand',
    method: 'GET',
    encryptType: 'android',
    clearDefaultParams: true,
    cookie: params?.cookie || {},
  });
};