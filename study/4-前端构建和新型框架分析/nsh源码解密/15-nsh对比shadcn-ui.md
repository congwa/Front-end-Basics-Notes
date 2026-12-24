# nsh 对比 shadcn/ui

shadcn/ui 提供组件源码，nsh 是跨端界面框架。两者的层次对应：

```mermaid
flowchart TB
    subgraph W["常见的网页方案"]
        W1["应用页面"] --> W2["shadcn/ui：带样式的组件源码，在项目仓库中"]
        W2 --> W3["Base UI 或 Radix：行为、焦点、无障碍"]
        W3 --> W4["React + DOM + Tailwind CSS"]
        W4 --> W5["浏览器、Electron 或 Tauri"]
    end
    subgraph N["nsh"]
        N1["应用页面"] --> N2["样式组件：自己写，或用独立的组件库"]
        N2 --> N3["nsh/base：行为、焦点、无障碍"]
        N3 --> N4["nsh 引擎 + Rust 实现的 Tailwind 子集"]
        N4 --> N5["各平台视图"]
    end
```

- `nsh/base` 对应 **Base UI / Radix**；
- shadcn/ui 对应的样式层，nsh 核心不提供，由应用或独立组件库实现；
- nsh 整体对应“Electron 或 Tauri + React + shadcn/ui”。

> 对比基线：nsh v0.11.0；shadcn/ui 为 2026-12-24 从官网取得的源码，默认的 Base UI 版本。

## 1. 设计

`npx shadcn add button` 将组件源码复制到项目，由项目自行修改。

