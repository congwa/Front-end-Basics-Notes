# nsh → macOS

macOS 与 iOS 共用视图、图层、CoreText 等技术。桌面应用可同时打开多个窗口，也可没有窗口，只在菜单栏显示图标。nsh 先创建隐形宿主，窗口由应用声明。

**实测**：已打包 `.app` 并检查内容，未启动。运行过程来自源码阅读。

## 1. 产物

```text
counter.app/Contents/
├── MacOS/counter                  47,143,936 字节，预制运行器
├── Info.plist                     最低系统 14.0
├── Resources/nsh/bundle.nshc      1,198 字节，应用代码
├── Resources/nsh/app.json         63 字节
└── _CodeSignature/
```

`otool` 显示可执行文件只依赖系统自带的 AppKit、CoreText、QuartzCore、Metal 等框架。

本次重新链接失败，使用含全部组件的完整运行器，因此为 47 MB，原因见 [11](11-多端打包.md)。

## 2. 启动

```mermaid
sequenceDiagram
    participant M as main
    participant A as NSApplication
    participant H as 隐形宿主窗口
    participant E as 引擎线程
    participant W as 应用的窗口
    M->>M: 读字节码，选出要运行的版本
    M->>A: 设置激活策略（普通 / 菜单栏）
    M->>H: 建一个无边框、延迟创建的窗口
    M->>E: start_pending：先启动引擎
    M->>A: app.run()
    par 同时进行
        A->>A: finishLaunching
        E->>E: 执行字节码，第一次 commit
    end
    E-->>W: 第一批指令：打开窗口并填好内容
```

[`run_app`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/app.rs#L1515) 在进入事件循环**之前**调用 [`start_pending`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/app.rs#L918) 启动引擎。AppKit 启动收尾与首屏计算并行。

宿主窗口始终不显示，创建为无边框、延迟创建，省去标题栏和窗口服务器的开销。应用窗口有两种写法：

```tsx
mount(App);                              // 隐式的第一个窗口
mount(() => <Window id="main">…</Window>); // 自己声明
```

## 3. 更新

### 引擎线程

[`submit`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/surface.rs#L262) 发送前，将本批文字[画成位图](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/text/raster.rs#L491)，文字多时由多个线程分担。主线程直接使用位图。

### 主线程

[`drain`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/surface.rs#L1078) 取出消息后[按状态处理](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/surface.rs#L1533)：

| 状态 | 做法 |
| --- | --- |
| 空闲 | 立即应用 |
| 有动画或惯性滚动 | 排到下一帧开头，每帧最多 [4 毫秒](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/surface.rs#L131) |

4 毫秒约为 120 Hz 下半帧的时间，其余时间留给输入、动画和图层提交。

每个节点对应一个 [`NSView` 子类](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/view.rs#L994)。

### 拖动窗口

拖动窗口边缘时，主线程最多等待引擎 [16 毫秒](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/surface.rs#L117)，取得新布局后绘制，避免边缘露出空白。

引擎超时一次后，主线程在引擎追上之前不再等待。

## 4. 点击

```text
NSEvent 左键抬起
 → nsh 自己做命中测试 pick       从根往下找最里层的视图
 → press_out                    先发 onPressUp，再发 onPress
 → press_event → dispatch_event
 → 引擎线程
```

抬起的入口在 [`input.rs`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/input.rs#L1454)，命中测试是 [`pick`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/input.rs#L2167)，[`press_event`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/input.rs#L3438) 附带坐标、修饰键和连击次数发送事件。

悬停、光标形状、右键、触控板惯性共用同一套命中测试。

输入框使用 AppKit 文本控件，输入法和选区由系统处理。

触控板轻点时，按下和抬起几乎同时到达。nsh 将按压效果至少保持 64 毫秒，`onPress` 不延后。

## 5. 动画

动画由 [display link](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-macos/src/surface.rs#L1892) 推进，空闲时暂停。

系统只向**可见窗口**发送刷新回调。nsh 将时钟绑定到当前可见的窗口，窗口最小化时切换到其他可见窗口。所有窗口不可见时，由定时器保证动画按时结束并触发 `onClose` 等回调。

## 6. 形态

| 形态 | 获取方式 | 说明 |
| --- | --- | --- |
| 普通应用 | `--target macos` | Dock 图标、菜单栏、多窗口 |
| 菜单栏应用 | `macos.activationPolicy: "accessory"` 加 `Tray` | 不进入 Dock 和 Cmd+Tab |
| 站外分发 | `--sign "Developer ID…"` | 开启 Hardened Runtime，可提交公证 |
| Mac App Store | `--format pkg` | 安装包 |
| 嵌入已有应用 | `AppView`，一个 `NSView` | 只有 Rust 接口 |
| 应用扩展 | 预制的 `.appex` | nsh 负责打包和签名 |

### 窗口种类

由 `<Window kind="…">` 指定：

| 种类 | 用途 | 默认表现 |
| --- | --- | --- |
| `normal` | 文档窗口 | 可缩放，激活应用 |
| `dialog` | 设置、关于 | 归属打开它的窗口，Esc 关闭 |
| `panel` | 工具面板 | 浮在父窗口上，不抢焦点 |
| `popup` | 启动器、托盘弹窗 | 无边框，失焦关闭 |
| `overlay` | 字幕、桌宠 | 透明，鼠标穿透，需声明权限 |

`panel` 和 `popup` 在 macOS 上是 `NSPanel`。Windows 和 Linux 同样支持这五种窗口。

所有窗口**共用一个引擎和一份 JS 环境**，通过共享信号同步。

### 关闭最后一个窗口

应用声明了 `<Window>` 时，macOS 保留在 Dock，Windows 和 Linux 退出。只写 `mount(App)` 时，三个系统都退出。

## 7. 限制

- 最低 macOS 14，依赖 `NSView` 的 display link。
- 嵌入接口只支持 Rust，Swift 应用没有现成的宿主视图。
- 窗口模型近期重写。官方设计文档写明，macOS 和 Linux 的原生窗口行为待平台验证。

## 小结

| 问题 | 做法 |
| --- | --- |
| 应用可能没有窗口 | 隐形宿主持有应用，窗口按需声明 |
| 启动耗时 | 引擎启动与 AppKit 收尾并行 |
| 文字绘制耗时 | 引擎侧预先画成位图 |
| 滚动时批次密集 | 每帧限时 4 毫秒 |
| 拖动窗口露白 | 最多等待引擎 16 毫秒 |

下一篇：[Windows](06-nsh到Windows.md)
