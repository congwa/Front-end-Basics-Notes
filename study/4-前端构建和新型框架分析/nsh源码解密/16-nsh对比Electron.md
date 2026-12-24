# nsh 对比 Electron

Electron 应用由多个进程组成：主进程、GPU、网络和各窗口的渲染进程，界面由自带的 Chromium 显示。nsh 计数器只有一个进程，不含浏览器。

> 对比基线：nsh v0.11.0，Electron 45.8.2（写作时 npm 上的最新版）。

## 1. 代码

Electron 分主进程和页面两部分：

```js
// main.js：运行在 Node
const { app, BrowserWindow } = require("electron");
app.whenReady().then(() => {
  new BrowserWindow({ width: 800, height: 600 }).loadFile("index.html");
});
```

```html
<!-- index.html：运行在 Chromium -->
<div id="n">0</div>
<button id="b">Tap</button>
<script>
  let c = 0;
  b.onclick = () => { n.textContent = ++c; };
</script>
```

nsh 只有一份，窗口也是组件：

```tsx
import { mount, signal, Text } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";

function App() {
  const count = signal(0);
  return (
    <Button onPress={() => count.update((c) => c + 1)}>
      <Text>{count()}</Text>
    </Button>
  );
}

mount(() => <Window id="main"><App /></Window>);
```

Electron 由 Node 访问系统，由网页绘制界面。

## 2. 点击链路

```mermaid
flowchart LR
    subgraph E["Electron"]
        E1["系统输入"] --> E2["主进程（浏览器进程）"]
        E2 --> E3["渲染进程：JS 改 DOM"]
        E3 --> E4["样式、布局、绘制"]
        E4 --> E5["GPU 进程合成"]
    end
    subgraph N["nsh"]
        N1["系统输入"] --> N2["UI 线程"]
        N2 --> N3["引擎线程：JS 改信号，Rust 算布局"]
        N3 --> N4["一批挂载指令"]
        N4 --> N5["UI 线程改平台视图"]
    end
```

| | Electron | nsh |
| --- | --- | --- |
| 隔离单位 | 进程 | 线程 |
| JS 运行位置 | 渲染进程的 V8 | 引擎线程的 QuickJS；Rust 应用没有 JS 引擎 |
| 布局和绘制 | Chromium，基于 DOM | Rust 计算布局，平台视图绘制 |
| 更新粒度 | 由网页框架决定，浏览器重算 | 信号定位到具体属性 |

V8 有 JIT，QuickJS 没有。纯 JS 的重计算通常在 Electron 中更快，nsh 可改用 Rust。

## 3. 调用系统能力

