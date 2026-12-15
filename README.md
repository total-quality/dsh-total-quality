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
  <a href="#快速上手">快速上手</a> · <a href="#功能与界面">功能与界面</a> · <a href="#模型与业务数据">模型与业务数据</a> · <a href="#使用资料">使用资料</a>
</p>

从一条尺寸超差或一批来料不良开始，在同一个工作台登记异常、分派整改、核对测量和现行文件，再复核处理结果。全质把这条质量工作流程带进 DeepSeek Harness（DSH）。质量工程师也可以用它管理供应商和研发资料，体系人员可以用企业模板编制手册和程序文件。

![今天工作台，展示小质质量晨报、蓝色报事入口、质量指标、在办事项与待审批](docs/preview/today-workbench.png)

*本文截图来自 v2.0.60 的实际界面，使用独立演示台账。*

## 快速上手

1. 在 DSH Web 的「添加插件」中输入 `dsh-total-quality`。如果 DSH 显示 2.0.60，或旧版更新后侧栏入口消失，请直接输入 `dsh-total-quality@2.0.61` 安装修复版。通过插件市场或 [GitHub](https://github.com/total-quality/dsh-total-quality/releases/latest) 安装的用户请沿用原渠道，避免同时启用两种安装包。
2. 安装完成后在 DSH 左侧栏打开「全质开源质量平台」。入口暂未显示时，刷新 DSH Web 或重启 DSH。
3. 首次打开选择「体验示例」试走流程，或选择「开始使用」建立空白台账。正式使用时，在右上角「我」进入企业设置和数据管理，再按需上传本企业的资料。
4. 从「今天」点击「报一件事」。以某批轴套尺寸超差为例，登记批次、实测值和现场证据，再到「事项」分派责任、记录措施并跟进验收。

保存正式公司名称后，左上角会显示公司名。沿用预填名称时显示「全质开源质量平台」。

从 v2.0.61 起，发现新版时请先保存编辑内容，再点击右上角的更新按钮。插件会从原渠道安装，支持热加载时自动回到原模块。出现重启提示时，重启 DSH 即可。旧版入口消失时可按[安装说明](安装说明.md)恢复。

通过命令行安装 npm 修复版时，可指定版本号。

```sh
dsh plugin --profile web add dsh-total-quality@2.0.61
```

[完整安装说明](安装说明.md) · [工作台使用与数据迁移](docs/enterprise-onboarding.md)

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
| 问问题 | 从「知识与团队」打开专家团，进入综合问答或选择专家方向。 |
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

## 使用资料

- [全质官网与平台帮助](https://www.q-up.com.cn/)
- [安装说明](安装说明.md) · [工作台使用与数据迁移](docs/enterprise-onboarding.md) · [技术参考](docs/technical-reference.md)
- [GitHub 发布包](https://github.com/total-quality/dsh-total-quality/releases/latest) · [npm 包](https://www.npmjs.com/package/dsh-total-quality) · [原版仓库](https://github.com/total-quality/dsh-total-quality-o1)
- [提交问题与建议](https://github.com/total-quality/dsh-total-quality/issues) · [贡献指南](CONTRIBUTING.md) · [MIT 许可证](LICENSE.md)
