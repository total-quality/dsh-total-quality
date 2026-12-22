<p align="center"><img src="icon.svg" width="72" height="72" alt="Quanzhi"></p>

<h1 align="center">Quanzhi Open-Source Quality Platform</h1>

<p align="center">A manufacturing quality workspace for DeepSeek Harness</p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong> · <a href="https://www.q-up.com.cn/">Official website</a></p>

Quanzhi brings issue tracking, production measurements, supplier and R&D records, and quality management system (QMS) documents into DeepSeek Harness (DSH). Start with an out-of-tolerance measurement or a rejected batch, assign corrective work, and review the evidence in the same workspace.

## Getting started

**The main branch contains version 2.0.73 for local workspaces.** Each quality tool starts a separate Xiaozhi conversation. This revision also fixes control charts, Beijing timestamps, sample approval dates, and sample removal. For these changes, [download the source](https://github.com/total-quality/dsh-total-quality/archive/refs/heads/main.zip) and [install it locally](本机独立安装说明.md). The chat instructions below use a previously published package.

Report a quality issue in your own words or attach a complaint or photo. Xiaozhi prepares an editable draft and checks for similar incidents. Review the fields and confirm to create the issue, or fill in the form yourself. The editable incident time comes from the attachment when available. Otherwise it defaults to the moment you asked Xiaozhi to prepare the draft, or the time of confirmation for a manual report. All times are shown in Beijing time.

### Install from a DeepSeek Harness chat

Open a new chat in Standard mode in the DSH window where you want to use Quanzhi. Cloning the repository or running `npm install` alone will not register the sidebar entry. Paste the following message into the chat.

```text
Use plugin_manager in the current DSH profile to install and enable 全质开源质量平台.
Check all list_bundles pages for qip-real-workbench and dsh-total-quality first.
If one is installed, enable that bundle and its entry. If both are installed, stop and tell me.
Only if neither is installed, use install_bundle to install and enable this GitHub release
https://github.com/total-quality/dsh-total-quality/releases/download/v2.0.63/qip-real-workbench-2.0.63.tgz
If the GitHub connection or download fails, check both bundles again.
Only if neither is installed, use install_bundle to install and enable dsh-total-quality@2.0.63.
Check all relevant list_plugins pages and report the installed version, activation status, any error and whether a restart is needed.
```

- **Manual installation** — For a new installation, open **Plugins → Add Plugin** and enter `dsh-total-quality@2.0.63`. Choose one channel only. Keep any newer version you already have.
- **Verification** — Click **全质开源质量平台** in the DSH sidebar and check that the [welcome screen](安装说明.md#安装成功后的界面) or Today workspace opens. Save your work and restart DSH if prompted.
- **Missing sidebar entry** — Check both the bundle and its individual plugin entry. For npm version 2.0.60, update through the same channel to 2.0.61 or a newer compatible release. See the [troubleshooting guide in Chinese](安装说明.md#侧栏没有全质开源质量平台).

### First use

1. On the welcome screen, choose **体验示例** for sample records or **开始使用** for a blank workspace. Use the profile menu to configure your organization and manage business data.
2. From Today, click **报一件事** to report an issue. Enter its batch, observations, and evidence, then open the record in Issues to assign and track corrective work.

Saving a company name replaces the default workspace title in the header. Keeping the sample name preserves the original title.

Starting with v2.0.61, save your work and confirm the update in the top right when a new version is available. The plugin installs from its original channel and reopens the current module on DSH hosts with live reload. Restart DSH if prompted.

![Today workspace with the quality briefing, report-issue buttons, metrics, and open actions](docs/preview/today-workbench.png)

*Screenshots show the v2.0.60 interface with sample records in an isolated workspace.*

## Features and screenshots

### Daily work and issue tracking

Today summarizes new and open cases, improvement work, measurement yield, and upcoming reviews. Its briefing uses data from the local workspace. The Issues page provides status and severity filters, search, and a record of assigned work, attachments, and actions. Open a case to ask Xiaozhi for root-cause analysis or escalate it to an 8D project.

![Issues page with status filters, search, and a prioritized list of cases](docs/preview/quality-matters.png)

### Supplier and R&D quality

The supplier workspace covers supplier files, incoming inspections, and AI questions scoped to one supplier or all supplier materials. The R&D workspace separates project records from the R&D AI assistant. Create projects, upload trial or verification documents, and organize them into subfolders. Each supplier and project starts with a General Materials folder.

![R&D workspace with numbered projects, the General Materials folder, and sample files](docs/preview/rd-quality-assistant.png)

<details>
<summary>Supplier quality workspace</summary>

![Supplier page with supplier files, incoming inspection, and AI assistant tabs](docs/preview/supplier-quality-assistant.png)

</details>

### Knowledge library and QMS documents

Organize uploaded documents by folder and revision. Ask Xiaozhi to locate current documents or cite relevant passages. Review the issue-extraction results on eligible uploads to follow up on anomalies.

Complete the QMS questionnaire with the certification type and product scope, then generate a quality manual or procedures. Generation uses a suitable uploaded enterprise template when available and falls back to a bundled template. Preview the output, download it as a Word document, and review flagged items against the source before approval.

![Quality manual page with the QMS survey summary, generated documents area, and applicable enterprise originals](docs/preview/qms-manual.png)

### AI assistants and analysis

| Entry | What you can do |
| --- | --- |
| Xiaozhi | Look up documents, organize records, and analyze a case in context. |
| Ask a Question | Open the expert directory to ask a general question or choose a specialist area. Zheng Wei’s assistant draws on 547 Q&As across 34 topics. Cases refer to companies by role or industry. The bundled references stay out of the company file list. |
| Quality Tool Skills | Analyze measurements with SPC and process capability, or use gauge R&R, FMEA, DOE, and Pareto analysis. |
| Report Center | Generate reports from workspace records and export supported results to Word or Excel. |
| Mobile Layout Preview | Preview narrow-screen layouts for Today, the AI assistant, and issue reporting from the Help menu. |

<details>
<summary>Expert directory screenshot</summary>

![Expert directory with circular portraits, profiles, and a question box](docs/preview/expert-questions.png)

</details>

## Model connection and data

- The plugin uses the model service configured in DSH. Open **Help → System Settings → Test Connectivity** to test it. If it fails, check the model configuration, sign-in, and network in DSH, then run the test again.
- Review model data permissions in System Settings. AI answers and drafting use the model service. Recordkeeping, file imports, and local statistics work independently.
- The default data directory on the DSH computer is `~/.dsh/qip-real-workbench/data/`. In Data Management, you can validate Excel or CSV imports, remove sample records, and back up or restore business data.

[Installation guide (Chinese)](安装说明.md) · [Workspace and migration (Chinese)](docs/enterprise-onboarding.md) · [Technical reference (Chinese)](docs/technical-reference.md)

[GitHub releases](https://github.com/total-quality/dsh-total-quality/releases/latest) · [npm package](https://www.npmjs.com/package/dsh-total-quality) · [Issues](https://github.com/total-quality/dsh-total-quality/issues) · [MIT license](LICENSE.md)
