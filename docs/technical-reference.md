# 全质开源质量平台 · DeepSeek Harness 插件

把一套可运行的本地质量平台，做成 **DeepSeek Harness 里真能用的整页插件**。开源（MIT），可直接私有化部署、二次开发。

> **本插件里没有编造的数据、没有预设的话术。**
>
> - 页面上的每个数字都由插件内置的**统计引擎**（SPC 控制图、GB/T 4091 八大判异、Cp/Cpk/Pp/Ppk、t/F/卡方、回归、GR&R、DOE、FMEA-AP、帕累托）对数据库里的测量数据实算；
> - 所有业务数据写入**本机 SQLite 数据库**（`~/.dsh/qip-real-workbench/data/qip-sme.db`），另有 JSON 快照备份；
> - 报告/数据导出是**真正的 .docx / .xlsx 文件**（自研 OOXML 引擎写出，python-docx / openpyxl 可解析），落在 `~/.dsh/qip-real-workbench/data/reports/`；
> - 对话不是关键词匹配：每次推理都通过 Harness 的 `ctx.llm` 调用**当前登录的真实 DeepSeek 模型**（插件默认锁定 `deepseek-official / deepseek-flash`，即 DeepSeek-V4.1-Flash），并由模型真实调用 51 个工具里的 16 个。

---

## 零、开源说明

| 项目 | 说明 |
| --- | --- |
| **许可** | MIT（见 [LICENSE.md](../LICENSE.md)），可商用、可修改、可私有化部署、可再分发 |
| **您要做的** | 保留版权与许可声明；对外分发时随包附带 `LICENSE.md` |
| **不含** | 任何厂商私有数据、客户资料、认证证书文件。可选的示例数据由程序生成。 |
| **数据存放** | 业务台账保存在当前 DSH 服务器，模型访问须由主管授权 |
| **模型** | 走 Harness 已登录的 DeepSeek 账号，插件本身不存 API Key |

**参与贡献**：源码就是本目录，没有构建步骤（原生 ESM + 浏览器原生 JS，改完刷新即生效）。

```bash
# 自检：不需要 Harness，直接跑引擎 + SQLite + HTTP
node 自检.cjs        # 或见下文「九、构建 / 维护」里的命令

# 语法检查（改完随手跑）
node --check host.cjs && node --check public/app.js
```

- 提问题/提需求：在本仓库开 issue，写清「页面 + 复现步骤 + 期望」；
- 提 PR：一个 PR 只做一件事，附上 `node --check` 通过说明与截图（UI 改动）；
- 改动数据口径（公司/车间/产品/部门）请走右上角「我 → 企业设置」，不要直接改 `src/data/seed-sme.js` 里的示例，以免与既有库不一致。

---

## 一、装在哪、怎么打开

| 项目 | 值 |
| --- | --- |
| 插件包 | npm 包名为 `dsh-total-quality`，GitHub 安装包名为 `qip-real-workbench`。 |
| Web profile | 在当前 DSH 配置中只启用一种[安装渠道](../安装说明.md)。npm 版与 GitHub 版共用入口和默认数据目录，另一个旧插件 `qip-real` 使用独立目录。 |
| 企业知识库 | 在本机工作台管理上传的资料、版次和原件，并用于检索和体系文件编制。 |
| 打开方式 | 左侧栏的「全质开源质量平台」→ 主面板整页打开 |
| 页面地址 | `http://127.0.0.1:<Harness 端口>/qip-real-workbench/`（插件 Host 半托管，同源；面板里用 iframe 承载，样式与 Harness 完全隔离） |

左侧栏入口 id 为 `qip-real-workbench`，`order: 8`；主面板 slot 为 `main / qip-real-workbench`。

---

### 工作台与数据接入

在运行 DSH Web 的电脑上从侧栏打开平台。在「数据管理」下载模板并导入问题清单、测量数据或质检缺陷。通过预检后写入本机台账，原件归档到企业知识库。

在「数据管理 → 业务数据源」配置主动同步。SQLite 来源读取指定表和列。HTTP JSON 来源接收 `after` 和 `limit`，按唯一递增整数游标返回记录。先试同步核对字段映射，再手动同步或启用定时同步。

