# nsh → iOS

Rust 直接调用 Objective-C 运行时。一批指令**原样移交**主线程，无需编码和解码。

本篇来自源码阅读，未产出 ipa，未在设备上运行。

## 1. 产物

```text
Counter.ipa
└── Payload/Counter.app/
    ├── Counter                    预制的 iOS 运行器（Rust 引擎 + QuickJS）
    ├── Info.plist                 nsh 生成
    ├── embedded.mobileprovision   描述文件，真机才有
    ├── nsh/
    │   ├── bundle.nshc            应用代码
    │   ├── app.json
    │   ├── capabilities.json      声明过的权限
    │   └── assets/
    └── PlugIns/*.appex            可选，应用扩展
```

产物不含 Storyboard、Swift 代码和 Xcode 工程。所有 TSX 应用共用同一个可执行文件，区别在 `nsh/` 目录。

## 2. 启动

```mermaid
sequenceDiagram
    participant S as iOS 系统
    participant M as main
    participant U as UIKit
    participant V as AppView
    participant E as 引擎线程
    S->>M: 启动进程
    M->>M: 读 nsh/bundle.nshc
    M->>M: 有新版本时替换
    M->>U: UIApplicationMain（不再返回）
    U->>U: scene:willConnectToSession:
    U->>V: 建 UIWindow、根控制器、AppView
    V->>E: load(bundle)，启动引擎
    E->>E: 执行字节码，第一次 commit
    E-->>V: 主队列：第一批指令
    V->>V: 创建 UIView
```

- [`main`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-ios-app/src/lib.rs#L13)：读取字节码，由热更新模块选择版本。
- [`run_app`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/app.rs#L413)：保存应用，进入 `UIApplicationMain`。
- [`connect`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/app.rs#L338)：场景连接时创建窗口和 `AppView`，加载应用。
- [`Engine::start_with`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/surface.rs#L1249)：启动引擎线程。

iOS 先创建窗口，从 `root.bounds()` 取得尺寸，引擎可立即启动。Android 需等待 `onSizeChanged`。

首帧之前，窗口保持启动图的背景色，避免闪白。

## 3. 更新

[`submit`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/surface.rs#L72) 在引擎线程执行（简化）：

```rust
fn submit(&self, batch: MountBatch) {
    let mounter = self.mounter.clone();
    DispatchQueue::main().exec_async(move || {
        mounter.apply(batch);
    });
}
```

`MountBatch` 是 Rust 对象，所有权移交主线程，不拷贝内容。主队列串行，按提交顺序执行。

[`apply`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/mount.rs#L1116) 逐条处理，“创建”指令[按种类](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/mount.rs#L1504)创建视图：

| 种类 | 视图 |
| --- | --- |
| `View` | `NshView`（`UIView` 子类） |
| `Text` | `TextView`，自绘文字 |
| `Scroll` | `UIScrollView` |
| `Input` | 系统输入控件 |
| `Stack` / `Screen` | 导航栈和页面 |
| `Modal` | 控制器弹出的页面 |
| `WebView` | 系统网页视图 |

“4 号文字换成 1”：找到 4 号 `TextView`，替换排好的文字，标记重画。

整批处理完后，统一执行吸顶、布局动画、导航、横竖屏、动画、图片加载、键盘避让。

## 4. 点击

```text
手指抬起
 → UIKit 手势识别器 PressRecognizer
 → handlePress:            视图的 tag 就是节点号
 → pressed(节点号, 位置)
 → dispatch_event          发一条消息，立刻返回
 → 引擎线程执行 onPress → commit → submit
```

[`handlePress:`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/target.rs#L68) 用 `view.tag()` 取节点号。nsh 将节点号存入 `UIView` 的 tag，无需另建对照表。[`pressed`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/mount.rs#L6679) 将事件发给引擎。

UIKit 的部分询问要求同步返回，例如能否右滑返回。`popOnSwipe`、`closeOnSwipe` 等属性[预先挂在视图上](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/navigation.rs#L1)，UIKit 询问时直接读取。

## 5. 文字

引擎线程用 CoreText 排版，得到 `CTFrame`。主线程的 `TextView` 在 [`drawRect:`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/text_view.rs#L421) 中绘制，不做布局。

## 6. 动画

[`Animator`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-ios/src/animation.rs#L34) 持有 `CADisplayLink`，即 iOS 的屏幕刷新回调。它默认暂停，有动画时启动，结束后暂停。

每次回调推进 Rust 的动画图，并将结果写入视图，不经过引擎线程和 JS。

在高刷新率 iPhone 上，该回调申请最高刷新率。打包时 nsh 在 `Info.plist` 写入对应开关；缺少该开关时系统限制为 60 Hz。

## 7. 形态

| 形态 | 获取方式 | 说明 |
| --- | --- | --- |
| App Store / TestFlight | `--target ios --sign … --profile …` | `.ipa` |
| 模拟器 | `--target ios-simulator --run` | `.app`，直接装入模拟器 |
| 嵌入 Swift 应用 | `NativeShell.xcframework` 的 `NshAppView` | `UIView`，可放多个 |
| 嵌入 Rust 编写的 UIKit 应用 | `nsh-platform-ios` 的 `AppView` | 可挂载 Rust 界面 |
| Mac Catalyst | `--target catalyst` | 390×844 窗口，官方定位为调试用 |
| 小组件、实时活动、通知扩展 | 用 Xcode 制作 `.appex`，写入 `nsh.json` | nsh 负责打包和签名，**界面不能用 TSX 编写** |

以下外观由 UIKit 提供：

- `NavStack`：`UINavigationController`，含标题栏和右滑返回；
- 半屏弹层：`UISheetPresentationController`；
- `TabBar`：`UITabBar`；
- iPad 的 `SplitView`：`UISplitViewController`。

按钮、开关等控件的外观由应用定义。

嵌入 Swift 应用：

```swift
let nsh = NshAppView()
nsh.limits = NshLimits(memoryMB: 128)
view.addSubview(nsh)
try nsh.loadBundle(at: url)
```

## 8. 限制

- 打包需要装有 iPhoneOS SDK 的 Mac，CLI 需读取工具链信息并调用 `codesign`。
- 缺少证书和描述文件时，只能得到未签名的 `.app`，无法装入真机。
- 字节码只能从应用包内加载。QuickJS 不校验字节码，外部代码需使用 JS 源码或签名包。
- iOS 的 QuickJS 解释执行字节码，没有 JIT。大量计算应使用 Rust。

## 小结

| 问题 | 做法 |
| --- | --- |
| 指令跨线程 | 移交所有权，主队列串行执行 |
| 视图到节点的映射 | 节点号存入 `view.tag` |
| UIKit 同步询问 | 答案预先挂在视图上 |
| 首帧闪白 | 首帧前保持启动图颜色 |
| 高刷屏 | 申请最高帧率，空闲时暂停 |

下一篇：[macOS](08-nsh到macOS.md)
