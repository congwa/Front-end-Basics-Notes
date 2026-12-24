# nsh 源码解密

[nsh](https://nsh.dev/)（Native Shell）是长桥（Longbridge）开源的跨端 UI 框架。界面用 TSX 或 Rust 编写，运行在 iOS、Android、macOS、Windows、Linux、网页和终端。

本专题追踪一行代码 `count.update((c) => c + 1)` 在各平台变成屏幕内容的过程。

## 目录

**公共部分**

| 篇 | 内容 |
| --- | --- |
| [00 背景与版本历史](00-nsh的背景与版本历史.md) | 背景、关键节点、三次转向、影响力 |
| [01 nsh 是什么](01-nsh是什么.md) | 定位、八个后端、与其他方案的区别 |
| [02 架构](02-架构：从点击到挂载指令.md) | 各平台共用的编译、信号、布局、提交 |

**各平台**

| 篇 | 特点 |
| --- | --- |
| [03 Android](03-nsh到Android.md) | 一批指令编码成字节数组，一次 JNI 调用 |
| [04 iOS](04-nsh到iOS.md) | 指令不编码，直接移交主队列 |
| [05 macOS](05-nsh到macOS.md) | 隐形宿主，按需声明多个窗口 |
| [06 Windows](06-nsh到Windows.md) | Direct2D 自绘 |
| [07 Linux](07-nsh到Linux.md) | 用 GTK 控件，布局由 nsh 计算 |
| [08 Web](08-nsh到Web.md) | 引擎编译成 wasm，单线程 |
| [09 终端](09-nsh到终端.md) | 字符格布局，键盘优先 |
| [10 GPUI](10-nsh到GPUI.md) | 仅用于嵌入；附仓库外的平台 |

**交付**

| 篇 | 内容 |
| --- | --- |
| [11 多端打包](11-多端打包.md) | 安装包的组成和生成过程 |
| [12 软件形态](12-软件形态：独立、嵌入、热更新、扩展.md) | 独立应用、嵌入、热更新、扩展包 |

**对比**

| 篇 | 主要区别 |
| --- | --- |
| [13 Electron](13-nsh对比Electron.md) | Electron 自带浏览器，nsh 自带引擎 |
| [14 Tauri](14-nsh对比Tauri.md) | Tauri 的 Rust 是后端，nsh 的 Rust 是界面引擎 |
| [15 shadcn/ui](15-nsh对比shadcn-ui.md) | 主题可共用，组件需重写 |
| [16 React Native](16-nsh对比React-Native.md) | 源码对照：克隆并比较两棵树，对比直接标记节点 |
| [17 Flutter](17-nsh对比Flutter.md) | 源码对照：自绘，对比系统视图 |
| [18 生态](18-生态.md) | 包数量、npm 兼容性、缺口、选型方法 |
| [19 源码评判](19-源码评判.md) | nsh、React Native、Flutter、Tauri 的实现优缺点 |

03 到 10 的结构相同：产物、启动、更新、点击、文字、动画、形态。

## 各平台对照

运行时：

| 端 | 节点 | 界面线程 | 引擎唤醒界面的方式 | 动画节拍 |
| --- | --- | --- | --- | --- |
| Android | `View`，纯布局节点压平 | UI 线程 | 一次 JNI，再切到 UI 线程 | Choreographer |
| iOS | `UIView` | 主线程 | 主队列 | `CADisplayLink` |
| macOS | `NSView` | 主线程 | 主队列，合并唤醒 | 可见窗口的 display link |
| Windows | 自绘树的节点 | `nsh-ui` 线程 | 窗口消息，合并唤醒 | 系统合成器（`DwmFlush`） |
| Linux | GTK 控件 | GTK 主线程 | 主循环任务，合并唤醒 | GTK 帧时钟 |
| Web | DOM 元素 | 页面主线程，与引擎相同 | 同线程调用 | `requestAnimationFrame` |
| 终端 | 若干字符格 | 宿主主循环 | 打标记，循环最多 16 毫秒检查一次 | 主循环按到期时间重画 |
| GPUI | 自绘树的节点 | GPUI 主线程 | 发送闭包，合并唤醒 | GPUI 的窗口帧 |

交付：

| 端 | 独立产物 | 嵌入接口 |
| --- | --- | --- |
| Android | `.apk`、`.aab` | `NshView`，Java / Kotlin |
| iOS | `.ipa` | `NshAppView`，Swift；`AppView`，Rust |
| macOS | `.app`、`.pkg`，支持菜单栏应用 | `AppView`，Rust |
| Windows | 目录、`.zip`、安装程序、`.msix` | `AppView`，Rust |
| Linux | `.tar.gz`、AppImage、Flatpak、deb、rpm | `AppView`，Rust |
| Web | 静态站点，可安装 | `createPlayer`、iframe |
| 终端 | 可执行文件加目录、`.tar.gz` | `AppView`，ratatui |
| GPUI | 无 | `AppView`，GPUI |

## 总体流程

```mermaid
flowchart TB
    TSX["App.tsx"] --> C["nsh 编译器：去类型，JSX 变成 nsh:rt 调用"]
    C --> BC["QuickJS 字节码 bundle.nshc（原生平台）"]
    C --> JS["ES 模块 app.js（Web）"]
    BC --> E["Rust 引擎：信号图、组件、布局、diff"]
    JS --> E
    RS["Rust 写的组件或整个应用"] --> E
    E --> B["MountBatch：一批挂载指令"]
    B --> S["MountSink：每个平台自己实现"]
    S --> P1["iOS：UIKit"]
    S --> P2["Android：View"]
    S --> P3["macOS：AppKit"]
    S --> P4["Windows：Win32 + Direct2D"]
    S --> P5["Linux：GTK 4"]
    S --> P6["Web：DOM"]
    S --> P7["终端：ratatui"]
    S --> P8["GPUI：嵌入用"]
```

引擎只产出指令，例如“创建 4 号视图”“把 4 号的文字换成 1”。平台只执行指令。双方通过 `MountSink` 接口隔离。

## 基线与验证范围

- 版本：**v0.11.0**，提交 `02c8f4f`，2026-12-23 发布。源码链接固定在该提交。
- 本机：macOS（Apple 芯片），未安装 Rust 工具链、完整 Xcode 和 Android SDK。
- 样本：`nsh init` 生成的计数器，含一个数字和一个 Tap 按钮。

| 端 | 验证程度 |
| --- | --- |
| 编译、无窗口测试 | 已运行，取得每次提交的指令清单 |
| Web | 已打包，在 Chrome 无头模式中点击并记录 DOM 变化 |
| 终端 | 已打包，在伪终端中按键，计数正确 |
| macOS | 已打包并检查产物，**未启动应用** |
| Android | 只读源码和预制运行时，**未产出 APK** |
| iOS | 只读源码，**未产出 ipa** |
| Windows、Linux | 只读源码；在 Mac 上打包失败，原因见 11 |
| GPUI | 只读源码 |
| Electron 对比 | 下载官方 45.8.2，测量体积和内存，运行计数器（窗口隐藏） |
| Tauri 对比 | 读 Tauri v2.13.1 和 wry 0.58.2 源码，**未构建** |
| shadcn/ui 对比 | 官方按钮和主题移植到 nsh，在 Chrome 中点击并检查样式；另装一个社区移植版 |
| React Native 对比 | 读 v0.89.1 源码；用正式版渲染器运行示例，统计重跑和克隆次数。C++ 部分未运行 |
| Flutter 对比 | 读 3.50.4 源码；用无窗口测试运行示例，统计重建、布局、绘制次数。未上真机 |
| 生态 | 统计公开数据；41 个 npm 包在 nsh 无窗口环境中逐个运行 |

“实测”指本机运行结果。“官方数据”来自 nsh 文档，未复测。nsh 未到 1.0，行号和细节会随版本变化。
