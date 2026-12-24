# 02 场景：多个 Agent 并行改同一仓库

## 背景

多个 Agent 同时处理一个仓库的不同任务。每个 Agent 需要能安装依赖、编译和运行测试的完整目录。

## 痛点

常用做法是每个 Agent 一个 `git worktree`。worktree 只检出被跟踪的文件，不含 `node_modules`、`target/`、`.env`。

本机实测：样本项目的依赖为 435 MB、17474 个文件，每项跑 3 轮。

| 做法 | 耗时 | 新增空间 | 能直接运行 |
| --- | ---: | ---: | --- |
| `git worktree add` | 0.05–0.07 秒 | 0.2 MB | 否，缺依赖和 `.env` |
| worktree 后执行 `npm install`（有缓存） | 4.5–7.9 秒 | 约 467 MB | 仍缺 `.env` |
| `cp -R` 整棵树 | 6.3–7.5 秒 | 约 458 MB | 是 |
| `cp -cR` 整棵树（APFS 克隆） | 1.8–2.4 秒 | 不超过 7 MB | 是 |

依赖空间随 Agent 数线性增加。10 个 worktree 各装一次，按上表约 4.7 GB。

Rust 项目更大。LayerFS 项目自述其测试构建的 `target/` 为 [30–60 GB](https://github.com/Ephemeral-AI-Lab/layerfs/blob/ccbe8f63b5c06afd5e4258b6255f39db62992631/docs/use_case/layerfs_in_layerfs_since_dec2/README.md)，每个 worktree 冷编译一次。

## 解法

把装好依赖、完成编译的目录作为只读下层，每个 Agent 一个上层。

```mermaid
flowchart TB
    B["只读下层：源码 + .git + node_modules + 编译产物"]
    B --> A1["Agent A 的上层"] --> M1["A 的完整目录"]
    B --> A2["Agent B 的上层"] --> M2["B 的完整目录"]
    B --> A3["Agent C 的上层"] --> M3["C 的完整目录"]
```

Linux（未在本机运行）：

```bash
for a in a b c; do
  mkdir -p /agents/$a/{upper,work,merged}
  sudo mount -t overlay overlay \
    -o lowerdir=/base/app,upperdir=/agents/$a/upper,workdir=/agents/$a/work \
    /agents/$a/merged
done
```

新增 Agent 的空间开销是它自己的改动。`.git` 也在视图里，各 Agent 的索引、分支和提交互不影响。

Agent 完成后，在卸载前从主仓库取回提交：

```bash
git -C /repo fetch /agents/a/merged agent-a:agent-a
```

macOS 没有 OverlayFS，用 APFS 克隆达到相同的空间效果，见 [10](10-macOS上的实现.md)。

## 项目记录

LayerFS 项目把每个 Agent 的目录挂载为 Branch 的可写视图。它自述的 [Quarry v4](https://github.com/Ephemeral-AI-Lab/layerfs/blob/ccbe8f63b5c06afd5e4258b6255f39db62992631/docs/use_case/quarry_v4/README.md) 中，11 个 Agent 用 2 小时 56 分并行开发一个 Rust 项目：

| 项目 | 数值 |
| --- | --- |
| [挂载耗时](https://github.com/Ephemeral-AI-Lab/layerfs/blob/ccbe8f63b5c06afd5e4258b6255f39db62992631/docs/use_case/quarry_v4/speed.md?plain=1#L78-L81) | 源码目录中位数 13 毫秒，构建产物目录 11 毫秒 |
| [存储](https://github.com/Ephemeral-AI-Lab/layerfs/blob/ccbe8f63b5c06afd5e4258b6255f39db62992631/docs/use_case/quarry_v4/storage.md) | 全部提交的目录总和 79.3 GB，实际占用 4.78 GB（含前一次运行） |
| [分支合并](https://github.com/Ephemeral-AI-Lab/layerfs/blob/ccbe8f63b5c06afd5e4258b6255f39db62992631/docs/use_case/quarry_v4/speed.md?plain=1#L101) | 221 次，其中 37 次冲突 |

分层解决目录准备和存储。同一处代码的冲突仍然存在，处理方式见 [05](05-场景：审查、合并与审计.md)。

## 边界

- **下层必须冻结。** 挂载期间修改下层，[结果未定义](https://github.com/torvalds/linux/blob/e17b54887806cccca390c45710a74fcb8689d2f8/Documentation/filesystems/overlayfs.rst?plain=1#L672-L684)。正在编辑的主工作区不能直接当下层，应另建一份基线，更新基线时换新目录。
- **下层用普通克隆，不用 worktree。** worktree 的 `.git` 是一个指针文件，指向主仓库目录。写入会越过上层落到共用仓库。
- **挂载路径保持一致。** 编译缓存常记录绝对路径。LayerFS 项目自述，更换挂载名使无改动的检查从数秒变为 [74–98 秒](https://github.com/Ephemeral-AI-Lab/layerfs/blob/ccbe8f63b5c06afd5e4258b6255f39db62992631/docs/use_case/layerfs_lab_reset_dec13/build.md?plain=1#L74)。可用挂载命名空间让每个 Agent 看到相同路径。
- **只隔离文件。** 端口、数据库、Docker 守护进程和远端服务仍共用。

## 选用

| 条件 | 选择 |
| --- | --- |
| Linux，本机多任务 | OverlayFS |
| macOS，本机多任务 | APFS 克隆 |
| 需要保留每次提交、跨机器共用 | LayerFS 项目 |
| Node 项目，只想减少依赖占用 | pnpm 的全局存储，不需要 Layer FS |
