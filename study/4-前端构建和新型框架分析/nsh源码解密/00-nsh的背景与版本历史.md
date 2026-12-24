# nsh 的背景与版本历史

2026 年 10 月 14 日，项目 `yf` [首次提交](https://github.com/longbridge/nsh/commit/9e15fb89b2a025579dc3389aa212f06d1dd044a7)，标题是：

> Initial commit: yf, a React Native-like framework in Rust

次日[改名 native-shell](https://github.com/longbridge/nsh/commit/761e25e2d398713c461832a91d26826978b9b91b)，简称 nsh。第四天发布 0.1.0，支持 iOS、Android、macOS、Windows、Linux 和网页。70 天后发布 0.11.0，有八个后端、5500 多个星标。

长桥此前在相关项目上已积累两年多。

> 数据取自 2026-12-24，来源是 GitHub 提交记录、发布说明和 nsh 官方文档。

## 1. 前身

长桥（Longbridge）开发证券交易软件。行情界面更新频繁，且需要长时间运行。

[官方说明](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/comparison.md#L20)：为避免 Electron 的内存、启动和帧率开销，长桥选用 GPUI，即 Zed 编辑器使用的 Rust GPU 界面库。之后的演进：

```mermaid
flowchart TB
    A["Longbridge Pro<br/>用 GPUI 写的桌面交易软件"] --> B["GPUI Component<br/>从中沉淀出的组件库"]
    B --> C["GPUI Kit<br/>拆出无样式的基础层"]
    C --> D["GPUI Shell<br/>发布后还能用 JS 加插件"]
    D --> E["手机端插件层"]
    E --> F["nsh<br/>改用各平台的原生视图"]
```

- **组件库**：交易软件的组件具有通用性，因此开源。
- **无样式基础层**：其他团队的设计不同，只能复制组件修改。行为与外观拆分后可直接复用。
- **GPUI Shell**：Rust 程序修改后需重新编译。加入小型 JS 引擎后，新面板以脚本下发。
- **nsh**：GPU 自绘在手机上缺少系统的文字选择、输入法和无障碍，因此[改用平台视图](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/index.md#L101)。

| nsh 的特点 | 来源 |
| --- | --- |
| 可嵌入其他应用 | 最初是插件层 |
| 签名、沙箱、能力限制 | 插件由第三方编写 |
| `nsh/base` 只含行为 | GPUI Component 的用户需要复制组件改样式 |
| 重视高频刷新 | 用于显示行情 |

## 2. 关键节点

**前身项目**

| 时间 | 事件 |
| --- | --- |
| 2024-06 | GPUI Component 仓库创建 |
| 2026-09-03 | [0.6.0](https://github.com/longbridge/gpui-kit/releases/tag/v0.6.0) 改名 GPUI Kit，拆出无样式层，加入 GPUI Shell |
| 2026-09-24 | GPUI Fast 仓库创建，用于优化 GPUI 渲染 |

**nsh**

| 时间 | 版本 | 内容 |
| --- | --- | --- |
| 10-14 | 首次提交 | API 仿 React Native，信号用 SolidJS，只支持苹果平台 |
| 10-15 | 改名 nsh | 加入沙箱、能力限制和签名包 |
| 10-16 至 17 | — | 加入网页、Linux、macOS、Windows 后端 |
| 10-17 | [0.1.0](https://github.com/longbridge/nsh/releases/tag/v0.1.0) | 首个公开版本 |
| 10-22 | [0.2.0](https://github.com/longbridge/nsh/releases/tag/v0.2.0) | **放弃 React Native 式 API**；加入 `nsh/base`；主题变量采用 shadcn/ui 命名 |
| 10-26 | [0.3.0](https://github.com/longbridge/nsh/releases/tag/v0.3.0) | 代码编辑器、大表格、可停靠面板、图表 |
| 11-04 | [0.4.0](https://github.com/longbridge/nsh/releases/tag/v0.4.0) | 网页版改用浏览器的 JS 引擎，示例首次加载从 13.03 MB 降到 4.35 MB |
| 11-11 | [0.5.0](https://github.com/longbridge/nsh/releases/tag/v0.5.0) | 终端后端；带签名的应用更新 |
| 11-18 | [0.6.0](https://github.com/longbridge/nsh/releases/tag/v0.6.0) | 原生开关、日期选择、分享面板；修复一个嵌入场景的沙箱漏洞 |
| 11-25 | [0.7.0](https://github.com/longbridge/nsh/releases/tag/v0.7.0) | **包管理**：nshm、`nsh add`；`nsh publish` 发布到应用商店 |
| 12-02 | [0.8.0](https://github.com/longbridge/nsh/releases/tag/v0.8.0) | 应用可接入自己的 GPU 渲染；宣布下一版冻结 API |
| 12-09 | [0.9.0](https://github.com/longbridge/nsh/releases/tag/v0.9.0) | **Rust 和 TSX 统一命名**；自动检查接口兼容 |
| 12-16 | [0.10.0](https://github.com/longbridge/nsh/releases/tag/v0.10.0) | 扩展包：应用可开放接口供第三方编写插件 |
| 12-23 | [0.11.0](https://github.com/longbridge/nsh/releases/tag/v0.11.0) | 降低 CPU 和内存占用，更新只下载变化部分。**本专题的基线** |

0.8.0 宣布从 0.9 起冻结 API，0.10.0 的发布说明仍含不兼容改动。升级前需查看发布说明。

## 3. 三次转向

- **API**：首版仿 React Native，八天后整套替换。nsh 的组件只运行一次，靠信号更新，规则与 React 不同。
- **定位**：10 月 16 日的[提交](https://github.com/longbridge/native-shell/pull/5)称其为“给 AI 生成的原生界面用的外壳”，次日改为面向所有平台。
- **重点**：0.7 之前以增加功能为主，0.8 起转向统一命名、检查兼容、降低占用。

## 4. 影响力

**星标**

| 日期 | 数量 |
| --- | --- |
| 10-30 前后 | 约 890 |
| 11-27 | [3582](https://news.lavx.hu/article/longbridge-nsh-lets-developers-build-apps-with-each-platform-s-native-ui-2026-11-27) |
| 12-24 | 5522 |

第一行由该报道的“近 28 天新增约 2693”倒推。

**活跃度**：70 天合并 5790 个 PR，日均约 80 个；约 280 位贡献者，482 个 fork。早期提交含 Copilot 署名，AI 参与开发的占比未公开。

**使用者**

- **长桥**：已上线。[官方应用目录](https://github.com/longbridge/nsh-showcases/tree/main/apps/longbridge-pro)列出 Longbridge Pro 的资产功能、价格提醒和消息中心。前两项同时用于 iOS 和 Android 版，与桌面共用代码。
- **社区**：目录收录 83 个应用，来自 64 个作者，其中 13 个出自主要作者 huacnlee。类型以 AI 编程工作台、邮件、终端、播放器、数据库客户端为主。
- **ShareX**：发布了[实验版](https://github.com/ShareX/ShareX-Canary)，使用修改过的 nsh 分支。

Longbridge Pro **主体使用 GPUI**，nsh 是其中的嵌入部分。

**外部讨论**：Hacker News 上找到十多条相关投稿，最高 7 分。星标对比：GPUI Kit 2.4 万，React Native 12.7 万。独立的长期使用评测很少。

## 5. 现状

- **技术**：八个后端，已有线上业务使用。
- **时间**：公开两个多月，未到 1.0。
- **生态**：处于起步期，见[生态篇](21-生态.md)。

下一篇：[nsh 是什么](01-nsh是什么.md)
