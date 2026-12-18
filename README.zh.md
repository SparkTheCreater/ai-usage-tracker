# AI 用量追踪

[English](README.md) | 中文

同时查看 DeepSeek、Kimi、Cursor 订阅、Grok Bot、Antigravity、Gemini Web、NotebookLM 与 Muse 的用量，并把同一份结果放到本机桌面小组件上。

浏览器插件负责采集，桌面小组件负责常驻展示，并协助通过本机 `agy` CLI 读取 Antigravity 用量。两端只通过本机回环地址交换已经脱敏的用量快照，不会传输 API Key、Cookie 或登录凭证。八家服务使用各自独立的计费或额度周期，界面上不会把它们混成同一个「本月」。

浏览器插件弹窗：

<p align="center">
  <img src="docs/extension-popup.png" alt="Chrome / Edge 插件弹窗，展示 DeepSeek、Kimi、Cursor、Grok Bot、Antigravity、Gemini Web、NotebookLM 与 Muse 用量">
</p>

桌面小组件：

<p align="center">
  <img src="docs/desktop-widget.png" alt="Electron 桌面小组件，展示同一份脱敏用量快照">
</p>

## 功能

- Chrome / Edge Manifest V3 浏览器插件，以及轻量无边框的 Electron 桌面小组件。
- 同时追踪 DeepSeek、Kimi / Moonshot 开放平台、Cursor 订阅、Grok Bot、Antigravity、Gemini Web、NotebookLM 与 Muse，各家周期互不混用。
- 支持在插件设置中自定义选择要展示的 AI 工具类型（默认展示全部八家，自动同步到桌面小组件，也可在托盘菜单中按需筛选）。
- DeepSeek 和 Kimi 可通过已登录的控制台会话读取；API Key 可选，用于更稳定地显示余额。
- Cursor 和 Grok Bot 复用同一浏览器里的 `cursor.com` 登录 Cookie。
- Antigravity 通过运行中的本机桌面小组件调用官方 `agy usage --json` 读取各模型池额度，无需填写额外密钥。
- Gemini Web 复用同一浏览器里的 `gemini.google.com` 登录 Cookie，展示 5 小时滚动额度与本周额度。
- NotebookLM 复用同一浏览器里的 `notebooklm.google.com`（或 `notebook.google.com`）Google 登录态。
- Muse 复用同一浏览器里的 `muse.ai` 登录态。
- 小组件监听 `127.0.0.1:47891`。同一台电脑上的插件会自动配对，同步 Token 只作为手动备选。
- 打开演示模式即可生成贴近真实数据的模拟快照，并同步到桌面小组件。

## 重置提醒

当某个额度周期快结束、但当前用量还剩不少时，插件会在刷新时主动提醒你，避免额度白白浪费。可在设置页调整提前量（默认提前 24 小时）、剩余阈值（默认剩余达到 50% 才提醒）以及两个通道的开关；短周期会按周期时长的四分之一缩放提前量。

- 弹窗提醒通过浏览器通知发送，只在安装并启用了 notifications 权限的浏览器中可用。
- 邮件提醒不会直连 SMTP：插件只会把提醒以 JSON 形式 POST 到你在设置中填写的邮件中转 Webhook（请求体为 `{subject, text, reminders}`），由你自己的中转服务发送邮件（中转服务需允许插件的跨域 POST 并回应预检请求）；Webhook URL 留空即关闭，请不要在 URL 中携带账号密码。
- 只有带百分比进度的指标能判断「剩余多少」；仅有余额/花费的卡片（如 DeepSeek、Kimi）在 v1 不触发重置提醒，插件不会编造百分比。
- 同一周期、同一通道只提醒一次：去重记录过期后自动清理；某个通道发送失败时不会记账，下一次刷新会重试，单个提醒失败也不会影响其他提醒。

## 快速开始

需要 Node.js 20 或更高版本，用 Chrome 或 Edge 加载插件，并在 Windows、macOS 或 Linux 上运行桌面小组件。

```bash
npm install
npm run build
npm test
```

如果安装 Electron 时提示需要批准 `install scripts`，在项目目录执行一次 `npm install-scripts approve electron`（以及必要时的 `esbuild`），否则桌面小组件能构建，但可能无法启动。

### 1. 启动桌面小组件

```bash
npm start -w @ai-usage-tracker/desktop-widget
```

小组件启动后会监听 `127.0.0.1:47891`，并在系统托盘显示图标。关闭窗口只会隐藏到托盘，不会退出。需要退出时请用托盘菜单里的「退出」。

### 2. 加载浏览器插件

