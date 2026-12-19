<!-- Release-notes skeleton. Entries accumulate in ./Changelog.md as PRs land;
     before publishing a release, distill them:
     - user-visible changes only — no dev tooling, CI fixes, or refactors whose
       effect is already covered by another entry
     - describe outcomes, not internals: no internal module names, IPC or
       protocol details, or implementation mechanics — write what the user
       observes, not how the code achieves it
     - one line per theme: merge entries that share a root cause
     - each entry fits a single readable line (about 60 CJK characters); if it
       overflows, it is packing multiple themes or detail that belongs in the
       linked issue/PR — split it or drop the detail
     - line grammar: open with a verb (修复/新增/优化), with the platform
       first (Windows/macOS/Linux) when the change is platform-specific;
       merge sub-symptoms as 主题：症状、症状; full-width punctuation,
       「」 for UI labels, backticks for config keys and commands
     - omit the redundant suffix 「的问题」; end with the concrete symptom
       or outcome instead
     - platform entries sit under their platform heading (bold, emoji
       prefixed, ordered Windows/macOS/Linux, combined for pairs like
       macOS/Linux) at the end of their section;
       scripts-workflow/group_platforms.sh regroups, --check verifies
     HTML comments are stripped by the update dialog's sanitizer and hidden on
     GitHub, so they never reach users. -->
## v1.0.1

- 修复应用分流只显示入口或丢失进程名，支持按出口查看同一应用的多条连接
- 优化专线详情，分别显示内核出站、跳板和住宅代理配置、最近检测的公网 IP
- 修复更换专线账号后仍显示旧 IP，以及切换专线时意外触发检测
- 修复同一进程重复绑定、保存时新输入丢失和出口诊断误判
- 优化服务商推荐，打开目录或配置向导时自动同步后台变更
- 优化 Windows 更新，官方直连下载失败时尝试同版本 GitHub 安装包
- Windows 修复静默启动时出口监控暂停，补充关窗后继续运行和开机自启说明
- Windows 修复内核停止失败时仍然退出，服务重启失败后可单独重试
- Windows 修复卸载后可能遗留当前用户自启项，覆盖升级仍保留自启设置

## v2.6.0

- **Mihomo 内核升级至 v1.19.35**

<details>
<summary><strong> 🐞 修复问题 </strong></summary>

- 修复「外部控制器」复制成功的提示一闪而过
- 修复同步旧目录后服务商推荐和支付标签消失的问题，保留已设置的推广链接
- 优化规则库，默认收起分类并显示已选数量，搜索自动展开匹配项
- 优化节点选择，支持跨策略组搜索、只看当前节点和按地区筛选，专线入口显示最近延迟
- 新增网站与进程分流预设，支持分类搜索、IPv4 和 IPv6 网段及后台热更新
- Windows 优化升级流程，自动备份并保留配置，备份校验失败时停止升级
- 优化应用内更新，拒绝签名无效或签名版本与更新清单不符的安装包
- Windows 修复普通模式可用时开机反复提示安装或修复服务的问题
- 修复应用链路只显示部分节点的问题，可查看专线中转、住宅代理和公网出口检测结果
- 修复迁移订阅时单一路径下载失败无法重试的问题，逐条显示失败原因并保留已成功导入的订阅
- 修复订阅的规则、代理组、节点编辑器快速连续操作时条目可能重复或错位
- 修复订阅切换期间离开页面后，最后选择的订阅可能未生效
- 修复检测更新后又发布新版时，应用内更新失败
- 修复关闭「自动检查更新」后，手动检查更新时弹窗空白
- 修复订阅响应过大导致内存占用过高，限制单次下载为 4 MiB
- 修复服务端文件名无效时导入的订阅名称为空
- 修复全局模式默认停在 `DIRECT` 或 `REJECT` 导致流量未经代理，现自动切换到第一个策略组
- 修复订阅中未加引号的 REALITY `short-id`（如 `1234e123`）被误读为数字，导致订阅无法启用
- 修复订阅中唯一的代理组名为 `GLOBAL` 或没有代理组时，规则模式下代理页面显示「未获取到代理信息」
- 修复窗口较窄时，首页「当前节点」卡片中过长的节点名把延迟标签挤出卡片
- 修复断开链式代理时清空已选节点，导致再次连接需要重新选择
- 修复「连接」页表格排序时表头换行、标题位置跳动
- 修复「TUN 设置」未手动保存时，界面显示的默认 MTU 1500 未生效
- 修复连接详情较窄时操作按钮偏离右侧
- 修复「链式代理」节点列表按名称排序，未保持订阅中的节点顺序
- 修复规则模式下 Muse AI 解锁检测显示错误的出口地区
- 修复使用系统代理或本地代理认证时首页 IP 信息显示直连地址或报错
- 修复打开「链式代理」时自动对全部节点发起延迟测试
- 修复启动后「代理」页偶尔未选中任何代理模式
- 修复侧边栏彩色图标遮挡较长的导航文字