「数据管理」可创建和还原业务备份。使用旧版加密迁移包时须提供当时设置的口令。

## 二、真数据：数据库与文件都在哪

```
~/.dsh/qip-real-workbench/data/
├── qip-sme.db                 ← 权威数据库（SQLite 3.53，node:sqlite 内置驱动，零第三方依赖）
├── qip-db-sme.json            ← 同一份数据的 JSON 快照（备份/人工核对/迁移用）
└── reports/                   ← 真实生成的 .docx / .xlsx / .csv
```

数据库表结构（关系表 + JSON 文档表混用，兼顾"真数据库"与字段灵活）：

| 表 | 内容 |
| --- | --- |
| `records(collection, id, payload, ...)` | 所有业务集合逐条（问题/项目/知识/QRQC/审批/收益/审计…） |
| `measurements(...)` | 测量值展开成真列（`char_id / ts / value / usl / lsl / shift / batch / vin…`），可直接 SQL 统计 |
| `audit_log(...)` | 每次工具调用 / 人工确认的审计留痕 |
| `reports(...)` | 生成的报告文件登记 |
| `settings(path, value)` / `meta(key, value)` | 设置与平台元信息、计数器 |

- 默认路径可用环境变量 `QIP_WORKBENCH_DATA_DIR` 覆盖；
- 首次启动创建空白业务台账。选择「体验示例」可载入演示用的问题、改进项目、测量数据和供应商台账。
- 在「我 → 数据管理」可以预检并导入 Excel/CSV、创建或管理业务备份，或预览后仅移除能够确认的示例。已绑定账号的成员、已修改、有关联或来源不明的记录会保留。
- 手动备份可在「管理备份」中下载或清理。还原前自动备份保留最近 5 份。审批历史与原业务台账一并备份。
- 工作区只剩部分示例时，可用「补齐示例数据」补上缺少的记录。现有记录和已用于真实业务的特性、供应商等会保留。
- 成功上传企业知识库文件或导入业务记录后，系统自动移除可确认的示例。知识库模板和原件继续可用。
- Excel/CSV 业务导入的原件自动归档到「企业知识库 → 业务导入原件」。确认导入后可搜索正文、下载原件或从事项追溯到源文件。
- 管理员可在企业知识库文件旁点「小质修订」，或在小质里指定文件和改动。支持自传的 Word `.docx`、Excel `.xlsx`。新版确认后立即用于检索。每份文件保留当前版和最近 5 个旧版，业务记录、报告或对话引用的原件额外保留，其余旧版自动清理。
- 新上传的企业资料会排队识别实际质量异常。原文和发生信息能够核验、且与已有事项不重复时自动登记；相似或证据不足的条目可在文件的「事项识别」中核对。事项详情的「AI 根因分析」在当前页面右侧小质中打开。
- 小质发送按钮旁的麦克风图标可录入中文。点击开始录音，再点一次将结果填入可编辑的草稿。打开小质时会预热已缓存的模型，录音时在 DSH 主机边录边识别，并使用质量术语辅助转写。未缓存模型时会在首次录音时下载。
- 「清空业务数据」会同时清除操作范围内的真实记录和示例。可从同页下载业务备份，核对范围后输入确认文字。

---

## 三、真模型：插件怎么调用 DeepSeek

**不填 API Key、不配置 Base URL。** 插件 Host 半直接复用 Harness 的登录态与模型通道，默认锁定 DeepSeek-V4.1-Flash：

```js
const sel = PREFERRED // { provider: 'deepseek-official', model: 'deepseek-flash' }（= DeepSeek-V4.1-Flash）
const llm = ctx.get('llm')
const call = await llm.prepareCall({ provider: sel.provider, model: sel.model, maxTokens })
for await (const chunk of call.stream({ ...call.config, system, messages })) { /* 真实流式 token */ }
```

