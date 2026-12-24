# TSX 发布到各端

TSX 应用的发布方式：代码编译一次，与各平台已编译好的运行器组合。

```text
原生平台：运行器（机器码） + bundle.nshc（QuickJS 字节码）
Web：    nsh.wasm         + app.js（ES 模块）
```

平台差异都在运行器中。应用代码不针对平台重新编译成机器码，因此打包不需要 Rust、Swift、Kotlin 编译器。

## 1. 构建

计数器的各步产物：

| 步骤 | 执行者 | 产物 | 大小 |
| --- | --- | --- | --- |
| 源码 | | `App.tsx` | 662 B |
| 去类型，JSX 变成 `nsh:rt` 调用，打包，压缩 | nsh 内置的 Oxc 和打包器 | 一个 ES 模块 | 910 B |
| 编译字节码（原生） | nsh 内置的 QuickJS | `bundle.nshc` | 1198 B |
| 改写导入地址（Web） | nsh | `app.<哈希>.js` | 982 B |

- `import … from "nsh"` 保留在产物中，运行时由引擎提供模块。
- npm 包的代码打进产物。
- 打包器只删除类型，不检查类型。类型检查由 `nsh check` 调用 `tsc` 完成。

## 2. 各端的组合方式

| 目标 | 运行器 | 应用代码的位置 | 启动应用代码的函数 |
| --- | --- | --- | --- |
| Android | `classes.dex` + `libnsh.so` | `assets/nsh/bundle.nshc` | [`view.loadAssetBundle("nsh")`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/AppActivity.java#L68) |
| iOS | `nsh-ios-app` | `nsh/bundle.nshc` | [`nsh_ios_app::main`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-ios-app/src/lib.rs#L13) |
| macOS | `nsh-macos-app` | `Contents/Resources/nsh/bundle.nshc` | [`nsh_macos_app::main`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-macos-app/src/lib.rs#L15) |
| Windows | `nsh-windows-app.exe` | `nsh\bundle.nshc` | [`nsh_windows_app::main`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-windows-app/src/lib.rs#L15) |
| Linux | `nsh-linux-app` | `nsh/bundle.nshc` | [`nsh_linux_app::main`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-linux-app/src/lib.rs#L14) |
| 终端 | `nsh-tui-host` | `nsh/bundle.nshc` | [`package::app`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-tui-host/src/package.rs#L43) |
| Web | `nsh.wasm` + `nsh.js` | `app.<哈希>.js` | [`runModule`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/web/nsh.js#L2858) |

打包时运行器改为应用的名字，并配上应用的图标和清单。

## 3. 启动

macOS 运行器的入口（节选）：

```rust
pub fn main() -> ExitCode {
    let (dir, mut options) = setup(None);                                 // Resources/nsh
    let bundle = unsafe { Bundle::read_trusted(&dir.join("bundle.nshc")) }; // 读字节码
    let launch = updates::launch(bundle, &dir, …);                        // 有更新版则换用
    run_app(AppSource::Bundle(launch.bundle), options)
}
```

iOS、Windows、Linux 的入口结构相同。Android 由 Java 的 `AppActivity` 创建 `NshView`，再通过 JNI 进入同一段引擎代码。

```mermaid
flowchart TB
    A["系统启动运行器"] --> B["读取 bundle.nshc"]
    B --> C{"本地有已下载的新版"}
    C -->|"有"| D["使用新版字节码"]
    C -->|"无"| E["使用包内字节码"]
    D --> F["run_app(AppSource::Bundle)"]
    E --> F
    F --> G["Script::start：创建 QuickJS，注册 nsh 模块"]
    G --> H["执行字节码，运行 mount(App)"]
    H --> I["Op → 布局 → MountBatch → 系统控件"]
```

## 4. JS 到 Rust

原生平台上，`element`、`insert`、`signal` 是用 Rust 实现、注册到 QuickJS 的函数。JS 调用它们时直接进入 Rust：

```text
JS:   prop(button, "onPress", fn)
Rust: 解析参数 → 写入 Op 队列
```

一轮 JS 执行结束后，引擎统一处理队列并向平台提交一批指令。JS 不直接访问系统控件。

Web 使用浏览器的 JS 引擎。`app.js` 导入的是门面文件，门面转调 wasm 中的 Rust 函数，见 [11](11-nsh到Web.md)。

## 5. 平台差异的写法

一份 TSX 可以包含平台分支：

```tsx
import { platform, View } from "nsh";

const pad = platform.select({ desktop: 8, mobile: 16 });

<View android={{ ripple: { color: "#0002" } }} style={{ padding: pad }} />
```

- `android`、`ios`、`macos`、`windows`、`desktop`、`web` 属性在其他平台上被忽略。
- `nsh/desktop` 的 `<Window>` 在桌面上打开窗口，在手机上把内容显示在唯一的界面中。

## 6. 运行器的来源

`nsh package` 按以下规则选择运行器（[`trimmed_runner`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-cli/src/package.rs#L2297)）：

| 条件 | 运行器 |
| --- | --- |
| 本机没有 `cargo` | 官方预制，包含全部可选功能 |
| 有 `cargo`，目标是本机系统（macOS 可编译 iOS），或目标是 Android | 从 nsh 源码编译，只含应用用到的功能 |
| 编译失败，或设置了 `NSH_RUNTIME` | 官方预制 |
| 目标是其他桌面系统 | 官方预制，需另行取得 |
| 目标是 Web | 裁剪预制的 wasm，不需要 `cargo` |
| 应用含自己的 Rust 代码 | 必须编译，见 [05](05-Rust发布到各端.md) |

可选功能包括编辑器、终端、图表、数学公式、代码高亮、着色器、WebView。CLI 分析字节码的导入，决定[保留哪些功能](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/features.md#L1)。

同一个计数器的 macOS 可执行文件：

| 运行器 | 大小 | 打包耗时 |
| --- | --- | --- |
| 官方预制 | 47,143,936 B | 0.13 秒 |
| 本机编译 | 19,815,296 B | 193 秒，首次编译，同时有其他编译任务 |

## 7. 更新

| 场景 | 过程 |
| --- | --- |
| 开发时修改 TSX | 重新编译模块，发送到运行中的应用，状态保留 |
| 发布后修改 TSX | 下发签名的字节码，下次启动使用 |
| 升级 nsh 或修改 Rust | 重新打包，经商店或安装包更新 |

字节码可以单独更新，因为它与运行器是两个文件。流程见 [15](15-软件形态：独立、嵌入、热更新、扩展.md)。

下一篇：[Rust 发布到各端](05-Rust发布到各端.md)
