# nsh 对比 Tauri

- **Tauri**：Rust 是**后端**，界面是系统 WebView 中的网页。
- **nsh**：Rust 是**界面引擎**，计算布局并驱动平台视图。

> 源码版本：Tauri v2.13.1，其 WebView 库 wry 0.58.2，nsh v0.11.0。实现部分来自源码阅读，**未构建运行**。

## 1. 结构

```mermaid
flowchart TB
    subgraph T["Tauri"]
        T1["应用网页：React、Vue、CSS"] --> T2["系统 WebView：DOM、布局、绘制"]
        T1 <-->|"IPC：序列化消息"| T3["Rust 核心进程：文件、窗口、业务"]
    end
    subgraph N["nsh"]
        N1["应用 TSX"] <-->|"同进程函数调用"| N2["Rust 引擎：信号、布局、业务模块"]
        N2 --> N3["平台视图"]
    end
```

Tauri 的边界在界面与系统之间，nsh 的边界在应用代码与引擎之间。

## 2. 界面调用 Rust

Tauri 的 Rust 函数称为[命令](https://v2.tauri.app/develop/calling-rust/)：

```rust
#[tauri::command]
fn total() -> f64 { 1250.0 }

tauri::Builder::default().invoke_handler(tauri::generate_handler![total])
```

```ts
import { invoke } from "@tauri-apps/api/core";
const value = await invoke<number>("total");   // 异步，按字符串找函数
```

nsh 的 Rust 函数是[模块](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/rust.md#L339)：

```rust
#[module]
pub struct Portfolio;

#[module]
impl Portfolio {
    pub fn total() -> f64 { 1250.0 }
}
```

```tsx
import { Portfolio } from "app/native";
const value = Portfolio.total();               // 同步，类型自动生成
```

| | Tauri | nsh |
| --- | --- | --- |
| 通道 | 跨进程消息 | 同进程调用 |
| 调用方式 | 异步 | 同步或异步 |
| 参数 | [需可序列化为 JSON](https://v2.tauri.app/concept/inter-process-communication/)，大数据有二进制通道 | 直接转换；Rust 对象可留在 Rust |
| TypeScript 类型 | 手写，或用社区工具生成 | 从 Rust 类型生成 |
| Rust 绘制界面 | 不支持，由网页绘制 | 支持，Rust 组件和 TSX 组件可混用 |

实时行情图：Tauri 将数据发给网页，由 JS 画到 canvas；nsh 的数据和绘制可都在 Rust 中。

### 调用的实现

Tauri 的 `invoke` 发送一个自定义协议请求（[ipc-protocol.js](https://github.com/tauri-apps/tauri/blob/e8a798648533627cda58889c09ec970a47e56dc8/crates/tauri/scripts/ipc-protocol.js#L37)）：

```js
fetch(window.__TAURI_INTERNALS__.convertFileSrc(cmd, 'ipc'), {
  method: 'POST',
  body: data,
  headers
})
```

请求在本机处理。wry 向系统 WebView 注册 `ipc` 协议，由应用应答：

```mermaid
flowchart TB
    A["invoke"] --> B["参数转成 JSON 或二进制"]
    B --> C["fetch POST 到 ipc 协议"]
    C --> D["WebView 把请求交给应用进程"]
    D --> E["核对密钥，再查权限清单"]
    E --> F["执行 Rust 函数"]
    F --> G["包成 HTTP 响应送回网页"]
    G --> H["Promise 完成"]
```

- **Android**：WebView 无法读取请求体，[改用 `postMessage`](https://github.com/tauri-apps/tauri/blob/e8a798648533627cda58889c09ec970a47e56dc8/crates/tauri/scripts/ipc-protocol.js#L20)，结果通过[执行 JS](https://github.com/tauri-apps/tauri/blob/e8a798648533627cda58889c09ec970a47e56dc8/crates/tauri/src/ipc/protocol.rs#L335) 返回。
- **请求被拦截**：例如页面安全策略不允许时，退回 `postMessage`。
- **macOS**：回应需[在主线程](https://github.com/tauri-apps/wry/blob/135609ef42eaa1a8b4a68805447625215b09231a/src/wkwebview/class/url_scheme_handler.rs#L143)交给 WebView。
- **`Channel` 连续推送**：小于 [8192 字节的 JSON](https://github.com/tauri-apps/tauri/blob/e8a798648533627cda58889c09ec970a47e56dc8/crates/tauri/src/ipc/channel.rs#L36) 直接执行 JS，更大的使用请求。源码注释称小数据用前者约快一倍。
- **自定义命令默认不检查权限**：[检查条件](https://github.com/tauri-apps/tauri/blob/e8a798648533627cda58889c09ec970a47e56dc8/crates/tauri/src/webview/mod.rs#L2232)是插件命令、应用声明了权限清单、请求来自外部网址，满足其一即检查。

nsh 将 Rust 函数[登记为 JS 引擎中的函数](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-js/src/components.rs#L843)。`Portfolio.total()` 在同一进程、同一引擎线程执行，直接返回结果。

Tauri 的网页运行在 WebView 的独立进程中，因此必须跨进程通信。

## 3. 界面引擎

Tauri 使用[系统 WebView](https://v2.tauri.app/reference/webview-versions/)。wry 在各平台创建系统控件：Windows 为 [`CreateCoreWebView2Controller`](https://github.com/tauri-apps/wry/blob/135609ef42eaa1a8b4a68805447625215b09231a/src/webview2/mod.rs#L465)，macOS 为 [`WKWebView`](https://github.com/tauri-apps/wry/blob/135609ef42eaa1a8b4a68805447625215b09231a/src/wkwebview/mod.rs#L366)，Linux 为 [`WebView::builder()`](https://github.com/tauri-apps/wry/blob/135609ef42eaa1a8b4a68805447625215b09231a/src/webkitgtk/mod.rs#L410)，Android 为 [`WebView` 子类](https://github.com/tauri-apps/wry/blob/135609ef42eaa1a8b4a68805447625215b09231a/src/android/kotlin/RustWebView.kt#L17)。

| 平台 | Tauri | nsh |
| --- | --- | --- |
| Windows | WebView2（Chromium），自动更新 | Direct2D 自绘 |
| macOS、iOS | WKWebView（WebKit），随系统更新 | AppKit、UIKit |
| Linux | WebKitGTK，版本由发行版决定 | GTK 4 |
| Android | 系统 WebView（Chromium），版本由设备决定 | Android View |
| 网页 | 另行部署前端 | DOM |
| 终端 | 无 | ratatui |

- Tauri 的平台差异是**浏览器兼容性**，可查 caniuse。
- nsh 的平台差异是**后端完成度**，需查 nsh 文档或实测。

[Tauri 3 的 alpha 文档](https://v3.tauri.app/develop/webview-runtime/)增加了可选的 CEF 运行时：应用自带 Chromium，桌面各平台一致，体积增大。

## 4. 体积和性能

| | 最小应用 | 来源 |
| --- | --- | --- |
| Tauri | [可小于 600 KB](https://v2.tauri.app/start/) | Tauri 官方 |
| nsh，macOS，Rust 应用 | 可执行文件 13.8 MB，压缩后 6.6 MB | [nsh 官方](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/performance-report.md#L577) |
| nsh，macOS，TSX 应用 | 可执行文件 17.6 MB，压缩后 8.6 MB | nsh 官方 |
| nsh，macOS，计数器 | Rust 14.2 MB，TSX 19.8 MB；压缩后 6.7 MB、9.5 MB | 实测 |

Tauri 使用系统浏览器，安装包更小。nsh 自带布局、文字、组件和 JS 引擎。

[GUI Bench](https://huacnlee.github.io/gui-bench/) 的数据，2026-12-24，Linux，1 万行虚拟列表：

| 指标 | nsh（TSX） | nsh（Rust） | Tauri 2.13.1 |
| --- | --- | --- | --- |
| 首帧 | 92 毫秒 | 85 毫秒 | 168 毫秒 |
| 空闲内存（RSS） | 86 MB | 83 MB | 308 MB |
| 100 万行时点击排序 | **882 毫秒** | 40 毫秒 | 221 毫秒 |

该数据的局限：只有 Linux；维护者是 nsh 的主要作者；说明文档要求 CPU 使用性能模式，运行记录为 `powersave`；未复测。

## 5. 安全模型

| | Tauri | nsh |
| --- | --- | --- |
| 授权对象 | [窗口或 WebView](https://v2.tauri.app/security/capabilities/) | 整个应用包 |
| 配置位置 | `src-tauri/capabilities/*.json` | `nsh.json` 的 `capabilities` |
| 控制内容 | 前端可调用的命令和插件 | 可访问的域名、剪贴板、窗口数量等 |
| 默认值 | 自定义命令**所有窗口可调用** | 独立应用未写清单时**基本不受限** |
| 决定方 | 应用 | 应用声明，嵌入时宿主可收紧 |

Tauri 侧重防止页面注入。nsh 侧重运行第三方包，另有宿主授权、签名、吊销和资源上限。

Tauri 的更新器[强制验签](https://v2.tauri.app/plugin/updater/)。nsh 用自有服务器分发时[需要签名密钥](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/app-updates.md#L31)，并支持只更新 TSX 部分。

## 6. 手机端

- Tauri 是全屏 WebView，页面切换、返回手势、键盘避让、长列表按网页方式处理。
- nsh 是平台视图，导航栈、底部弹层、系统返回由基础组件处理。`Menu` 在桌面上是弹出菜单，在手机上是[底部弹层](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-base/src/menu.rs#L1778)。

## 7. 开发体验

| | Tauri | nsh |
| --- | --- | --- |
| 前端框架 | React、Vue、Svelte 等 | nsh |
| CSS | 完整支持 | Tailwind 子集，加样式对象 |
| npm 界面库 | 可用 | 依赖 DOM 的不可用 |
| Rust 工具链 | [需要](https://v2.tauri.app/start/prerequisites/) | 纯 TSX 应用不需要 |
| 调试界面 | 浏览器开发者工具 | nsh 的工具 |

## 8. 迁移

- **Rust 后端**：大多可保留。`#[tauri::command]` 改为 nsh 模块，Tauri 插件需替换。
- **网页前端**：基本重写。

## 9. 选型

- **Tauri**：已有网页；安装包要求最小；依赖 npm 界面库；团队熟悉 CSS。
- **nsh**：没有历史网页；手机端要求原生体验；界面高频刷新；需要嵌入原生应用或运行第三方插件。
- **内部小工具**：网页即可满足。

## 小结

| 问题 | Tauri | nsh |
| --- | --- | --- |
| Rust 的角色 | 后端 | 界面引擎，也可作后端 |
| 界面 | 系统 WebView 中的网页 | 平台视图 |
| 前端与 Rust | 异步消息 | 函数调用 |
| 主要优势 | 安装包小，Web 生态完整 | 不经过网页，Rust 可直接绘制 |
| 主要代价 | 需兼容多种浏览器引擎 | 生态小，界面需重写 |

下一篇：[nsh 对比 shadcn/ui](18-nsh对比shadcn-ui.md)
