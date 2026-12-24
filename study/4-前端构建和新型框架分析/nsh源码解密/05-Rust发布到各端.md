# Rust 发布到各端

Rust 应用的发布方式：应用是一个库，nsh 为每个平台生成一个入口程序，把应用、引擎、平台后端编译成一个文件。

```text
安装包 = 编译出的可执行文件（应用 + 引擎 + 平台后端） + 资源 + 清单 + 签名
```

安装包中没有字节码和 QuickJS。每个目标平台单独编译一次。

## 1. 应用代码

`nsh.json` 指定库和根组件：

```json
{ "name": "rs-counter", "rust": ".", "root": "App" }
```

根组件（省略样式）：

```rust
use nsh_core::prelude::*;

#[component]
pub fn App() -> impl IntoElement {
    let count = signal(0_u32);
    view()
        .child(text(move || format!("Count: {}", count.get())))
        .child(
            view()
                .on_press(move || count.update(|v| *v += 1))
                .child(text("Tap")),
        )
}
```

`App` 只执行一次。`text(move || …)` 中的闭包读取 `count`，`count` 变化时只重跑该闭包。机制与 TSX 相同。

## 2. 跨平台的依据

应用库只依赖 `nsh-core` 和 `nsh-base`。这两个库不引用任何平台后端。`view()` 返回元素描述，不创建系统控件。

每个后端是独立的库，用条件编译限定系统：

```rust
#![cfg(target_os = "android")]   // nsh-platform-android/src/lib.rs
#![cfg(target_os = "ios")]       // nsh-platform-ios/src/lib.rs
#![cfg(target_arch = "wasm32")]  // nsh-platform-web/src/lib.rs
```

各后端通过已有的 Rust 绑定库调用系统接口：

| 后端 | 绑定库 | 调用对象 |
| --- | --- | --- |
| iOS、macOS | `objc2` 系列 | UIKit、AppKit、CoreText |
| Android | `jni` | Java 类 `NshView`、`Mounter` 等 |
| Windows | `windows` | Win32、Direct2D、DirectWrite |
| Linux | `gtk4`、`pango` | GTK 控件 |
| Web | wasm 导入模块 `nsh` | `nsh.js` 中的 DOM 操作 |
| 终端 | `ratatui-core` | 终端字符格 |

Android 的 Java 部分已预先编译为 `classes.dex`，打包时直接复制。

## 3. 打包流程

```mermaid
flowchart TB
    A["nsh package --target X"] --> B["生成 Cargo 工作区 .nsh/rust-describe"]
    B --> C["编译并运行 describe：列出应用导出的组件和资源"]
    C --> D["为目标 X 编译入口程序"]
    D --> E["写清单、复制资源、签名"]
```

