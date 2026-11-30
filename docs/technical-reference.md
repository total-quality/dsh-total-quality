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
| **许可** | MIT（见 [LICENSE.md](LICENSE.md)）：可商用、可修改、可私有化部署、可再分发 |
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
| 插件包 | `qip-real-workbench` v2.0.49（本发行版只提供**中小企业版**） |
| Web profile | 可与 `qip-real` 并列安装，两者分别保存数据 |
| 远程知识库 | 由服务器统一管理资料，主管和员工按授权检索并下载现行文件 |
| 打开方式 | 左侧栏的「全质开源质量平台」→ 主面板整页打开 |
| 页面地址 | `http://127.0.0.1:<Harness 端口>/qip-real-workbench/`（插件 Host 半托管，同源；面板里用 iframe 承载，样式与 Harness 完全隔离） |

左侧栏入口 id 为 `qip-real-workbench`，`order: 8`；主面板 slot 为 `main / qip-real-workbench`。

---

### 员工端数据接入

在「员工端 → 数据接入」下载模板，导入问题清单、测量数据或质检缺陷。确认预检后，记录写入管理端使用的同一份台账，原件归档到企业知识库。员工可在「我上传的资料」下载原件，也可在事项详情中附加照片或文件。

外部数据库或业务系统可用同步任务向 `POST /qip-real-workbench/api/intake/records` 推送 JSON。令牌在「数据库 / 系统接口」生成或撤销。JSON 包含 `target` 和 `rows`，每批最多 1,000 行，三类数据的字段示例可在页面查看。传 `"preview": true` 预检，正式提交后会返回写入行数和有待复核的行。员工导入测量和缺陷时使用管理端分配的车间，测量记录关联该车间的现有 SPC 特性。

员工可以在「现行文件」查阅本岗位适用的有效版次。主管在企业知识库发布版次后点「员工阅读范围」。员工可以把报告与证据照片一批提交，识别结果可在「数据接入」查看。主管在「今天 → 质量待处理」复核资料、指派事项，并处理员工的验收申请。

主动同步在管理端「数据管理 → 业务数据源」配置。SQLite 来源只读指定表和列。HTTP JSON 来源接收 `after` 和 `limit`，按唯一递增整数游标返回记录。先试同步核对映射和样例，之后可手动同步或启用定时同步。有拒绝、待绑定或相似待核对的记录时，该批停在当前游标，可检查运行记录后重试。

### 三台电脑使用同一企业工作台

- **B 服务器**运行一套平台，集中保存业务库、资料原件及正文索引。先在 B 本机启用员工签核。主管在 B 建员工账号并分配车间、产品和工序。给 B 配企业内网域名和 HTTPS，由 A、C 通过企业网络或 VPN 访问。应用地址为 https://企业域名/qip-real-workbench/。
- **A 主管与 C 员工**各自在自己的电脑打开 B 提供的主管端或员工端登录链接，使用同一套台账。B 的主管在「知识与团队 → 员工账号」录入姓名、创建账号并分配车间，在「作为服务器，发放接入」复制两种入口链接。员工可在本机 DSH 右上角点「员工登录」，验证并保存企业员工端链接。以后从右上角可直接打开企业登录页。C 上传报告和附件、提交异常、查询回执。B 保存原件并在后台识别，A 审核冲突或相似事项。A、C 直接读取已经写入 B 的事项及处理记录。
- **本机 DSH**中可在「远程知识库」配置 B 的地址和设备密钥，按授权查文件、下原件，让小质引用远程正文。主管在 B 的「作为服务器，发放接入」复制实际接入地址并发放或撤销密钥。接入端先「测试地址」，再粘贴对应密钥并「连接并读取目录」。单独上传到本机工作台的业务记录属于本机库。要提交到企业库，使用「打开 B 的员工工作台」。
- 员工提交附件、原始导入批次与受控知识文件按业务用途管理。主管在 B 发布文件版次并配置员工阅读范围后，已生效的共享资料才进入员工端文件检索。

#### 手机使用

安装包同时提供电脑和手机布局。在能打开 DSH Web 工作台的移动客户端中，打开「全质开源质量平台」即可。也可用 iOS Safari 或 Android Chrome 直接打开 B 发放的员工端或管理端 HTTPS 链接。员工和主管使用 B 上各自的账号，文件、事项及审批写入同一台服务器。

手机顶部的「菜单」展示当前角色的页面。员工可上报异常、提交手机相册或文件中的证据、查看审批进度与现行文件。主管可查看质量待处理、处理审批、维护带教档案。小质在窄屏使用全宽面板。

#### 员工上报与交接

