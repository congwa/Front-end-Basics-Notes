# nsh 小程序平台的实现

两个外部平台包，都把现有的 TSX 应用生成微信小程序工程，界面代码不改：

| | [`nsh-platform-weapp-ts`](https://github.com/congwa/nsh-platform-weapp-ts) | [`nsh-platform-weapp`](https://github.com/congwa/nsh-platform-weapp) |
| --- | --- | --- |
| 命令 | `nsh package --target weapp-ts` | `nsh package --target weapp` |
| 引擎 | TypeScript 重新实现 | 官方引擎（wasm） |
| 布局 | 微信计算 | 引擎计算，小程序按坐标摆放 |
| `nsh/base` | TypeScript 重新实现 | 官方组件 |
| 计数器主包 | 0.26 MB | 1.45 MB |
| 官方例子 tasks 主包 | 0.29 MB | 1.49 MB |
| 官方 gallery | 主包 1.76 MB，三个分包 | 引擎 3.42 MB，超过限制 |
| nsh 更新后 | 逐项跟进 | 换用新引擎，检查挂载协议 |

nsh 本体不需要修改。`nsh package --target foo` 会执行名为 `nsh-platform-foo` 的程序，见[02 边界](02-边界：nsh管什么不管什么.md)。

**两个包都未在微信开发者工具和真机上运行。** 本篇的运行结果来自无界面 Chrome：用微信开源的 glass-easel 显示生成的工程，`wx` 接口是模拟的。

## 1. 为什么有两个

官方的 `nsh/base` 只有 Rust 实现。TSX 应用写的 `<Button>` 是对 Rust 组件的调用，不带引擎就没有组件。因此只有两种选择：

- **带引擎。** 组件是官方的，行为一致；最小的工程也超过 1 MB。
- **不带引擎。** 体积小；组件要全部重写。

`weapp-ts` 共约 3.8 万行，其中 `nsh/base` 占 2.4 万行。组件是主要工作量，运行时和打包占比较小。

## 2. weapp-ts：架构

```mermaid
flowchart TB
    subgraph P["打包（src/cli）"]
        A["App.tsx"] -->|"nsh build --split"| B["应用代码：调用 nsh:rt"]
        B --> C["esbuild：与 TypeScript 运行时一起拆分"]
        C --> D["主包 + 分包"]
    end
    subgraph R["逻辑层（src/runtime）"]
        E["响应式：signal、computed、effect"] --> F["节点树"]
        F --> G["样式：类名、主题 → 内联 CSS"]
        G --> H["合并为按路径的 setData"]
    end
    subgraph V["渲染层（src/shell）"]
        I["递归组件 nsh-node，微信布局"]
    end
    D --> E
    H --> I
    I -->|"触摸、滚动、输入"| E
```

| 目录 | 行数 | 职责 |
| --- | --- | --- |
| `src/cli` | 841 | 调用 nsh、打包、分包、写工程 |
| `src/shell` | 47 | 页面和递归组件，只显示数据、转发事件 |
| `runtime/core` | 2,047 | 响应式、`nsh:rt`、节点树、`setData` |
| `runtime/style` | 1,460 | 类名、主题、颜色 → 内联 CSS |
| `runtime/elements`、`input`、`motion` | 4,044 | 元素、手势、动画 |
| `runtime/services`、`api` | 2,848 | 页面栈、存储、音频、权限、对外接口 |
| `runtime/base` | 24,566 | `nsh/base` 的组件 |
| `runtime/realm`、`node` | 3,520 | 逻辑层缺少的 `URL`、`fetch` 等标准对象，`node:` 模块 |

依赖方向固定：节点树和样式不引用元素、组件和对外接口，由[单元测试](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/test/unit/modules.test.ts#L30)检查。

## 3. weapp-ts：关键做法

### 点击一次

1. 触摸事件冒泡到组件实例最外层，由 `data-i` 得到节点编号。
2. 处理函数写入信号，只重算依赖它的字段。
3. [`commit`](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L535) 收集变化的字段，从节点向上[找到所在的组件实例](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L483)，得到相对路径。
4. 同一个实例的修改[合成一次 `setData`](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L700)。

### 模板

WXML 模板不能递归，打包时[展开 10 层](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/cli/wxml.ts#L48)，更深的节点交给下一个组件实例。所有应用使用同一份模板，标签、样式、文字都由数据给出。

[上一篇](24-TSX接入小程序：不带引擎的方案.md)的第二版原型把结构编译成专用模板，首次数据更少。实现没有采用：官方 gallery 的 1522 个块里，原型只能识别 75 个，其余仍要走通用模板，两套路径都要维护。代价是首次数据更大，见第 4 节。

### 增删子节点

子节点的数据[分成两份](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L434)：`c` 按编号存内容，`o` 存先后。

```json
{ "c": { "n1a": { "k": "v" }, "n1b": { "k": "t" } }, "o": ["n1a", "n1b"] }
```

```html
<template is="n2" wx:for="{{n.o}}" wx:key="*this" data="{{n:n.c[item]}}"/>
```

在最前面加一行时，只发送新行的内容和 `o`。早期版本用一个数组保存子节点，插入会使后面的下标全部变化，只能整个重发。

`setData` 不能删除字段，去掉的子节点留下 `null`，积累较多时重发一次 `c`。基础库 3.8.12 起的 `spliceArrayDataOnPath` 可以直接增删数组项，实现没有使用它，以支持更低的基础库。

### 样式

类名在运行时[转成内联 CSS](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/style/css.ts#L275)。动态拼接的类名可以直接使用，不需要提前声明，也不受 WXSS 类名字符的限制。

### 页面、列表、动画

| 功能 | 做法 |
| --- | --- |
| `NavStack` | 铺满窗口时每压入一屏打开一个原生页面，返回手势由微信处理。原生页面最多用 [9 层](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/services/pages.ts#L14)，更深的在当前页面里切换 |
| `List`、`DataTable`、`Tree` | 只创建可见的行，滚动时重用 |
| 时间动画 | 能写成 CSS 过渡的只发送终点，不逐帧 `setData`。`loop`、`sequence` 里晚开始的一步缩短过渡，准时结束 |
| 代码编辑器、富文本、终端 | 文字按行画成节点，光标和选区自己画，由一个不可见的输入框接收输入 |
| `lazy(() => import(…))` | 主包放不下时[放进分包](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/cli/packs.ts#L13)，用 `require.async` 加载 |

### 权限

规则与官方相同，读取 `nsh.json` 的 `capabilities`。宿主方法、TCP、`fs/promises`、`process.exit` 必须登记，否则报错。

## 4. weapp-ts：实测

nsh 0.11.0，压缩代码后：

| 应用 | 代码 | 主包 | 分包 |
| --- | --- | --- | --- |
| 计数器 | 0.19 MB | 0.27 MB | — |
| tasks（官方例子） | 0.22 MB | 0.29 MB | — |
| 编辑器、富文本、终端、公式 | 1.81 MB | 1.88 MB | — |
| 官方 gallery | 3.55 MB | 1.76 MB | 1.67 MB、0.58 MB、33 KB |

计数器首次发送 977 字节。点击一次共 508 字节，含按下和松开的样式变化。

1000 行列表，与上一篇原型使用同一份源码；`List` 一栏把 `Scroll` + `Each` 换成 `List`：

| 操作 | `Scroll` + `Each` | `List` |
| --- | --- | --- |
| 首次数据 | 1034 KB | 38 KB |
| 勾选一行 | 391 字节 | 418 字节 |
| 在最前面加一行 | 7.9 KB | 1.3 KB |
| 删除一行 | 6.9 KB | 0.3 KB |

内联样式随每个节点发送，首次数据比原型大。增删时的数据主要是 `o`，随行数增加。改用两份数据之前，`Scroll` + `Each` 在最前面加一行要发送 996 KB。**长列表应使用 `List`。**

与官方网页版比较 gallery 截图：手机宽度 77 页、1024 宽 76 页、48 组交互，版式和内容相同。差别有不支持的能力、随机数据、几像素的行高、惯性滚动的停止位置和部分文字的折行。

## 5. weapp：带引擎的版本

采用[23 篇](23-接入微信小程序.md)第 5 节的“使用微信的 JS 引擎”：应用的 JS 由微信执行，与 wasm 引擎互相调用。显示层参考了 `nsh-platform-miniprogram`。

```mermaid
flowchart LR
    A["应用 JS"] <--> E["引擎 wasm"]
    E -->|"挂载指令"| T["视图树"]
    T -->|"按路径的 setData"| P["页面：按坐标摆放"]
    P -->|"事件"| E
```

- **引擎取自 nsh 的 Web 产物。** 先运行 `nsh package --target web`，再把其中的 wasm、引导脚本和应用代码转成小程序工程。
- **只修改 wasm 的导出表。** iOS 的 `WXWebAssembly` 不支持导出 Global，打包时去掉 Global 和 Table 的导出，见[源码](https://github.com/congwa/nsh-platform-weapp/blob/c7844c0886e89bbc72155004f897061264b108c5/src/wasm.mjs#L40)。
- **按需包含组件。** 只放入用到的 `nsh/base` 组件：tasks 的引擎为 1.12 MB，gallery 为 3.42 MB。
- **引擎可以放进分包。** 单个引擎超过 2 MB 时无法上传，打包报错。

## 6. 遇到的问题

| 问题 | 原因 | 处理 |
| --- | --- | --- |
| 部分安卓微信打开后空白 | 引擎不认识正则的 `\p{…}`，加载代码时报 `Invalid property name`。[TDesign 小程序版](https://github.com/Tencent/tdesign-miniprogram/pull/4725)有同类报告（该 PR 未合并） | 打包时把带 `u`、`y`、`v` 标志的字面量改成 `new RegExp`；引擎不支持时用附带的[码位表](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/realm/regexp.ts#L6)展开 |
| toast 点不到，触摸穿到下面的页面 | `pointerEvents="box-none"` 转成 CSS 的 `none` 后被子节点继承 | [按上级计算](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L336)每个节点的值，子节点恢复为 `auto` |
| 深层节点偶尔恢复成旧内容 | 深层由内层组件实例显示，改动只发给它；外层的先后变化时，组件框架把外层保存的旧内容再传入 | 外层的先后变化时，[补发](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L689)内层改过的子树，包括同一次提交中的改动 |
| 页面栈与应用状态不一致 | 微信回报完成与页面真正关闭的先后不固定 | 两件事都发生后才进行下一步 |
| 卸载后动画仍在运行 | 小程序中无法得知动画值何时被回收 | 没有节点使用时停在两遍之间，再次使用时继续 |
| `computed` 出错一次后返回旧值，界面不再更新 | 读取时先报错、后订阅，读它的地方没有订阅上 | [记下错误](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/reactive.ts#L138)，先订阅再抛出；来源变化后重算 |
| 清理函数抛错后，`effect` 不再运行 | 其余清理和重算一起中断 | [逐个执行](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/reactive.ts#L92)，错误交给 `ErrorBoundary`，没有边界时在这一批结束时抛出 |
| `Each` 某一行出错后，已建好的行没有释放 | 出错时跳过了释放 | [出错时也释放](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/rt.ts#L239)不再使用的行 |
| `Loading`、`ErrorBoundary` 的 `fallback` 创建两次 | JSX 属性编译成 getter，判断类型和取值各读一次，每读一次新建一份元素 | [只读一次](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/reactive.ts#L423) |
| `resource` 加载途中调用 `mutate`，加载被取消 | 与官方约定不同 | [加载继续](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/reactive.ts#L517)，结束后换成新值 |
| 贝塞尔曲线控制点的 `x` 超出 0..1 时动画失效 | CSS 会丢掉整条声明 | [限制在 0..1](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/motion/easing.ts#L13)，与官方一致 |
| 一个事件监听出错，其余监听不再执行 | 派发时没有隔开各个监听 | 错误[单独报出](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/realm/events.ts#L92)，其余监听继续 |
| 服务器返回未编码的中文响应头 | `Headers` 按规范检查参数时会拒绝这种值，请求随之失败 | 收到的响应头[不做这项检查](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/realm/fetch.ts#L98)，应用自己写入的才检查 |
| 网格的行没有撑满容器 | 节点默认样式是 `align-content: flex-start` | `display: grid` 没写 `alignContent` 时[用 `stretch`](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/style/css.ts#L283) |
| `Submenu` 随整个菜单关闭时，不通知应用 | 只在自己被关闭时通知 | [用外层关闭的原因通知](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/base/menu.ts#L191) |
| 正在输入的字被清空 | 编辑时不把输入的字写回页面数据；旁边的节点增减，或输入框自己的样式变了，glass-easel 会把旧的 `value` 重新设一遍 | 这两种情况下[带上现在的字](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/elements/input.ts#L92)；发送期间又有输入时再补一次 |
| 拖动之后，读屏软件的第一次点击没有反应 | 读屏的点击没有按下和抬手，被当成上一次拖动的结尾 | 抬手 [500 毫秒](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/input/touch.ts#L99)以后的点击单独处理 |
| 拖动手柄时，按下的样子中途消失 | 手指一移动就取消按下状态 | 拿到手势的节点[到松手才恢复](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/input/responder.ts#L46) |
| 接口收到错误的参数时没有提示 | 官方由 Rust 的类型检查，重写时漏了 | [逐个检查](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/services/check.ts#L7)，和官方一样报 `TypeError`、`RangeError` |
| `Collapsible`、`Accordion` 收起再打开，里面输入的字没有了 | 官方对 `content`、`footer`、`empty` 这类内容只建一次，留到组件销毁；重写时每次显示都新建 | [第一次用到时建，之后一直用同一份](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/base/parts.ts#L129)。弹层的 `children` 仍是每次打开新建，与官方一致 |
| `AvatarGroup`、`Sheet` 等的同一份内容建了两次 | JSX 属性编译成 getter，判断“有没有给”时又建了一份 | 判断和显示读同一份 |
| `tooltip` 里的文字占了页面的位置 | 内容被当成普通子节点插入 | [只插入 `<Tooltip>`](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/rt.ts#L86)，别的内容在触摸屏上不显示，与官方一致 |
| 循环动画越播越慢，错开的几个循环逐渐乱掉 | 每一步从实际回调的时刻起算，晚的时间逐步累加 | 从上一步[该结束的时刻](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/motion/animated.ts#L346)起算，与官方一致。Chrome 中理论 4800 ms 的循环实测 4803 ms |
| `textAlignVertical` 不起作用 | 重写时漏了 | [文字外包一层](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/elements/view.ts#L125)，按它对齐。限一行或混着别的元素时用 `align-content`，需要 Chrome 123、iOS 17.4 以上的 WebView |
| 只有 `viewBox` 的 SVG 显示成 150×150 | WebView 不把 `viewBox` 当作图片的大小 | 打包时[补上宽高](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/cli/project.ts#L32) |
| 导入 `nsh/extensions` 的应用不能打包 | 没有提供这个模块 | [能导入](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/api/extensions.ts#L13)，扩展列表为空，安装和卸载返回“平台不支持” |
| `statusBar` 不起作用 | 重写时漏了 | `nsh.json`、页面、弹窗的设置[逐项叠加](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/services/status-bar.ts#L17)，自定义导航栏时决定状态栏文字的黑白 |
| `Storage` 存不进超过 1 MB 的值 | 微信限制单个 key 的大小 | [分段保存](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/services/device.ts#L138)，失败时退回原值。总量上限仍是 10 MB |
| 输入框的 `focus-visible:` 样式不生效 | 没有记录这个状态 | 有焦点时[同时生效](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/style/tailwind.ts#L512) |
| 没写宽度的输入框宽度和官方不同 | 用了浏览器的默认宽度 | 按官方规则取 [20 个数字宽](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/shell/components/nsh-node/index.wxss#L41) |
| 分栏手柄按下后拖不动，一直停在按下的样子 | 按下时手柄的内容重画，手指下的元素离开页面，之后的移动和抬手都收不到 | 手指按着的元素被去掉时[先藏起来](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L607)，抬手后再去掉。藏起来的元素在真机上能否继续收到触摸，未验证 |
| 长的富文本滚到指定段落，停下的位置偏约 61 px | 还没建出来的段落高度是估算的，建出来后内容移位 | 量好实际高度后[校正](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/base/rich-editor/view.ts#L1211)，直到位置稳定 |
| 读屏软件得不到当前页、按下、忙碌、无效和数值文字 | 重写时漏了 | 按微信支持的 `aria-*` 属性[补上](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/cli/wxml.ts#L14)。各读屏软件的实际朗读未验证 |
| `revealSpring` 的展开收起快了将近一倍，`spring(…)` 过渡不论阻尼多大都带过冲 | 用了固定的曲线 | 按官方公式算时长，[拟合出最接近的 `cubic-bezier`](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/style/spring.ts#L43)。高度要先量，起步晚约 50 毫秒；来回晃几次的弹簧只有第一下是准的 |
| `style` 只写 `transitionProperty` 时多出 150 毫秒的动画，只写 `transitionDuration` 时没有动画 | 把类名 `transition` 的默认时长用在了 `style` 上 | [类名默认 150 毫秒，`style` 默认 0](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/style/css.ts#L259)；没写属性时是 `all`，`all` 不含宽高，与官方一致 |
| `zIndex: -1` 的子节点落到父节点背景后面，较大的 `zIndex` 盖住父节点外面的内容 | 官方的 `zIndex` 只在同一个父节点里排先后，CSS 的会穿出去 | 有子节点写了 `zIndex` 的，[加上 `isolation: isolate`](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/tree.ts#L355) |
| `<View selectable>` 里的文字不能长按选中 | 只看文字自己的 `selectable` | [也看外层的视图](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/elements/view.ts#L99) |
| `env(keyboard-inset-height)` 总是 0 | 变量名写错 | [改成官方的名字](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/core/env.ts#L119)，`keyboard` 设为 `"resize"` 时有值 |
| 代码编辑器在应用答复之前，每打一个字就重新请求补全，行内补全被取消，跳转定义的答复可能被丢掉 | 等待中的请求没有记住，三种请求共用一个编号 | [一个词只请求一次](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/base/editor/completion.ts#L121)，三种请求各自编号；晚到的答复按之后的改动换算位置 |
| 弹窗遮罩的 `backdropStyle` 里写了 `opacity`，显示出来仍是 1 | 淡入动画的值盖过了它；官方引擎也是这样 | [两者相乘](https://github.com/congwa/nsh-platform-weapp-ts/blob/ce6d620db70e920a137d6dcb23bd376066894e2c/src/runtime/base/popup.ts#L256)，淡入到应用写的值。这一处与官方的画面不同 |

安卓的问题来自公开报告和对打包结果的检查。测试中模拟了不支持 `\p{…}` 的环境，没有在真机上复现。

## 7. 不支持的能力

| 能力 | `weapp-ts` | `weapp` |
| --- | --- | --- |
| `Shader`、`ShaderEffect`、`gpuView` | 不绘制 | 不绘制 |
| 界面内的 `WebView` | 空白；可用单独的页面打开 | 同左 |
| 数学公式 | 支持 | 不支持 |
| `NavPage` 的 `headerLeft`、`headerTitle`、`headerRight` | 在微信导航栏下面单独一行 | — |
| 隐藏状态栏 | 不起作用 | — |
| 半透明的当前颜色，如 `bg-current/50` | 需要 iOS 16.2、安卓 WebView 111 以上 | — |
| `headerStyle` 的文字颜色 | 只有黑、白，由 `wx.setNavigationBarColor` 决定 | — |
| 系统通知、角标、屏幕取色 | 返回失败 | 返回失败 |
| `fetch` 的 `PATCH` | 报错，`wx.request` 不能发 | — |
| 普通文字的选中内容 | 可以长按复制，应用读不到 | — |

“—”表示未核对。`weapp-ts` 的完整差异见[项目说明](https://github.com/congwa/nsh-platform-weapp-ts#readme)。

## 8. 验证范围

| 检查 | `weapp-ts` | `weapp` |
| --- | --- | --- |
| 单元测试 | 165 项通过 | 25 项通过 |
| 应用测试（Chrome） | 62 项通过 | 39 项通过 |
| 与官方网页版比较截图 | 已做 | 已做 |
| 同一份代码在官方引擎上运行，逐条比较输出 | 见下表 | — |
| 微信开发者工具、真机 | **未做** | **未做** |

逐条比较的结果：

| 内容 | 数量 | 剩下的差异 |
| --- | --- | --- |
| 响应式、错误边界、异步数据、列表、缓动、动画值、存储、翻译、子节点文字 | 61 个场景 | 见下 |
| 标准对象：`URL`、`fetch`、事件、编码等 | 320 项，一致 310 项 | 多数是官方引擎没有的功能，或 `weapp-ts` 与 Node 一致 |
| 类名组合的布局 | 421 组，一致 415 组 | `aspect-square` 4 组，隐藏元素的坐标 2 组，由浏览器排版决定 |
| `nsh/base` 组件的交互 | 28 个场景、54 条记录，一致 50 条 | 测试工具的差别：`Dialog` 1 条、`Popover` 2 条、`DatePicker` 1 条 |

另外运行了官方自己的兼容用例（nsh 仓库的 `tests/compat/cases`）。官方脚本以无界面的 iOS 为准，运行时有少量改动：鼠标移动换成手指拖动，部分点遮罩关闭的步骤换成取消事件，字体换成与官方测试相同字宽的字体。

| 用例组 | 步骤 | 一致 |
| --- | --- | --- |
| `base` | 3699 | 3337 |
| `paint` | 636 | 609 |
| `core` | 383 | 368 |
| `props` | 333 | 295 |
| `layout` | 317 | 311 |
| `events` | 243 | 211 |
| `modules` | 238 | 194 |
| 合计 | 5849 | 5325 |

不一致的 524 步，原因如下：

| 原因 | 步骤 |
| --- | --- |
| 测试脚本的检查方法不适用，另外逐步核对过 | 174 |
| 硬件键盘和焦点 | 79 |
| 运行环境不同：语言、平台名、存储上限等 | 71 |
| 粘贴、拼字、选区、拖入文件 | 51 |
| 读屏动作 | 40 |
| 鼠标 | 33 |
| 微信和触摸屏的限制：导航栏、键盘上方的内容、滚动条外观、悬停等 | 29 |
| 只在 iOS、安卓、桌面有的属性 | 26 |
| 官方测试用估算的文字宽高 | 13 |
| 着色器和内嵌网页 | 8 |

第一类多数在 Chrome 里用触摸和页面上的实际样式核对，结果一致。以下几步核对得较弱，或数值与官方脚本不同：

- `Dialog` 的 5 步默认值由代码判断，取消和下滑关闭的 4 步由脚本发事件触发。
- 差异视图有 1 步的折行数不同，由本机字宽决定。

微信的 [`wx.onKeyDown`](https://developers.weixin.qq.com/miniprogram/dev/api/device/keyboard/wx.onKeyDown.html) 在 PC 端能报告按键（基础库 3.6.0 起，焦点在输入框里时不触发），`weapp-ts` 还没有接入。手机上没有这个事件。

官方另有 5 个 `*.test.tsx` 文件，改写成触摸脚本运行，结果相符。

保留的差异：

- `computed` 在官方引擎中创建时就运行，在 `weapp-ts` 中第一次读取时才运行。
- 子节点中的 `bigint`，官方不显示，`weapp-ts` 显示。
- `Storage.setItem` 的值是数字时，官方拒绝，`weapp-ts` 转成字符串。
- `structuredClone` 转移 `ArrayBuffer` 后，`weapp-ts` 不清空原对象。

只能在真机上确认的内容：启动时间和内存、`setData` 的实际速度、中文输入法、分包加载、iOS 上 wasm 的编译。

## 9. 选择

| 情况 | 选择 |
| --- | --- |
| 普通 TSX 应用 | `weapp-ts` |
| 组件行为必须与官方完全一致，引擎不超过 2 MB | `weapp` |
| 使用数学公式，或用到大部分 `nsh/base` | `weapp-ts` |
| Rust 应用 | [`nsh-platform-miniprogram`](23-接入微信小程序.md) |

正式使用前，先在开发者工具和真机上验证。

## 源码版本

| 项目 | 提交 |
| --- | --- |
| nsh | v0.11.0，`02c8f4f` |
| nsh-platform-weapp-ts | `ce6d620`，2026-12-25 |
| nsh-platform-weapp | `c7844c0`，2026-12-24 |

回到[目录](README.md)
