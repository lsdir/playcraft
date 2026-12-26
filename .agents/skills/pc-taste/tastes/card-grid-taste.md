---
name: card-grid-taste
title: 卡片管理布局品位
scope: ui
appliesTo: 以卡片网格承载实体管理的控制台页面（如剧本管理、连接器管理等）
summary: 使用一体化主容器包住单行工具栏（搜索 + 筛选 Popover + 已选条件 Tag + 图形化列数切换器，默认 3 列）、卡片网格及底部分页；首位为按写权限显隐的虚线新建卡，内容卡采用统一浮层底色与克制反馈。
---

# 卡片管理布局品位

## 适用范围

覆盖前端控制台中以**卡片网格**形式展示与管理业务实体的一级入口页面（如剧本管理、连接器管理等）。标准表格列表页仍遵循 `list-taste`。

## 品位准则

### 1. 一体化主容器骨架（Unified Container Skeleton）

- **不留重复大标题**：入口卡片页在 `PageContainer` 上设置 `title={false}`，由顶栏面包屑与侧边栏高亮承担位置指示，正文画布直接进入内容容器。
- **三段式统一包裹**：使用单个主 `<Card>` 容器（`colorBgContainer`）完整包裹页面的三段区域，禁止筛选栏、卡片或分页组件脱离主容器散落在页面底色上：
  1. **顶部单行工具栏**：左侧为「统一搜索框（同时匹配名称与编码）+ 筛选 `<Popover>` 按钮（承载状态、类型等多维筛选）」，右侧为图形化布局列数切换按钮；激活的筛选条件以可关闭 `<Tag>` 就近展示在工具栏中并支持一键清除，避免用下划线 `<Tabs>` 强行承载多维筛选，也避免厚重的灰底胶囊块、纯数字下拉框与多余分割线。
  2. **中部卡片网格**：按用户选定列数通过 `repeat(N, minmax(0, 1fr))` 与 `16px` 间距排布（默认 3 列），在主容器内留出清晰呼吸间距。
  3. **底部分页栏**：标准 `<Pagination>` 右对齐锚定在主容器底部（默认每页 12 条），以 `1px solid colorBorderSecondary` 顶边线与网格区隔，分页与筛选状态保持服务端处理并与 URL 查询参数同步（遵循 `url-taste`）。

### 2. 图形化列数调节（Visual Column Switcher）

- 卡片管理页必须允许用户自行调节每行卡片数量，提供 **2 / 3 / 4 列**选项，**默认 3 列**，偏好持久化至 `localStorage`。
- **交互与视觉规范**：
  - 入口采用直观的网格布局图标按钮（如 `<AppstoreOutlined />`），点击弹出紧凑选项面板。
  - 面板内各选项以对应的 2/3/4 分栏图形图标直接表达，**见图生义，不挂多余 `Tooltip` 或纯文字数字**（仅保留无障碍 `aria-label`）。
  - 悬停未选中项时提供平滑微动效反馈（柔和浅底 `colorFillSecondary`、图标提亮至 `colorText`、轻微放大 `scale(1.06)`），当前选中项保持主题色高亮（`colorPrimaryBg` + `colorPrimary`）。

### 3. 首位虚线新建卡片（First-Slot Create Card）

- 有写权限时，在卡片网格的**第一个位置**预留一张「新建」虚线卡片，不再在页面右上角重复放置新建按钮。
- **视觉规范**：
  - 使用与业务卡片同款的 Ant Design `<Card hoverable>`，透明底色 + `1px dashed colorBorder` 边框，高度与同行卡片严格对齐（`height: 100%`）。
  - 内容采用克制的上下居中排版：纯线性 `<PlusOutlined />`（不套彩色底框）+ 次级文字标题（如「新建函数」），不抢占业务卡片的视觉重心。

### 4. 业务卡片结构与层次（Entity Card Anatomy & Elevation）

- **表面与悬停反馈**：
  - 统一使用 `token.colorBgElevated` 作为卡片底色（亮色下纯白、暗色下微亮浮层色），配合 `token.colorBorderSecondary` 细边与默认轻阴影 `token.boxShadowTertiary`。
  - 悬停时禁止花哨的彩色描边变色，统一采用克制反馈：阴影平滑加深至 `token.boxShadowSecondary`、边框中性提亮至 `token.colorBorder`，并叠加 `1px` 轻微上浮（`translateY(-1px)`），确保明暗双主题均有清晰手感。
- **卡片内部三段信息层级**：
  1. **头部**：左侧为 `38×38` 圆角主题色线性图标块 + 单行省略标题（`Title level={5}`）+ 下方**无边框纯等宽浅灰编码**（禁止套 `<Text code>` 灰框，避免单卡小方框过多）；右侧为唯一状态 `Tag` + `MoreOutlined` 更多操作下拉（需阻止事件冒泡，编辑/启用在前、分割线后为 `danger` 停用/删除并配 `Modal.confirm` 二次确认）。
  2. **中部**：2 行省略的次级描述文本（`colorTextSecondary`），保留固定最小高度使同行卡片视觉对齐；点击卡片主体直接进入独立详情/工作台子页。
  3. **底部**：以 `1px solid colorBorderSecondary` 顶边线分隔，左侧放置版本/变更等核心元信息标签，右侧放置次级更新时间。
