# 10 macOS 上的实现

macOS 没有 OverlayFS。第三方内核扩展受限：EdenFS 文档记录，从 Ventura 起使用 macFUSE 这类扩展[需要关闭 SIP](https://github.com/meta/sapling/blob/e8cdb4c0b7e0387d5e743121c5e6548b2fc9ce79/eden/fs/docs/macOS.md?plain=1#L17-L38)，它因此改用 NFS。

## 三种做法

| 做法 | 代表 | 得到的能力 | 主要限制 |
| --- | --- | --- | --- |
| 本机 NFS 服务 | agentfs、LayerFS 项目、EdenFS | 上下层分离，可列出改动 | 每次未缓存的操作经过用户态进程 |
| 微虚机内的 Linux | microsandbox、smolvm、boxlite、gondolin | 完整 Linux 环境和隔离 | 运行的是 Linux 程序，不能编译 macOS / iOS 应用 |
| APFS 克隆 | `cp -c`、`clonefile(2)` | 原生读写速度，块级写时复制 | 没有上层，得到清单需比较两棵树 |

## 本机 NFS

进程内启动一个 NFSv3 服务，监听 `127.0.0.1`，再用系统自带的 NFS 客户端挂载。

agentfs 的[步骤](https://github.com/tursodatabase/agentfs/blob/0a014ebd4918615baff589ed17486e557e7c6a23/cli/src/cmd/run_darwin.rs#L85-L135)：打开 SQLite 上层，以当前目录为下层，启动 NFS 服务并挂载，用 `sandbox-exec` 限制写入范围，在挂载点执行命令。

注意事项：

- **路径改变。** 命令在 `~/.agentfs/run/<会话>/mnt` 中[执行](https://github.com/tursodatabase/agentfs/blob/0a014ebd4918615baff589ed17486e557e7c6a23/cli/src/cmd/run_darwin.rs#L378-L385)，不在原目录。记录绝对路径的工具会失效。
- **读取也会复制。** 见 [05](05-场景：审查、合并与审计.md)。大依赖目录会被逐步复制进 SQLite。
- **网络未限制。** macOS 实现中 `allow_network` [固定为 `true`](https://github.com/tursodatabase/agentfs/blob/0a014ebd4918615baff589ed17486e557e7c6a23/cli/src/cmd/run_darwin.rs#L368-L375)。
- **文件功能不全。** LayerFS 项目的挂载[不支持](https://github.com/Ephemeral-AI-Lab/layerfs/blob/ccbe8f63b5c06afd5e4258b6255f39db62992631/docs/architecture/engine/kernel-routes/README.md?plain=1#L99)扩展属性、文件锁、FIFO 和套接字。依赖这些功能的工具需先验证。

## APFS 克隆

```bash
cp -cR app app-agent-a
```

实测 435 MB 依赖的项目，克隆 1.8–2.4 秒，新增不超过 7 MB。耗时来自逐个创建 17474 个文件的元数据。完整数据见 [02](02-场景：多个Agent并行改同一仓库.md)。

- 源和目标须在同一 APFS 卷。跨卷时 `cp -c` 会退回普通复制，不报错。
- `clonefile(2)` 可以直接克隆目录，手册不建议这样做，建议用 `copyfile(3)`。
- 克隆期间源目录应停止写入。逐个文件克隆不是整个目录的一致快照。
- 克隆后的目录含独立的 `.git`，取回提交的方式与 [02](02-场景：多个Agent并行改同一仓库.md) 相同。

### 与 worktree 结合

[claude-cow-worktree](https://github.com/palmin/claude-cow-worktree) 克隆源工作区，再用 `git reset --hard` 写入差异。它最后执行 [`git clean -ffdx`](https://github.com/palmin/claude-cow-worktree/blob/68c5957bad4bb24c2d46378dd3323b80edcca60a/cow-worktree.py#L136-L142)，结果与普通 worktree 一致。

因此它节省的是被跟踪文件的空间。`node_modules`、`target/` 和 `.env` 会被删除，仍需重新安装。要保留依赖，对依赖目录单独克隆：

```bash
git worktree add ../app-a -b agent-a
cp -cR node_modules ../app-a/node_modules
```

两个分支的依赖锁文件不同时，再执行一次安装。

## 选用

| 条件 | 选择 |
| --- | --- |
| 开发 macOS / iOS 应用 | APFS 克隆 |
| 开发跨平台或服务端项目，要并行 | APFS 克隆 |
| 要审查和丢弃全部改动 | agentfs、LayerFS 项目 |
| 运行不可信代码 | 微虚机 |
