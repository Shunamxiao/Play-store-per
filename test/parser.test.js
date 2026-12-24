'use strict';

const assert = require('assert');
const {
  extractPackageIdFromHref,
  buildGpDetailUrl,
  parseFromDom,
  parseFromInitData,
  parseGamesHtml,
  PACKAGE_NAME_RE,
} = require('../src/parser');
const { GP_PREREG_REGIONS, buildCollectionUrl } = require('../src/regions');

let passed = 0;
function ok(condition, message) {
  assert.ok(condition, message);
  passed += 1;
  console.log(`  ok   ${message}`);
}

console.log('\n📦 包名与地区解析');
ok(extractPackageIdFromHref('/store/apps/details?id=com.example.game') === 'com.example.game', '从 GP 链接提取包名');
ok(extractPackageIdFromHref('/store/apps/details?id=bad') === null, '拒绝非法包名');
ok(PACKAGE_NAME_RE.test('com.devsisters.gb'), '合法包名通过校验');
ok(!PACKAGE_NAME_RE.test('com..bad'), '连续点号被拒绝');
ok(buildGpDetailUrl('com.example.game') === 'https://play.google.com/store/apps/details?id=com.example.game', '生成 GP 详情链接');
ok(GP_PREREG_REGIONS.length === 10, '默认覆盖 10 个地区');
ok(buildCollectionUrl(GP_PREREG_REGIONS[0]).includes('gl=tw'), '地区 URL 注入 gl 参数');

console.log('\n📦 DOM 卡片解析');
{
  const html = `
    <html><body>
      <a href="/store/apps/details?id=com.example.game">
        <img src="//play-lh.googleusercontent.com/icon.png" alt="Icon image Example Game" />
        <div><div title="Example Game"><div class="Epkrse">Example Game</div></div></div>
      </a>
      <a href="/store/apps/details?id=com.example.game">duplicate</a>
      <a href="/store/apps/details?id=com.other.game">
        <img data-src="https://img.example/other.png" />
        <div class="Epkrse">Other Game</div>
      </a>
      <a href="/store/apps/details?id=invalid">invalid</a>
    </body></html>
  `;
  const games = parseFromDom(html);
  ok(games.length === 2, '提取 2 个去重后的游戏卡片');
  ok(games[0].package === 'com.example.game', '保留首个包名');
  ok(games[0].title === 'Example Game', '优先 div[title] 作为标题');
  ok(games[0].icon === 'https://play-lh.googleusercontent.com/icon.png', '协议相对图标补全为 https');
  ok(games[1].title === 'Other Game', '.Epkrse 标题兜底');
  ok(games[1].icon === 'https://img.example/other.png', 'data-src 图标兜底');
}

console.log('\n📦 AF_initDataCallback 备用解析');
{
  const data = [[null, [['com.init.game', null, 'Init Game', 'https://example.test/icon.png']]]];
  const html = `<script>AF_initDataCallback({key: 'ds:1', data: ${JSON.stringify(data)}});</script>`;
  const games = parseFromInitData(html);
  ok(games.length === 1 && games[0].package === 'com.init.game', '从内嵌 JSON 提取包名');
  ok(games[0].title === 'Init Game', '从内嵌 JSON 读取短字符串标题');
  ok(games[0].icon === 'https://example.test/icon.png', '从内嵌 JSON 读取图标');
  const fallback = parseGamesHtml(html);
  ok(fallback.length === 1 && fallback[0].package === 'com.init.game', 'DOM 为空时自动降级到 InitData');
}

console.log(`\n✅ play-store-per parser: ${passed} passed`);