1. 打开 Chrome / Edge 的扩展程序页面，开启「开发者模式」。
2. 选择「加载已解压的扩展程序」，目录选 `extension/dist`。
3. 点击工具栏图标进入「设置」。只要本机小组件已在运行，同步 Token 会自动获取并填入；通常不必手动粘贴。若自动配对失败，仍可从托盘菜单复制后粘贴到该字段。
4. DeepSeek 和 Kimi 开放平台不必先填 API Key：在本浏览器登录 platform.deepseek.com，或 platform.kimi.com / platform.moonshot.cn 即可读取。也可按需填写对应 API Key 以更稳定地显示余额。
5. 若只想先看效果，打开「演示模式」即可生成贴近真实数据的模拟快照，并同步到桌面小组件。

插件会按设定的间隔自动刷新，也可以在弹窗里点「刷新」。

## 仓库结构

```
ai-usage-tracker/
  shared/            共用类型、上海时区周期、余额快照估算、各家响应解析
  extension/         Chrome / Edge Manifest V3 浏览器插件
  desktop-widget/    Electron 轻量无边框桌面小组件
```

## 各家数据怎么算

| 服务 | 周期 | 如何取值 | 降级策略 |
| --- | --- | --- | --- |
| DeepSeek | 北京时间自然月 | 已登录 `platform.deepseek.com` 即可通过控制台会话读取余额（`/api/v0/users/get_user_summary`）和本月花费（`/api/v0/usage/by_api_key/cost`，Asia/Shanghai 自然月）。API Key 可选，用于走官方余额接口 | 既没有 Key 也未登录控制台时，提示「填写 API Key，或在浏览器登录 platform.deepseek.com」。登录态失效时提示刷新控制台或先打开用量页。未登录控制台且已有官方余额时，用每日余额快照估算花费 |
| Kimi / Moonshot 开放平台 | 北京时间自然月 | 已登录 `platform.kimi.com` 或 `platform.moonshot.cn`（国际站为 `platform.kimi.ai`）即可读取余额和本月花费。API Key 可选，用于更稳定地显示余额。以 `sk-admin-` 开头的企业认证 Admin Key 还可拉取官方日账单（1 元 = 100,000 单位） | 既没有 Key 也未登录控制台时，提示先打开并登录开放平台控制台。个人普通 Key 没有官方月消费接口，本月花费仍优先走控制台会话。未登录且只有官方余额时，用每日余额快照估算花费 |
| Cursor 订阅 | 你的订阅周期（不是自然月） | 复用 `cursor.com` 登录 Cookie，展示周期起止、Included（Cursor）与 Others（第三方）两条进度条，以及 On-Demand 按需计费。卡片底部可展开脱敏诊断信息 | 未登录或字段缺失时显示说明，不把 Cursor 的月度双池和 Grok Bot 混在一起。0% 也会正常渲染 |
| Grok Bot | 独立的周额度周期 | 复用同一套 `cursor.com` 登录态，读取本周已用比例和下次重置时间（按北京时间显示） | 非官方接口。失败或字段为空时，提示到「Grok Bot 设置 → Usage & billing」（或 [cursor.com/dashboard](https://cursor.com/dashboard)）查看，绝不编造数字 |
| Antigravity | 独立的 5 小时与周额度窗口 | 本机桌面小组件调用 `agy usage --json`，通过受 `X-Sync-Token` 保护的 `127.0.0.1:47891/api/antigravity` 返回归一化卡片，展示 Gemini 与 Claude / GPT 的周额度、5 小时已用进度及下次重置时间（北京时间） | 未启动桌面小组件、未安装 `agy` 或尚未登录时给出明确提示，绝不编造数字 |
| Gemini Web | 5 小时滚动窗口 + 每周额度周期 | 复用同一浏览器里的 `gemini.google.com` 登录态，读取 5 小时额度与本周额度比例及下次重置时间（按北京时间显示）；紧凑列表中两个窗口各自在用量后标注自己的重置时间（如「5小时 0% · 12/18 13:11 重置」「本周 8.2% · 12/23 11:11 重置」），该行行首不再显示单个时间；多 Google 账号时自动探测 `/u/0`–`/u/3`，也可在设置里指定账号序号 `/u/N` | 非官方网页接口。未登录、触发人机验证或接口变更时提示打开 [gemini.google.com/usage](https://gemini.google.com/usage) 查看，绝不编造数字 |
| NotebookLM | 独立的 5 小时滚动窗口与周额度周期 | 复用同一浏览器的 Google 登录态访问 `notebook.google.com` / `notebooklm.google.com`，读取实时算力用量（5 小时与本周已用比例及下次重置时间） | 非官方接口。账号未启用算力计量时，自动回退展示笔记本容量（已建笔记本数 / 账号上限）。未登录或接口异常时显示引导文案，绝不编造数字 |
| Muse | 独立的周额度周期 | 复用同一浏览器的 `muse.ai` 登录态读取周限额已用比例、下次重置时间（北京时间）与额外的使用额度（如有） | 非官方接口（Next.js Server Action，支持从页面 chunk 动态发现最新 action ID）。未登录、地区受限或接口异常时引导打开 [muse.ai](https://muse.ai)（设置 → 通用 → 使用情况），绝不编造数字 |

补充说明：

- 所有时间展示均使用 `Asia/Shanghai`（UTC+8，无夏令时）。
- DeepSeek 不必先填 API Key：至少打开并登录一次 [platform.deepseek.com](https://platform.deepseek.com)，插件会读取控制台会话中的余额和本月花费。
- Kimi 开放平台不必先填 API Key：至少打开并登录一次 [platform.kimi.com](https://platform.kimi.com) 或 [platform.moonshot.cn](https://platform.moonshot.cn)（国际站为 [platform.kimi.ai](https://platform.kimi.ai)）。
- Cursor 和 Grok Bot 需要在**同一个浏览器**里登录 [cursor.com](https://cursor.com)。
- Antigravity 需要本机正在运行桌面小组件，且已安装并登录 `agy` CLI。
- Gemini Web 需要在**同一个浏览器**里登录 [gemini.google.com/usage](https://gemini.google.com/usage)；如果登录了多个 Google 账号，可在设置中指定对应的 `/u/N` 账号序号。
- NotebookLM 需要在**同一个浏览器**里登录 [notebooklm.google.com](https://notebooklm.google.com)（或 [notebook.google.com](https://notebook.google.com)）。
- Muse 需要在**同一个浏览器**里登录 [muse.ai](https://muse.ai)。

## 安全约定

- API Key 和同步 Token 只保存在本机的 `chrome.storage.local`，不会写入 `sync` 存储，也不会保存账号密码。
- 插件推送给小组件的 JSON 只包含归一化后的用量卡片；服务端还会再次剥离疑似密钥字段并校验结构。
- 同步服务只绑定 `127.0.0.1`。读取和推送用量仍须携带 `X-Sync-Token`；同一台电脑上的插件可在小组件运行时自动配对获取该 Token。健康检查接口不会返回 Token。
- 请不要把真实 API Key、Cookie 或 `.env` 提交到 Git 仓库。

## 常用命令

```bash
npm run build        # 构建共享库、插件和桌面小组件
npm test             # 先构建共享库，再跑全部单元测试
npm run typecheck    # TypeScript 类型检查
```

单独开发：

```bash
npm run build -w @ai-usage-tracker/extension
npm start -w @ai-usage-tracker/desktop-widget
```

修改插件源码后需要重新构建，然后在扩展程序页面点击刷新。桌面小组件改完后重新执行 `npm start -w @ai-usage-tracker/desktop-widget`。

## 常见问题

**桌面小组件一直显示「等待插件同步」**  
先确认小组件正在运行。同一台电脑上的插件会自动配对并推送用量；若自动配对失败，再在设置中手动粘贴托盘菜单「复制同步 Token」得到的 Token。

**DeepSeek 已登录但提示未能读取余额或花费**  
先在安装了本插件的浏览器中打开并刷新 [platform.deepseek.com](https://platform.deepseek.com)，必要时再打开一次用量页后刷新插件。可展开卡片底部的诊断信息查看接口状态码（不会包含登录 token）。

**Kimi 开放平台没有余额或本月花费**  
打开并登录 `platform.kimi.com` 或 `platform.moonshot.cn`（国际站为 `platform.kimi.ai`）后再刷新。国内站与国际站的账号和 Key 相互独立，不要混用。

**Cursor 或 Grok Bot 显示暂不可用**  
在安装了本插件的浏览器中登录 `cursor.com` 后重试。Grok Bot 使用非官方接口，若接口变更，请以客户端设置页或 Dashboard 为准。

**Antigravity 显示暂不可用或未登录**
确认本机桌面小组件正在运行，并在终端确认 `agy usage --json` 能正常返回结果。若 `agy` 安装在自定义路径，可通过环境变量 `AI_USAGE_TRACKER_AGY_BIN` 指定。

**Gemini Web 显示暂不可用或未显示额度**
在安装了本插件的浏览器中打开并登录 [gemini.google.com/usage](https://gemini.google.com/usage) 后刷新。如果浏览器登录了多个 Google 账号，可在插件设置中填入 URL 中的 `/u/N` 账号序号（0–9）。Gemini Web 使用非官方网页接口，若触发 Google 验证或接口变更，请先打开用量页确认。

**端口 47891 被占用**  
小组件会提示无法监听该端口。请关闭占用进程后再启动，插件只会向这个固定端口推送。

## 开发说明

`shared` 中的解析器和周期计算是纯函数，全部有单元测试覆盖。桌面端把同步服务和本地持久化抽成了独立模块，可在无图形界面的 Linux 环境下测试。插件适配器会吞掉单家失败，避免一家接口异常导致其余卡片空白。

## 协议

MIT
