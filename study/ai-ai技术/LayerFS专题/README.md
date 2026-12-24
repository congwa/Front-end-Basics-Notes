# Layer FS 专题

Layer FS（分层文件系统）把只读下层和可写上层叠成一个目录。多个任务共用下层，各自的改动只写入自己的上层。

本专题按场景说明：背景、痛点、用 Layer FS 的解法、源码位置、边界和选用条件。

## 目录

| 篇 | 内容 |
| --- | --- |
| [01 原理](01-原理：只读下层与可写上层.md) | 读、写、删除、列目录的规则，粒度，实现位置 |
| [02 多个 Agent 并行](02-场景：多个Agent并行改同一仓库.md) | 共用源码、依赖和编译产物 |
| [03 试跑高危命令](03-场景：试跑高危命令.md) | 先执行，后审查，再写回或丢弃 |
| [04 检查点与回滚](04-场景：检查点、回滚与分叉.md) | 恢复 Git 不管理的内容 |
| [05 审查、合并与审计](05-场景：审查、合并与审计.md) | 改动清单、三方合并、工具记录 |
| [06 沙箱环境预热](06-场景：沙箱环境预热.md) | 只读模板加可写层 |
| [07 镜像构建与分发](07-场景：镜像构建与分发.md) | 层缓存、去重、容器可写层 |
| [08 按需加载](08-场景：镜像与大仓按需加载.md) | 远端下层，读到时下载 |
| [09 敏感文件与受限环境](09-场景：敏感文件与受限环境.md) | 屏蔽路径；不能挂载时用内存实现 |
| [10 macOS 上的实现](10-macOS上的实现.md) | 本机 NFS、微虚机、APFS 克隆 |
| [11 边界与选型](11-边界与选型.md) | 不适用的情况、按问题选择、项目对照 |

## 场景总表

| 场景 | 痛点 | 下层 | 上层 | 结束后 |
| --- | --- | --- | --- | --- |
| 多 Agent 并行 | worktree 缺依赖，每份重装 | 装好依赖的基线 | 每个 Agent 一份 | 取回提交，删除 |
| 试跑高危命令 | 执行前不知道改动范围 | 真实文件系统 | 本次命令的写入 | 写回或删除 |
| 检查点与回滚 | Git 不恢复被忽略的文件和系统状态 | 上一个检查点 | 之后的改动 | 冻结或丢弃 |
| 审查与合并 | 看不到全部改动，互相覆盖 | 共同基线 | 变更集 | 三方合并 |
| 沙箱预热 | 每次安装环境 | 只读模板 | 每个沙箱一份 | 删除或快照 |
| 镜像构建与分发 | 重复构建、存储和传输 | 镜像层 | 当前指令或容器的写入 | 提交为新层或删除 |
| 按需加载 | 启动前下载全部内容 | 远端镜像或提交 | 本地修改 | 保留 |
| 隐藏敏感文件 | 只读挂载仍可读取密钥 | 真实目录 | 屏蔽规则 | — |
| 受限环境 | 不能挂载，不能启动虚拟机 | 真实目录 | 进程内存 | 丢失或导出 |

## 基线与验证范围

源码链接固定在下列提交。

| 项目 | 提交 | 日期 |
| --- | --- | --- |
| [binpash/try](https://github.com/binpash/try) | `6ad84f6` | 2026-12-18 |
| [vercel-labs/just-bash](https://github.com/vercel-labs/just-bash) | `d24d395` | 2026-12-18 |
| [tursodatabase/agentfs](https://github.com/tursodatabase/agentfs) | `0a014eb` | 2026-06-03 |
| [Ephemeral-AI-Lab/layerfs](https://github.com/Ephemeral-AI-Lab/layerfs) | `ccbe8f6` | 2026-12-24 |
| [superradcompany/microsandbox](https://github.com/superradcompany/microsandbox) | `181904c` | 2026-12-24 |
| [smol-machines/smolvm](https://github.com/smol-machines/smolvm) | `d707a49` | 2026-12-24 |
| [boxlite-ai/boxlite](https://github.com/boxlite-ai/boxlite) | `a8577f5` | 2026-12-24 |
| [earendil-works/gondolin](https://github.com/earendil-works/gondolin) | `aa075db` | 2026-12-21 |
| [containers/bubblewrap](https://github.com/containers/bubblewrap) | `10041dc` | 2026-11-25 |
| [containers/fuse-overlayfs](https://github.com/containers/fuse-overlayfs) | `2c3d5c3` | 2026-12-16 |
| [palmin/claude-cow-worktree](https://github.com/palmin/claude-cow-worktree) | `68c5957` | 2026-05-09 |
| [e2b-dev/runtime](https://github.com/e2b-dev/runtime) | `3bfab1a` | 2026-12-24 |
| [opensandbox-group/OpenSandbox](https://github.com/opensandbox-group/OpenSandbox) | `ed8ad96` | 2026-12-24 |
| [containerd/containerd](https://github.com/containerd/containerd) | `d851145` | 2026-12-24 |
| [moby/buildkit](https://github.com/moby/buildkit) | `cf3aba9` | 2026-12-24 |
| [containerd/stargz-snapshotter](https://github.com/containerd/stargz-snapshotter) | `5f997da` | 2026-12-16 |
| [dragonflyoss/nydus](https://github.com/dragonflyoss/nydus) | `a9917da` | 2026-12-23 |
| [containerd/accelerated-container-image](https://github.com/containerd/accelerated-container-image) | `e50bcd0` | 2026-12-23 |
| [meta/sapling](https://github.com/meta/sapling) | `e8cdb4c` | 2026-12-23 |
| [torvalds/linux](https://github.com/torvalds/linux) | `e17b548` | 2026-11-18 |

| 内容 | 验证程度 |
| --- | --- |
| worktree、复制、APFS 克隆的耗时和空间 | 本机实测：macOS 27.0，Apple M6，独立 APFS 磁盘映像，3 轮 |
| just-bash 覆盖层 | 本机实测：npm 版本 3.6.5，Node.js 26.14.0 |
| Linux OverlayFS、try、bubblewrap | 只读内核文档和源码，**未运行** |
| agentfs、LayerFS 项目 | 只读源码和文档，**未运行** |
| 微虚机项目 | 只读源码和文档，**未运行** |
| 镜像按需加载、EdenFS | 只读文档和少量源码，**未运行** |

“自述”指项目文档中的数据，未复测。

未收入 gVisor、apple/container、Dagger、mergerfs：本专题没有读它们的源码。
