# nsh → 终端

终端后端将界面画成字符格。同一份计数器代码无需修改：

```text
              0
             Tap
```

**实测**：已打包并在伪终端中运行，按键后数字正确变化。字节数来自该次运行。

## 1. 产物

```text
.nsh/out/counter/
├── counter              57,038,480 字节，终端宿主
└── nsh/
    ├── bundle.nshc      1,198 字节，和 macOS 包里的大小一样
    └── app.json
.nsh/out/counter.tar.gz    23,189,853 字节
```

程序启动时检查同级目录的 [`nsh/app.json`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-tui-host/src/package.rs#L16)。存在时作为该应用运行，命令行参数交给应用；不存在时作为开发工具运行。在 `~/.local/bin` 建立软链接后可作为命令使用。

## 2. 启动

```mermaid
sequenceDiagram
    participant M as main
    participant T as 终端
    participant V as AppView
    participant E as 引擎线程
    M->>T: 进入全屏模式，打开鼠标
    M->>T: 询问前景色、背景色、键盘协议、同步输出
    T-->>M: 返回支持的项
    M->>V: 绘制一次，取得行列数
    M->>V: load(bundle)
    V->>E: 启动引擎，视口 = 行列数 × 格子大小
    E->>E: 第一次 commit
    M->>V: run_app 主循环
```

根据终端背景色选择深色或浅色模式，无法取得时使用深色。

首次布局需要真实尺寸，因此[先绘制一次再加载](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-tui-host/src/lib.rs#L251)。

## 3. 更新

[主循环](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-tui/src/run.rs#L27)决定绘制时机，绘制前取出积压的批次：

```text
循环：
  到达绘制时间：取出所有批次 → 改视图树 → 画进字符缓冲
  等键盘输入，最多等 16 毫秒
```

引擎提交后设置标记，循环下次唤醒时绘制。引擎主动发起的更新最多延迟约 16 毫秒。

输出优化：

1. ratatui 比较前后两个缓冲，只输出变化的格子；
2. [`Frames`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-tui-host/src/terminal.rs#L141) 将一帧合并为一次写出。终端支持同步输出时，前后加 `?2026` 标记，避免显示未完成的画面。

**实测**：每次按回车写出 94 字节，主要内容：

```text
ESC[7;25H   ESC[1m   1
移到 7 行 25 列  粗体   写一个字符
```

## 4. 布局

core 按“点”计算，默认一格为 8×16 点，可在 `nsh.json` 修改。终端使用[专门的布局算法](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/tui.md#L50)：

| 界面代码 | 终端结果 |
| --- | --- |
| 行内间距 | 1 列，24 点以上为 2 列 |
| 列间距 16 点以上 | 空 1 行 |
| 横向内边距 8 点以上 | 1 格，24 点以上为 2 格 |
| 圆角卡片边框 | `╭╮╰╯` 制表符 |
| 按钮、标签页、输入框 | 一行，无边框 |
| 任意字号 | 一行高，字重 600 以上加粗 |
| 中文、表情 | 占两格 |

颜色按含义映射到终端主题：红色按钮用主题的红色，灰色文字用调淡的前景色。16 色终端使用线条、粗体和反色。

## 5. 输入

回车对应点击：

```text
回车
 → 找到当前焦点所在的控件
 → 依次发出 onPressDown、onPressUp、onPress
 → dispatch_event → 引擎线程
```

[事件](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-tui/src/keyboard.rs#L1126)不带坐标，依赖点击坐标的应用会取得默认值。

| 按键 | 作用 |
| --- | --- |
| Tab / Shift+Tab | 下一个 / 上一个控件 |
| 方向键 | 移到该方向最近的控件 |
| 回车、空格 | 按下 |
| Esc | 离开输入框、关闭弹窗、返回上一页 |
| Ctrl+S / Ctrl+R | 搜索屏幕文字 |
| F10 | 打开顶部菜单栏 |

支持鼠标点击、滚轮和拖选。

旧终端只报告按下。支持 kitty 键盘协议的终端可报告松开，并区分 Ctrl+I 和 Tab。

## 6. 组件外观

| 组件 | 终端显示 |
| --- | --- |
| Checkbox | `[✓]` / `[ ]` |
| Radio | `[●]` / `[ ]` |
| Slider | `━━━●───` |
| Select | 值后加 `▾` |
| 折叠面板 | `▸` / `▾` |
| Toast | 底部固定一行，新消息替换旧消息 |

终端组件不堆叠、不悬停展开、没有进出场动画。应用可通过 `platform.idiom === "terminal"` 判断环境。

## 7. 形态

| 形态 | 获取方式 | 说明 |
| --- | --- | --- |
| 全屏终端应用 | `--target tui` | 目录和 `.tar.gz`，每个系统单独打包 |
| 嵌入 ratatui 程序 | [`AppView`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-tui/src/app.rs#L2148)，一个 Widget | 占一块区域 |
| 无界面运行 | `--headless` | 用于自动化测试 |

嵌入时由宿主控制：

```rust
terminal.draw(|frame| view.render(frame, area))?;  // 宿主决定绘制时机和位置
view.handle(input);                                 // 宿主转发按键
let due = view.next_frame_deadline();               // 返回下次绘制时间
```

宿主可用 [`set_wake_callback`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-tui/src/app.rs#L634) 接收引擎线程的唤醒。

## 8. 限制

- 图片、阴影、渐变、细微动效会简化或省略。
- 终端宿主直接读取包内字节码，代码中未找到热更新步骤，更新需重新分发。
- 为手机设计的页面可以运行，布局需要调整。

## 小结

| 问题 | 做法 |
| --- | --- |
| 没有像素 | 一格 = 8×16 点，专用布局算法 |
| 没有原生视图 | 视图树画进字符缓冲 |
| 整屏重写闪烁 | 比较格子，使用同步输出 |
| 没有鼠标坐标 | 焦点加回车，事件不带位置 |
| 颜色由用户主题决定 | 按含义映射 |

下一篇：[GPUI](10-nsh到GPUI.md)
