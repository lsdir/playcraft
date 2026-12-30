import { defineConfig } from "vitepress";

export default defineConfig({
  title: "Playcraft",
  description: "面向多租户的剧本编排与执行平台用户文档",
  lang: "zh-CN",
  base: "/playcraft/",
  themeConfig: {
    nav: [
      { text: "首页", link: "/" },
      { text: "快速开始", link: "/guide/getting-started" },
      { text: "核心功能", link: "/guide/playbooks" },
    ],
    sidebar: [
      {
        text: "入门",
        items: [{ text: "快速开始", link: "/guide/getting-started" }],
      },
      {
        text: "核心功能",
        items: [
          { text: "多租户与权限", link: "/guide/tenants-and-rbac" },
          { text: "应用凭证", link: "/guide/app-credentials" },
          { text: "模型管理", link: "/guide/models" },
          { text: "连接器管理", link: "/guide/connectors" },
          { text: "剧本管理", link: "/guide/playbooks" },
          { text: "定时任务与操作日志", link: "/guide/jobs-and-logs" },
        ],
      },
    ],
    search: {
      provider: "local",
    },
    socialLinks: [
      { icon: "github", link: "https://github.com/lsdir/playcraft" },
    ],
    outline: {
      label: "页面导航",
      level: [2, 3],
    },
    docFooter: {
      prev: "上一页",
      next: "下一页",
    },
  },
});
