<p align="center"><img src="icon.svg" width="72" height="72" alt="Quanzhi"></p>

<h1 align="center">Quanzhi Open-Source Quality Platform</h1>

<p align="center">Manufacturing quality management in DeepSeek Harness</p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

Quanzhi connects shop-floor reporting, quality analysis, reviews, and controlled documents. Employees can report defects and attach photos or files from a computer or phone. Quality engineers can trace affected batches and inspect measurements. Supervisors assign work and review evidence in the same case.

![Quanzhi workspace](docs/preview/manager-desktop.png)

## Getting started

Enter `dsh-total-quality` in DSH’s Add Plugin dialog to install the latest npm version. The GitHub release also provides an installable bundle.

Download `qip-real-workbench-2.0.59.tgz` from the [latest release](https://github.com/total-quality/dsh-total-quality/releases/latest) and install it in the DSH Web profile. Open **全质开源质量平台** in the sidebar. Choose an empty workspace for company records or load sample data for a trial.

```sh
dsh plugin --profile web add https://github.com/total-quality/dsh-total-quality/releases/download/v2.0.59/qip-real-workbench-2.0.59.tgz
```

## What you can do

- Record quality issues, assign follow-up work, and review corrective actions.
- Import measurements and defects, run SPC and capability analysis, and export Word or Excel reports.
- Publish controlled document revisions with effective dates.
- Ask Xiaozhi to find and cite documents or analyze a quality issue.
- Draft quality manuals and procedures from enterprise templates and survey data.

Open the unified workspace from the DSH sidebar on the computer running DSH. The layout adapts to narrow windows. AI features use the model configured in DSH and the organization’s model data permissions.

[Installation guide (Chinese)](安装说明.md) · [Workspace and data migration (Chinese)](docs/enterprise-onboarding.md) · [MIT license](LICENSE.md)