- 对话默认锁定 **DeepSeek-V4.1-Flash**（`deepseek-official / deepseek-flash`），可用环境变量 `QIP_LLM_PROVIDER` / `QIP_LLM_MODEL` 覆盖；万一该模型解析不到，自动回落 Harness 当前模型（只回落一次，并打警告）；换账号仍只在 Harness 里改；
- 「系统设置 → ① 模型接入」是只读的真实模型信息 + **测试连通性**（会真的发 2 次请求，4 项自检全绿才通过）；
- 对话内核是 ReAct 工具编排：模型每轮只输出一个 JSON（`{"tool":..., "args":...}` 或 `{"final":...}`），插件执行**真实工具**、把**真实返回**喂回模型，直到给出结论；最多 8 轮，可配；
- 护栏沿用内置实现：结论必须挂出处、对外发送/承诺/8D 关闭三类动作**强制人工确认**（挂起为待确认项，确认后才执行）、VIN/手机号脱敏、全程审计。

实测一次真实对话（浏览器里发的，不是脚本）：

```
用户：CT-0378 近 7 天 SPC 判异命中几条准则？只讲工具返回的事实，并给出控制限。
── 第 1 轮：模型决定调用 spc_rule_check({"charId":"CT-0378","days":7})
── 工具真实执行 1ms → ⚠ 命中 5 条判异准则：准则1、准则5、准则2、准则6、准则4
── 第 2 轮：模型基于返回事实作答（控制限 UCL 3.6788 / CL 3.443 / LCL 3.2071，逐条准则明细）
```

---

## 四、真统计：数字从哪算出来

| 能力 | 实现 |
| --- | --- |
| 控制图 | I-MR / Xbar-R / Xbar-S / EWMA，`3/d2`、`A2/D4` 等常数用未取整精确值 |
| 判异 | GB/T 4091 八大准则逐条判定（CT-0378 实测命中准则 1/2/4/5/6，共 5 条） |
| 过程能力 | Cp/Cpk/Pp/Ppk/Cpm、ppm、西格玛水平（CT-0378 30 天：Cpk 0.887、ppm 4320） |
| 统计检验 | 双样本 t、配对 t、F、卡方、ANOVA、线性/多项式回归、Pearson/Spearman |
| MSA | GR&R（AIAG 公式，EV/AV/GRR/PV/TV、%GRR、ndc）、偏倚、线性、稳定性 |
| 其他 | DOE、FMEA（AP 行动优先级）、帕累托、直方图、分层、质量成本、甘特、趋势预测 |

这些能力同时暴露给 **页面**（工具向导/按钮）、**对话**（小质 / AI 工作助手）和 **Harness 智能体**（16 个 `qip_workbench_*` 工具）。

---

## 五、真文件：报告与导出

- `report_generate`：质量周报 / 月报 / 专项分析 / 根因分析 / 8D / SPC 分析 → 真 `.docx`（标题、KPI 表、过程能力表、问题清单、项目进度、收益台账、结论建议）
- `data_export`：问题库 / 项目 / 测量数据 / SPC / 知识库 / 收益台账 / AI 质检缺陷 / 全部 → 真 `.xlsx` 多工作表（或 CSV）
- 页面里点「生成/导出」→ 返回 `/qip-real-workbench/api/reports/download/<URL编码文件名>` 链接，浏览器直接下载；文件同时留在 `reports/` 目录；
- 第三方校验：生成的 `.docx` 被 **python-docx** 解析（17 段 + 6 张表），`.xlsx` 被 **openpyxl** 解析（7 个工作表，测量数据 1921 行）。

---

## 六、Harness 智能体可用的 16 个真实工具

`qip_workbench_overview` · `qip_workbench_spc_list_chars` · `qip_workbench_spc_rule_check` · `qip_workbench_spc_capability` · `qip_workbench_spc_control_chart` · `qip_workbench_measurements` · `qip_workbench_issue_search` · `qip_workbench_issue_create` · `qip_workbench_project_list` · `qip_workbench_project_advance` · `qip_workbench_knowledge_search` · `qip_workbench_risk_scan` · `qip_workbench_benefit_calc` · `qip_workbench_report_generate` · `qip_workbench_data_export` · `qip_workbench_db_status`

在 Harness 对话里直接说「查 CT-0378 的 Cpk」「把本周质量问题导出 Excel」「生成质量月报 Word」即可，工具会真实执行并返回可核验的数值/文件路径。