已指定企业服务器的设备会引导员工进入企业端。上报表单会显示写入位置，回执包含事项编号和台账名称。当前登录人的草稿与选中的附件保存在该浏览器。网络恢复后打开上报表单继续，重复提交使用原编号归并。已建立事项且证据待传时，可继续补传。独立资料上传可在「数据接入」点击「补传上次资料」。

员工也可在小质输入框旁添加或粘贴 PNG、JPG 照片，再说「帮我上报产品乙装配时发现划伤」，或点「上报」。核对异常现象、车间和产品，补充已知工位、批次和时间，然后确认上报。主管从「质量待处理 → 待分派」打开事项和照片。仅添加照片时，草稿保存在当前浏览器。选择「识图」会在已获授权且支持图片的模型中分析照片，观察结果供员工核对。

员工与主管在顶部「提醒」确认接收、打开事项。A级异常 30 分钟仍无人确认时会标记升级。分派、退回补证、验收、临期和超期提醒根据共享台账更新。打开平台时约每 10 秒读取提醒。

#### 模型读取与服务器迁移

「系统设置 → 模型数据权限」默认仅本地检索和台账。主管确认企业允许 DSH 配置的模型服务处理业务资料后，可开启模型处理。此模式下，问答、识别和文件编制可能发送匹配片段、业务记录或模板给该服务。建议按企业要求配置自有模型服务或保留仅本地模式。问答引用会标记匹配文件的版次、适用产品与工序。

主管在「数据管理 → 服务器迁移备份」输入独立口令创建迁移包。人员账号与代理关系经过加密，普通业务备份保留原有格式。新服务器在本机「从备份还原」输入迁移口令，员工可用原账号登录。还原后重新配置模型数据授权与接口密钥。迁移口令与备份文件应分开保管。

「员工成长中心」从当前服务器读取人数、可检索资料、带教目标与成员档案。「插件架构」和「系统设置」的审计卡片可展开最近 10 条，原始记录由服务器按保留期归档。带教与审计区在前台每 15 秒更新，从后台返回时会立即检查。

#### B 的 HTTPS 部署

可以让 DSH 用证书直接提供 HTTPS。例如把下面命令中的网卡地址、内网域名和证书文件替换为 B 的实际配置。证书须被 A、C 设备信任。

    dsh web --no-open --host 10.0.0.20 --port 8443 --public-url https://quality.example:8443 --trusted-host quality.example:8443 --tls-cert server-chain.pem --tls-key server-key.pem

也可以让 HTTPS 反向代理终结 TLS，DSH 绑定环回地址。代理保留外部 Host，覆盖 Forwarded 相关头和 X-Forwarded-Proto。仅在 B 配置 QIP_REMOTE_KB_TLS_PROXY，填 DSH 实际看到的代理连接地址，多个地址用逗号分开。通过部署约束保证 DSH 的 HTTP 监听端口只对该代理及 B 本机开放。

#### 共享知识库 API

接口统一位于 /qip-real-workbench/api/kb-federation/v1，发送 Authorization: Bearer 后跟 B 颁发的设备密钥。

| 接口 | 用途 |
| --- | --- |
| GET /health | 无须密钥，测试接口连通性和签核是否已启用 |
| GET /meta | 获取协议版本、B 的实例身份、设备绑定账号、适用范围及到期时间 |
| GET /documents?q=&limit=20&offset=0 | 分页查可读文件，支持名称、目录、编号，另可按 product、process 筛选 |
| GET /search?q= | 在授权范围内全文检索，返回带版次的原文片段 |
| GET /documents/{id} | 以附件方式流式下载原件，每次重新检查文件现行状态与权限 |

业务系统结构化推送沿用前述 intake/records 接口及其独立的写入令牌。知识库密钥仅用于上表的读取接口。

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
- 手动备份可在「管理备份」中下载或清理。还原前自动备份保留最近 5 份。签核启用后的私有对话随备份保存，在新机还原后按原成员重新绑定员工账号。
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

改了 **Host 半**（`index.js / host.cjs / agent-host.cjs / llm-bridge.cjs / db.cjs / tools-dsh.cjs / src/**`）需要重装一次插件让它重新加载：
`plugin_manager` → `remove_bundle(qip-real-workbench)` → `install_bundle(<本目录绝对路径>)`。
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
3. 数据默认只存本机（`~/.dsh/qip-real-workbench/`），企业部署时可由一台 B 服务器集中存储，员工和主管用各自的签核账号访问同一份台账。
4. 报告是 Word/Excel 二进制文件，PDF 需要另用 Office/WPS 另存（未内置 PDF 引擎）。
5. 页面用 iframe 承载（同源），与 Harness 主题相互独立，不跟随深色模式。



