# nsh → Windows

Win32 中与 `UIView`、`NSView` 对应的是子窗口，为每个节点创建子窗口开销过大。Windows 后端维护自己的视图树，用 Direct2D 画进**一个**窗口。

本篇来自源码阅读。在 Mac 上打 Windows 包失败，未运行。

## 1. 产物

```text
.nsh\out\Counter\
├── Counter.exe            预制运行器，含应用图标
└── nsh\
    ├── bundle.nshc        应用代码
    ├── app.json
    └── assets\
.nsh\out\Counter.zip          同样的内容
.nsh\out\Counter.iss          Inno Setup 脚本
.nsh\out\Counter-setup.exe    装了 Inno Setup 6 才会生成
```

exe 从同级目录读取 `nsh\`，分发时需包含整个目录。入口文件声明 `windows_subsystem = "windows"`，启动时不显示控制台。

## 2. 启动

```mermaid
sequenceDiagram
    participant M as 主线程
    participant U as nsh-ui 线程
    participant E as 引擎线程
    M->>M: 读字节码，选出要运行的版本
    M->>U: 新建 UI 线程，等待其结束
    U->>U: 设置 DPI，初始化 OLE
    U->>U: 建隐形宿主窗口，确定尺寸
    U->>E: load(bundle)
    E->>E: 第一次 commit
    E->>U: PostMessage(WM_NSH_WAKE)
    U->>U: 消息循环：应用指令，绘制，呈现
```

- **界面在独立线程。** [`run_app`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/app.rs#L686) 创建 `nsh-ui` 线程，栈为 8 MB。绘制和命中测试沿视图树递归，需要较大的栈。
- **先确定尺寸，再启动引擎。** [`run_on_this_thread`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/app.rs#L812) 先将窗口放到目标显示器并取得 DPI，再加载应用。

应用加载失败时，弹出错误框后退出。

## 3. 更新

### 唤醒

[`send`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/surface.rs#L102)（简化）：

```rust
fn send(&self, message: Message) {
    self.tx.send(message);
    if !self.pending.swap(true, Ordering::AcqRel) {
        wake(hwnd);          // PostMessage(WM_NSH_WAKE)
    }
}
```

数据进入队列，窗口消息只用于唤醒。`pending` 为真时不再发送。窗口过程[收到消息后](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/window.rs#L1742)一次取空队列。

应用指令时，部分 COM 接口会派发窗口消息，导致 [`drain`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/surface.rs#L1799) 重入。`drain` 检测到重入时只做记录，本轮结束后再执行一次。

### 绘制

“4 号文字换成 1”的过程：

```text
改视图树里 4 号节点的内容
 → 把它的矩形记为脏区，窗口标记为需要重画
 → WM_PAINT
 → render::frame：Direct2D 只画脏区
 → Present1：把脏区告诉系统
```

绘制在 [`frame`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/render.rs#L2292)，呈现在 [`present`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/gfx.rs#L803)。

交换链有两块轮流使用的缓冲，当前缓冲保存的是上上帧的内容。因此实际绘制区域是[两帧脏区之和](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/gfx.rs#L751)。

## 4. 点击

```text
WM_LBUTTONUP / WM_POINTERUP
 → 统一成 PointerEvent             鼠标、触摸、笔走同一条路
 → up → pick                      在自己的树上做命中测试
 → press_event → dispatch_event
 → 引擎线程
```

系统提供窗口坐标。[`pick`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/input.rs#L2276) 按裁剪、变换和层级在视图树上找到目标，[`press_event`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/input.rs#L3186) 将事件发给引擎。

## 5. 文字和输入框

**显示**：引擎线程用 DirectWrite 排版，记录字体、字形编号和位置。UI 线程用 [`DrawGlyphRun`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/text.rs#L5568) 绘制，不重新排版。

**编辑**：使用系统的[无窗口 RichEdit](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/richedit.rs#L1)，由它处理光标、选区、撤销、输入法和表情面板。它不占子窗口，画在 nsh 的画布上，可随视图裁剪、变换、淡出。

## 6. 动画

[`Ticker`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/window.rs#L3632) 是独立线程，循环调用 [`DwmFlush`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-windows/src/window.rs#L3664) 等待系统合成一帧，再向 UI 线程发送 `WM_NSH_TICK`。上一条消息处理完之前不发送新消息。

锁屏或远程会话可能停止合成，此时由定时器保证动画按时结束。

## 7. 形态

| 形态 | 获取方式 | 说明 |
| --- | --- | --- |
| 免安装版 | `--target windows` 的目录或 `.zip` | 解压后运行 |
| 安装版 | 同一命令，需 Inno Setup 6 | 装到当前用户目录，无需管理员权限 |
| 微软商店 | `--format msix` | 无需 Windows SDK |
| 托盘应用 | `Tray` 加隐藏窗口 | 图标在通知区域 |
| 嵌入 Win32 程序 | `AppView`，一个子窗口 | 只有 Rust 接口 |

桌面能力：

- 五种 `<Window>`，工具类窗口归父窗口所有，不占任务栏；
- 每个普通窗口有独立菜单栏；
- 支持 Windows 11 背景材质和透明窗口的局部模糊；
- 关闭最后一个窗口默认退出应用。

嵌入时传入父窗口句柄，父窗口尺寸变化时由宿主调用 `MoveWindow`：

```rust
let view = AppView::new(Some(parent), options)?;
view.load(Root::of::<my_app::App>().into());
```

## 8. 自绘的代价

- **网页视图**由另一个进程绘制。首次出现网页视图时，nsh 将窗口分为网页下层、网页、网页上层，由 DirectComposition 合成，使弹窗可覆盖网页。没有网页视图的窗口不分层。
- **自带子窗口的第三方控件**始终显示在 nsh 内容之上。
- **无障碍**由 nsh 自行对接。

生成的 exe **未签名**，需使用自己的证书签名，否则会触发 SmartScreen 提示。

## 小结

| 问题 | 做法 |
| --- | --- |
| 子窗口开销 | 自有视图树，画进一个窗口 |
| 唤醒消息过多 | 标志位控制，同时只有一条 |
| 重画开销 | 脏区绘制，并补上一帧的脏区 |
| 输入框 | 使用系统的无窗口 RichEdit |
| 动画节拍 | 独立线程等待系统合成器 |

下一篇：[Linux](10-nsh到Linux.md)
