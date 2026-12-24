# nsh 对比 React Native

两者都用 TSX，都驱动 `UIView` 和 Android `View`。主要区别是计算界面变化的方式。

> 源码版本：React Native [v0.89.1](https://github.com/react/react-native/tree/83347d9dad0e9049beaa0ed77826832534af0bc2)，nsh v0.11.0。

## 1. 同一示例的工作量

示例：计数器嵌套在 5 层容器中，旁边有 20 行固定文字。点击一次，数字从 1 变成 2。

| | React Native | nsh |
| --- | --- | --- |
| 状态在计数器内，重跑的组件 | 2 个 | **0 个** |
| 状态在顶层，重跑的组件 | **22 个** | **0 个** |
| 状态在顶层，每行加 `memo` | 2 个 | 不需要 |
| 影子树操作 | 新建 1 个节点，**克隆 8 个** | 修改 1 个节点 |
| 重新布局的节点 | 见第 4 节 | 0 个 |
| 平台指令 | 比较两棵树得出 | 1 条 |

测量方法：React Native 使用仓库的正式版渲染器 `ReactFabric-prod.js`，原生层用计数替身，C++ 部分只读源码。nsh 使用 `nsh test --trace`。未上真机，未比较速度。

## 2. React Native：克隆到根

```mermaid
flowchart TB
    A["setCount"] --> B["标记组件，从根开始往下走"]
    B --> C["重跑有变化的组件"]
    C --> D["回程：每个祖先克隆一份"]
    D --> E["completeRoot：交出一棵新树"]
    E --> F["C++：Yoga 算布局"]
    F --> G["C++：新旧两棵树比较"]
    G --> H["主线程：改平台视图"]
```

**重跑组件。** [`beginWork`](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js#L6753) 用 `!==` 比较新旧 props。父组件重跑时为子组件创建新的 props 对象，子组件随之重跑。`memo` 改为逐项比较。

**克隆祖先。** 影子树节点不可变。文字变化时创建新节点，并逐级克隆祖先直到根（[`completeWork`](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js#L7369)）：

```js
if (current) // 子节点变化
  newProps = null !== renderLanes
    ? cloneNodeWithNewChildrenAndProps(newProps, renderLanes)
    : cloneNodeWithNewChildren(newProps);
else if (null !== renderLanes)
  newProps = cloneNodeWithNewProps(newProps, renderLanes);
```

示例中从文字到根有 8 层，因此克隆 8 次。未变化的 20 行沿用旧指针。每次克隆是一次 JS 到 C++ 的[同步调用](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/uimanager/UIManagerBinding.cpp#L327)。

不可变树的作用：

- 旧树保持完整，新树可丢弃。用 `startTransition` 标记的更新可在渲染中途[让出线程](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js#L10483)：

```js
for (; null !== workInProgress && !shouldYield(); )
  performUnitOfWork(workInProgress);
```

- 普通点击和默认更新[不分段执行](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js#L9925)。
- 支持多线程提交：[`ShadowTree::commit`](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/mounting/ShadowTree.cpp#L303) 先无锁计算，再检查版本号，冲突时[重试](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/mounting/ShadowTree.cpp#L429)。

## 3. nsh：直接修改节点

nsh 的影子树可变。[节点](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/mod.rs#L843)的 `dirty` 字段按位记录变化类型：

```rust
const VIEW: u32 = 1 << 0;        // 样式变了
const EVENTS: u32 = 1 << 1;      // 事件变了
const TEXT_BUILD: u32 = 1 << 2;  // 文字内容变了
```

信号变化后，只重算 `count()`，然后[设置标记并入队](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/mount.rs#L476)：

```rust
node.dirty |= flags;
if !node.queued {
    node.queued = true;
    self.queue.push(key);
}
```

提交时[遍历该队列](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/mount.rs#L539)，按标记生成指令。

| | React Native | nsh |
| --- | --- | --- |
| 影子树 | 不可变，新旧两棵并存 | 可变，只有一棵 |
| 变化的确定方式 | 比较两棵树 | 变化时记录 |
| 工作量取决于 | 重跑的组件数和变化处的深度 | 变化的数量 |
| 渲染中途放弃 | 支持，需 `startTransition` | 不支持 |

nsh 在两处仍做比较：列表增删时[按 key 对比前后两组行](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/list_diff.rs#L1)；布局后对比位置。

nsh 一次创建几百个视图时，[可见部分立即创建，其余分到后续帧](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/pace.rs#L1)。应用的重计算仍会占用引擎线程。

## 4. 布局

**React Native** 使用 Yoga。新克隆的节点带脏标记，根[未标脏时跳过布局](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/components/root/RootShadowNode.cpp#L22)，否则从根[计算](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/components/view/YogaLayoutableShadowNode.cpp#L734)，未变化的子树使用缓存。

**nsh** 使用 Taffy。文字变化时先[测量新尺寸](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/text.rs#L550)：

```rust
if !self.layout.measures_as_before(layout, measure) {
    self.layout.mark_dirty(layout);
    self.needs_layout = true;
}
```

尺寸相同时跳过布局。示例中的文字框撑满宽度，9 变成 10 也未触发布局。

## 5. 比较所在的线程

React Native 的比较在 [`calculateShadowViewMutations`](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/mounting/Differentiator.cpp#L1391)，用 C++ 实现，[指针相同时跳过子树](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/mounting/Differentiator.cpp#L968)。结果有五种：创建、删除、插入、移除、更新。

- **iOS**：提交后[切到主线程](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/React/Fabric/Mounting/RCTMountingManager.mm#L187)，在主线程[比较并执行](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/React/Fabric/Mounting/RCTMountingManager.mm#L252)。
- **Android**：默认在提交线程比较，通常是 JS 线程。源码[注释](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactAndroid/src/main/jni/react/fabric/FabricUIManagerBinding.cpp#L672)写明这是受当前 Android 实现限制的做法。新实现已完成，[默认关闭](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/featureflags/ReactNativeFeatureFlagsDefaults.h#L212)。

nsh 在所有原生平台上由引擎线程计算，主线程只执行。

Android 上两者都将指令打包后用一次 JNI 传递：React Native 用[整数数组加对象数组](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactAndroid/src/main/jni/react/fabric/FabricMountingManager.cpp#L1041)，nsh 用[字节数组](06-nsh到Android.md)加对象数组。

## 6. 文字排版

| | React Native | nsh |
| --- | --- | --- |
| Android | [默认复用](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/featureflags/ReactNativeFeatureFlagsDefaults.h#L228)测量时的排版 | 复用 |
| iOS | 绘制时在主线程[重建](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/textlayoutmanager/platform/ios/react/renderer/textlayoutmanager/RCTTextLayoutManager.mm#L434) `NSTextStorage` | 直接绘制引擎线程[排好的结果](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/architecture.md#L30) |

iOS 上，nsh 主线程的文字工作量更小。

## 7. 列表

两者的滚动都由系统执行，JS 占用时仍可滚动。区别是可见行的计算：

- **React Native**：`FlatList` 基于 `VirtualizedList`，后者是两千多行的 JS 组件。滚动事件到达 JS 后，[`_onScroll`](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/virtualized-lists/Lists/VirtualizedList.js#L1971) 计算范围，[`setState`](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/virtualized-lists/Lists/VirtualizedList.js#L2198) 触发渲染。离开范围的行会卸载。非紧急更新默认延迟 50 毫秒合并。
- **nsh**：[窗口计算在 Rust 中](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/list.rs#L1)。行使用可回收的格子，只有更新行内容时需要 JS。

nsh 的行内局部状态跟随格子，因此[每行的状态需存在外部](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-core/src/core/list.rs#L34)，按 id 读取。React Native 没有此限制。

## 8. 动画

React Native 的 `Animated` 开启 `useNativeDriver` 后，由 [C++ 节点图](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/ReactCommon/react/renderer/animated/NativeAnimatedNodesManager.cpp#L1186)逐帧计算，不经过 JS，只支持[列出的属性](https://github.com/react/react-native/blob/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/react-native/Libraries/Animated/NativeAnimatedAllowlist.js#L34)，主要是颜色、透明度、变换。

nsh 默认在平台侧执行。影响布局的变化由引擎计算新位置，平台执行过渡。

## 小结

| 问题 | React Native | nsh |
| --- | --- | --- |
| 更新方式 | 描述完整的新界面，再比较差异 | 记录依赖，直接修改 |
| 源码标志 | `cloneNodeWithNewChildren` | `node.dirty` 和 `queue` |
| 优点 | 支持可中断更新，多线程提交安全 | 工作量只取决于变化数量 |
| 代价 | 重跑、克隆、比较，需用 `memo` 控制 | 渲染不可中断，列表状态需外置 |

高频更新的界面（行情、日志、监控）适合 nsh。页面较重、更新较少且需随时响应输入的应用，适合 React 的 `startTransition`。

下一篇：[nsh 对比 Flutter](20-nsh对比Flutter.md)
