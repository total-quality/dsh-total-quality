<p align="center"><img src="icon.svg" width="72" height="72" alt="全质开源质量平台"></p>

<h1 align="center">全质开源质量平台</h1>

<p align="center">面向中小制造企业的开源质量工作台 · DeepSeek Harness 插件</p>

<p align="center">
  <a href="https://github.com/total-quality/dsh-total-quality/releases/latest"><img src="https://img.shields.io/github/v/release/total-quality/dsh-total-quality?style=flat-square&amp;logo=github&amp;label=release&amp;labelColor=12213B&amp;color=2458B3" alt="最新版本"></a>
  <a href="安装说明.md"><img src="https://img.shields.io/badge/docs-installation-287BE0?style=flat-square&amp;labelColor=12213B" alt="安装说明"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-MIT-16886B?style=flat-square&amp;labelColor=12213B" alt="MIT 许可证"></a>
  <a href="https://github.com/total-quality/dsh-total-quality/stargazers"><img src="https://img.shields.io/github/stars/total-quality/dsh-total-quality?style=flat-square&amp;logo=github&amp;label=stars&amp;labelColor=12213B&amp;color=AD722A" alt="GitHub Stars"></a>
</p>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<p align="center">
  <a href="#项目概览">项目概览</a> · <a href="#快速上手">快速上手</a> · <a href="#业务场景">业务场景</a> · <a href="#功能特性">功能特性</a> · <a href="#工作台与数据">工作台与数据</a> · <a href="#版本发布">版本发布</a>
</p>

## 项目概览

全质把制造现场的异常上报、质量分析、任务分派、审批和文件查阅放进同一个 DSH 插件。员工可在电脑或手机上报异常并附上照片或文件。质量工程师可查询同一批次的测量、质量问题和检验标准。主管在原事项上分派、退回补证或复核，员工在自己的工作台查看处理进度。

| 谁在用 | 日常操作 |
| --- | --- |
| 班组人员、检验员 | 上报异常、补传证据、导入测量或缺陷数据、查看待办和适用于本岗位的现行文件。 |
| 质量主管、质量工程师 | 核对异常线索和相似事项，安排整改，查看 SPC 与能力指数，复核措施并跟进 8D。 |
| 研发、工艺、采购 | 跟踪研发验证和试产问题，整理 DFMEA，查来料批次及供应商资料。 |
| 体系、培训负责人 | 维护文控版次与阅读范围，根据体系调研和企业模板编制草稿，记录带教和考核。 |

![全质工作台首页，展示质量晨报、风险与在办指标](docs/preview/manager-desktop.png)

## 快速上手

在 DSH 的「添加插件」中输入 `dsh-total-quality`，即可从 npm 安装最新版。也可以通过 GitHub 安装包安装。

1. 在 [发布页](https://github.com/total-quality/dsh-total-quality/releases/latest) 下载 `qip-real-workbench-2.0.59.tgz`，添加到 DeepSeek Harness 的 Web 插件配置。装好后打开侧栏 **「全质开源质量平台」**。
2. 首次打开可选择「开始使用」建立空白台账，或在试用环境选择「体验示例」。在「我 → 企业设置」录入公司、车间和产品，再从数据管理下载导入模板。
3. 验证最小流程时，先上报一条异常，打开事项详情，核对责任人、证据和进度。操作路径见[工作台使用与数据迁移](docs/enterprise-onboarding.md)。

DSH Web 版可以直接安装：

```sh
dsh plugin --profile web add https://github.com/total-quality/dsh-total-quality/releases/download/v2.0.59/qip-real-workbench-2.0.59.tgz
```

[完整安装说明](安装说明.md) · [本地开发和自检](CONTRIBUTING.md)

## 业务场景

### 登记异常并跟进整改

从「今天」或「事项」点「报一件事」，填写现场情况、产品、车间及批次。事项详情可登记责任人、更新整改状态、查看历史附件或发起验收。

### 从测量波动追到处理记录

把巡检或来料测量表导入数据管理，预检特性编号、规格和测量列后再确认。原始文件归档，统计按台账中的特性和时间窗口计算。发现控制图判异后，可在事项里打开小质做根因分析，并继续查原始测量、历史事项或现行作业要求。需立项时，可将事项升级为 8D 项目。

### 查现行作业要求，编制体系文件

在企业知识库上传作业指导书，维护文件编号、版次、生效日期及适用范围。小质能根据提问判断该列出文件目录、查阅文件正文还是解答通用问题，并引用查到的适用原文。

体系人员可把企业知识库里的手册和程序文件作为模板，结合已保存的体系调研和企业设置生成 Word 草稿。缺少适用的企业原件时，使用所选体系的平台模板。平台模板仅用于生成。生成结果在相应的「已生成」列表预览、下载或删除。提交前可对照原模板复核章次、职责、数据和附件引用。

## 功能特性

| 模块 | 能做什么 |
| --- | --- |
| 事项、审批和改进 | 登记质量问题、分派与复核、跟进 8D、生成处理报告，可查看审批意见与历史。 |
| 统计和数据管理 | 导入 Excel/CSV 测量、问题和质检数据，使用控制图、判异与 Cpk/Ppk 等统计工具，导出 Word/Excel。 |
| 小质和专业助手 | 小质可按当前页面回答、引用资料和分析事项。研发质量助手、供应商质量助手和专家团各自提供对应的问答入口。 |
| 企业知识库与体系文件 | 管理原件、索引、版次和适用范围，根据适用原件生成手册和程序文件。 |
| 数据管理 | 支持业务数据源、历史资料复核和业务备份恢复。 |

模型问答和体系文档编制使用 DSH 提供的模型服务。常规台账、导入、统计和权限操作可独立使用。小质的麦克风按钮在停止录音后把识别结果填进输入框，首次使用会下载中文识别模型。

## 工作台与数据

从 DSH Web 侧栏打开全质工作台。窄窗口下可通过顶部「菜单」进入各页面，「帮助 → 移动端适配」提供手机界面预览。

[工作台使用与数据迁移](docs/enterprise-onboarding.md)

## 版本发布

- [下载最新版](https://github.com/total-quality/dsh-total-quality/releases/latest)
- [原版仓库 dsh-total-quality-o1](https://github.com/total-quality/dsh-total-quality-o1)
- [反馈问题与建议](https://github.com/total-quality/dsh-total-quality/issues)
- [技术参考](docs/technical-reference.md) · [MIT 许可证](LICENSE.md)

界面截图来自独立的示例台账。