**🖥️ Windows**

- 修复 Windows 同时运行 Clash Verge 时，未开启虚拟网卡仍无法启动独立内核
- 修复 Windows 普通用户因权限不足无法开启「开机自启」

**🍎 macOS**

- 修复 macOS TUN 模式下原有 DNS 被清除、关闭后 DNS 未恢复及联网后设置未生效
- 修复 macOS 断网时误报代理已回退直连，恢复联网后自动重试系统代理
- 修复 macOS 切换主题后标题栏保留原有深浅色
- 修复 macOS 开启「系统代理守卫」后，代理配置未变化时仍频繁写入磁盘

**🐧 Linux**

- 修复 Linux OpenRC 环境下服务安装失败
- 修复 Linux 左键点击托盘图标时无法唤回主窗口

</details>

<details>
<summary><strong> ✨ 新增功能 </strong></summary>

- 新增「航线概览」，可查看不同地区的专线、标注起点和出口，按 Ctrl+K 搜索功能
- 新增「应用调度」，可按进程查看实时路径、命中规则和流量，选择要绑定的专线
- 新增「多 IP 演示」，可试用四条专线的航线切换、节点选择与应用分流
- 新增按国家或地区筛选策略组和节点，支持用中文搜索常见城市和地区缩写
- 扩充住宅 IP 和 VPS 推荐，支持按稳定、便宜、国内友好筛选及查看支付方式
- 优化服务商推荐列表，各行等宽对齐，边框和浅阴影分隔不同服务商
- 新增专线入口按地区自动优选，同地区故障切换，订阅更新后自动匹配新节点
- 优化固定 IP 引导，可逐步配置订阅、跳板 VPS 与住宅出口，并为多条专线分别部署
- 新增「分流规则」，可按后台发布的分类选择应用与域名，并查看内核规则
- 新增「服务商推荐」分步引导，选购后可返回专线设置继续填写

- 新增从本机 Clash Verge 只读迁移远程订阅，自动跳过重复地址
- 新增机场总览，可查看流量、到期提醒、切换订阅和重试失败项
- 新增订阅更新预检，空订阅或配置验证失败时保留原配置
- 新增主专线与地区专线的独立本机代理端口，支持出口检测和变化提醒
- 新增第一跳节点质量评估，可按多次测速结果选择节点
- 新增按联网应用分配专线，支持保存、推荐和切换分流场景
- 新增专线故障修复后复检，本地代理异常时可重启内核
- 新增可关闭的全局公告与版本提醒
- 新增通过镜像下载签名更新包的支持
- 新增连接页面按网络协议（TCP/UDP）筛选连接
- 新增从连接详情设置域名、进程或源／目标 IP 规则，支持识别主域、匹配子域、自定义 IP 网段及修改已有规则
- 新增规则模式下在规则流量未经过的代理组选节点时，自动将首个包含该组的 `select` 代理组切换到该组，可在「杂项设置」关闭

**🖥️ Windows**

- 新增开启系统代理时的常用端口占用提醒，帮助避免多个代理客户端互相覆盖设置

</details>

<details>
<summary><strong> 🚀 优化改进 </strong></summary>

- 优化导航，将节点与专线合并到「代理与专线」，连接、流量和日志合并到「网络活动」
- 优化网络测试，按服务分类查看结果，并提供节点评估与专线诊断入口
- 优化流量显示，可在各页查看实时速率和端口，进入账本对比不同出口用量

- 优化设置页打开时的开销：布局设置弹窗首次打开时才加载图标
- 优化连接、规则和日志筛选：切换页面后保留过滤条件
- 优化全局模式代理列表：仅显示 `GLOBAL` 节点，选中其中的策略组时才显示该组
- 优化设置页开关和选项所在行的鼠标悬停高亮，便于对应说明与控件
- 优化首页「当前节点」卡片：按规则指向的代理组逐级显示和切换实际生效的节点，选中后下拉菜单自动收起
- 优化延迟测试：节点超时后自动重测一次再显示结果，减少网络波动造成的误报

**🖥️ Windows**

- 优化 Windows 升级安装时自动重装已安装的服务并保留启停设置，重装失败时提示

**🍎 macOS**

- 优化 macOS TUN 模式的系统 DNS，增加阿里和 Cloudflare 地址

</details>
