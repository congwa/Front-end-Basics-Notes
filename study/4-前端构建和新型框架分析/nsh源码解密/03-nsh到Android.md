# nsh → Android

APK 包含通用 Java 壳、Rust 编译的 `libnsh.so` 和应用字节码。引擎在独立线程计算变化，编码成一个字节数组，**通过一次 JNI 调用**交给 UI 线程，由 Java 创建和修改 `View`。

本篇来自源码阅读，未在设备上运行。

## 1. 产物

```text
counter.apk
├── AndroidManifest.xml          nsh 生成，入口是 com.longbridge.nsh.AppActivity
├── classes.dex                  预制的 Java 壳，所有应用共用
├── lib/arm64-v8a/libnsh.so      预制的 Rust 引擎 + QuickJS
├── lib/armeabi-v7a/libnsh.so
└── assets/nsh/
    ├── bundle.nshc              应用代码，计数器是 1198 字节
    ├── app.json                 名字、id
    └── assets/                  图片、字体
```

纯 TSX 应用打包时不编译 Java 和 Rust。0.11.0 发行包中，arm64 的 `libnsh.so` 为 55 MB，`classes.dex` 为 862 KB。

## 2. 启动

```mermaid
sequenceDiagram
    participant S as Android 系统
    participant A as AppActivity
    participant V as NshView
    participant H as Rust Host
    participant E as 引擎线程
    S->>A: onCreate
    A->>V: new NshView，setContentView
    V->>H: Native.create（加载 libnsh.so）
    A->>V: loadAssetBundle("nsh")
    V->>H: Native.load(字节码, 权限, 配置)
    Note over H: 尺寸未知，存入 pending
    S->>V: onSizeChanged
    V->>H: Native.resize(宽, 高)
    H->>E: 取出 pending，启动引擎
    E->>E: 执行字节码，第一次 commit
    E->>V: submit(第一批指令)
```

