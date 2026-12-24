# 边界：nsh 管什么，不管什么

nsh 有六条边界：平台、JS 环境、系统能力、宿主应用、权限、构建。

## 1. 总览

| | 在 nsh 内 | 在 nsh 外 |
| --- | --- | --- |
| 界面 | 布局、更新、基础元素、无样式组件 | 成套视觉样式、图标、业务组件 |
| 语言 | TSX、Rust | Swift、Kotlin、Java 源码的编译 |
| JS 环境 | 11 个标准模块和部分 Web 全局对象 | DOM、完整的 Node API、React、Solid |
| 平台 | 八个后端 | 小程序等其他平台，需自行实现后端 |
| 系统能力 | 网络、存储、剪贴板、文件选择、音视频、窗口 | 支付、地图、蓝牙等，需自行接入 |
| 交付 | 编译、打包、签名、更新包 | 商店上架、更新服务器 |

[架构文档](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/architecture.md#L107)规定，带样式的组件层永远不属于 nsh。

## 2. 平台边界

核心不调用系统接口。平台后端实现四项内容（[平台文档](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/platforms.md#L11)）：

| 接口 | 方向 | 内容 |
| --- | --- | --- |
| [`MountSink`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-engine/src/lib.rs#L1063) | 引擎 → 平台 | 接收每次提交的指令 |
| [`TextEngine`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/text.rs#L1642) | 引擎 → 平台 | 用平台字体测量文字、分行 |
| [`EngineControl`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-engine/src/lib.rs#L2470) | 平台 → 引擎 | 事件、滚动位置、窗口尺寸、帧信号 |
| [`EngineConfig`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-engine/src/lib.rs#L1780) | 启动参数 | 网络、存储、文件、剪贴板等服务 |

`MountSink` 必须实现的方法只有一个：

```rust
fn submit(&self, batch: MountBatch);
```

后端遵守四条规则：

- 位置和大小由核心给定，后端不重新布局。
- 指令按顺序执行。
- 主线程不等待引擎。
- 不支持的指令跳过。

服务大多是 `Option`。平台缺少某项服务时，对应调用返回失败，界面照常运行。

**新增平台不需要修改 nsh。** `nsh package --target foo` 会执行名为 `nsh-platform-foo` 的程序。扩展文档的示例 `nsh-platform-miniprogram` 用这种方式支持小程序，见[23 接入微信小程序](23-接入微信小程序.md)。

核心和引擎中仍有少量按系统区分的代码：`cfg` 判断在 core 有 193 行，在 engine 有 119 行。

## 3. JS 环境边界

TSX 代码能导入的内容是固定清单（[源码](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/js/mod.rs#L19)）：

| 类别 | 模块 |
| --- | --- |
| nsh 自有 | `nsh`、`nsh/base`、`nsh/desktop`、`nsh/mobile`、`nsh/web`、`nsh/i18n`、`nsh/extensions` |
| 标准模块 | `buffer`、`console`、`crypto`、`fs/promises`、`net`、`os`、`path`、`process`、`url`、`websocket`、`zlib` |
| 全局对象 | `fetch`、Streams、`URL`、`TextEncoder`、`Blob`、`FormData`、`AbortController`、定时器、`requestAnimationFrame`、`Intl` |

- **原生平台没有 DOM。** 依赖 `document` 的库不能使用，包括 `react-dom`。
- **标准模块只覆盖 Node 的一部分。** `fs/promises` 有 11 个函数，没有 `http`、`stream`、`worker_threads`。
- **`solid-js` 被拒绝。** 打包器遇到该导入时[报错](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-bundler/src/plugin.rs#L811)，提示改用 `nsh` 的信号。
- **文字必须放在 `<Text>` 中。**
- 原生平台上 JS 由 QuickJS 解释执行。依赖的 `quickjs-jit` 库支持 JIT，但 v0.11.0 没有引入其编译器包。大量计算放在 Rust。

npm 包的实测结果见[生态篇](21-生态.md)。

## 4. 系统能力边界

系统能力分三层：

| 层 | 写法 | 其他平台上的行为 |
| --- | --- | --- |
| 各平台通用 | `import { Clipboard } from "nsh"` | 相同 |
| 一类平台专用 | `nsh/mobile`、`nsh/desktop` | 用 `isAvailable` 判断 |
| 单个平台专用 | `android={{ ripple }}`、`ios={{ … }}` | 忽略 |

平台不支持的调用有两种结果：

- 无返回值的调用被忽略，每种[记录一次警告](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/platform.rs#L2977)。
- 有返回值的调用以 `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` 拒绝。

桌面和 Web 上支持不全的调用：

| 调用 | macOS | Windows | Linux | Web |
| --- | --- | --- | --- | --- |
| WebView 执行脚本 | 有 | 无 | 无 | 无 |
| 屏幕取色 | 有 | 无 | 无 | 有 |
| 触感反馈 | 有 | 无 | 无 | 无 |
| 方向锁定、编辑菜单 | 无 | 无 | 无 | 无 |

相机、定位等不在 nsh 本体中，由官方包 [`nsh-extra`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-extra/Cargo.toml#L166) 提供：

| 功能 | iOS | Android | macOS | Windows | Web | Linux |
| --- | --- | --- | --- | --- | --- | --- |
| 相机 | 有 | 有 | 无 | 无 | 无 | 无 |
| 相册 | 有 | 无 | 无 | 无 | 无 | 无 |
| 定位 | 有 | 有 | 有 | 有 | 有 | 无 |
| 推送 | 有 | 需接入推送服务 | 无 | 无 | 无 | 无 |
| 分享 | 有 | 有 | 有 | 有 | 有 | 无 |
| 语音识别 | 有 | 有 | 有 | 有 | 有 | 无 |

此表按源码中的平台实现文件统计，未在真机验证。

### 缺少能力时的接入方式

| 方式 | 适用 | 语言 |
| --- | --- | --- |
| nshm 包（`nsh add`）或应用的 `ext/` 目录 | 调用系统接口、使用 crates.io 的库 | Rust |
| `#[native_components(ios)]` 等 | 在界面中放入一个系统视图 | Rust |
| `android.libraries` | 使用 jar、aar | 已编译的 Java、Kotlin |
| nshm 的 `build.rs` 链接静态库 | 使用厂商 SDK | 已编译的静态库 |
| `ios.extensions`、`macos.extensions` | 小组件、通知扩展 | 已编译的 `.appex` |
| 宿主注册原生组件 | nsh 嵌入已有应用 | Swift、Kotlin、Java 等 |

## 5. 宿主边界

嵌入已有应用时，nsh 占用一个视图：Android 是 `FrameLayout`，iOS 是 `UIView`，macOS 是 `NSView`。视图以外的导航、窗口、生命周期归宿主。

宿主可以把自己的视图注册为组件。iOS 的接口是 [`NshComponent`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/swift/NativeShell.swift#L508)：

```swift
public protocol NshComponent: AnyObject {
    var view: UIView { get }
    func setProp(_ name: String, _ value: Any?)
    func command(_ name: String, _ args: Any?)
}
```

该接口有以下限制：

- 属性、事件、命令以 JSON 传递，不能传函数和对象。
- 原生组件是叶子节点，不能包含 nsh 的子节点。
- 每个属性单独调用一次 `setProp`，顺序不固定。
- 事件异步到达。

## 6. 权限边界

权限由 `nsh.json` 的 `"capabilities"` 声明，在 Rust 中检查：

| 情况 | 网络、剪贴板、窗口等 | 文件、进程、原始 socket、宿主函数 |
| --- | --- | --- |
| 未写 `capabilities` | 允许 | 拒绝 |
| 写了 `capabilities` | 只允许列出的 | 只允许列出的 |
| 嵌入的应用 | 应用声明与宿主授权的交集 | 同左 |

权限不约束以下代码：

- 应用自己的 Rust 代码，它拥有进程的全部权限；
- 宿主注册的原生组件；
- nshm 包的构建脚本。

资源限额只作用于嵌入的应用。默认值为内存 256 MB、加载 10 秒、单次调用 2 秒、20 万个节点（[源码](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/js/limits.rs#L65)）。独立应用只限制 JS 栈深度。

## 7. 构建边界

- nsh 不编译 Swift、Kotlin、Java 源码。需要时先用 Xcode 或 Gradle 编译，再在 `nsh.json` 中列出产物。
- 签名和图标编译调用系统工具。iOS 真机包需要 Mac 和 Xcode，Android 包需要 Android SDK。
- 打包不收集动态库。`.so`、`.dll`、动态 framework 需自行放入。
- 预制运行器按系统发布。macOS 版 CLI 不含 Windows 和 Linux 运行器。
- GPUI 后端不能打包，只能嵌入。

## 8. 适用范围

适合：

- 界面同时覆盖手机、桌面、网页，桌面端不带浏览器；
- 在已有原生应用中加入可单独更新的界面；
- 数据高频刷新，例如行情、日志、监控；
- 团队可使用 Rust。

限制：

- **生态**：npm 的界面库和 Node 库不可用，部分原生 SDK 需自行接入。
- **稳定性**：仓库创建于 2026 年 10 月，当前 0.11，接口仍在变化。
- **排错**：平台问题可能涉及 Rust、JNI、GTK。
- **现有网站封装为客户端**：Tauri 的工作量更小。

下一篇：[架构](03-架构：从点击到挂载指令.md)
