# TSX 接入小程序：不带引擎的方案

上一篇的方案把 nsh 引擎编译成 wasm 放进小程序，计数器约 1 MB。

**另一种方案是不带引擎：用 JS 重新实现 `nsh:rt`，布局交给微信。** 本机按此做了原型，同样的计数器为 15 KB。该方案只适用于 TSX 应用。

本篇说明方案的来源和原型。完整实现是 [`nsh-platform-weapp-ts`](https://github.com/congwa/nsh-platform-weapp-ts)，计数器主包 0.24 MB，见[下一篇](25-nsh小程序平台的实现.md)。

## 1. 其他项目的做法

读过的项目都不把布局引擎编译成 wasm，MPFlutter 除外。区别在于哪些工作在构建时完成。

| 做法 | 项目 | 对 nsh 的参考价值 |
| --- | --- | --- |
| 核心编译成 JS，自己计算布局 | KuiklyUI | 结构与 nsh 最接近 |
| 信号直接更新节点，不比较虚拟树 | Taro + Solid、solidjs-mini-program-poc | 写法与 nsh 的 TSX 相同 |
| 编译时算出每次修改对应的数据路径 | mist | 更新数据最少 |
| 静态结构编译成 WXML，动态部分走通用模板 | Taro 的 `compileMode` | 减少首次渲染的数据 |
| 直接操作节点，不经过 `setData` | weapp-vite | 目前只支持抖音 |

### KuiklyUI：核心编译成 JS

腾讯的 Kotlin 跨端框架。核心自带 [Flex 布局](https://github.com/Tencent-TDS/KuiklyUI/blob/b77ef7295b1c257fd98924484be564bc96ed4829/core/src/commonMain/kotlin/com/tencent/kuikly/core/layout/FlexNode.kt#L391)，各平台只负责显示，与 nsh 的分工相同。

小程序端把 Kotlin 编译成 JS，不使用 wasm。节点用[绝对定位](https://github.com/Tencent-TDS/KuiklyUI/blob/b77ef7295b1c257fd98924484be564bc96ed4829/core-render-web/base/src/jsMain/kotlin/com/tencent/kuikly/core/render/web/ktx/KuiklyRenderCSSKTX.kt#L262)摆放，更新由[根节点](https://github.com/Tencent-TDS/KuiklyUI/blob/b77ef7295b1c257fd98924484be564bc96ed4829/core-render-web/miniapp/src/jsMain/kotlin/com/tencent/kuikly/core/render/web/runtime/miniapp/dom/MiniRootElement.kt#L24)汇总后调用 `setData`，再由通用模板显示。

nsh 不能照搬：核心是 Rust，没有编译成 JS 的常规途径。

### Taro + Solid：信号直接更新节点

Taro 4 [支持 Solid](https://github.com/NervJS/taro/blob/ddfeba214b262cde42c0f1a3d266398a1b4d6ed4/packages/taro-framework-solid/src/reconciler/render.ts#L2)。Solid 没有虚拟树，信号变化时直接修改 Taro 的模拟 DOM，再由 Taro 转成 `setData`。

nsh 的 TSX 也是组件只运行一次、信号驱动更新，因此可以用同样的方法。

### mist：编译时确定路径

mist 是 2026 年的个人项目，原型阶段。编译器分析每次赋值，生成对应的 `setData` 路径，[运行时](https://github.com/TadejPolajnar/mist/blob/a53aca4d7c1d786c961924e1c3d32f4083b2c643/runtime/mist-rt.js)约 13 KB（未压缩）。

作者在微信开发者工具中与 Taro 3 + React 对比，1000 行列表切换一行：

| | mist | Taro 3 + React |
| --- | --- | --- |
| 每次点击的数据 | 26 字节 | 67 字节 |
| 首次数据 | 49.5 KB | 140 KB |
| 包体积 | 9.6 KB | 293 KB |

以上为作者自测，未复测，不含真机数据。

### weapp-vite：不经过 setData

weapp-vite 为 React 和 Vue 提供了[直接操作节点的后端](https://github.com/weapp-vite/weapp-vite/blob/7336db44ea9e35b061d0eb69a71f2417256134cf/packages-runtime/react/src/nativeDom.ts#L45)，使用 `createElement`、`appendChild`。它依赖抖音小程序的 Render Mode V2，[微信不支持](https://github.com/weapp-vite/weapp-vite/blob/7336db44ea9e35b061d0eb69a71f2417256134cf/packages/weapp-vite/docs/packaged/weapp-config.md#L33)。

微信可用的是[按路径更新的接口](https://developers.weixin.qq.com/miniprogram/dev/framework/component-framework/data-updates.html)：`replaceDataOnPath` 修改一个字段，`spliceArrayDataOnPath` 增删数组项，`groupUpdates` 合并多次修改。后两个需要新版组件框架 glass-easel，WebView 渲染从基础库 3.8.12 开始支持。

## 2. nsh 为什么适合

计数器的 TSX 编译后是 982 字节的 JS，主要内容如下（变量名有改动）：

```js
function App() {
  let count = signal(0);
  let root = element("view");
  let label = element("text");
  insert(label, () => count());          // 依赖 count，变化时只更新这里
  let button = element("view");
  prop(button, "onPress", () => count.update((c) => c + 1));
  append(root, label);
  append(root, button);
  return root;
}
mount(App);
```

三个条件使它可以脱离引擎：

- **产物是普通 JS。** 不含字节码，也不依赖 wasm。
- **接口少。** 编译后的 JSX 只调用 `nsh:rt`，共 [20 个函数](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-js/src/dom.rs#L6833)。
- **接口稳定。** nsh 规定 `nsh:rt` [只增不改](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/compatibility.md#L56)。

因此编译器不需要修改，只需换掉 `nsh:rt` 和 `nsh` 的实现。

## 3. 原型

```mermaid
flowchart TB
    A["App.tsx"] -->|"nsh 官方编译器，未修改"| B["应用 JS"]
    B --> C["JS 版 nsh:rt：信号 + 节点树"]
    C -->|"只发送变化的路径"| D["通用 WXML 模板"]
    D --> E["微信计算布局并显示"]
    A -->|"提取 class"| T["Tailwind"] --> W["app.wxss"] --> E
    E -->|"点击"| C
```

| 部分 | 做法 |
| --- | --- |
| 信号 | 约 40 行，写入时标记，读取时重算 |
| 节点树 | 普通对象，记录标签、类名、文字、子节点 |
| 界面 | 通用模板展开 6 层，更深时由自定义组件接续 |
| 列表 | `Each` 的每一行是一个自定义组件，行内更新直接发给该组件 |
| 样式 | Tailwind 生成 WXSS；`[`、`/`、`:` 等字符在 WXSS 类名中不可用，构建时转义 |
| 布局 | 微信的 Flex，不测量文字，不计算坐标 |

运行时和构建脚本共约 190 行。

### 体积

| 计数器 | wasm 方案（Rust） | 原型（TSX） |
| --- | --- | --- |
| 小程序工程合计 | 1,045 KB | 15 KB |
| 引擎或运行时 | 1,003 KB（已压缩） | 7 KB |
| 应用代码 | 包含在引擎中 | 1.5 KB |
| 每次点击的数据 | 235 字节 | 21 字节 |

wasm 方案包含完整的布局和元素支持，原型只实现了 `View`、`Text`、`Scroll`、点击、条件和列表。功能补齐后体积会增加。

### 1000 行列表

在 Chrome 中用微信开源的 glass-easel 组件框架运行，逐步检查界面内容：

| 操作 | 发送的数据 | 界面 |
| --- | --- | --- |
| 首次渲染 | 345 KB | 1000 行，35 毫秒 |
| 勾选第 3 行 | 166 字节 | 该行变化，计数更新 |
| 勾选第 500 行 | 166 字节 | 同上，与行的位置无关 |
| 在最前面加一行 | 406 字节 | 原有的勾选状态保留 |
| 删除一行 | 61 字节 | 正确 |

首次数据偏大，因为通用模板需要把每个节点的类名和结构都放进数据。

### 改进：从产物还原模板

nsh 产物中的每个 JSX 块是一段连续的 `element`、`prop`、`append`、`insert` 调用，可以还原出结构。第二版原型在构建时增加这一步，为每个块生成专用 WXML 模板，只发送动态值。**nsh 编译器没有修改。**

| 1000 行列表 | 通用模板 | 专用模板 |
| --- | --- | --- |
| 首次数据 | 345 KB | 59 KB |
| 勾选一行 | 166 字节 | 66 字节 |
| 在最前面加一行 | 406 字节 | 92 字节 |

无法识别的写法仍使用通用模板。

**未验证：微信开发者工具和真机。** 35 毫秒是桌面 Chrome 的数据，不含跨线程通信，不能代表手机。

### 遇到的问题

- **行内更新被覆盖。** 模板写成 `data="{{c: n.c || []}}"` 时，组件框架无法判断哪一段数据变化，会把旧数据重新传给每一行。改成纯路径 `n.c` 后正常。
- **`@layer` 使样式失效。** Tailwind 4 的输出放在 `@layer` 中，优先级低于普通样式。构建时需要展平。

## 4. 代价

| 失去的部分 | 原因 | 处理 |
| --- | --- | --- |
| `nsh/base` 组件 | 弹窗、选择器、表格、富文本等用 Rust 编写 | 用 JS 重写。完整实现中约 2.4 万行 |
| 应用自己的 Rust 代码 | 没有 wasm | 需要的模块单独编译成小体积 wasm |
| 各平台布局一致 | 布局由微信计算 | 逐页检查差异 |
| nsh 自带的类名规则 | 由 Rust 核心在运行时解析 | 原型在构建时生成 WXSS，动态拼接的类名需要提前声明；完整实现在运行时转成内联样式 |
| 逐帧动画 | 每帧 `setData` 成本高 | 用 CSS 过渡；Skyline 渲染可用 worklet |

这个方案相当于为 nsh 增加第二套运行时。nsh 每次增加语法或元素，小程序端都要单独跟进。

## 5. 方案对比

| | wasm 引擎 | JS 版 `nsh:rt` | 编译成 WXML |
| --- | --- | --- | --- |
| 参考项目 | nsh-platform-miniprogram | Taro + Solid、KuiklyUI | mist、uni-app |
| 适用应用 | Rust | TSX | TSX |
| 包体积 | 约 1 MB 起 | 原型 15 KB；完整实现 0.24 MB 起 | 原型 15 KB |
| 更新数据 | 每处约数百字节 | 数十字节 | 最少 |
| 首次数据 | 含坐标和样式 | 含结构和类名 | 只有动态数据 |
| nsh 编译器 | 不改 | 不改 | 不改，在产物上再处理一次 |
| 写法限制 | 无 | 无 | 结构必须能静态分析 |
| `nsh/base` | 可用 | 需重写 | 需重写 |

后两种可以结合，与 [Taro 的 `compileMode`](https://github.com/NervJS/taro/blob/ddfeba214b262cde42c0f1a3d266398a1b4d6ed4/crates/swc_plugin_compile_mode/src/tests/looping.rs#L7) 思路相同：能识别的结构编译成 WXML，其余由 JS 版 `nsh:rt` 用通用模板显示。

完整实现只用通用模板。原型的编译器在官方 gallery 中识别 75 个块，1447 个未识别，主要原因是 `style` 属性。

## 6. 选型

| 情况 | 选择 |
| --- | --- |
| 新项目，小程序是主要平台 | uni-app、mpx、Taro |
| 喜欢 Solid 写法，需要小程序 | Taro 4 + Solid |
| 已有 nsh TSX 应用 | `nsh-platform-weapp-ts`，见[下一篇](25-nsh小程序平台的实现.md)；未经真机验证 |
| 已有 nsh Rust 应用 | wasm 引擎，注意 2 MB 上限 |

## 源码版本

| 项目 | 提交 |
| --- | --- |
| nsh | v0.11.0，`02c8f4f` |
| KuiklyUI | `b77ef72`，2026-12-24 |
| Taro | `ddfeba2`，2026-12-23 |
| solidjs-mini-program-poc | `93aced4`，2023-04-01 |
| mist | `a53aca4`，2026-08-22 |
| weapp-vite | `7336db4`，2026-12-24 |

下一篇：[nsh 小程序平台的实现](25-nsh小程序平台的实现.md)