nsh 设计指南的 [Learning from Shadcn](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/design-guides.md#L187) 一节说明采用相同思路：最上层归应用所有，行为和样式分离。

| | shadcn/ui | nsh |
| --- | --- | --- |
| 行为层 | Base UI（2026 年 7 月起[默认](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default)）、Radix、React Aria | `nsh/base`，Rust 实现 |
| 行为层升级 | 升级 npm 依赖 | 升级 nsh |
| 样式层 | 官方提供默认源码 | 核心不含；官方和社区有独立组件库（见第 6 节） |
| 样式层归属 | 应用 | 应用 |
| 分发方式 | CLI 加 registry，社区可发布 | `nsh add` 安装包；复制源码由社区项目提供 |

只安装 nsh 时，组件没有颜色和内边距。

## 2. 按钮

shadcn/ui 的按钮（节选）：

```tsx
import { Button as ButtonPrimitive } from "@base-ui/react/button";

const buttonVariants = cva("inline-flex items-center rounded-lg text-sm …", {
  variants: {
    variant: {
      default: "bg-primary text-primary-foreground hover:bg-primary/80",
      outline: "border-border bg-background hover:bg-muted …",
    },
    size: { default: "h-8 gap-1.5 px-2.5", sm: "h-7 gap-1 px-2.5 …" },
  },
});

function Button({ className, variant, size, ...props }) {
  return <ButtonPrimitive className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
```

`nsh/base` 的 [`Button`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-base/src/button.rs#L1) 对应 `ButtonPrimitive`。源码注释为 “a press target with no look of its own”，即没有外观的点击目标。

## 3. 移植实测

取官方 `button.tsx` 的 `buttonVariants`，内容未改，只替换基础组件：

```tsx
import { Button as ButtonPrimitive } from "nsh/base";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { buttonVariants } from "./variants";   // 原样来自 shadcn/ui

export function Button(props) {
  return (
    <ButtonPrimitive
      {...props}
      class={twMerge(clsx(buttonVariants({ variant: props.variant, size: props.size }), props.class))}
    />
  );
}
```

主题使用 shadcn/ui 官方的 `stone` 配色，写入 `nsh.json` 的 `"theme"`。

**可用部分**

- `class-variance-authority`、`clsx`、`tailwind-merge` 正常工作，它们只处理字符串；
- 主题文件直接生效，`token("primary")` 返回 stone 的颜色；
- 无窗口测试和 Chrome 中，点击两次均显示 2。

**类名**：默认、outline、secondary 三种样式加两种尺寸，共 59 个不重复的类名，识别 47 个，12 个报 `unknown class`：

| 未识别的类名 | 数量 | 原因 |
| --- | --- | --- |
| `[&_svg]:…` | 4 | 不支持任意后代选择器 |
| `has-data-[…]:…` | 4 | 不支持按子元素属性选择 |
| `in-data-[…]:…` | 1 | 不支持该写法；祖先状态用 `group` 加 `group-*` |
| `active:not-aria-[…]:…` | 1 | 不支持该组合条件 |
| `rounded-[min(…)]` | 1 | 类名中不支持 `min()` |
| `bg-clip-padding` | 1 | 没有对应的原生含义 |

描述元素自身样式的类名大多可用，选择其他元素的类名不可用。nsh 没有 CSS 选择器引擎，只支持 `group-*` 等固定写法，其余需改为显式传参。

**编译器不提示的问题**

| 现象 | 原因 | 修法（已验证） |
| --- | --- | --- |
| 深色模式下，outline 按钮的文字几乎不可见 | shadcn/ui 用全局 CSS 给 `body` 设置 `text-foreground`，nsh 没有 `body` | 根视图加 `text-foreground`，文字类向下继承 |
| 小按钮的圆角为 0 | `rounded-[min(…)]` 被忽略 | 改为 `rounded-md` |
| `rounded-lg` 为 8px，主题值为 10px | shadcn/ui 用 CSS 从 `--radius` 推导各档圆角，主题文件不含这些值 | 在主题中加入 `radius-md`、`radius-lg` |

第三项的配置：

```json
{
  "cssVars": {
    "theme": {
      "radius-md": "calc(var(--radius) * 0.8)",
      "radius-lg": "var(--radius)"
    }
  }
}
```

测试范围：只含按钮，只在 Web 目标上检查画面。对话框、下拉框未测试。

## 4. 主题

nsh 的主题文件[采用 shadcn/ui 的 `cssVars` 格式](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/rust.md#L612)，默认主题是 shadcn/ui 的 `neutral`，解析入口是 [`apply_css_vars`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-base/src/theme.rs#L647)。

```text
shadcn/ui：cssVars → CSS 变量     → 浏览器计算样式
nsh：      cssVars → Rust 里的令牌 → 直接变成平台视图的颜色
```

`bg-primary` 在网页上是一条 CSS 规则，在 nsh 中是一次令牌查找，因此可用于 Android 和终端。

网页用 shadcn/ui、客户端用 nsh 时，可共用一份主题文件。

## 5. 行为层

Base UI 只支持浏览器。`nsh/base` 支持八个后端，**同一组件在不同设备上使用不同形态**：

| | shadcn/ui | `nsh/base` |
| --- | --- | --- |
| 桌面菜单 | `DropdownMenu` | `Menu`，在触发处弹出 |
| 手机菜单 | 自行判断并换用 `Drawer` | 同一个 `Menu`，自动变为底部弹层 |
| 文本输入 | 浏览器输入框 | 各平台的编辑控件 |
| 无障碍 | ARIA 属性 | 各平台的无障碍接口；Web 用 ARIA |
| 终端 | 无 | 同一组件，按字符格显示 |

组件范围：

- **仅 nsh 有**：代码编辑器、diff 视图、可停靠面板、虚拟化大表格、导航栈。shadcn/ui 的 Data Table 是基于 TanStack Table 的搭建指南。
- **仅 shadcn/ui 有**：`Card`、`Badge`、`Sidebar`、`Breadcrumb`、`Skeleton` 等外观组件，页面区块，表单库接入方案。

## 6. 现成的样式库

| 组件库 | 维护方 | 形式 | 需要 Rust |
| --- | --- | --- | --- |
| [`shadcn-nsh`](https://github.com/aningdev/shadcn-nsh) | 社区 | TSX；可安装包，也可**复制源码** | 否 |
| [`nsh-shadcn`](https://github.com/caoxing9/nsh-shadcn) | 社区 | Rust；自称移植了 `form` 以外的全部组件 | 是 |
| [`nsh-longbridge`](https://github.com/longbridge/nsh-longbridge) | 长桥官方 | Rust；中性风格 | 是 |

前两个名称相近，安装时需区分。

`shadcn-nsh` 最接近 shadcn/ui 的方式。实测 0.30.1：

```sh
nsh add github:aningdev/shadcn-nsh
```

```tsx
import { Button } from "shadcn-nsh";
import { selectTheme } from "shadcn-nsh/theme";
import shadcn from "shadcn-nsh/themes/shadcn";

selectTheme(shadcn);
```

无需 Rust，无窗口测试和 Chrome 中点击正常，圆角和文字颜色正常。只测试了按钮，其他组件和复制源码命令未测试。

nsh 仓库的 [`examples/nsh-gallery-ui`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/examples/nsh-gallery-ui/README.md#L1) 是官网演示的样式层，可参考 [`look/`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/examples/nsh-gallery-ui/look/button.ts#L1) 的写法。README 注明它只随示例维护，**不作为应用接口发布**。

建议优先使用 `shadcn-nsh`；只缺少量组件时，按第 3 节移植。这些库发布时间短，长期维护情况未知。

## 7. 迁移

| 现有内容 | 处理 |
| --- | --- |
| 主题颜色 | 直接使用 |
| 圆角等派生值 | 手动写入主题 |
| 全局 `@layer base` 样式 | 移到根视图 |
| `cva`、`clsx`、`tailwind-merge` | 直接使用 |
| 描述自身样式的类名 | 大多直接使用 |
| `[&_svg]`、`has-`、`in-` 选择器 | 改为显式传参，或用 `group-*` |
| React 组件、hooks | 改写为信号；常用组件可换为 `shadcn-nsh` |
| Radix、Base UI 组件 | 换为 `nsh/base` 对应组件，核对属性名 |
| Recharts、Embla、cmdk 等依赖 | 不可用，换为 `nsh/base` 的图表、轮播、命令面板 |

## 8. 选型

- 只做网页：shadcn/ui。
- 网页加桌面，界面一致：Electron 或 Tauri 加 shadcn/ui。
- 网页加手机、桌面，客户端要求原生体验：网页用 shadcn/ui，客户端用 nsh，共用主题。
- 全部用 nsh：可沿用 shadcn/ui 的主题和大部分类名。

## 小结

| 问题 | shadcn/ui | nsh |
| --- | --- | --- |
| 定位 | 组件源码的分发方式 | 跨端界面框架 |
| 样式组件 | 提供 | 核心不含，由独立组件库或应用实现 |
| 行为层 | Base UI、Radix、React Aria | `nsh/base` |
| 样式计算 | 浏览器执行 CSS | Rust 解析类名 |
| 可共用 | 主题文件、变体写法、大部分类名 | 同左 |

下一篇：[nsh 对比 React Native](16-nsh对比React-Native.md)
