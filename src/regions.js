'use strict';

/**
 * Google Play 预注册监控目标地区。
 * gl = Google Play 国家/地区码；hl = 页面语言与 Accept-Language。
 */

const GP_PREREG_REGIONS = [
  { code: 'TW', gl: 'tw', hl: 'zh-TW', label: '台湾' },
  { code: 'JP', gl: 'jp', hl: 'ja', label: '日本' },
  { code: 'KR', gl: 'kr', hl: 'ko', label: '韩国' },
  { code: 'US', gl: 'us', hl: 'en', label: '美国' },
  { code: 'PH', gl: 'ph', hl: 'en', label: '菲律宾' },
  { code: 'TH', gl: 'th', hl: 'th', label: '泰国' },
  { code: 'VN', gl: 'vn', hl: 'vi', label: '越南' },
  { code: 'ID', gl: 'id', hl: 'id', label: '印尼' },
  { code: 'SG', gl: 'sg', hl: 'en', label: '新加坡' },
  { code: 'HK', gl: 'hk', hl: 'zh-HK', label: '香港' },
];

const GP_PREREG_COLLECTION_URL =
  'https://play.google.com/store/apps/collection/promotion_3000000d51_pre_registration_games';

function buildCollectionUrl(region) {
  return `${GP_PREREG_COLLECTION_URL}?hl=${encodeURIComponent(region.hl)}&gl=${encodeURIComponent(region.gl)}`;
}

module.exports = {
  GP_PREREG_REGIONS,
  GP_PREREG_COLLECTION_URL,
  buildCollectionUrl,
};
