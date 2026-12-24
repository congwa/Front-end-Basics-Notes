# nsh 对比 Flutter

Flutter 自行绘制界面。Android 上，整个应用是一个 [`SurfaceView`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/shell/platform/android/io/flutter/embedding/android/FlutterSurfaceView.java#L35)；iOS 上，是一个以 [`CAMetalLayer`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/shell/platform/darwin/ios/framework/Source/FlutterView.mm#L113) 为底层的 `UIView`。nsh 在多数平台上使用系统视图。

> 源码版本：Flutter [3.50.4](https://github.com/flutter/flutter/tree/fd84ba6db81a704a5cc59ea539c3ecc244c930b3)，nsh v0.11.0。

## 1. 同一示例的工作量

示例与上一篇相同：计数器嵌套在 5 层容器中，旁边有 20 行固定文字，数字从 1 变成 2。Flutter 数据来自其无窗口测试的实际运行。

| Flutter 写法 | 重建的 Widget | 重新布局 | **重新绘制** |
| --- | --- | --- | --- |
| 状态在计数器内 | 5 | 8 | **51** |
| 状态在顶层 | 45 | 8 | **51** |
| 状态在顶层，缓存不变的子组件 | 5 | 8 | **51** |
| 状态在计数器内，固定尺寸，加 `RepaintBoundary` | 5 | 2 | **6** |
| **nsh**，状态在任意位置 | 0 | 0 | 1 条指令 |

渲染对象共 52 个，最后一种 Flutter 写法为 54 个。

nsh 的 1 条指令不含系统重画文字视图的工作。该表比较框架的工作量，不代表速度。

## 2. 三棵树

```mermaid
flowchart TB
    A["setState"] --> B["build：造新的 Widget"]
    B --> C["Element：新旧 Widget 比较"]
    C --> D["RenderObject：布局"]
    D --> E["RenderObject：绘制，得到图层树"]
    E --> F["光栅线程：GPU 画出来"]
```

- **Widget**：不可变的界面描述。
- **Element**：长期存在的节点，持有当前 Widget。
- **RenderObject**：负责布局和绘制。

比较逻辑在 [`updateChild`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/widgets/framework.dart#L4000)，省略调试代码后有三种情况：

```dart
if (child.widget == newWidget) {
  // 同一个对象：什么都不做
} else if (Widget.canUpdate(child.widget, newWidget)) {
  child.update(newWidget);          // 类型和 key 相同：更新，继续往下
} else {
  deactivateChild(child);           // 替换
  newChild = inflateWidget(newWidget, newSlot);
}
```

第一种情况是 `const` 的优化原理：同一对象相等，跳过整棵子树。上表中缓存子组件后，重建数从 45 降到 5。

Element 和 RenderObject 原地修改，不创建第二棵树。

nsh 的组件只运行一次，变化[直接记录在节点上](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/mount.rs#L476)。

## 3. 布局

**Flutter** 在 [`layout`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/rendering/object.dart#L2869) 中确定布局边界：

```dart
_isRelayoutBoundary = !parentUsesSize || sizedByParent
    || constraints.isTight || parent == null;
```

父节点不使用子节点尺寸，或子节点尺寸固定时，变化不再向上传递。示例固定尺寸后，`constraints.isTight` 成立，布局从 8 个降到 2 个。

**nsh** 同样有[布局边界](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/layout_tree.rs#L1266)，并在此之前测量文字，[尺寸不变时跳过布局](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/text.rs#L550)。

Flutter 的文字内容变化时直接调用 [`markNeedsLayout`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/rendering/paragraph.dart#L423)。

## 4. 绘制

系统视图由系统分别重画。Flutter 只有一块画布，需自行确定重画范围。

[`markNeedsPaint`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/rendering/object.dart#L3344) 向上查找，直到遇到 `RepaintBoundary`：

```dart
if (isRepaintBoundary && _wasRepaintBoundary) {
  owner!._nodesNeedingPaint.add(this);   // 从这里开始重画
} else if (parent != null) {
  parent!.markNeedsPaint();              // 继续往上
}
```

示例中没有边界，因此几乎全部重画。

框架自动为[每个页面](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/widgets/routes.dart#L1228)和[列表的每一行](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/widgets/scroll_delegate.dart#L562)添加边界。页面内高频变化的内容需手动添加。

- “重画”指**重新记录绘制命令**，不含像素填充。
- 上屏前，引擎[比较新旧图层树](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/flow/compositor_context.cc#L35)并计算变化矩形。Android 上使用 OpenGL 的 Impeller 路径[不支持局部重绘](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/shell/platform/android/android_surface_gl_impeller.cc#L215)。

nsh 的 [Windows](06-nsh到Windows.md) 后端为自绘，同样需要计算脏矩形。

## 5. 线程

| 线程 | Flutter | nsh |
| --- | --- | --- |
| 平台主线程 | 触摸、**Dart 代码、布局、绘制记录** | 触摸、滚动、动画、修改视图 |
| 引擎线程 | 无 | 应用代码、布局 |
| 光栅线程 | GPU 绘制 | 无，由系统合成 |

Flutter 的 Dart 现在[默认与平台主线程合并](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/shell/platform/android/android_shell_holder.cc#L145)，可同步调用系统接口，Dart 占用时主线程同时被占用。

执行 200 毫秒的计算时：

- **Flutter**：滚动和动画停止。此类计算需放入 isolate。
- **nsh**：滚动和已开始的动画继续，新数据延后 200 毫秒显示。

## 6. 滚动、列表、动画

**滚动**：nsh 使用系统滚动视图。Flutter 在 Dart 中实现，惯性由 [`BallisticScrollActivity`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/widgets/scroll_activity.dart#L583) 每帧计算位置，再触发布局和绘制。它提供 [iOS 回弹](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/widgets/scroll_physics.dart#L748)和 [Android 夹停](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/widgets/scroll_physics.dart#L964)两种效果。

**列表**：Flutter [在布局过程中创建子节点](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/rendering/sliver_multi_box_adaptor.dart#L355)，滚动、创建行、布局在同一帧、同一线程完成，不出现空白行，可能掉帧。

nsh 的行在引擎线程准备，快速滚动时可能出现空白，滚动不掉帧。nsh 上下各预备一屏，并[优先准备滚动方向的行](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/list.rs#L26)。

**动画**：Flutter 的 [`AnimationController`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/animation/animation_controller.dart#L934) 每帧在 Dart 中计算并通知监听者，每帧可运行任意 Dart 代码。nsh 的动画由平台侧执行，不经过应用代码。

## 7. 系统能力

| 能力 | Flutter | nsh |
| --- | --- | --- |
| 输入法 | Android 实现 [`InputConnectionAdaptor`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/shell/platform/android/io/flutter/plugin/editing/InputConnectionAdaptor.java#L43)；iOS 使用实现 `UITextInput` 的[替身视图](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/shell/platform/darwin/ios/framework/Source/FlutterTextInputPlugin.mm#L793) | iOS、Android 使用系统输入框 |
| 光标、选区 | [`RenderEditable`](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/rendering/editable.dart#L267) 绘制 | iOS、Android 由系统提供 |
| 读屏 | 维护[语义树](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/semantics/semantics.dart#L2858)，在 Android 上[映射为虚拟节点](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/engine/src/flutter/shell/platform/android/io/flutter/view/AccessibilityBridge.java#L80) | 视图在系统的树中 |
| 点击命中 | Dart 中[查找目标](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/gestures/binding.dart#L454) | 多数由系统查找 |
| 文字菜单 | iOS 16 以上[使用系统菜单](https://github.com/flutter/flutter/blob/fd84ba6db81a704a5cc59ea539c3ecc244c930b3/packages/flutter/lib/src/material/text_field.dart#L895)，其他平台自绘 | iOS、Android 由系统提供 |

nsh 在 Windows 和终端上自绘，需自行实现命中测试和无障碍对接；Windows 输入框使用系统的 RichEdit。

nsh 每个平台有独立后端，同一问题可能需要在 UIKit、Android View、AppKit、GTK 中分别修复。Flutter 的绘制问题通常只需修复一处。

## 小结

| 问题 | Flutter | nsh |
| --- | --- | --- |
| 绘制方式 | 自绘 | 优先使用系统视图 |
| 源码标志 | `markNeedsPaint` 向上查找边界 | `node.dirty` 加挂载指令 |
| 更新工作量取决于 | 重建范围、布局边界、重绘边界 | 变化的数量 |
| 应用代码占用时 | 主线程同时被占用 | 滚动和动画继续 |
| 快速滚动列表 | 不露白，可能掉帧 | 不掉帧，可能露白 |
| 主要优势 | 像素级控制，各端一致 | 输入、读屏、滚动由系统提供 |
| 主要代价 | 重新实现系统能力 | 维护多个后端 |

以自定义视觉和动效为主的界面适合 Flutter。以文字、输入、列表和高频数据为主的界面适合 nsh。

下一篇：[生态](18-生态.md)