---

## 七、页面（全部真实数据渲染，按五个一级菜单分组）

**今天**（今天 / 小质 / 事项）· **助手与工具**（研发质量助手 / 供应商质量管理助手 / 质量工具skill / 报表中心）· **体系文件**（一键生成手册 / 一键生成程序文件 / 一键生成三层次文件）· **知识与团队**（员工成长中心）· **帮助**（插件架构 / 移动端适配 / 系统设置）· 页脚小字右侧 **致谢**（小窗：致谢名单 + 联系我们二维码）· 右上角 **我**（企业设置 + 体系调研，原「初始设置」已并入此页）

---

## 八、本地验证

用 Node.js 运行以下检查。自检和测试使用独立的临时数据目录。

```sh
node 自检.cjs
node --test test/*.test.cjs
```

回归测试覆盖员工上报与主管复核、数据接入与迁移、知识库权限和版次、小质照片和消息渲染、体系文件格式保护、SPC 统计和语音录入。在页面验证真实模型问答时，使用自己的 DSH 模型配置和经过授权的资料。

---

## 九、构建 / 维护

本插件没有构建步骤（原生 ESM + 浏览器原生 JS）。改完代码后：

```bash
# 语法自检
node --check host.cjs && node --check public/app.js

# 引擎自检（不需要 Harness：临时建库 + 跑统计 + 导出文件）
node 自检.cjs
```

修改 **Host 半**（`index.js / host.cjs / agent-host.cjs / llm-bridge.cjs / db.cjs / tools-dsh.cjs / src/**`）后，使用源码链接的开发环境需重启 DSH，使用本地安装包的环境需[重新打包并安装](../本机独立安装说明.md)。如仅需恢复侧栏入口，请先按[安装说明](../安装说明.md)核对原有插件的状态，保留现有安装和业务数据。
只改 `public/**`（页面）则刷新页面即可，无需重装。

---

## 十、目录结构

```
qip-real-workbench/
├─ package.json            # 清单：dsh.bundle.patch + dsh.client(web, immediately) + icon + exports
├─ cordis.patch.yml        # 插入 qip-real-workbench 这一行
├─ index.js                # Host 半入口（注册 /qip-real-workbench 路由 + 16 个工具 + 真实模型桥）
├─ host.cjs                # 由内置 server.js 改造：REST/SSE/静态托管，不再自己 listen
├─ agent-host.cjs          # ReAct 内核：每轮走 ctx.llm，真实工具编排 + 护栏
├─ llm-bridge.cjs          # ctx.llm 适配（真实 DeepSeek，无 Key）+ 连通性自检
├─ db.cjs                  # SQLite 持久层（node:sqlite）+ 真列测量值/审计/报告表
├─ tools-dsh.cjs           # 16 个 Harness 工具（复用平台工具实现）
├─ client.js               # Client 半：左侧栏入口 + 主面板 iframe 整页应用
├─ src/**                  # 引擎逐字节移植自同源实现（仅在 store.js 打 SQLite 写穿补丁等 4 处）
├─ public/**               # 前端（仅把 /api/ 改写为 /qip-real-workbench/api/ 等 3 处适配）
├─ locale/zh.json,en.json  # 插件显示名与描述
├─ icon.svg
├─ docs/preview/           # 界面截图
└─ test/                   # 业务、文档、聊天渲染、语音和照片的回归测试
```

---

## 十一、已知边界（说清楚，不夸大）

1. 「体验示例」提供可用于统计和判异的培训数据。正式使用可导入自有 Excel/CSV，或接入企业系统插件总线。
2. **模型依赖 Harness 账号**：Harness 没有可用模型时，对话会明确报错 `NO_MODEL`，不会编造回复；页面上的统计/报表/数据管理功能不受影响，照常可用。
3. 数据默认只存本机（`~/.dsh/qip-real-workbench/`）。
4. 报告是 Word/Excel 二进制文件，PDF 需要另用 Office/WPS 另存（未内置 PDF 引擎）。
5. 页面用 iframe 承载（同源），与 Harness 主题相互独立，不跟随深色模式。



