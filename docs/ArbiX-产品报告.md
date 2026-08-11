# ArbiX 产品报告

| 字段 | 内容 |
|------|------|
| 产品名称 | **ArbiX** |
| 定位 | B2B 价格监测仪表盘（二手 / C2C 平台商品监控） |
| 版本基线 | 当前仓库主线（Vite + FastAPI） |
| 报告日期 | 2026-07-14 |
| 数据源平台 | Carousell（新加坡站，价格基准币种 SGD） |

---

## 1. 执行摘要

ArbiX 是一款面向采购、套利与商品研究场景的 **价格监测产品**：用户创建监控任务、拉取 Carousell 上架数据，结合可选 AI 匹配打分，沉淀每日价格快照，并在仪表盘中查看结果、历史与趋势。

产品采用 **前后端分离**：React（Vite + Ant Design + Clerk）负责工作台 UI；FastAPI 负责鉴权、任务持久化、异步爬虫队列与分析接口；用户与任务数据落在 **Postgres（Neon）**。

核心价值主张：

1. **按任务持续抓取**商城上架价格，而不是单次手工搜索  
2. **AI 洞察（可选）**过滤/加权，提升「是不是我想买的」与均价可信度  
3. **趋势分析**（中位数、均价、时间序列）辅助定价与采购决策  
4. **多币种展示**（前端汇率换算），不改变后端以 SGD 存贮的基准

---

## 2. 目标用户与场景

| 用户类型 | 典型诉求 |
|----------|----------|
| 跨境 / 本地采购员 | 跟踪目标型号在 Carousell 的成交区间与库存波动 |
| 套利 / 二手交易者 | 对比心理价位与市场中位数，发现偏差 |
| 品类研究员 | 积累价格快照，观察周度波动与成交量 |

主要场景闭环：

```text
登录 → 创建监控任务（关键词 / 价格带 / 抓取模式）
    → 运行抓取 → 查看 Results 列表
    → 成功任务写入日快照 → Analytics 看趋势
```

---

## 3. 功能模块

### 3.1 Workspace

| 模块 | 能力 |
|------|------|
| **Overview** | 健康检查：API、Postgres、Clerk、DeepSeek、任务列表可用性一眼可见 |
| **Tasks** | 创建 / 编辑 / 启用监控任务；配置搜索词、数量、价格上下限、抓取模式、周期、AI insight；一键 Run |
| **Results** | 按任务查看 listing：价格、成色、AI match、外链；分页双栏表格 |
| **History** | 任务时间线与价格区间摘要 |
| **Analytics** | 中位数价、AI 加权均价（可选）、日期范围与折线趋势 |

### 3.2 System

| 模块 | 能力 |
|------|------|
| **Settings** | 账户信息（Clerk / Neon profile）与集成状态（Clerk JWT、Database、DeepSeek） |

### 3.3 横切能力

| 能力 | 说明 |
|------|------|
| **登录鉴权** | Clerk 会话 JWT；后端映射 / 开通 Neon 用户行（`u`）；任务按 `uid` 隔离 |
| **货币切换** | 导航栏头像旁 Select：SGD / USD / HKD / CNY / MYR / EUR / GBP / JPY；Frankfurter 实时汇率 + 本地 fallback；偏好写入 `localStorage` |
| **价格基准确认** | 爬取与库内数值以 **S$** 为准；展示层换算；任务表单输入按所选币种录入，保存时换回 SGD |

---

## 4. 产品能力详解

### 4.1 监控任务（Tasks）

任务字段（产品语义）：

- 任务名、Carousell 搜索词、备注  
- 抓取模式：`basic`（urllib）/ `advanced`（httpx）/ `browser`（Playwright）  
- 抓取数量（1–200）、价格下限 / 上限、抓取间隔（once / 1d / 3d / 7d）  
- AI insight：on（加权均价）/ off  
- 启用开关、运行状态（pending / ok / error）

持久化：Postgres 表 `t`，级联关联用户 `u`。

### 4.2 抓取与结果

- 异步队列 + worker，限制并发与自适应节流（403/429 冷却、重试退避），降低被风控的风险  
- 解析 Carousell listing（价格、标题相关字段、链接等）  
- DeepSeek（可配置）对上架做相关性 / 推荐分（`ai_match_score`）  
- Results 页以任务维度浏览完整 listing（列表接口可省略 listings 载荷，详情再拉全量）

### 4.3 价格监测与分析

成功抓取且结果 OK 时，按任务写入 **日级快照**（`price_snapshots`）：中位数、均价、listing 量等。Analytics 按任务 + 日期范围聚合展示，并支持较前一日涨跌百分比。

### 4.4 多币种体验

| 项 | 行为 |
|----|------|
| 基准 | SGD（与 Carousell SG 一致） |
| 汇率源 | `api.frankfurter.app`，约每小时刷新 |
| 作用面 | Results / History / Analytics / Tasks 价格输入与展示 |
| 存储 | 数据库与抓取结果仍为 SGD；仅 UI 换算 |

---

## 5. 技术架构

```text
┌──────────────────────────────┐
│  Browser (Vite React SPA)    │
│  Ant Design · Clerk · 汇率   │
└──────────────┬───────────────┘
               │ HTTP (proxy /api → :8080)
┌──────────────▼───────────────┐
│  FastAPI (:8080)             │
│  Auth · Tasks · Analytics    │
│  Scrape queue + workers      │
└──────┬─────────────┬─────────┘
       │             │
       ▼             ▼
  Neon Postgres   Carousell + DeepSeek
  (u / t / snapshots)
```

