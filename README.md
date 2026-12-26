<p align="center"><img src="icon.svg" width="72" height="72" alt="全质开源质量平台"></p>

<h1 align="center">全质开源质量平台</h1>

<p align="center">面向制造企业的开源质量工作台 · DeepSeek Harness 插件</p>

<p align="center">
  <a href="https://github.com/total-quality/dsh-total-quality/releases/latest"><img src="https://img.shields.io/github/v/release/total-quality/dsh-total-quality?style=flat-square&amp;logo=github&amp;label=release&amp;labelColor=12213B&amp;color=2458B3" alt="最新版本"></a>
  <a href="https://www.npmjs.com/package/dsh-total-quality"><img src="https://img.shields.io/npm/v/dsh-total-quality?style=flat-square&amp;logo=npm&amp;label=npm&amp;labelColor=12213B" alt="npm 版本"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-MIT-16886B?style=flat-square&amp;labelColor=12213B" alt="MIT 许可证"></a>
</p>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a> · <a href="https://www.q-up.com.cn/">全质官网</a></p>

<p align="center">
  <a href="#快速上手">快速上手</a> · <a href="#功能与界面">功能与界面</a> · <a href="#模型与业务数据">模型与业务数据</a> · <a href="#飞书接入">飞书接入</a> · <a href="#使用资料">使用资料</a>
</p>

从一条尺寸超差或一批来料不良开始，在同一个工作台登记异常、分派整改、核对测量和现行文件，再复核处理结果。全质把这条质量工作流程带进 DeepSeek Harness（DSH）。质量工程师也可以用它管理供应商和研发资料，体系人员可以用企业模板编制手册和程序文件。

## 快速上手

**当前源码为 2.0.73 本机版。** 企业文件和事项在本机管理。质量工具切换时，小质会新开对话并填入当前工具的问题。此版本也修复了控制图绘制、北京时间显示、示例审批时间和示例数据清理。

