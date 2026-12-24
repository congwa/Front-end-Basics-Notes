# nsh → GPUI

GPUI 后端只用于将 nsh 界面嵌入**已有的 GPUI 应用**，不能单独打包。

GPUI 是 Zed 编辑器的 GPU 界面库，支持 macOS、Windows、Linux。nsh 依赖其 GPUI Fast 版本（crates.io 上的 `gpui-fast`）。

本篇来自源码阅读，未运行。

## 1. 产物

```text
nsh package --target gpui   →   报错
```

CLI [拒绝该目标](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-cli/src/package.rs#L2409)，并提示改用当前系统的目标。

宿主的可执行文件链接 nsh 引擎，并附带 TSX 字节码、Rust 界面或运行时下载的签名包。

```text
某个 GPUI 应用
├── 侧栏、工具栏           GPUI 自己画
├── 左侧面板：AppView      一个 nsh 引擎
└── 右侧面板：AppView      另一个 nsh 引擎
```

官方示例 `embed-gpui`：窗口、侧栏、按钮由 GPUI Kit 实现，中间两个面板由 nsh 实现，双方共享选中的股票和订单。

## 2. 启动

```mermaid
sequenceDiagram
    participant H as GPUI 宿主
    participant V as AppView
    participant E as 引擎线程
    H->>V: AppView::new(options, window, cx)
    H->>V: load(App)
    H->>H: 把 AppView 放进自己的元素树
    H->>V: prepaint：传入位置和大小
    V->>E: 按这个尺寸布局
    E->>E: commit
    E->>V: rt::invoke：在 GPUI 主线程执行
    V->>H: notify：请求重画
```

[`AppView`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/app.rs#L387) 是普通的 GPUI 视图，可放入任意容器。

`mount(App)` 在桌面上默认打开新窗口。画在面板内需设置 `inline_root: true`。

## 3. 更新

GPUI 在数据变化时重新描述界面。nsh 保留视图树，只修改变化部分。nsh 在 GPUI 中只占**一个元素**：

```text
GPUI 看到的：  一个撑满父容器的元素
它的内部：     nsh 自己的整棵视图树
```

更新步骤：

1. [`submit`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/surface.rs#L84) 将批次放入队列，用 `pending` 合并唤醒；
2. [`rt::invoke`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/rt.rs#L73) 将闭包发到 GPUI 主线程，[应用批次](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/surface.rs#L795)并修改视图树；
3. [`flush_all`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/surface.rs#L1076) 通知 GPUI 该视图已变化；
4. GPUI 绘制下一帧时调用 [`SurfaceElement`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/render.rs#L816)，将视图树画成矩形、阴影、路径、字形和图片。

GPUI 无法感知 nsh 内部的变化，缺少第 3 步时会沿用上次结果。

## 4. 点击、文字和动画

- **点击**：GPUI 的监听器只在一帧内有效，nsh 每次绘制时[重新注册](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/events.rs#L241)。收到事件后减去自身起点坐标，再执行与 Windows 后端同源的命中测试和手势代码。
- **焦点**：点击不可聚焦的内容时，nsh 不获取焦点，宿主编辑器的光标保持不变。
- **滚动**：nsh 内没有可继续滚动的内容时，滚动交给外层容器。
- **文字**：引擎线程用 GPUI 的文字系统整形，nsh 断行，主线程[绘制字形](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/gpui/nsh-platform-gpui/src/text.rs#L2472)。
- **动画**：绘制时推进一步，未结束时向窗口请求下一帧。

## 5. 形态

| 形态 | 说明 |
| --- | --- |
| 面板 | 一个 `AppView` 占一块区域，可同时放多个 |
| 运行时下发的插件 | 加载签名包，每个视图可单独设置限额和权限 |
| 独立窗口 | `open_app_window`，由运行中的 GPUI 应用打开 |
| 开发调试 | `nsh run App.tsx --target gpui` |

适用于交易终端、编辑器：主框架用 Rust 加 GPUI，频繁变更的业务面板用 TSX 下发。

## 6. 范围

官方[设计文档](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/gpui.md#L1)规定：菜单、Dock、通知、打包、窗口外观由宿主负责，**不与三个桌面后端对齐功能**。

显示差异：

- 不支持模糊、背景滤镜和混合模式；
- 视图旋转时，文字不随之旋转；
- 圆角裁剪对背景和图片有效，文字和视频按矩形裁剪；
- 视频只在 Linux 上播放，macOS 和 Windows 显示占位。

## 7. 仓库外的平台

官方提供了[扩展文档](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/platforms.md#L1)，第三方可在自己的仓库中增加平台：

| 需提供 | 作用 |
| --- | --- |
| `MountSink` | 接收批次，执行指令 |
| `TextEngine` | 测量和排版文字 |
| `EngineControl` 的调用方 | 将点击、滚动、尺寸传给引擎 |
| 名为 `nsh-platform-<名字>` 的程序 | 由 `nsh run --target <名字>` 调用 |

- 微信小程序：[nsh-platform-miniprogram](https://github.com/huacnlee/nsh-platform-miniprogram)，文档的示例。引擎编译成 wasm，指令转成 JSON，用 `setData` 更新节点树。定位为演示，见[23 接入微信小程序](23-接入微信小程序.md)。
- 鸿蒙：[社区平台包](https://github.com/huacnlee/nsh-platform-harmonyos)，使用 ArkUI 原生视图。官方不负责测试和支持，未运行。

## 小结

| 问题 | 做法 |
| --- | --- |
| 两套更新模型 | nsh 只占一个元素，内部保留视图树 |
| GPUI 无法感知变化 | 每次应用批次后主动通知 |
| 焦点、滚动冲突 | 不获取无关焦点，剩余滚动交给宿主 |
| 功能范围 | nsh 负责面板内部，宿主负责其余部分 |

下一篇：[多端打包](14-多端打包.md)
