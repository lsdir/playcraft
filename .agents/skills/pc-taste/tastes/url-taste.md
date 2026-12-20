---
name: url-taste
title: URL 与路由品位
scope: ui
appliesTo: 所有前端路由、菜单导航、列表筛选分页及独立子页面跳转
summary: URL 路径与菜单层级一一对应，查询筛选与分页状态完整同步到 URL 以支持分享还原，子页面采用统一语义化后缀。
---

# URL 与路由品位

## 适用范围

覆盖前端控制台的所有页面路由、URL Query 参数管理及浏览器导航行为。

## 品位准则

### 1. 路径与菜单层级对齐（Hierarchy Alignment）

- URL 路径与侧边栏菜单层级、面包屑保持一致（如 `/<模块>/<资源>`：`/admin/users`、`/admin/roles`）。
- 路径段统一使用小写连字符（`kebab-case`），资源列表使用复数名词。
- 中间分组路径（如 `/admin`）必须配置有效落地页或重定向到该分组下首个有权限的子页，确保面包屑每一级点击都可正常跳转。

### 2. URL 即视图状态（Deep-Linkable State）

- 列表页的所有查询条件、筛选条件、排序及分页状态（如 `page`、`pageSize`、`username`、`status`）均同步至 URL Query String。
- **可分享与刷新一致**：将当前 URL 复制到新标签页打开或刷新浏览器，必须还原完全相同的筛选表单值与数据结果。
- **保持 URL 简洁与安全**：空值、重置项与默认首页参数（如 `page=1`）从 Query String 中移除；严禁将密码、Token 等敏感数据写入 URL。

### 3. 子页面语义化路径（Resource Subpage Conventions）

当菜单下的功能拆分为独立子页面时，路径挂在对应资源之下并统一动作后缀：

- 列表页：`/<模块>/<资源>`（如 `/ai/playbooks`、`/admin/users`）
- 新增页：`/<模块>/<资源>/create`
- 详情页：`/<模块>/<资源>/detail?id=<id>`（使用不可变主键 `id`，不用可复用编码）
- 编辑页：`/<模块>/<资源>/edit?id=<id>`（多步骤编辑态同步 `step` 参数，如 `?id=<id>&step=sop`）

### 4. 导航历史与异常参数容错（History & Resilience）

- 鉴权跳转与默认路径重定向使用 `replace`（不污染回退栈），登录成功后优先跳回拦截前的原始目标 URL。
- 对 URL 中非法或过期的 Query 参数（如非正整数 `page`、未知状态枚举）做安全校验并回退到默认值，不得导致页面报错或白屏。