如需从源码安装，请[下载当前源码](https://github.com/total-quality/dsh-total-quality/archive/refs/heads/main.zip)，解压后按[本机源码安装](本机独立安装说明.md)操作。下方对话指令使用 2.0.73 正式发布包。

### 在 DeepSeek Harness 对话中安装

首次安装，或输入 `安装 https://github.com/total-quality/dsh-total-quality` 后左侧没有入口，请在要使用全质的 DSH 窗口新建**标准模式**对话，复制下面整段发送。只下载源码或运行 `npm install` 不会添加侧栏入口。

```text
请用当前 DSH 的 plugin_manager 安装并启用「全质开源质量平台」。
分页查 list_bundles，找 qip-real-workbench 和 dsh-total-quality。
只装了一份就检查并启用原包及其条目。两份都有请停下并告知我。
两者都未安装时，才用 install_bundle 安装并启用下方的 GitHub 发布包。
https://github.com/total-quality/dsh-total-quality/releases/download/v2.0.73/qip-real-workbench-2.0.73.tgz
若 GitHub 连接或下载失败，重新确认两个包都未安装后，改用 install_bundle 安装并启用 dsh-total-quality@2.0.73。
请分页核对 list_plugins 中的条目是否已加载，告诉我版本、是否需要重启。如有失败，请给出具体错误。
```

- **手动安装**　如果当前对话无法管理插件，且还没安装全质，可在「插件」→「添加插件」输入 `dsh-total-quality@2.0.73` 并确认。两种方式选一种即可，已装新版无需降级。
- **检查安装结果**　展开 DSH 左侧栏，点击「全质开源质量平台」，能打开[欢迎页](安装说明.md#安装成功后的界面)或「今天」工作台即可。若提示需要重启，先保存工作再重启 DSH。
- **找不到入口**　如果 DSH 显示已安装却没有入口，尤其是 npm 版 2.0.60，请按[侧栏入口排查](安装说明.md#侧栏没有全质开源质量平台)检查。

### 第一次使用

1. 选择「体验示例」试走流程，或选择「开始使用」建立空白台账。正式使用时，在右上角「我」进入企业设置和数据管理，再按需上传本企业的资料。
2. 从「今天」点击「报一件事」。以某批轴套尺寸超差为例，登记批次、实测值和现场证据，再到「事项」分派责任、记录措施并跟进验收。

保存正式公司名称后，左上角会显示公司名。沿用预填名称时显示「全质开源质量平台」。

从 v2.0.61 起，发现新版时请先保存编辑内容，再点击右上角的更新按钮。插件会从原渠道安装，支持热加载时自动回到原模块。出现重启提示时，重启 DSH 即可。旧版入口消失时可按[安装说明](安装说明.md)恢复。

[完整安装说明](安装说明.md) · [工作台使用与数据迁移](docs/enterprise-onboarding.md)

![今天工作台，展示小质质量晨报、蓝色报事入口、质量指标、在办事项与待审批](docs/preview/today-workbench.png)

*本文截图来自 v2.0.60 的实际界面，使用独立演示台账。*


### 报一件事

「事项」按北京时间显示提交时间，另列异常发生时间。小质优先从附件中读取明确的发生时间。没有附件或未识别到具体时间时，默认使用点击「让小质整理」的时间。自己填表时默认使用确认登记的时间。手动改过的时间优先。本机事项以首次登记时间为准。补录历史异常不会把提交时间改成发生时间。

在「今天」点击「报一件事」，用自己的话描述异常，也可以直接上传客户反馈或粘贴截图。点击「让小质整理」后，核对产品、车间、批次、不良数量、涉及总数、等级、判定基准和现场措施。可以修正内容或留空未知项，最后点击确认登记。选择「我自己填表」可跳过模型处理。

支持 DOCX、XLSX、PPTX、PDF、TXT、CSV、MD、JPG 和 PNG。每份不超过 10 MB，每条事项最多 20 份附件。一次可整理 10 份文档（合计 10 MB）和 4 张图片。识图需要支持图片的模型，扫描件可提供截图。模型数据权限关闭时仅在本机提取文字。确认登记后，附件保存在本机，可从事项详情中查看。

## 功能与界面

### 今天与事项

「今天」汇总近 7 天新发问题、未关闭问题、改进项目、测量合格率与待审批事项。小质晨报基于本机台账计算。在「事项」可按进度、等级和关键词查找记录，先处理优先级较高的问题。

打开单条事项可以核对批次、附件、责任人与处理记录，请小质分析可能的根因。复杂问题可升级为 8D 项目，跟踪整改和验证。

![事项页，展示状态筛选、搜索和带等级与期限的事项清单](docs/preview/quality-matters.png)

### 供应商与研发质量

- **供应商质量管理助手**提供「供应商及资料」「来料检验」「供应商管理 AI 助手」。按供应商归档检验规范和质量资料，查看来料检验记录，按选定供应商或全部供应商资料提问。
- **研发质量助手**提供「研发项目及资料」「研发 AI 助手」。建立项目、上传试产记录或验证计划、按子目录归档，再按项目资料提问。研发项目和供应商都提供「综合资料」目录。

![研发项目及资料页，展示研发项目一至三、综合资料和项目文件](docs/preview/rd-quality-assistant.png)

<details>
<summary>查看供应商质量管理助手截图</summary>

![供应商界面，展示供应商列表、资料目录、来料检验和供应商管理 AI 助手入口](docs/preview/supplier-quality-assistant.png)

</details>

### 企业知识库与体系文件

- **企业知识库**按目录组织企业上传的文件，维护原件、版次和有效状态。可用小质查找现行文件与引用原文。上传后可在「事项识别」查看识别结果，核对待复核的异常。
- **质量手册与程序文件**从「体系文件」进入。先填写体系调研，确认认证类型和覆盖产品，再运行对应的一键生成。存在适用的企业上传模板时优先使用企业模板。缺少适用企业模板时，生成流程使用平台内置模板。已生成文件可以预览和下载 Word，审核时可对照调研、原件和待核对项。

![质量手册页，展示体系调研摘要、已生成文件区域和适用企业原件](docs/preview/qms-manual.png)

### 小质、专家团与质量工具

| 入口 | 使用方式 |
| --- | --- |
| 小质 | 从右上角打开助手，结合当前事项或企业资料，查文件、整理记录和分析线索。 |
| 问问题 | 从「知识与团队」打开专家团，进入综合问答或选择专家方向。郑伟老师的 AI 分身内置 34 个主题、547 条问答，案例以行业或角色代称企业，保留嘉宾和资料补充的标注。问答仅供专家检索，不出现在企业知识库文件列表中。 |
| 质量工具 Skill | 对导入的测量使用 SPC 控制图、过程能力分析和量具 R&R，也可开展 FMEA、DOE 或帕累托分析。 |
| 报表中心 | 按台账生成质量报告与统计结果，按对应功能导出 Word 或 Excel。 |
| 移动端适配 | 从「帮助」查看「今天」、AI 助手和现场报事的窄屏界面预览。 |

<details>
<summary>查看专家团截图</summary>

![问问题页面，展示圆形专家头像、专业简介和提问输入框](docs/preview/expert-questions.png)

</details>

## 模型与业务数据

- **模型接入**复用 DSH 当前可用的模型服务。安装后可在「帮助 → 系统设置 → 测试连通性」测试。失败时可先在 DSH 终端排查模型配置、登录状态和网络，再返回重试。
- **模型数据权限**可在系统设置查看。问答和 AI 文档编制使用模型服务，常规台账、数据导入和本地质量统计可直接使用。
- **业务文件与备份**默认存放在运行 DSH 的电脑上，目录为 `~/.dsh/qip-real-workbench/data/`。「我 → 数据管理」提供 Excel/CSV 导入预检、示例清理以及业务备份和还原。

## 飞书接入

[下载全质开源质量平台接入飞书图文教程（Word，8 页）](docs/feishu-onboarding.docx?raw=true) · [查看手机端图文指南](https://www.q-up.com.cn/?guide=feishu&part=mobile)

已接入全质网页版的企业，手机端操作见教程第 7–8 页。新企业自助接入仍在测试，前六节供已获测试资格的管理员使用。员工无需安装 DSH。

1. **手机打开全质**　切换到与电脑相同的飞书企业和账号，从「更多 → 工作台」搜索「全质开源质量平台」。底部已有「工作台」时可直接打开。
2. **管理员配置**　在[飞书开放平台](https://open.feishu.cn/app)打开原应用的「网页应用」，将可用的桌面端主页完整复制到移动端主页。保留原路径和端口，不要填入登录回调地址。修改后保存，创建并发布新版本，核对员工可用范围。需要固定到底部时，在[飞书管理后台](https://www.feishu.cn/admin)的「企业设置 → 企业文化 → 功能配置 → 客户端导航栏配置」中单独编辑「移动端」导航，选择已安装的全质应用并保存。
3. **查看同事进度**　手机端从「今天」上报，在「事项」查看个人台账。进入「我的 → 报表中心 → 同事」可看本企业的新上报及随单附件。同企业成员均可修改、删除、恢复报表，操作留痕。历史事项保持原有可见范围。

## 使用资料

- [全质官网与平台帮助](https://www.q-up.com.cn/)
- [安装说明](安装说明.md) · [工作台使用与数据迁移](docs/enterprise-onboarding.md) · [技术参考](docs/technical-reference.md)
- [GitHub 发布包](https://github.com/total-quality/dsh-total-quality/releases/latest) · [npm 包](https://www.npmjs.com/package/dsh-total-quality) · [原版仓库](https://github.com/total-quality/dsh-total-quality-o1)
- [提交问题与建议](https://github.com/total-quality/dsh-total-quality/issues) · [贡献指南](CONTRIBUTING.md) · [MIT 许可证](LICENSE.md)
