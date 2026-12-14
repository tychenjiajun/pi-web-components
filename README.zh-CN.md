# pi-web-components

[English](README.md) · 简体中文

在 Pi 终端内运行一个自包含、遵循 Web 标准的 Web Component。渲染是「发后即忘」（fire-and-forget）的：agent 画完界面继续说话，用户既可以操作组件，也可以直接输入自己的下一条 prompt。

后端就是 [Pixel](https://github.com/zenbu-labs/terminal-browser/tree/main/pixel)，也就是 terminal-browser 的[内嵌示例](https://github.com/zenbu-labs/terminal-browser/tree/main/examples/embedded)背后的运行时。真实的 Chromium/Electron 在离屏环境中渲染组件，Pi 通过 Kitty Unicode 图像占位符显示其帧。**只有这一个后端：没有截图轮询，也没有 Playwright/Chromium 回退。** 不支持的终端会得到明确的错误，而不是降级渲染。

## 试一试

需要 Node.js 22+ 与 Pi 1.7+。Pixel 支持 macOS/Linux 的 x64/arm64，并要求终端支持 **Kitty 图形协议以及 Unicode 占位符**（例如 Kitty，或兼容的 Ghostty/WezTerm 版本）。并非所有 Kitty 图像上传的实现都支持占位符；不满足条件的终端会被明确拒绝。

```sh
cd pi-web-components
pnpm install
pnpm setup:pixel
pi --tui-mode fullscreen -e ./index.ts
```

加载后，让 agent 画一个组件——图表、表单、选择器或游戏都行。它会直接调用 `present_web_component` 工具；不需要斜杠命令，也不需要 HTML 文件。工具会立即返回，因此 agent 能正常结束自己的回合，而卡片会一直留给你使用。界面渲染在**工具所在的对话行内、位于前面的回复/思考内容下方**，绝不会覆盖在对话文字上。

组件也可以以「可复用的具名定义」形式存放在磁盘上：`.pi/web-components/`（项目级，随仓库提交、可共享）或 `~/.pi/web-components/`（全局）。agent 通过 `list_web_components` 发现它们，并用 `present_web_component({component:"rating-form", data:{score:5}})` 渲染其中一个。[.pi/web-components](.pi/web-components) 附带了三个可运行的示例——包括把两个组件叠在一张卡片里的 `review-panel`。完整规则见 [docs/COMPONENT-CONTRACT.md](docs/COMPONENT-CONTRACT.md)，编写流程被打包成 `web-components` 技能。

扩展也支持使用 A2UI v1.0 组合和更新界面，并允许 agent 在会话中创建 Web Component。使用 `list_a2ui_catalogs` 查看目录，`present_a2ui` 创建界面，`update_a2ui` 更新界面；`register_session_web_component` 可注册即时组件供 A2UI 的 `SessionWidget` 使用。注册内容会保存在 Pi 会话历史中；不要在组件源码中放入秘密。具体格式、限制与安全说明见 [A2UI surfaces](README.md#a2ui-surfaces)。

`setup:pixel` 会显式下载 Pixel 体积不小的定制 Electron 运行时。本仓库的 pnpm 配置抑制了该依赖的 postinstall；其他包管理器或安装环境可能会自动执行上游 Pixel 的下载脚本。Pixel 固定为 0.4.20 版本，当前需要其定制版 Electron 45.5.0；普通 Electron 二进制无法替换。

安装脚本使用上游的 SHA-256 校验。如果发布包下载受阻或过慢，可以从[官方发布页](https://github.com/zenbu-labs/terminal-browser/releases/tag/electron-v45.5.0)下载对应的官方 ZIP、`electron.d.ts` 与 `SHASUMS256.txt`，然后运行：

```sh
pnpm setup:pixel --from-dir /path/to/official-assets
```

这会在安装前用该清单校验压缩包/类型文件的哈希以及解压出的版本。只使用来自官方发布，或另一个你明确信任的来源的清单与资源。

在 Pi 中手动渲染：

```text
/web-component rating-form          # 任意已注册的组件名
/web-component examples/2048.html   # 或指向目录 / .html 文件的路径
/web-components                     # 列出项目级与全局组件
```

或者用 `pi install /absolute/path/to/pi-web-components` 安装本地包，然后重载/重启 Pi。安装为包（而不是用 `-e ./index.ts`）还会注册 `skills/` 中的 `web-components` 编写技能；否则请把某个技能目录指向该文件夹。

## 操作与显示

- **渲染永远不会抢走键盘**：新卡片默认是被动的，因此输入 prompt 仍然进入编辑器。点击卡片标题栏，或按 Ctrl+Alt+W，才会把键盘焦点交给它。
- **Tab / Shift+Tab、Enter、方向键、文本与粘贴**在卡片获得焦点后都会转发给浏览器。
- **鼠标**：当 Pi 提供规范化鼠标事件时，终端单元格坐标会被映射为浏览器指针事件，包括点击/拖拽、滚轮与修饰键。Pixel 的图像在缩放过程中可能被裁切；在新帧到达前，坐标仍按原始图像比例换算。
- **Escape** 把键盘焦点还给编辑器，组件收不到该按键。**Ctrl+Q**（或标题栏上的 `[Close]`）关闭当前获得焦点的卡片。
- **重新打开**：点击已折叠的卡片/标题栏，或按 Ctrl+Alt+W 聚焦最新渲染的卡片 / 重新打开最近一张。
- **回合边界**：输入 prompt、中断生成，或提交组件会关闭普通 Web Component 卡片；A2UI surface 会跨回合保留，直到被删除或会话变更。
- **鼠标兼容性**：Pi 1.7 只在 **fullscreen** 模式下派发组件鼠标事件。在 `--tui-mode regular` 下请使用 Ctrl+Alt+W；该宿主模式没有组件命中测试，因此点击无法聚焦或重新打开卡片。扩展不会在 regular 模式下偷偷开启全局鼠标捕获。
- **Counter**：Enter 增加最初获得焦点的按钮；Tab + Enter 提交。
- **2048**：方向键移动，R 重开，Tab + Enter 触发 Finish & share。

Pixel 需要 Kitty Unicode 占位符；它不会把任意网页变成终端原生文本。浏览器中的文字仍然属于渲染图像的一部分，并保持完整图像分辨率——没有低分辨率的半块像素回退。Pi 1.7 需要 `--tui-mode fullscreen` 才能派发组件鼠标事件。

### 内联卡片生命周期

以下说明针对 `present_web_component`；A2UI surface 的持久生命周期见 [A2UI surfaces](README.md#a2ui-surfaces)。

卡片在关闭或提交后仍留在对话中。它被限制在 96 列、22 个图像行内（终端更矮时进一步缩小），从而让对话文字和编辑器保持正常布局。点击已展开的卡片会把键盘焦点交给它；在编辑器中打字不会把输入转发给浏览器。

没有任何东西在等待用户。工具立刻返回 `{"status":"displayed"}`，卡片属于用户的回合：agent 仍在运行时，最新的展示会被排队（`Ready · renders when you take your turn`），并在该轮运行结束时挂载。**同一时刻只渲染一个组件**——再次展示会替换可见卡片，重新打开较早的卡片又会替换较新的那张。与组件交互会把它的值作为 `web-component-response` 后续消息发回，从而开启一次 agent 回合；改为输入 prompt 则会关闭卡片并正常执行。**用户回合结束时所有卡片都会关闭**——输入 prompt、中断、提交——因此每个回合都从干净的界面开始。若想同时展示多个控件，请把它们组合成一个组件（直接嵌套标签即可，见下文“组合”一节），而不是展示多张卡片。

只要用户不主动选择卡片，键盘就留在编辑器：打开卡片从不抢焦点，点击卡片标题栏才聚焦，`Esc` 把键盘还给编辑器，`Ctrl+Q` 关闭已聚焦的卡片。关闭后的卡片折叠为标题、结果和一个可点击的重开控件；**最近一张折叠卡片的浏览器会被缓存最多两分钟**，保留其实时 DOM/游戏状态。它的终端刷新会停止，但 JS/定时器可能仍在运行；这不是冻结的浏览器检查点。缓存过期、提交、报错或会话变更都会释放运行时；已保存的卡片仍可从原始 HTML 以新实例重新打开。标题栏用 `[Reopen]`（有缓存）与 `[Open]`（新实例）区分。

一次提交只会被上报一次。如果用户在卡片关闭之后——或在缓存重开的卡片中——提交，一条独立的 `web-component-response` 后续消息会把它的 `cardId`、标题和 JSON 值带给 agent。它在空闲时触发一次 agent 回合，或在当前回合结束后排队。被隐藏的缓存运行时无法发出主动的后续消息。手动 `/web-component` 打开的卡片行为完全一致，在用户操作前不会调用模型。

会话历史会从工具参数还原已关闭的卡片（手动演示使用 TUI 专用的持久条目）。基于组件的卡片还会把解析后的呈现内容持久化到工具 details 中，因此恢复会话时无需重新读取组件目录即可重开。历史渲染不会启动浏览器。JavaScript 堆状态不会跨进程/会话重启序列化。

## 工具

扩展注册七个 `exposure: "model-only"` 工具：`present_web_component`、`list_web_components`、`register_session_web_component`、`present_a2ui`、`update_a2ui`、`list_a2ui_catalogs` 和 `call_a2ui_renderer`。展示工具请直接调用，不要经由 codemode/嵌套工具执行：它们自己的工具行就是渲染出来的卡片。

### present_web_component

```ts
type Args =
  | {
      component: string; // 已注册的组件名，或指向目录 / .html 文件的路径
      data?: unknown; // JSON 数据模型，≤64 KiB（默认取 meta.json 的 defaultData）
    }
  | {
      html: string; // 临时的自包含文档/片段，最大 256 KiB
      title: string; // 1–120 个字符
      data?: unknown; // 同样会作为 window.pi.model 注入
    };
```

`component` 与 `html` 只能二选一。请给出**实现**，而不只是一个自定义标签。标准的自定义元素名是小写并用连字符连接，例如 `ask-user-selection`，而不是 JSX 风格的 `AskUserSelection`。

每次调用都是「发后即忘」：渲染组件并立即返回 `{"status":"displayed"}`。没有等待、没有超时、没有阻塞式结果。交互式组件与纯展示组件被同等对待——一个从不提交的图表，就是一张用户会忽略的图表。

```html
<hello-user></hello-user>
<script type="module">
  class HelloUser extends HTMLElement {
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `
        <style>
          :host { display: block; padding: 32px; font: 24px system-ui; }
          button { font: inherit; padding: 16px; }
          button:focus-visible { outline: 3px solid orange; }
        </style>
        <button>Choose this option</button>
      `;
      root.querySelector("button").addEventListener("click", (event) => {
        event.currentTarget.dispatchEvent(
          new CustomEvent("pi:submit", {
            detail: { choice: "hello" },
            bubbles: true,
            composed: true,
          }),
        );
      });
    }
  }
  customElements.define("hello-user", HelloUser);
</script>
```

`pi:submit` 就是一个普通的 DOM CustomEvent。源自 Shadow DOM 内部的事件需要 `bubbles: true` 与 `composed: true` 才能抵达完成桥。提交会关闭卡片，并如上文所述以 `web-component-response` 后续消息的形式送到 agent。

detail 在浏览器中做 JSON 序列化，并在 Pi 中再次校验：最多 64 KiB UTF-8、有限 JSON 数字、最多 32 层嵌套。循环引用、BigInt 和 undefined 无法提交。原始值遵循 `JSON.stringify` 的常规转换规则。

### 可复用组件

可复用组件就是一个文件目录。`component.html` 包含一个自包含的自定义元素；`meta.json` 声明用途、默认值与数据契约。不需要构建步骤，也不需要注册调用。

```text
.pi/web-components/rating-form/
├── component.html   # 必需
└── meta.json        # title、description、defaultData、dataSchema、a11y
```

| 作用域 | 位置                                                        | 说明                                                             |
| ------ | ----------------------------------------------------------- | ---------------------------------------------------------------- |
| 项目级 | `<project>/.pi/web-components/<name>/`                      | 随仓库提交；更近的祖先目录会遮蔽更远的同名组件。                 |
| 全局   | `~/.pi/web-components/<name>/` 或 `$PI_WEB_COMPONENTS_HOME` | 对所有项目可用。                                                 |
| 临时   | 任意目录或 `.html` 文件                                     | 不会按名称被发现；用 `project:`/`global:`/`path:` 前缀明确指定。 |

名称只包含小写字母、数字和连字符，并且必须与目录名一致。`present_web_component({component:"rating-form", data:{...}})` 按 项目 → 全局 的顺序解析；`data` 会替换 `defaultData`，渲染前会按 `dataSchema.required` 与 `dataSchema.properties[].type` 做浅层校验。

组件只需嵌套其他组件即可完成组合：加载器会扫描文档中的自定义元素标签（标记与 `document.createElement("…")`），按名称在各注册表中解析（项目祖先由近及远，然后全局），递归打包、去重并检测环，排在父组件之前。无需任何声明——`.pi/web-components/review-panel` 就完全没有 `uses`：

```html
<review-panel></review-panel>
<script type="module">
  class ReviewPanel extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: "open" }).innerHTML = `<bar-chart></bar-chart><rating-form></rating-form>`;
    }
  }
  customElements.define("review-panel", ReviewPanel);
</script>
```

子组件读取同一个 `window.pi.model`，子组件的 `pi:submit` 会同时穿透两层 Shadow DOM，因此一张卡片仍然只产生一个结果。依赖可以是名称（`bar-chart`）、带注册表限定的名称（`global:rating-form`），或相对于父组件目录的路径（`../shared/chip`）。打包错误都可修复：`UNKNOWN_COMPONENT`、`CYCLIC_COMPONENT`、`DUPLICATE_TAG`（两个组件定义了同一个标签），以及打包体积超过 256 KiB 时的 `TOO_LARGE`。

在浏览器中，渲染器会在**任何组件脚本之前**注入一个被冻结的桥接对象：

```ts
window.pi = { component, source, title, model, meta };
```

`model` 即数据模型。组件可在 `connectedCallback` 中直接读取，或监听 `DOMContentLoaded` 时在 `document` 上派发的唯一一次 `pi:data` 事件。再次展示会以新的数据模型创建一个新实例。完整契约——meta 字段、布局预算、沙箱限制、无障碍职责与提交载荷规则——见 [docs/COMPONENT-CONTRACT.md](docs/COMPONENT-CONTRACT.md)。加载器会在启动浏览器之前对高置信度的违规行为做静态检查（远程资源、网络 API、`eval`、worker、frame、`<base>`、`<form action>`），并带错误 `code` 与 `component.html:<行号>` 前缀拒绝它们。

### list_web_components

无参数。返回项目级各注册表与全局注册表中的全部组件，包括名称、用途、数据字段、打包的依赖与来源，使 agent 选择现成组件而不是手写一个。格式错误的组件目录会连同加载错误一起报告；被引用但既未定义也未安装的标签会作为警告报告。

### 结果

```json
{"status":"displayed"}
{"status":"error","code":"UNKNOWN_COMPONENT","message":"..."}

// 之后用户操作时：
{"cardId":"call_12","title":"Rating","value":{"score":5}}   // web-component-response 后续消息
```

对于游戏，把状态与每一手的逻辑都留在组件内部。只在明确的 Finish/Share 动作上提交最终快照。单次操作不会调用模型；渲染帧不会发送给模型。如果下一步还需要组件，请再次展示——之前的卡片已经关闭。

## Pixel 集成设计

```text
Pi tool -> private Electron guest -> opaque-origin sandbox iframe
                    |
           Chromium offscreen rendering
                    |
              Pixel native engine
                    |
        private graphics FD, NOT /dev/tty
                    |
       bounded Kitty-upload decoder/firewall
                    |
    Pi tool/message row: upload + Unicode placeholders
                    |
                 terminal
```

`renderCall` 以 `renderShell: "self"` 持有一个稳定的内联卡片组件；`renderResult` 不会复制它。管理器通过一个零高度生命周期 widget 取得 Pi 的 TUI，并使用原生焦点/鼠标派发。该 widget 不渲染任何内容，保持 Pi 1.7 原有的编辑器间距；它的 dispose 钩子在 `/reload`（此时不保证有 shutdown 事件）时清理浏览器进程。它从不调用 `ctx.ui.custom()`、`showOverlay()`，也不替换编辑器。

Unix socket 的内嵌握手使用 `PIXEL_EMBED`、`init`、`placed`、布局与焦点消息。Pixel 把内联压缩的 RGBA 图像上传写入私有 FD（`PIXEL_TTY=/dev/fd/3`）。只有属于本次交互所分配图像 ID 的完整虚拟 Kitty 上传才会被放入 Pi。切换屏幕、移动光标、任意 OSC/文本、无关 ID，以及对文件/共享内存的终端读取永远不会被转发。

**Pi 始终是终端的拥有者。** 访客进程不读取 Pi 的 stdin，不改变真实终端的 raw/鼠标/备用屏幕模式，也不直接写它的 TTY。上传内容存在于 Pi 组件渲染的行中，因此 Pi 清除图像位置后，一次完整重绘仍可重放图像数据。Unicode 占位符坐标包含图像 ID 的高位字节：Pi 的 31 位图像 ID 不会被截断成 RGB 的 24 位。

键盘/粘贴/指针请求使用私有的、带确认的输入通道，并在可信访客中串行通过 CDP 派发。结果/就绪/ACK 使用独立的回复 FD，而不是与浏览器/原生日志共享 stdout；流式 UTF-8 解码保证大体积 Unicode 结果跨管道边界不损坏。这避免了上游在多个键同时到达时 Enter/字符派发互相重叠的问题。粘贴使用 `Input.insertText`，**不会隐式写入系统剪贴板**。布局仍通过 Pixel 宿主协议进行。Pi 拥有键盘路由；被缓存的离屏页面保留其内部的浏览器焦点，因此恢复时不会丢失 Shadow DOM 中已聚焦的控件。这是一个适配器，而不是对独立示例的原样拷贝。

Node 的私有 stdio socket 通常是非阻塞的，而且 Pixel 在原生初始化期间会把输出 FD 标记为非阻塞。访客在初始化后把该私有 FD 恢复为阻塞模式，这样终端背压不会以 EAGAIN 终止引擎。这是与版本绑定的互操作细节，由真实 Pi 的 PTY 测试覆盖。

Pixel 的 CSS 缩放取自 Pi 的终端单元格高度（以 18px 为基准），而不是鼠标光标下的桌面显示器。这样可避免逻辑尺寸的终端报告在 Retina 屏上意外把 CSS 视口减半，也避免假设浏览器宿主与终端具有相同的屏幕密度。

Pixel 的帧是事件驱动的，只保留最新的完整帧。**当前的内嵌传输发送的是完整的压缩 RGBA 帧**，而不是端到端的零拷贝表面或完整的增量补丁流。浏览器到 Pixel 的离屏表面受益于上游的原生基础设施，但本适配器仍会拷贝/编码终端图像数据，并在 Pi 重绘时重放。不保证任何特定的帧率或延迟。

## 标准、隔离与限制

Custom Elements、生命周期、observed attributes、Shadow DOM、slot、样式表、布局与 DOM 事件都由真实 Chromium 实现。不需要组件 DSL、React 重写或模拟 DOM。Pixel 运行时自身的实现使用 React；生成的组件则不必。可用的浏览器特性取决于所选用引擎的版本、沙箱与 CSP。我们不声称通过完整的 Web Platform Tests 一致性测试。

组件按约定是**封闭的**：恰好一个自定义元素，渲染进自己的 open shadow root；不得写全局样式（`html`/`body`/`:root`/裸 `*`），不得写 `document`/`window`，不得新建全局变量——唯一允许的全局交互是读取 `window.pi` 与派发 `pi:submit`。这是必须项而非建议，且刻意不做静态检查：正则无法证明作用域。正是它让多个组件组合进一张卡片是安全的。

生成的 JS **不会**运行在 Pi 或 Electron 的特权主进程中。它运行在一个 opaque-origin 的 iframe 里，脚本与表单事件已启用。可信宿主 preload 不向它暴露任何 Node/Pixel 桥接。渲染进程/子框架中禁用了原生 Node 集成，启用了上下文隔离与沙箱，权限全部拒绝，Electron 的 profile/HOME 对本次交互私有。provider 凭据、NODE_OPTIONS 与常规浏览器 profile 不会被访客继承。

CSP 允许自包含的 inline/data/blob 代码与资源，同时阻断远程资源、eval、worker、嵌套 frame、base URL 与表单导航。浏览器上下文/会话级别的请求拦截构成第二层防护。可复用组件还会在启动前额外做静态检查，并带 code、行号与可修复的提示拒绝以下内容：远程 `src`/`href`/`url()`，`fetch`/`XHR`/`WebSocket`/`EventSource`，`eval`/`new Function`/worker/动态 `import()`，`<iframe|object|embed|base>`，`<form action>`。弹窗/下载被拒绝，音频被静音，文件选择对话框被拦截。结果会做发送方/通道校验，并在 Pi 中再次验证。终端文本会被清洗。提交、错误、中断、会话清理与缓存淘汰都会销毁进程组、socket 与私有目录，包括启动阶段的取消。普通的折叠只保留上文描述的有限期短时缓存。

**这不是一个用于运行恶意代码的加固执行服务。** Chromium 漏洞、操作系统资源耗尽、浏览器后台流量以及常规资源拦截之外的联网行为并未被排除。没有 CPU/内存配额，也没有 OS 级网络防火墙。若运行主动对抗性的代码，请额外使用进程/容器隔离。Shadow DOM 是封装，不是安全边界。

组件可以以编程方式提交：它的结果是**不可信的组件数据，而不是「有人授权了某个有后果的操作」的证明**。

当前限制：

- 仅支持 TUI。RPC、print 与 JSON 模式会返回明确的「不支持该模式」错误。
- 同一时刻只渲染一个组件（把多个控件嵌套在一个组件里），每张已关闭卡片最多保留一个短时缓存的浏览器。用户回合结束时卡片会关闭；JS 堆状态不会跨关闭或会话重启保存。
- Pixel 需要 Kitty Unicode 占位符；「支持通用 Kitty 上传」并不代表支持占位符。
- 鼠标精度为终端单元格级别；不支持精确的 IME 候选窗口定位。
- 按键逐个转发，而不是忠实的物理按键按下/松开流。
- 没有终端无障碍树/文本投影，也不保证游戏级帧率。
- 原生 Pixel 后端在此处固定版本，并仅在 macOS x64 上测试。上游支持的其他平台需要各自做集成验证。

## 开发与验证

```sh
pnpm fmt              # oxfmt：写入格式修复
pnpm fmt:check        # oxfmt：只检查格式
pnpm lint             # oxlint，通过 oxlint-tsgolint 做类型感知检查
pnpm lint:fix         # oxlint 自动修复
pnpm typecheck
pnpm test             # 全部单元测试与真实 Pixel 测试
pnpm test:unit        # 不需要浏览器（含组件注册表/契约测试）
pnpm test:pixel       # Pixel 帧/占位符单元 + 真实定制 Electron 测试
pnpm test:pixel-tui   # 真实 Pi CLI 中的 Pixel，包括 counter/缩放/重开
```

CI 在每次推送和拉取请求时运行 `pnpm fmt:check`、`pnpm lint`、`pnpm typecheck` 与无需浏览器的单元测试。

如果未安装 Pixel 运行时，真实的 Pixel 测试会被明确跳过。运行 `pnpm setup:pixel` 以启用它们。PTY 测试需要 Python 3 与 POSIX PTY，且不产生任何 LLM/API 调用。

Pixel 的 PTY 测试会在合成的回复/思考文本下方打开一个 counter，增加它的计数，缩放 Pi，折叠它，**按终端中的真实坐标点击重新打开**，并验证计数被保留。一次无头 xterm 回放会断言图像位于文本下方、永不超过 22 行，并在折叠后不在文本上留下任何图像单元格。随后测试 selection 与 2048，并检查访客从未切换 Pi 的备用屏幕。另一个集成测试使用 Pi 真实的 `ToolExecutionComponent` 验证工具行内位置与点击转发。这些是终端布局/协议/状态测试，不是对物理终端截图的声明。

另见：[counter](examples/counter.html)、[selection](examples/selection.html)、[2048](examples/2048.html) 这些独立的临时组件；[.pi/web-components](.pi/web-components) 中三个符合契约的可复用组件（`rating-form`、`bar-chart`、组合二者的 `review-panel`）；规范性的契约 [docs/COMPONENT-CONTRACT.md](docs/COMPONENT-CONTRACT.md)；编写技能 [skills/web-components](skills/web-components)；以及上游署名 [NOTICE](NOTICE)。