以打开文件为例。Electron 页面默认在沙箱中，没有 Node。[官方写法](https://github.com/electron/electron/blob/v45.8.2/docs/tutorial/ipc.md)涉及三个文件：

```js
// main.js：实现
ipcMain.handle("dialog:openFile", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({});
  if (!canceled) return filePaths[0];
});

// preload.js：暴露接口
contextBridge.exposeInMainWorld("electronAPI", {
  openFile: () => ipcRenderer.invoke("dialog:openFile"),
});

// renderer.js：页面里调用
const path = await window.electronAPI.openFile();
```

nsh 直接调用：

```tsx
import { FileDialog } from "nsh/desktop";

const path = await FileDialog.openFile();
```

nsh 的[文件对话框](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/modules/nsh-desktop.md#L694)由同一进程中的 Rust 提供，无需跨进程。

Electron 的两层隔离用于防止页面注入的脚本取得系统权限。nsh 的安全模型见第 6 节。

## 4. 多窗口

| | Electron | nsh |
| --- | --- | --- |
| 新窗口 | [新的渲染进程](https://github.com/electron/electron/blob/v45.8.2/docs/tutorial/process-model.md) | 同一引擎增加一棵树 |
| 窗口间同步 | IPC：经主进程转发，或用 MessagePort 直连，数据需复制 | [共享信号](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/modules/nsh-desktop.md#L51) |
| 窗口卡死 | 通常只影响自身 | JS 占用时，所有窗口的更新都需等待 |
| 窗口崩溃 | 渲染进程可单独重启 | 原生代码崩溃会终止整个应用（由单进程推断，未实测） |

多窗口联动用 nsh 更简单。多窗口运行互不信任的内容，Electron 的进程隔离更强。

## 5. 安装包和内存

均为 macOS arm64，前三行在同一台机器上测量：

| 对象 | 解压后 | 压缩后 | 来源 |
| --- | --- | --- | --- |
| Electron 45.8.2 空壳，不含应用代码 | 约 266 MB | 121.2 MB | 实测 |
| nsh 计数器，完整运行器 | 约 47 MB | 22.3 MB | 实测 |
| nsh 计数器，裁剪后的运行器 | 19.8 MB | 9.5 MB | 实测 |
| nsh TSX hello world，裁剪后的运行器 | 可执行文件 17.6 MB | 8.6 MB | [官方数据](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/performance-report.md#L578) |

完整运行器用于没有 Rust 工具链的机器。安装 `cargo` 后，打包时自动裁剪。

Electron 的主要体积是 208 MB 的 `Electron Framework`，含 Chromium 和 Node。

内存只测了 Electron：窗口隐藏的计数器，启动 8 秒后，点击两次。

| 进程 | 内存占用（footprint） |
| --- | --- |
| 主进程 | 40 MB |
| 渲染进程 | 18 MB |
| 两个辅助进程 | 20 MB、约 7 MB |
| 合计 | 约 85 MB |

nsh [官方数据](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/performance-report.md#L43)为 26.4–26.5 MB，条件是 v0.8.1、另一台机器、可见窗口。两者测试条件不同，只能比较量级。

nsh 文档称 Electron 应用“常常用到 1 GB 以上”，[原文注明](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/comparison.md#L143)该数字是经验值。

## 6. 安全模型

| | Electron | nsh |
| --- | --- | --- |
| 默认 | 渲染进程开启沙箱（Electron 20 起），页面没有 Node | 独立应用未写 `capabilities` 时[基本不受限](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/sandbox-and-capabilities.md#L158)，原始 TCP 等少数能力除外 |
| 收紧方式 | 设计 preload 暴露面，参照 [20 条清单](https://github.com/electron/electron/blob/v45.8.2/docs/tutorial/security.md) | 在 `nsh.json` 列出允许的域名和能力 |
| 从字符串执行代码 | 用 CSP 限制 | 发布版移除 `eval` 和 `Function` |
| 运行第三方代码 | 放入隔离的页面 | 每份代码一个虚拟机，宿主限制内存、时间、能力 |
| 隔离强度 | 操作系统级进程沙箱 | 同进程虚拟机 |

Electron 的隔离更强，nsh 的开销更低。

## 7. 更新

| | Electron | nsh |
| --- | --- | --- |
| 整包更新 | [内置 `autoUpdater`](https://github.com/electron/electron/blob/v45.8.2/docs/api/auto-updater.md)，支持 macOS、Windows；Linux 建议用包管理器 | `nsh/updater`，支持三个桌面系统 |
| 差量更新 | macOS 内置支持 | [按平台生成补丁](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/app-updates.md#L150) |
| 只更新界面 | 没有内置方案，可加载远程页面 | 签名的字节码包，启动失败时回滚 |

## 8. 迁移

| 现有内容 | 处理 |
| --- | --- |
| 业务逻辑、请求、数据转换（纯 JS） | 大多可保留 |
| React 组件 | 重写，hooks 改为信号 |
| 直接操作 DOM 的库 | 不可用，[没有 DOM](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/website/docs/project-structure.md#L303) |
| 依赖 Node 的包 | 多数不可用，改用 nsh 模块或 Rust |
| 主进程代码 | 改用 `nsh/desktop` 或 Rust |
| 表格、代码编辑器、可停靠面板、diff 视图 | 改用 `DataTable`、`Editor`、`DockArea`、`DiffView` |
| 难以迁移的页面 | 放入 `WebView` 组件 |

## 9. 选型

- **Electron**：已有成熟网页应用；依赖富文本、图表、编辑器等 npm 库；要求各平台渲染一致；团队只有前端。有十多年生产经验，资料多。
- **nsh**：新开发的工具类软件；要求安装包小、内存低、启动快；桌面和手机共用界面；需要系统的输入法、选择和无障碍。未到 1.0，资料少。

## 小结

| 问题 | Electron | nsh |
| --- | --- | --- |
| 界面 | 网页 | 平台视图，Windows 自绘 |
| 自带内容 | Chromium 和 Node | Rust 引擎，TSX 应用另含 QuickJS |
| 隔离方式 | 进程 | 线程和虚拟机 |
| 主要优势 | Web 生态 | 体积小，支持手机、网页、终端 |
| 主要代价 | 每个应用包含一个浏览器 | 不支持 DOM 生态 |

下一篇：[nsh 对比 Tauri](17-nsh对比Tauri.md)
