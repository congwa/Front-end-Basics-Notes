# nsh 是什么

nsh 用一份界面代码覆盖手机、桌面、网页和终端：

```tsx
import { mount, signal, Text, View } from "nsh";

function App() {
  const count = signal(0);
  return (
    <View class="flex-1 items-center justify-center gap-4 bg-background">
      <Text class="text-3xl">{count()}</Text>
      <View onPress={() => count.update((c) => c + 1)} role="button" class="bg-primary px-5 py-3">
        <Text class="text-primary-foreground">Tap</Text>
      </View>
    </View>
  );
}

mount(App);
```

切换平台只需更换参数：

```sh
nsh package App.tsx --target android
nsh package App.tsx --target web
nsh package App.tsx --target tui
```

## 1. 定位

- **语法用 TSX，更新机制接近 Solid。** 组件函数只执行一次。信号变化时，只重跑读取该信号的代码。没有虚拟 DOM。
- **使用平台视图。** Android 用 `View`，iOS 用 `UIView`，Linux 用 GTK 控件。只有 Web 目标使用浏览器引擎。
- **工具链是单个可执行文件 `nsh`。** 编译、开发服务器、测试、打包都由它完成，无需 Node.js。原生平台上，TSX 编译后由 QuickJS 执行。QuickJS 是可嵌入应用的小型 JS 引擎。
- **主体是 Rust。** 信号、布局、列表、文字、动画都用 Rust 实现，TSX 调用它们。应用也可全部用 Rust 编写，此时安装包不含 QuickJS。

## 2. 来源

长桥先用 GPUI 开发桌面交易软件，之后为手机端开发插件层，再扩展为全平台框架。时间线见[上一篇](00-nsh的背景与版本历史.md)。

由此形成两个特点：

- **可嵌入**：没有全局单例，每个视图是一个独立引擎。
- **沙箱和签名**：插件由第三方编写，权限、限额、验签从早期版本就已加入。

## 3. 八个后端

| 后端 | 显示方式 | 最低要求 |
| --- | --- | --- |
| iOS | UIKit，文字用 CoreText | iOS 15 |
| Android | Android `View`，文字用 `StaticLayout` | Android 8（API 26） |
| macOS | AppKit、Core Animation | macOS 14 |
| Windows | Win32 窗口、Direct2D、DirectWrite | Windows 10 1809 |
| Linux | GTK 4、Pango | GTK 4.14 |
| Web | HTML 元素和 CSS | 现代浏览器 |
| 终端 | ratatui 字符格 | 常见终端 |
| GPUI | GPUI 图元 | 仅用于嵌入 GPUI 应用 |

iOS、Android、macOS、Linux 上，每个需要显示的节点对应一个系统视图。Windows 上，nsh 维护视图树，用 Direct2D 画进一个窗口，绘图、文字和输入法使用系统接口。

`nsh/base` 提供按钮、菜单、表格的行为、焦点和无障碍信息。颜色、圆角、动效由应用定义。

## 4. 与其他方案的区别

| | 界面绘制 | 更新方式 | 应用逻辑 |
| --- | --- | --- | --- |
| Electron | 自带 Chromium | 网页框架操作 DOM | Node 和浏览器 |
| Tauri | 系统 WebView | 网页框架操作 DOM | WebView 的 JS，加 Rust 后端 |
| React Native | 平台视图 | 组件重跑，比较差异 | JS 引擎 |
| Flutter | 自带渲染引擎 | Widget 重建，比较差异 | Dart |
| nsh | 平台视图（Windows、终端、GPUI 为自绘树） | 信号更新依赖处 | QuickJS 或 Rust；Web 用浏览器的 JS |

- **React Native** 在 JS 中协调组件树。nsh 的 JS 只运行应用函数，信号调度、节点创建、列表窗口、布局在 Rust 中完成。
- **Flutter** 自行绘制全部像素，并自行对接文字编辑、选择和无障碍。nsh 优先使用平台实现，需维护八个后端。

逐项对比：[Electron](13-nsh对比Electron.md)、[Tauri](14-nsh对比Tauri.md)、[React Native](16-nsh对比React-Native.md)、[Flutter](17-nsh对比Flutter.md)、[shadcn/ui](15-nsh对比shadcn-ui.md)。

## 5. 官方性能数据

来自[官方性能报告](https://nsh.dev/docs/performance-report)，未复测：

| 项目 | nsh | 对照 |
| --- | --- | --- |
| macOS 计数器，进程启动到窗口出现 | 146–165 ms | Swift + AppKit 窗口 132–139 ms |
| macOS 计数器，静止内存 | 26.4–26.5 MB | AppKit 窗口 18.7–18.8 MB |
| 引擎启动 | 75–155 µs | |

官网的“首帧约 1 ms”指引擎计算并提交第一帧的时间，不含系统启动应用和创建窗口的时间。

实测见[下一篇](02-架构：从点击到挂载指令.md)：无窗口测试中，点击一次，引擎整轮耗时 7–17 µs。

## 6. 适用范围

适合：

- 界面同时覆盖手机、桌面、网页，桌面端不带浏览器；
- 在已有原生应用中加入可单独更新的界面；
- 数据高频刷新，例如行情、日志、监控；
- 团队可使用 Rust。

限制：

- **生态**：npm 的界面库和 Node 库不可用，纯逻辑包大多可用，部分原生 SDK 需自行接入。见[生态篇](18-生态.md)。
- **稳定性**：仓库创建于 2026 年 10 月，当前 0.11，接口仍在变化。
- **排错**：平台问题可能涉及 Rust、JNI、GTK。
- **现有网站封装为客户端**：Tauri 的工作量更小。

下一篇：[架构](02-架构：从点击到挂载指令.md)
