

// 获取乐谱 tag
export default (params, useAxios) => {
  return useAxios({
    url: '/opern/v1/home/get_tags',
    encryptType: 'android',
    method: 'GET',
    cookie: params?.cookie || {},
  });
};
