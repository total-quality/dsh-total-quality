<p align="center"><img src="icon.svg" width="72" height="72" alt="Quanzhi"></p>

<h1 align="center">Quanzhi Open-Source Quality Platform</h1>

<p align="center">Manufacturing quality management in DeepSeek Harness</p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

Quanzhi connects shop-floor reporting, quality analysis, reviews, and controlled documents. Employees can report defects and attach photos or files from a computer or phone. Quality engineers can trace affected batches and inspect measurements. Supervisors assign work and review evidence in the same case.

![Quanzhi manager dashboard](docs/preview/manager-desktop.png)

## Getting started

Download `qip-real-workbench-2.0.53.tgz` from the [latest release](https://github.com/total-quality/dsh-total-quality/releases/latest) and install it in the DSH Web profile. Open **全质开源质量平台** in the sidebar. Choose an empty workspace for company records or load sample data for a trial.

```sh
dsh plugin --profile web add https://github.com/total-quality/dsh-total-quality/releases/download/v2.0.53/qip-real-workbench-2.0.53.tgz
```

## What you can do

- Report quality issues with photos, assign follow-up work, and review corrective actions.
- Import measurements and defects, run SPC and capability analysis, and export Word or Excel reports.
- Publish controlled document revisions with effective dates and employee reading scopes.
- Ask Xiaozhi to list authorized documents, cite their contents, or prepare an incident report with photos for submission.
- Draft quality manuals and procedures from enterprise templates and survey data.

The mobile interface is the responsive web layout of the DSH plugin. For a shared deployment, run DSH Web and the plugin on an internal server and issue role-specific HTTPS links. Employees can open the same employee link in a desktop or phone browser and sign in to submit reports against the same records. AI features use the model configured in DSH and the enterprise's model data permissions.

[Installation guide (Chinese)](安装说明.md) · [Enterprise setup (Chinese)](docs/enterprise-onboarding.md) · [MIT license](LICENSE.md)