| 层 | 技术选型 |
|----|----------|
| 前端 | React 19、TypeScript、Vite 8、Ant Design 6、@ant-design/plots、Clerk React、dayjs |
| 后端 | Python、FastAPI、Uvicorn、SQLAlchemy、bcrypt / PyJWT、httpx、Playwright（browser 模式） |
| 数据 | Neon Postgres（`DATABASE_URL`） |
| 身份 | Clerk（主路径）+ 遗留用户名密码 JWT（兼容） |
| AI | DeepSeek Chat Completions 兼容接口 |
| 汇率 | Frankfurter（前端直连） |

本地启动：

```bash
npm run dev:all
```

- 前端：`http://127.0.0.1:5173/`  
- API：`http://127.0.0.1:8080/`（OpenAPI：`/docs`）

---

## 6. 数据与安全模型

| 关注点 | 现状 |
|--------|------|
| 跨用户隔离 | 任务与快照以 `uid` 过滤；API 需 Bearer |
| Clerk ↔ Neon | 首次登录按 `clerk_id` upsert 用户；旧密码账户与 Clerk 账户不相通 |
| 密钥 | Clerk / DB / DeepSeek / JWT 均在服务端或 Vite 受控前缀环境变量；勿提交 `.env` |
| CORS | 仅允许本机 `localhost` / `127.0.0.1` 开发源 |
| 凭证落地 | Cookie jar、Playwright user-data 落本地 `.cache/` |

---

## 7. 当前成熟度评估

| 维度 | 评估 | 说明 |
|------|------|------|
| 核心闭环 | ★★★★☆ | 任务 → 抓取 → 结果 → 快照 → 分析已贯通 |
| 多租户隔离 | ★★★★☆ | 账号级隔离清晰；遗留密码账号需用户自行注意切换 |
| 抓取稳定性 | ★★★☆☆ | 有节流与多模式；平台 HTML 变更仍有解析风险 |
| 扩展与部署 | ★★☆☆☆ | Job store 内存级；水平扩展需 Redis/Celery 等改造 |
| 国际化 / 货币 | ★★★☆☆ | 展示币种齐全；业务源仍绑定 SG Carousell |
| 合规与合规抓取 | ★★☆☆☆ | 依赖站点 ToS / 风控策略，产品侧需持续治理 |

整体：**可用的产品原型 / 内部工具向 MVP**，适合受控环境试用与迭代，未达大规模生产多区域爬取等级。

---

## 8. 竞品对位（简）

相对手工搜 Carousell 或通用网页监控：

| 优势 | 差距（相对成熟监测 SaaS） |
|------|---------------------------|
| 任务模型贴近上架价格 | 站点覆盖单一（SG） |
| AI matching 垂直 | 定时调度仍偏「用户点击 / 间隔字段」语义 |
| 研发可控、可白标 | 告警、SLA、多人协作、账单未产品化 |

---

## 9. 路线图建议

**短期（1–2 迭代）**

1. 任务定时真正调度（backend cron / 队列延迟），而不只是元数据字段  
2. 价格带越界 / 突变告警（邮件或 Webhook）  
3. Clerk 与旧 `admin` / 密码用户任务迁移工具，避免「换登录方式任务消失」体验  

**中期**

1. Redis 任务存储 + 多 worker 实例  
2. Results 导出（CSV）、任务克隆与标签  
3. Analytics 可对比多任务 / 更多指标（p25/p75、品牌维度）  

**长期**

1. 更多区域 / 站点适配（需独立解析与合规评估）  
2. 组织级（Org）与角色权限  
3. 正式发布 checklist：速率限额、审计日志、监控与备份  

---

## 10. 风险与依赖

| 风险 | 影响 | 缓解 |
|------|------|------|
| Carousell 页面 / 反爬变更 | 抓取失败或空结果 | 三模式回退；解析烟测脚本；自适应节流 |
| DeepSeek 不可用 | AI 分缺失，均价回退规则价 | Settings 状态提示；AI off 仍可跑全量抓取 |
| Neon / Clerk 配置错误 | 登录或任务为空 | Overview / Settings 集成自检 |
| 汇率 API 失败 | 非 SGD 展示偏差 | 内置 fallback rates |
| 账号体系双轨 | 用户认为「任务丢失」 | 产品文案与迁移工具（见路线图） |

---

## 11. 验收与运维要点

**冒烟清单**

1. `npm run dev:all` 后 `/health` 与前端首页 Integration 均为健康  
2. Clerk 登录 → Settings 可见 Neon username  
3. 创建任务 → Run → Results 出现 listing  
4. Analytics 在当日成功抓取后出现快照点  
5. 切换 USD 后 Results / Analytics 价格随汇率变化，切换回 SGD 与源价一致  

**配置清单（见 `.env.example`）**

`VITE_CLERK_PUBLISHABLE_KEY`、`CLERK_SECRET_KEY`、`DATABASE_URL`、`DEEPSEEK_*`、可选爬虫节流环境变量。

---

## 12. 结论

ArbiX 已具备 **「登录 → 任务监控 → 抓取结果 → 价格趋势」** 完整产品闭环，并以 Ant Design 工作台形态交付；技术栈现代、本地可一键双端启动，数据隔离与集成自检对 B2B 试用友好。

下一阶段应优先补齐 **真实定时调度与告警**、**任务队列外部化**，以及 **账号迁移体验**，才能从内部工具走向可规模化的价格监测服务。

---

*本文档依据仓库 `README.md`、前后端实现与爬虫子系统说明整理，随产品迭代应同步更新。*
