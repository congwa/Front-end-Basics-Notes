# nsh 是什么

nsh 是一个用 Rust 编写的界面引擎，附带 TSX 编译器、八个平台后端和打包工具。

应用描述界面和状态。引擎计算布局和变化，输出一批挂载指令。平台后端用系统控件执行指令。

```tsx
import { mount, signal, Text, View } from "nsh";

function App() {
  const count = signal(0);
  return (
    <View class="flex-1 items-center justify-center gap-4 bg-background">
      <Text class="text-3xl">{count()}</Text>
      <View onPress={() => count.update((c) => c + 1)} role="button" class="bg-primary px-5 py-3">
        <Text class="text-primary-foreground">Tap</Text>
      </View>
    </View>
  );
}

mount(App);
```

## 1. 组成

nsh 由五部分组成：

| 部分 | 内容 | 使用时间 | 代码量 |
| --- | --- | --- | --- |
| 核心和引擎 | 信号图、组件、布局、diff、列表、动画、线程调度 | 运行时 | 41 万行 |
| JS 接口 | QuickJS 绑定，`nsh`、`nsh:rt` 等模块 | 运行时，仅 TSX 应用 | 9 万行 |
| `nsh/base` | 无样式组件：按钮、菜单、表格、编辑器 | 运行时，按需 | 23 万行 |
| 平台后端 | 执行挂载指令，转发输入，测量文字 | 运行时，每个包含一个 | 2 万到 16 万行 |
| CLI 和打包器 | 编译 TSX、开发服务器、测试、打包、签名 | 开发时 | 12 万行 |

代码量统计 v0.11.0 的 `.rs`、`.java`、`.js` 文件，含测试和注释。

各平台后端的代码量：

| Windows | macOS | Linux | Android | iOS | GPUI | Web | 终端 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 15.8 万 | 9.6 万 | 7.3 万 | 6.4 万 | 6.1 万 | 6.1 万 | 5.1 万 | 2.3 万 |

macOS 和 iOS 另有 1.6 万行共用代码。Windows 后端自绘控件，代码最多。

## 2. 两种应用，同一个引擎

应用代码有两种形式，引擎用一个枚举表示（[`App`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-engine/src/lib.rs#L216)）：

| | `App::Js(Bundle)` | `App::Rust(Root)` |
| --- | --- | --- |
| 源码 | TSX | Rust |
| 编译结果 | 字节码文件 | 机器码，位于运行器内 |
| 启动 | [`Script::start`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-engine/src/lib.rs#L4072) 执行字节码 | [`mount_root`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/components.rs#L2403) 调用根组件 |
| JS 引擎 | 有 | 无 |

```mermaid
flowchart LR
    T["TSX"] --> J["App::Js"]
    R["Rust"] --> S["App::Rust"]
    J --> C["核心：信号、布局、diff"]
    S --> C
    C --> B["MountBatch"]
    B --> P["平台后端"]
    P --> V["系统控件"]
```

两种应用从“核心”开始走同一段代码。计数器分别用 TSX 和 Rust 编写，每次点击都只产生一条 `Text` 指令。

## 3. 职责划分

| 工作 | 负责方 |
| --- | --- |
| 界面结构、状态、业务逻辑、样式 | 应用 |
| 信号、组件生命周期、布局、列表窗口、动画计算 | nsh 核心，各平台相同 |
| 创建视图、转发事件、测量文字 | nsh 平台后端 |
| 绘制、输入法、滚动、无障碍 | 操作系统或浏览器；Windows 的视图由后端绘制，终端由后端写字符格 |
| HTTP | Apple、Android、Web 用系统或浏览器实现；Windows、Linux 用 Rust 库 ureq |

系统控件不参与布局。位置和大小由核心算出，后端直接设置。

## 4. 安装包内容

macOS 计数器，两种写法的实际产物：

```text
counter.app                          TSX，预制运行器
├── MacOS/counter        47,143,936 B   引擎 + QuickJS + macOS 后端
└── Resources/nsh/
    ├── bundle.nshc           1,198 B   应用代码
    └── app.json                 63 B

rs-counter.app                       Rust
├── MacOS/rscounter      14,164,400 B   引擎 + macOS 后端 + 应用代码
└── Resources/nsh/
    └── app.json                 68 B
```

- 安装包不含浏览器、Node.js、React。
- 只含目标平台的后端。
- Rust 应用的可执行文件中没有 QuickJS 字符串，TSX 应用有 85 处。

预制运行器包含全部可选功能。TSX 应用使用裁剪后的运行器时，可执行文件为 19.8 MB，见 [04](04-TSX发布到各端.md)。Rust 应用见 [05](05-Rust发布到各端.md)。

## 5. 八个后端

| 后端 | 显示方式 | 最低要求 |
| --- | --- | --- |
| iOS | UIKit，文字用 CoreText | iOS 15 |
| Android | Android `View`，文字用 `StaticLayout` | Android 8（API 26） |
| macOS | AppKit、Core Animation | macOS 14 |
| Windows | Win32 窗口、Direct2D、DirectWrite | Windows 10 1809 |
| Linux | GTK 4、Pango | GTK 4.14 |
| Web | HTML 元素和 CSS | 现代浏览器 |
| 终端 | ratatui 字符格 | 常见终端 |
| GPUI | GPUI 图元 | 仅用于嵌入 GPUI 应用 |

iOS、Android、macOS、Linux 上，每个需要显示的节点对应一个系统视图。Windows 上，nsh 维护视图树，用 Direct2D 画进一个窗口，绘图、文字和输入法使用系统接口。

## 6. 与其他方案的区别

| | 界面绘制 | 更新方式 | 应用逻辑 |
| --- | --- | --- | --- |
| Electron | 自带 Chromium | 网页框架操作 DOM | Node 和浏览器 |
| Tauri | 系统 WebView | 网页框架操作 DOM | WebView 的 JS，加 Rust 后端 |
| React Native | 平台视图 | 组件重跑，比较差异 | JS 引擎 |
| Flutter | 自带渲染引擎 | Widget 重建，比较差异 | Dart |
| nsh | 平台视图（Windows、终端、GPUI 为自绘树） | 信号更新依赖处 | QuickJS 或 Rust；Web 用浏览器的 JS |

逐项对比：[Electron](16-nsh对比Electron.md)、[Tauri](17-nsh对比Tauri.md)、[React Native](19-nsh对比React-Native.md)、[Flutter](20-nsh对比Flutter.md)、[shadcn/ui](18-nsh对比shadcn-ui.md)。

## 7. 官方性能数据

来自[官方性能报告](https://nsh.dev/docs/performance-report)，未复测：

| 项目 | nsh | 对照 |
| --- | --- | --- |
| macOS 计数器，进程启动到窗口出现 | 146–165 ms | Swift + AppKit 窗口 132–139 ms |
| macOS 计数器，静止内存 | 26.4–26.5 MB | AppKit 窗口 18.7–18.8 MB |
| 引擎启动 | 75–155 µs | |

官网的“首帧约 1 ms”指引擎计算并提交第一帧的时间，不含系统启动应用和创建窗口的时间。

实测见[架构篇](03-架构：从点击到挂载指令.md)：无窗口测试中，点击一次，引擎整轮耗时 7–17 µs。

下一篇：[边界](02-边界：nsh管什么不管什么.md)