- [`AppActivity.onCreate`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/AppActivity.java#L68)：发布版入口。区分 Rust 应用和 TSX 应用，TSX 应用调用 `loadAssetBundle`。
- [`loadAssetBundle`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/NshView.java#L571)：从 assets 读取字节码、权限声明和更新配置，交给 Rust。
- [`Host::load`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/src/host.rs#L224)：宽高为 0 时，将应用存入 `pending` 并返回。
- [`Native.resize`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/src/host.rs#L1565)：收到首个真实尺寸后启动应用。

布局依赖屏幕尺寸。等待真实尺寸可避免首帧跳动。

配置热更新后，启动时会检查已下载的新版字节码并优先运行（见 [12](12-软件形态：独立、嵌入、热更新、扩展.md)）。

## 3. 更新

[`Sink::submit`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/src/host.rs#L509) 在**引擎线程**执行：

1. **压平**：只负责布局的容器不创建 `View`；
2. **分流**：动画指令留在 Rust，进入动画队列；
3. **编码**：其余指令写成小端序的整数和浮点数；
4. **提交**：调用一次 `NshView.submit(byte[] ops, Object[] objects, long seq)`。

500 条指令也只需一次 JNI 调用。字符串和排好的文字放在 `objects`，字节流写入其下标。

“4 号文字换成 1”的编码：

```text
ops:     [6=TEXT] [4=节点号] [0=objects 下标] [x] [y] [宽] [高] ...
objects: [ StaticLayout("1") ]
```

Java 切到 UI 线程后逐条解码（[`Mounter.apply`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/Mounter.java#L542)，简化）：

```java
ByteBuffer b = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
while (b.hasRemaining()) {
    int op = b.getInt();
    switch (op) {
        case CREATE: create(b.getInt(), b.getInt()); break;
        case INSERT: insert(b.getInt(), b.getInt(), b.getInt()); break;
        case FRAME:  frame(b.getInt(), b.getFloat(), b.getFloat(), b.getFloat(), b.getFloat()); break;
        case TEXT:   /* 取出 objects 里排好的 Layout，交给 TextBox */ break;
        // ……
    }
}
```

[`make`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/Mounter.java#L1070) 按种类创建视图：容器为 `Box`，文字为 `TextBox`，滚动为 `ScrollBox`，输入框为 `InputBox`。

坐标以 dp 传输，Java 按屏幕密度换算为像素。

### 压平

[`Flattener`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/flatten.rs#L76) 去掉纯布局节点，子节点挂到上一级并加上偏移：

```text
逻辑树                      实际 View 树
root                        root
└── row（只排版）     →     ├── text   (x + row.x)
    ├── text                └── button (x + row.x)
    └── button
```

`row` 增加背景色后，会在该批次中升级为 View，并收回子节点。

## 4. 点击

```text
Box（Android View）判断这是一次点击
 → Mounter.press          播放系统按键音，算坐标
 → Native.press           JNI，带节点号、位置、修饰键
 → host.control().dispatch_event
 → 引擎线程执行 onPress
 → commit → submit        回到第 3 节
```

入口在 [`Box.java`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/Box.java#L2506)，JNI 端是 [`Native_press`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/src/host.rs#L2006)。Rust 端发送消息后立即返回。

从点击到变化跨线程两次：UI → 引擎 → UI。

## 5. 文字

[`text.rs`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/src/text.rs#L1) 在引擎线程通过 JNI 创建 `StaticLayout`，用于测量并交给 `TextBox`。

[`TextBox.onDraw`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/TextBox.java#L523) 只绘制，不重新排版。相关 JNI 调用都在引擎线程。

## 6. 动画

[`onFrame`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/NshView.java#L1653) 注册在 Choreographer 上。Choreographer 是 Android 的帧时钟。

```text
Choreographer 回调
 → Native.tick(时间)      Rust 推进所有动画，返回一个 float[]
 → mounter.outputs(...)   把位移、透明度写到 View 上
```

动画不经过引擎线程和 JS。没有动画时不注册回调。窗口不可见时暂停，重新显示后继续。

动画指令在 Rust，视图指令在 Java。每批带序号 `seq`，Java 应用完视图后调用 [`afterBatch(seq)`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/src/host.rs#L2863)，Rust 再执行该批动画。

## 7. Rust 应用

`AppActivity` 调用 `view.runRustApp("nsh")`。应用编入 `libnsh.so`，不含字节码和 QuickJS。`commit` 之后的流程相同。

## 8. 形态

| 形态 | 获取方式 | 说明 |
| --- | --- | --- |
| 直接安装 | `--target android` | `.apk`，未提供密钥时用调试签名 |
| Google Play | `--format aab` | `.aab`，无需 Gradle 和 bundletool |
| 嵌入 Java / Kotlin 应用 | `nsh.aar` 的 `NshView` | `FrameLayout`，可同时放多个 |
| 纯 Rust 应用 | 相同的打包命令 | 应用编入 `libnsh.so` |

嵌入时，每个 `NshView` 有独立的引擎线程和 JS 虚拟机：

```kotlin
val nsh = NshView(this)
nsh.setLimits(128, 0, 10_000, 1_000, 50_000)  // 堆、栈、加载时限、单次调用时限、节点数
layout.addView(nsh)
nsh.loadAssetBundle("nsh")
```

返回键由导航栈处理：先关弹窗，再退页面。Android 端不提供桌面的窗口、托盘和菜单栏。

`nsh.aar` 只能加载 TSX 应用和签名包。Rust 界面目前只能打包为 APK。

## 小结

| 问题 | 做法 |
| --- | --- |
| JNI 调用次数 | 一次提交编码成一个字节数组 |
| View 层级 | 压平纯布局节点 |
| 文字排版耗时 | 引擎线程排版，UI 线程绘制 |
| JS 占用时的动画 | 动画在 Rust 中，由 Choreographer 推进 |
| 首帧跳动 | 取得真实尺寸后启动引擎 |

下一篇：[iOS](04-nsh到iOS.md)
