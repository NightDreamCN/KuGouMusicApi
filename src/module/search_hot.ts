
// 热搜
export default (params, useAxios) => {
  const dataMap = {
    navid: 1,
    plat: 2,
  };

  return useAxios({
    url: '/api/v3/search/hot_tab',
    method: 'GET',
    params: dataMap,
    encryptType: 'android',
    cookie: params?.cookie || {},
    headers: {'x-router': 'msearch.kugou.com'}
  });
};