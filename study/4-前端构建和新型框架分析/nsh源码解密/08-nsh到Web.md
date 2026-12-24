# nsh → Web

- **JS 由浏览器执行。** TSX 编译为 ES 模块，wasm 中不含 JS 引擎。
- **界面是 DOM。** 使用 `<div>` 和 `<span>`，文字可选中，读屏软件可读取。
- **wasm 包含信号图、组件、布局和 diff**，即 [02](02-架构：从点击到挂载指令.md) 中的 Rust 部分。

DOM 记录来自实测：打包计数器，用 Chrome 无头模式打开并点击。

## 1. 组成

```mermaid
flowchart LR
    subgraph P["页面主线程"]
        APP["app.js：应用组件<br/>在隐藏 iframe 里运行"]
        W["nsh.wasm：Rust 引擎"]
        N["nsh.js：操作 DOM"]
    end
    APP <-->|"signal / element / 回调"| W
    W -->|"JSON 指令"| N
    N -->|"nsh_event / nsh_frame"| W
    N <--> DOM["DOM"]
```

Web 只有一条线程。引擎使用 [`LocalEngine`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-engine/src/lib.rs#L3235)，由页面调用 `pump` 驱动。**处理函数耗时 200 毫秒，页面停顿 200 毫秒。**

## 2. 启动

实测请求的文件：

```text
index.html
nsh.*.js            播放器：DOM 操作、事件、滚动
nsh-prefetch.*.js   提前下载 wasm 和应用代码
nsh-start.*.js      启动脚本
nsh.*.wasm          引擎
app.*.js            应用代码
browser.*/runtime.js、bootstrap.js、realm.js …   JS 和 wasm 之间的桥
facades/nsh.*.js、facades/nsh-rt.*.js             nsh 模块的“门面”
```

1. [`createPlayer`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/web/nsh.js#L1747) 编译 wasm，创建根节点。
2. 创建[隐藏的 iframe](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/web/browser/runtime.js#L149)，应用代码在其中运行。
3. 调用 [`nsh_browser_start`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/web/browser/runtime.js#L303) 启动 Rust 引擎。
4. 加载 `app.js`，执行 `mount(App)`。
5. 首次提交，生成 DOM。

### 门面模块

应用代码写 `import { signal } from "nsh"`，而 `nsh` 在 wasm 中实现。打包时 CLI 将其指向一个小文件：

```js
// 打包后的 app.js 开头
import { append, clone, element, insert, prop, template } from "./facades/nsh-rt.7cad4aeb62.js";
import { mount, signal } from "./facades/nsh.196612ac87.js";
```

门面取出桥中的函数并导出。应用代码与 02 的原生产物只有 import 地址不同。

### iframe 的作用

iframe 为每次运行提供干净的全局环境，停止应用时整体销毁。它与页面同源，没有隔离作用。[官方文档](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/web.md#L21)说明不可用于运行不可信插件。原生平台的内存上限、调用时限、签名包在 Web 上不可用。

## 3. 点击

```mermaid
sequenceDiagram
    participant D as DOM
    participant N as nsh.js
    participant W as wasm 引擎
    participant A as app.js
    D->>N: pointerup
    N->>W: nsh_event(8, "onPress", JSON)
    W->>A: 调用 onPress 回调
    A->>W: count.update
    W->>A: 重跑 () => count()
    W->>W: commit，量文字
    W->>N: submit(JSON 指令)
    N->>D: 改文字节点
```

代码路径：[`pressOut`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/web/nsh.js#L14986) → [`nsh_event`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/src/lib.rs#L1927) → [`pump`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/src/lib.rs#L1825) → [`flush`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/src/lib.rs#L1730) → [`apply`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/web/nsh.js#L3524)。

从 `pointerup` 到 DOM 修改在同一次事件处理中同步完成。

### 指令格式

指令是 JSON 数组 `[操作名, 节点号, ...]`，`nsh.js` 按名称调用 `op_xxx`。源码未说明选用 JSON 的原因。推测：字符串从 wasm 传到 JS 需要解码，整批使用 `JSON.parse` 比用 JS 逐项解析简单。

### DOM 变化

第二次点击（1 → 2），`MutationObserver` 记录：

```text
class ×4        按下和松开时按钮的样式
characterData   一个 0×0 的隐藏节点：用来量“2”有多宽
style ×2        文字容器
characterData   显示的数字，变为 2
aria-label      给读屏软件的文字
```

数字对应一次[文本节点 `data`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/web/nsh.js#L4517) 修改，没有创建或删除节点。

## 4. DOM 结构

```html
<div class="nsh-root nsh-dark nsh-desktop">
  <div class="nsh-v nsh-65af7ad4">
    <div class="nsh-v nsh-autoselect"><span class="nsh-run nsh-0e80b206">0</span></div>
    <div role="button" class="nsh-v nsh-9bf1639d nsh-press">
      <div class="nsh-v nsh-autoselect"><span class="nsh-run nsh-7b9d4799">Tap</span></div>
    </div>
  </div>
</div>
```

- **布局由 wasm 中的 Taffy 计算**，DOM 接收位置和尺寸。各平台布局一致，不支持完整的 CSS 布局。
- **样式转为哈希类名**，相同样式共用一个 `nsh-xxxxxxxx` 类。
- **换行由 nsh 决定**，浏览器只测量文字宽度，断行后每段放入一个 `<span>`。官方列出的限制包括不支持自动断词。

测量文字和修改 DOM 交替进行会触发反复重排，因此 `pump` [先完成全部测量，再统一修改 DOM](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/src/lib.rs#L1720)。

### 动画

按[官方文档](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/web.md#L17)，动画值在 Rust 中计算，由 `requestAnimationFrame` 每帧驱动，`nsh.js` 写回元素。应用 JS 占用线程时，动画停止。

## 5. 体积

计数器实测：

| 文件 | 原始 | gzip | Brotli |
| --- | --- | --- | --- |
| `nsh.wasm` | 4.62 MB | 1.55 MB | 1.30 MB |
| `nsh.js` | 291 KB | | 85 KB |
| `app.js` | 982 B | | |

nsh 自带的 wasm 模板为 45 MB。CLI 按应用用到的功能分析可达函数，删除其余部分，**无需 Rust 工具链**。整个打包实测 0.3 秒。

使用 `import()` 时，仅某个页面用到的 Rust 功能会拆成单独的 wasm，进入该页面时下载。

首次访问需下载约 1.4 MB（Brotli），适合后台、工具、交易终端，对落地页偏大。

nsh 可输出 `<article>`、`<h1>`、带 `href` 的链接，[官方文档](https://nsh.dev/docs/web)称站点可被收录。实测产物的 `index.html` 只含加载动画，内容在 wasm 运行后出现，收录依赖爬虫执行 JS。

设置 CSP 时需允许 `'wasm-unsafe-eval'`。CLI 打包后会输出所需策略。

## 6. 形态

| 形态 | 获取方式 | 说明 |
| --- | --- | --- |
| 静态网站 | `--target web` | 可放在任意静态服务器或 CDN |
| 可安装的网页应用 | 同一产物 | 自带 `manifest.webmanifest`，名称和图标来自 `nsh.json` |
| iframe 嵌入 | 指向已发布的站点 | Rust 应用只支持此方式 |
| 页面区域 | `createPlayer(容器, 选项)` | 只支持 TSX，应用窗口与容器等大 |

嵌入时弹窗默认只覆盖容器。设置 `dialogs: "viewport"` 后覆盖整个浏览器窗口。

设备类型：

| 浏览器环境 | `platform.idiom` | 表现 |
| --- | --- | --- |
| 有鼠标，容器至少 600 点宽 | `desktop` | 桌面交互，`desktop={{…}}` 生效 |
| 触屏，短边至少 600 点 | `pad` | 移动端交互 |
| 其他 | `phone` | 移动端交互 |

类型在启动时确定，窗口缩放后不变。

应用占满页面时，页面跳转和弹窗写入浏览器历史，后退键可返回上一页。

## 7. 与 Android 对照

| | Android | Web |
| --- | --- | --- |
| 应用代码 | QuickJS 字节码 | 浏览器的 JS 引擎 |
| 引擎 | 单独线程 | 页面主线程 |
| 指令格式 | 二进制 + 对象表 | JSON |
| 界面 | `View` | HTML 元素 |
| 文字排版 | `StaticLayout` | 浏览器测量，nsh 断行 |
| 动画节拍 | Choreographer | `requestAnimationFrame` |
| JS 占用时 | 滚动、动画继续 | 页面停顿 |
| 不可信代码 | 有限额和权限 | 没有沙箱 |

两者共用信号图、组件、布局、diff 和 `MountItem`。

下一篇：[终端](09-nsh到终端.md)
