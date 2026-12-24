# Play Store Pre-reg Tracker

Google Play 各地区预注册游戏监控与关注面板。抓取 Google Play 预注册合集页，按包名聚合去重，记录覆盖地区、首次/最近发现时间、新增状态与每日快照。

## 功能

- 覆盖 10 个地区：台湾、日本、韩国、美国、菲律宾、泰国、越南、印尼、新加坡、香港
- DOM 主解析 + `AF_initDataCallback` 备用解析，兼容 Google Play 页面结构变化
- SQLite 本地持久化，按包名聚合 `regions_json`
- 每日快照表 `gp_prereg_daily_snapshot`
- Web 面板：地区筛选、仅看新增、包名/名称搜索、分页
- 操作：打开 Google Play、复制包名、单条/全部标为已查看
- 面板内「立即抓取」；也支持命令行/定时任务运行
- 单进程抓取状态，避免重复触发并发抓取

## 快速开始

```bash
npm install
npm run monitor   # 抓取一次（10 个地区，约 30s）
npm start         # 启动 Web 面板
```

打开 http://127.0.0.1:3100

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3100` | Web 服务端口 |
| `HOST` | `127.0.0.1` | 监听地址，局域网访问可设 `0.0.0.0` |
| `GP_PREREG_DB_PATH` | `data/gp_prereg.db` | SQLite 文件路径 |
| `GP_PREREG_REQUEST_DELAY_MS` | `1500` | 地区请求间隔（命令行） |
| `GP_PREREG_FETCH_TIMEOUT_MS` | `15000` | 单地区请求超时 |

命令行参数：

```bash
node src/monitor.js                         # 全部地区
node src/monitor.js --region=TW,JP,HK       # 指定地区
node src/monitor.js --delay=3000 --timeout=20000
```

## 定时任务

Linux cron 示例（每天 05:30）：

```cron
30 5 * * * cd /path/to/Play-store-per && node src/monitor.js >> logs/monitor.log 2>&1
```

Windows 任务计划程序：程序 `node`，参数 `src/monitor.js`，起始目录为项目根目录。

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/gp-prereg/games` | 列表；参数 `region` / `is_new=1` / `search` / `limit` / `offset` |
| `GET` | `/api/gp-prereg/stats` | 汇总统计、各地区计数、最近抓取摘要、运行状态 |
| `POST` | `/api/gp-prereg/mark-viewed` | `{ "packages": ["com.x.y"] }` 或 `{ "all": true }` |
| `POST` | `/api/gp-prereg/run` | 触发一次后台抓取；body 可选 `regions` / `delayMs` / `timeoutMs` |
| `GET` | `/api/health` | 健康检查 |

## 数据表

- `gp_prereg_games`：按包名聚合的主表（`regions_json`、`icon_url`、`is_new`、`first_seen_at`、`last_seen_at`、`raw_json`）
- `gp_prereg_daily_snapshot`：每日每地区每包名快照（含 `rank_in_region`）
- `system_config`：最近运行时间与摘要 JSON

## 项目结构

```
src/regions.js   地区列表与 Google Play 合集 URL
src/parser.js    HTML / 内嵌 JSON 解析器
src/db.js        SQLite 初始化与连接
src/monitor.js   抓取、去重、快照与运行摘要
src/server.js    Express API + 静态面板
public/          原生 HTML/CSS/JS 面板
test/            解析器回归测试
```

## 说明

- 数据源为 Google Play 公开预注册合集页，按地区附带 `hl` / `gl` 参数请求。
- 抓取有 1.5 秒地区间隔与失败重试，避免触发 Google 限流。
- 独立版只做采集、聚合、每日快照与已查看管理，不包含任何内部后台写入/提单逻辑。
- `npm test` 运行解析器回归。