工作区中的入口程序（[`write_rust_runners`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-cli/src/rust_app/workspace.rs#L401)）：

```text
.nsh/rust-describe/
├── describe/        描述应用的程序
├── rust-ios/        main.rs
├── rust-macos/      main.rs
├── rust-windows/    main.rs
├── rust-linux/      main.rs
├── rust-android/    lib.rs → libnsh.so
├── rust-web/        lib.rs → nsh.wasm
└── rust-app/        lib.rs，供外部平台使用
```

`nsh package` 只编译目标平台对应的一个。

## 4. 各端入口

以下代码取自计数器的生成结果，省略条件编译标记。

macOS。iOS、Windows、Linux 只是库名不同：

```rust
fn main() -> ExitCode {
    nsh_platform_macos::set_ui_sets(vec![/* nsh/base 和应用的组件 */]);
    nsh_platform_macos::set_components(app_components);
    nsh_macos_app::run_rust(app_root())
}
```

Android。进程由系统启动，入口是动态库中的 JNI 函数：

```rust
nsh::ui_sets!(vec![/* 同上 */]);
nsh::components!(app_components);
nsh::main!(app_root());
```

Web。入口是 wasm 的导出函数：

```rust
nsh_platform_web::rust_app!(vec![/* 同上 */], app_root());
```

所有平台共用 `app_root()`，名称、版本、权限在编译时写入：

```rust
fn app_root() -> Root {
    Root::of::<app::App>()
        .app_id("com.example.rscounter")
        .app_info_json("{…}")
}
```

启动过程：

| 平台 | 调用顺序 |
| --- | --- |
| iOS、macOS、Windows、Linux | `main` → `run_rust(root)` → `run_app(AppSource::Rust(root))` |
| Android | `AppActivity` 读取清单标记 [`com.longbridge.nsh.RUST`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/java/com/longbridge/nsh/AppActivity.java#L72) → `runRustApp` → JNI → [`run_root`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-android/src/host.rs#L1532) |
| Web | 页面调用 `runRust()` → 导出函数 [`nsh_start_rust`](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-platform-web/src/lib.rs#L1259) |

各平台最后都执行 `App::Rust(root) => core.mount_root(root)`（[源码](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/crates/nsh-engine/src/lib.rs#L4089)）。

## 5. 编译目标和依赖

| 平台 | 编译目标 | 产物 | 依赖 |
| --- | --- | --- | --- |
| iOS | `aarch64-apple-ios` | 可执行文件 | Mac、Xcode |
| Android | `aarch64-linux-android`、`armv7-linux-androideabi` 等 | `libnsh.so`，每种 CPU 一个 | Android SDK、NDK |
| macOS | 本机架构，可合成通用包 | 可执行文件 | Command Line Tools |
| Windows | `x86_64-pc-windows-msvc` 等 | `.exe` | Windows；其他系统需 `cargo-xwin` |
| Linux | 本机架构 | 可执行文件 | Linux、GTK 开发库 |
| Web | `wasm32-unknown-unknown` | `nsh.wasm` | 该 Rust 目标 |

发布配置使用全程序链接时优化（fat LTO）和单个编译单元。Web 另用 `opt-level = "z"` 减小体积。

Rust 应用的运行器依赖 `nsh-<平台>-app` 时关闭默认功能，`js` 功能不启用，QuickJS 不参与编译。

## 6. 实测

环境：Apple M6，12 核，Rust 1.100.1，首次编译。

macOS：

| | TSX，预制运行器 | TSX，裁剪运行器 | Rust |
| --- | --- | --- | --- |
| 打包耗时 | 0.13 秒 | 193 秒 | 192 秒 |
| 可执行文件 | 47.1 MB | 19.8 MB | 14.2 MB |
| 应用压缩后 | 22.3 MB | 9.5 MB | 6.7 MB |

后两列都只含用到的功能。Rust 版比裁剪后的 TSX 版小 5.7 MB，少了 QuickJS、JS 接口和标准模块。

Web：

| | TSX | Rust |
| --- | --- | --- |
| 打包耗时 | 0.3 秒 | 112 秒 |
| `nsh.wasm` | 4.62 MB | 3.25 MB |
| `nsh.wasm`，brotli 压缩 | 1.30 MB | 1.07 MB |
| 应用脚本 | 982 B | 无 |

运行结果：

- 无窗口测试：每次点击产生一条指令，与 TSX 相同。

  ```text
  ── press(Tap): 1 items
     Text { id: 11, text: "Count: 1", content: 124x34 @ 0,0 }
  ```

- Web：在 Chrome 无头模式中点击三次，显示 `Count: 3`。页面仍需加载 `nsh.js`，由它操作 DOM。
- macOS：检查了产物，未启动。

其他目标在同一台 Mac 上的结果：

| 目标 | 结果 |
| --- | --- |
| Android | 停止：`Android SDK not found` |
| iOS | 停止：缺少 iPhoneOS SDK |
| Windows | 停止：需要 `cargo-xwin` 和 `x86_64-pc-windows-msvc` |
| Linux | **显示成功，产物不可用** |

Linux 包中的可执行文件是 macOS 格式，运行时输出 `build it on Linux` 并退出。原因是 CLI 按本机架构编译了入口程序，没有检查系统。Linux 包必须在 Linux 上生成。

## 7. TSX 调用 Rust

混合应用的界面用 TSX，部分组件和函数用 Rust。Rust 放在 `ext/<名称>/`，在 `nsh.json` 的 `dependencies` 中列出。

Rust 侧导出三类内容：

```rust
#[native_module("mix-counter-native")]
fn native(registry: &mut Registry) {
    registry
        .register::<Badge>()     // 组件
        .module::<Format>()      // 一组函数
        .class::<Counter>();     // 类
}

#[class]
impl Counter {
    pub fn new() -> Self { Counter { count: 0 } }
    pub fn increment(&mut self) -> u32 { self.count += 1; self.count }
}
```

`describe` 读取这些定义，生成类型文件 `.nsh/types/mix-counter-native.d.ts`：

```ts
export declare class Counter {
  constructor();
  increment(): number;
  dispose(): void;
}
```

TSX 侧直接导入：

```tsx
import { Badge, Counter, Format } from "mix-counter-native";

const counter = new Counter();
<Badge label="Press me" onPress={() => count.set(counter.increment())} />
```

调用规则（[源码文档](https://github.com/longbridge/nsh/blob/02c8f4fbae450c705340178e1ce34e49a44961c8/docs/dev/rust-classes.md#L376)）：

| 类型 | 过程 |
| --- | --- |
| 同步方法 | 在该次 JS 调用内执行并返回 |
| `async` 方法 | 返回 Promise |
| 组件属性 | 设置时转换为 Rust 类型 |
| 类型不符 | 方法抛出 `TypeError`；组件属性保留原值并警告 |

参数和返回值直接转换为 Rust 类型，不经过 JSON。用 Swift、Java 编写的原生组件使用 JSON。

混合应用的安装包包含 QuickJS、`bundle.nshc` 和编译进运行器的 Rust 代码。

混合计数器的打包结果：

| 目标 | 结果 |
| --- | --- |
| macOS | 成功。可执行文件 19,848,240 B，`bundle.nshc` 1409 B，耗时 148 秒 |
| Web | 停止：依赖的 C 库 zstd 需要能编译 wasm 的 clang 和 `llvm-ar`，本机没有 |

纯 Rust 的 Web 包不编译 zstd，因此不受影响。

## 8. 三种写法

| | TSX | TSX + Rust | Rust |
| --- | --- | --- | --- |
| 应用代码的形式 | 字节码 | 字节码 + 机器码 | 机器码 |
| 打包需要 Rust 工具链 | 否 | 是 | 是 |
| 包含 QuickJS（原生平台） | 是 | 是 | 否 |
| 修改后的开发反馈 | 热更新 | TSX 热更新；Rust 重新编译并重启 | 重新编译并重启 |
| 发布后单独更新代码 | 可以 | 仅 TSX 部分 | 不可以 |
| 权限沙箱 | 约束全部代码 | 不约束 Rust 部分 | 只约束 nsh 提供的服务 |

Rust 应用也可以不用 `nsh` 命令。桌面平台上 `cargo run` 执行应用自己的 `src/main.rs`，其中直接调用 `run_app(AppSource::Rust(…))`。

下一篇：[Android](06-nsh到Android.md)
