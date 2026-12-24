# nsh → Linux

Linux 后端基于 GTK 4。每个节点是一个 GTK 控件，位置由 nsh 计算。

本篇来自源码阅读。在 Mac 上打 Linux 包失败，未运行。

## 1. 产物

```text
.nsh/out/Counter/
├── Counter                      预制运行器
├── nsh/
│   ├── bundle.nshc              应用代码
│   ├── app.json
│   └── assets/
├── com.example.counter.desktop       桌面入口
├── com.example.counter.png           256×256 图标
└── com.example.counter.metainfo.xml  软件中心用的介绍
.nsh/out/Counter.tar.gz
```

界面库不在包内。目标机器需安装 GTK 4.14 以上和 Pango。官方运行器默认链接 WebKitGTK 6.0，缺少时应用无法启动，与是否使用网页视图无关。

## 2. 启动

```mermaid
sequenceDiagram
    participant M as main
    participant G as GApplication
    participant V as AppView
    participant E as 引擎线程
    M->>M: 读字节码，选出要运行的版本
    M->>G: 建 gtk::Application，app.run()
    alt 已有一个实例，且应用要求单例或处理链接
        G-->>G: 把参数交给先启动的那个，然后退出
    else 第一次启动
        G->>V: activate：建隐形宿主窗口和 AppView
        V->>E: load(bundle)
        par 同时进行
            E->>E: 第一次 commit
            V->>V: 装样式表，准备 GPU 渲染器
        end
        E-->>V: 第一批指令：打开应用声明的窗口
    end
```

入口是 [`run_app`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/app.rs#L649)，窗口在 [`activate`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/app.rs#L799) 回调中创建。

单例由 GTK 的 `GApplication` 实现：再次启动时，命令行转交首个进程。应用在 `nsh.json` 声明链接协议、文件类型或单例时启用。

## 3. 更新

[`send`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/surface.rs#L196) 与 Windows 相同：数据进入队列，`pending` 保证同时只有一次唤醒。唤醒通过 GTK 主循环。

取批任务的优先级是 [`HIGH_IDLE`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/surface.rs#L46)：

```text
输入事件  →  取批次  →  布局和绘制  →  空闲任务
```

源码注释说明了原因：一帧的绘制时间超过刷新间隔时，下一帧立即到期，默认空闲优先级的任务得不到执行，更新会停止。

[`apply`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/surface.rs#L1170) 逐条执行后，GTK 分两步处理：

1. [`size_allocate`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/view.rs#L1025)：填入 Taffy 计算的坐标，滚动、吸顶、变换合成一个矩阵。
2. [`snapshot`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/view.rs#L1119)：产出渲染节点，由 GTK 交给 GPU 绘制。

GTK 询问控件所需尺寸时，`NshView` 返回 0，跳过 GTK 的尺寸协商。

## 4. 拖动窗口

nsh 先估算[本帧能否等待引擎](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/surface.rs#L138)：

```text
预计总耗时 = 引擎上次布局的时间 + 应用批次的时间 + 绘制的时间
放得进 8.3 毫秒（120 Hz 的一帧）→ 等
放不进                           → 不等，这一帧用旧布局，下一帧追上
```

估算依据是最近几次缩放的实测开销。

## 5. 点击

```text
GTK 事件
 → 根控件上的一个控制器，在“捕获阶段”先看到所有指针事件
 → pick                      自己做命中测试
 → press_event → dispatch_event → 引擎线程
```

[控制器](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/input.rs#L274)装在根控件上，先于内层控件收到事件，且不拦截。输入框仍可正常获得点击和焦点。

[`pick`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/input.rs#L1888) 遍历视图树做命中测试，处理 nsh 的裁剪、隐藏和 `pointerEvents` 规则。

## 6. 文字和输入框

**显示**：Pango 对象不能跨线程使用，引擎线程维护单独的字体表。排版后传递字体描述、字形编号和位置，主线程据此取得相同字体并生成 [`TextNode`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/text.rs#L2908)。

两侧都关闭字形微调和位置取整，保证测量宽度与绘制宽度一致。

**编辑**：单行用 `gtk::Text`，多行用 `gtk::TextView`，移除 GTK 的背景和边框。输入法由系统处理。

## 7. 动画

动画注册在 GTK [帧时钟](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-linux/src/surface.rs#L1461)上，结束后注销。

窗口最小化时帧时钟停止，由一次性定时器保证动画按时结束并触发回调。

## 8. 形态

| 形态 | 命令 | GTK 来源 |
| --- | --- | --- |
| 目录 / `.tar.gz` | `--target linux` | 用户安装 |
| AppImage | [`--format appimage`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-cli/src/linux_store.rs#L404) | **用户安装**，包内不含 |
| Flatpak | [`--format flatpak`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-cli/src/linux_store.rs#L626) | GNOME 运行时自带 |
| Debian / Ubuntu | [`--format deb`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-cli/src/linux_pkg.rs#L219) | 写为依赖，apt 自动安装 |
| Fedora / openSUSE | [`--format rpm`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-cli/src/linux_pkg.rs#L230) | 写为依赖，dnf 自动安装 |
| 嵌入 GTK 程序 | `AppView`，一个 GTK 控件 | 宿主负责，只有 Rust 接口 |

支持五种 `<Window>`。托盘使用 `StatusNotifierItem` 协议，Plasma 和多数面板可显示，GNOME 需安装 AppIndicator 扩展。

## 9. 限制

- `Menu.setApplicationMenu` 设置的菜单栏目前**不显示**，需在窗口内自行绘制菜单。
- 网页视图依赖 WebKitGTK 沙箱，系统限制非特权用户命名空间时不可用。
- 打包需在 Linux 上进行，运行器只对应打包机的处理器架构。
- 官方设计文档写明，新窗口模型在 Linux 上待平台验证。

## 小结

| 问题 | 做法 |
| --- | --- |
| GTK 自带布局 | 只作容器，坐标来自 Taffy |
| 慢应用收不到更新 | 取批任务排在绘制之前 |
| 缩放时是否等待 | 按实测开销估算，超出预算不等待 |
| Pango 不能跨线程 | 两侧各有字体表，只传数据 |
| 发行版差异 | 五种包格式，AppImage 不含 GTK |

下一篇：[Web](11-nsh到Web.md)
