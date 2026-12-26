import {
  CloudUploadOutlined,
  FunctionOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import {
  App as AntdApp,
  Button,
  Input,
  Popover,
  Segmented,
  Typography,
  theme,
} from "antd";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";

const { Text } = Typography;

const MAX_ICON_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
]);

interface EmojiItem {
  emoji: string;
  keywords: string;
}

interface EmojiCategory {
  id: string;
  labelZh: string;
  labelEn: string;
  icon: string;
  items: readonly EmojiItem[];
}

const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
  {
    id: "work",
    labelZh: "效率与办公",
    labelEn: "Productivity",
    icon: "📊",
    items: [
      { emoji: "📊", keywords: "chart 数据 报表 统计 bar" },
      { emoji: "📈", keywords: "trend 增长 趋势 曲线 up" },
      { emoji: "📉", keywords: "trend 下降 曲线 down" },
      { emoji: "📋", keywords: "clipboard 清单 任务 表单" },
      { emoji: "📑", keywords: "tabs 文档 书签 目录" },
      { emoji: "🧾", keywords: "receipt 订单 账单 发票" },
      { emoji: "🗂️", keywords: "folder 分类 归档 索引" },
      { emoji: "📁", keywords: "folder 文件夹 目录" },
      { emoji: "💼", keywords: "briefcase 商务 工作 办公" },
      { emoji: "📌", keywords: "pin 固定 置顶 标记" },
      { emoji: "✅", keywords: "check 通过 完成 校验" },
      { emoji: "⚡", keywords: "zap 闪电 快速 自动 触发" },
      { emoji: "🚀", keywords: "rocket 发布 部署 上线 启动" },
      { emoji: "🔥", keywords: "fire 热门 核心 性能" },
      { emoji: "💡", keywords: "bulb 灵感 建议 提示 idea" },
      { emoji: "🎯", keywords: "target 目标 精准 命中" },
      { emoji: "🏆", keywords: "trophy 奖杯 最佳 排名" },
      { emoji: "🧭", keywords: "compass 导航 路由 方向" },
      { emoji: "⏱️", keywords: "timer 计时 耗时 定时" },
      { emoji: "⏰", keywords: "alarm 闹钟 调度 定时任务" },
      { emoji: "🔔", keywords: "bell 通知 告警 提醒" },
      { emoji: "📣", keywords: "megaphone 广播 公告 推送" },
      { emoji: "📅", keywords: "calendar 日历 排期 日程" },
      { emoji: "📝", keywords: "memo 编辑 记录 笔记 sop" },
    ],
  },
  {
    id: "tech",
    labelZh: "技术与工具",
    labelEn: "Tech & Tools",
    icon: "🤖",
    items: [
      { emoji: "🤖", keywords: "robot ai 智能体 机器人 agent" },
      { emoji: "💻", keywords: "laptop 电脑 开发 代码 code" },
      { emoji: "🖥️", keywords: "desktop 服务器 终端 监控" },
      { emoji: "⌨️", keywords: "keyboard 键盘 输入 命令" },
      { emoji: "🔌", keywords: "plug 插件 接口 连接 api" },
      { emoji: "⚙️", keywords: "gear 配置 设置 引擎 config" },
      { emoji: "🛠️", keywords: "tools 工具 构建 维护" },
      { emoji: "🔧", keywords: "wrench 修复 调试 扳手 fix" },
      { emoji: "🧰", keywords: "toolbox 工具箱 套件" },
      { emoji: "🧪", keywords: "test 测试 实验 验证 lab" },
      { emoji: "🧬", keywords: "dna 结构 基因 模型 schema" },
      { emoji: "🔬", keywords: "microscope 分析 检查 审查" },
      { emoji: "📡", keywords: "satellite 信号 采集 webhook" },
      { emoji: "🌐", keywords: "globe 网络 全球 http web" },
      { emoji: "🔗", keywords: "link 链接 关联 引用" },
      { emoji: "🔐", keywords: "lock 加密 验签 密钥 sign" },
      { emoji: "🔒", keywords: "lock 安全 权限 锁定 auth" },
      { emoji: "🛡️", keywords: "shield 防护 门禁 安全 guard" },
      { emoji: "🔑", keywords: "key 密钥 凭证 token" },
      { emoji: "🧩", keywords: "puzzle 模块 组件 拼图 plugin" },
      { emoji: "🧱", keywords: "brick 基础 架构 积木" },
      { emoji: "🗄️", keywords: "database 数据库 存储 仓库" },
      { emoji: "💾", keywords: "disk 保存 缓存 持久化" },
      { emoji: "🧲", keywords: "magnet 抓取 吸引 采集" },
    ],
  },
  {
    id: "data",
    labelZh: "通信与流转",
    labelEn: "Data & Flow",
    icon: "🔄",
    items: [
      { emoji: "📬", keywords: "mail 邮件 邮箱 收件" },
      { emoji: "✉️", keywords: "envelope 邮件 消息 发送" },
      { emoji: "💬", keywords: "chat 对话 聊天 客服" },
      { emoji: "💭", keywords: "thought 思考 推理 提示" },
      { emoji: "📞", keywords: "phone 电话 呼叫 联系" },
      { emoji: "📱", keywords: "mobile 手机 移动端 短信" },
      { emoji: "📤", keywords: "outbox 导出 上传 输出" },
      { emoji: "📥", keywords: "inbox 导入 下载 输入" },
      { emoji: "🔄", keywords: "sync 同步 循环 转换 flow" },
      { emoji: "🔁", keywords: "repeat 重试 轮询 批量" },
      { emoji: "🔀", keywords: "shuffle 分流 路由 规则" },
      { emoji: "📦", keywords: "package 打包 快递 订单 产物" },
      { emoji: "🚚", keywords: "truck 物流 配送 传输" },
      { emoji: "🏷️", keywords: "tag 标签 分类 价格" },
      { emoji: "🔖", keywords: "bookmark 书签 标记 收藏" },
      { emoji: "🔍", keywords: "search 搜索 查询 检索" },
      { emoji: "🧮", keywords: "abacus 计算 汇总 核算" },
      { emoji: "📐", keywords: "ruler 规范 校准 度量" },
      { emoji: "🧹", keywords: "broom 清洗 清理 格式化 clean" },
      { emoji: "🧺", keywords: "basket 收集 汇总 篮子" },
      { emoji: "🗑️", keywords: "trash 过滤 删除 清理" },
      { emoji: "📎", keywords: "paperclip 附件 文件" },
      { emoji: "✂️", keywords: "scissors 裁剪 拆分 分割" },
      { emoji: "📜", keywords: "scroll 剧本 脚本 规则 playbook" },
    ],
  },
  {
    id: "business",
    labelZh: "金融与业务",
    labelEn: "Business",
    icon: "💰",
    items: [
      { emoji: "💰", keywords: "money 金额 财务 资金 结算" },
      { emoji: "💵", keywords: "dollar 美元 现金 币种" },
      { emoji: "💳", keywords: "card 支付 银行卡 账单" },
      { emoji: "💎", keywords: "gem 会员 精选 价值 vip" },
      { emoji: "🏦", keywords: "bank 银行 金融 机构" },
      { emoji: "🛒", keywords: "cart 购物车 电商 订单" },
      { emoji: "🛍️", keywords: "shopping 商品 零售 消费" },
      { emoji: "🎁", keywords: "gift 优惠 权益 活动 营销" },
      { emoji: "🏪", keywords: "store 门店 商户 店铺" },
      { emoji: "🏢", keywords: "office 企业 租户 公司" },
      { emoji: "🏭", keywords: "factory 工厂 生产 流水线" },
      { emoji: "⚖️", keywords: "scale 审核 合规 规则 风控" },
      { emoji: "📄", keywords: "page 文档 合同 报告" },
      { emoji: "✍️", keywords: "write 审批 签字 撰写" },
      { emoji: "🤝", keywords: "handshake 合作 客户 签约" },
      { emoji: "📊", keywords: "analytics 经营 指标 kpi" },
    ],
  },
  {
    id: "symbols",
    labelZh: "自然与符号",
    labelEn: "Nature & Symbols",
    icon: "✨",
    items: [
      { emoji: "✨", keywords: "sparkle ai 智能 魔法 亮点" },
      { emoji: "🌟", keywords: "star 星星 推荐 精选" },
      { emoji: "⭐", keywords: "star 评分 收藏 星级" },
      { emoji: "☀️", keywords: "sun 太阳 日间 晴朗" },
      { emoji: "🌙", keywords: "moon 月亮 夜间 定时" },
      { emoji: "🌈", keywords: "rainbow 彩虹 多彩" },
      { emoji: "☁️", keywords: "cloud 云端 服务 云函数" },
      { emoji: "🌊", keywords: "wave 流式 数据流 浪潮" },
      { emoji: "🌿", keywords: "herb 自然 绿色 健康" },
      { emoji: "🍀", keywords: "clover 幸运 四叶草" },
      { emoji: "🌱", keywords: "seedling 成长 孵化 新建" },
      { emoji: "🌸", keywords: "blossom 樱花 美观" },
      { emoji: "☕", keywords: "coffee 咖啡 日常 轻松" },
      { emoji: "🎨", keywords: "palette 设计 样式 创意" },
      { emoji: "🎬", keywords: "clapper 剧本 编排 动作" },
      { emoji: "🎵", keywords: "music 音频 声音 媒体" },
      { emoji: "🎮", keywords: "game 游戏 互动 控制" },
      { emoji: "🎲", keywords: "dice 随机 抽样 概率" },
      { emoji: "♟️", keywords: "chess 策略 决策 博弈" },
      { emoji: "🚩", keywords: "flag 标记 里程碑 告警" },
      { emoji: "❤️", keywords: "heart 喜欢 关注 健康" },
      { emoji: "🧡", keywords: "heart 橙色 温暖" },
      { emoji: "💙", keywords: "heart 蓝色 信任" },
      { emoji: "💜", keywords: "heart 紫色 ai" },
    ],
  },
  {
    id: "people",
    labelZh: "表情与角色",
    labelEn: "Faces & Roles",
    icon: "😎",
    items: [
      { emoji: "😀", keywords: "smile 微笑 开心" },
      { emoji: "😊", keywords: "blush 友好 客服 助手" },
      { emoji: "😎", keywords: "cool 酷 专业 专家" },
      { emoji: "🤔", keywords: "thinking 思考 分析 推理" },
      { emoji: "🤩", keywords: "star-struck 惊喜 亮点" },
      { emoji: "🥳", keywords: "party 庆祝 成功" },
      { emoji: "🤓", keywords: "nerd 极客 研发 学者" },
      { emoji: "🧐", keywords: "monocle 审查 稽核 质检" },
      { emoji: "🧑‍💻", keywords: "developer 程序员 工程师 代码" },
      { emoji: "👩‍🔬", keywords: "scientist 科学家 数据 实验" },
      { emoji: "🧑‍🔧", keywords: "mechanic 运维 维修 工程" },
      { emoji: "🧑‍🎨", keywords: "artist 设计师 创意" },
      { emoji: "👩‍🚀", keywords: "astronaut 探索 太空 先锋" },
      { emoji: "🦸", keywords: "hero 超级 助手 守护" },
      { emoji: "🦉", keywords: "owl 猫头鹰 智慧 洞察" },
      { emoji: "🦊", keywords: "fox 狐狸 敏捷 聪明" },
      { emoji: "🐙", keywords: "octopus 章鱼 多任务 编排" },
      { emoji: "🐝", keywords: "bee 蜜蜂 勤劳 自动化" },
      { emoji: "🦋", keywords: "butterfly 蝴蝶 转换 蜕变" },
      { emoji: "🐬", keywords: "dolphin 海豚 智能 流畅" },
      { emoji: "🐱", keywords: "cat 猫 萌 宠物" },
      { emoji: "🐶", keywords: "dog 狗 忠诚 伙伴" },
      { emoji: "🐼", keywords: "panda 熊猫 可爱" },
      { emoji: "🦄", keywords: "unicorn 独角兽 创新" },
    ],
  },
];

const BG_PRESETS = [
  "#E6F4FF",
  "#F3E8FF",
  "#E6FFFB",
  "#F6FFED",
  "#FFF7E6",
  "#FFF0F6",
  "#FEF2F2",
  "#EEF2FF",
  "#FEFCE8",
  "#F1F5F9",
] as const;

export function parseEmojiIcon(
  iconUrl?: string | null,
): { emoji: string; bg: string } | null {
  if (!iconUrl || !iconUrl.startsWith("emoji:")) return null;
  const body = iconUrl.slice("emoji:".length);
  const sepIdx = body.lastIndexOf("|");
  if (sepIdx < 0) {
    return { emoji: body, bg: BG_PRESETS[0] };
  }
  return {
    emoji: body.slice(0, sepIdx),
    bg: body.slice(sepIdx + 1) || BG_PRESETS[0],
  };
}

export function encodeEmojiIcon(emoji: string, bg: string): string {
  return `emoji:${emoji}|${bg}`;
}

export interface PlaybookIconAvatarProps {
  iconUrl?: string | null;
  name?: string;
  size?: number;
  fallbackIcon?: ReactNode;
}

export function PlaybookIconAvatar({
  iconUrl,
  name = "Playbook",
  size = 38,
  fallbackIcon,
}: PlaybookIconAvatarProps) {
  const { token } = theme.useToken();
  const parsedEmoji = parseEmojiIcon(iconUrl);

  if (parsedEmoji) {
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: token.borderRadiusLG,
          background: parsedEmoji.bg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: Math.round(size * 0.52),
          lineHeight: 1,
          flexShrink: 0,
          userSelect: "none",
        }}
      >
        {parsedEmoji.emoji}
      </div>
    );
  }

  if (iconUrl) {
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: token.borderRadiusLG,
          background: token.colorBgContainer,
          border: `1px solid ${token.colorBorderSecondary}`,
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <img
          src={iconUrl}
          alt={name}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </div>
    );
  }

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: token.borderRadiusLG,
        background: token.colorPrimaryBg,
        color: token.colorPrimary,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.round(size * 0.47),
        flexShrink: 0,
      }}
    >
      {fallbackIcon ?? <FunctionOutlined />}
    </div>
  );
}

export interface PlaybookIconPickerProps {
  value?: string | null;
  onChange?: (next: string | null) => void;
  disabled?: boolean;
  size?: number;
  fallbackIcon?: ReactNode;
}

export function PlaybookIconPicker({
  value,
  onChange,
  disabled = false,
  size = 40,
  fallbackIcon,
}: PlaybookIconPickerProps) {
  const { t, locale } = useI18n();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const emojiScrollRef = useRef<HTMLDivElement | null>(null);

  const parsedEmoji = parseEmojiIcon(value);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"emoji" | "image">(() =>
    value && !parsedEmoji ? "image" : "emoji",
  );
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>(
    EMOJI_CATEGORIES[0]?.id ?? "work",
  );
  const [selectedBg, setSelectedBg] = useState<string>(
    parsedEmoji?.bg ?? BG_PRESETS[0],
  );
  const [hovered, setHovered] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return EMOJI_CATEGORIES;
    return EMOJI_CATEGORIES.map((cat) => ({
      ...cat,
      items: cat.items.filter(
        (item) =>
          item.emoji.includes(q) || item.keywords.toLowerCase().includes(q),
      ),
    })).filter((cat) => cat.items.length > 0);
  }, [search]);

  const readImageFile = (file: File) => {
    if (!ALLOWED_TYPES.has(file.type)) {
      message.error(t("playbooks.form.iconInvalidType"));
      return;
    }
    if (file.size > MAX_ICON_BYTES) {
      message.error(t("playbooks.form.iconTooLarge"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChange?.(reader.result);
        setOpen(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) readImageFile(file);
  };

  const handleSelectEmoji = (emoji: string) => {
    onChange?.(encodeEmojiIcon(emoji, selectedBg));
  };

  const handleSelectBg = (bg: string) => {
    setSelectedBg(bg);
    const activeEmoji = parsedEmoji?.emoji ?? "📊";
    onChange?.(encodeEmojiIcon(activeEmoji, bg));
  };

  const jumpToCategory = (catId: string) => {
    setActiveCategory(catId);
    setSearch("");
    window.requestAnimationFrame(() => {
      const target = emojiScrollRef.current?.querySelector<HTMLElement>(
        `[data-emoji-cat="${catId}"]`,
      );
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const popoverContent = (
    <div style={{ width: 320 }}>
      <Segmented
        block
        size="small"
        value={tab}
        onChange={(v) => setTab(v as "emoji" | "image")}
        options={[
          { label: t("playbooks.form.iconEmojiTab"), value: "emoji" },
          { label: t("playbooks.form.iconUpload"), value: "image" },
        ]}
        style={{ marginBottom: 10 }}
      />

      {tab === "emoji" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Input
            size="small"
            allowClear
            prefix={
              <SearchOutlined style={{ color: token.colorTextQuaternary }} />
            }
            placeholder={t("playbooks.form.iconSearchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          {/* Category quick jump bar */}
          {!search.trim() && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                paddingBottom: 6,
                borderBottom: `1px solid ${token.colorBorderSecondary}`,
              }}
            >
              {EMOJI_CATEGORIES.map((cat) => {
                const isActive = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    title={locale === "en-US" ? cat.labelEn : cat.labelZh}
                    onClick={() => jumpToCategory(cat.id)}
                    style={{
                      flex: 1,
                      height: 28,
                      borderRadius: token.borderRadiusSM,
                      border: "none",
                      background: isActive
                        ? token.colorPrimaryBg
                        : "transparent",
                      fontSize: 15,
                      lineHeight: 1,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {cat.icon}
                  </button>
                );
              })}
            </div>
          )}

          {/* Scrollable categorized emoji grid */}
          <div
            ref={emojiScrollRef}
            style={{
              maxHeight: 204,
              overflowY: "auto",
              paddingRight: 2,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {filteredCategories.map((cat) => (
              <div key={cat.id} data-emoji-cat={cat.id}>
                <Text
                  type="secondary"
                  style={{ fontSize: 11.5, display: "block", marginBottom: 6 }}
                >
                  {locale === "en-US" ? cat.labelEn : cat.labelZh}
                </Text>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(8, 1fr)",
                    gap: 4,
                  }}
                >
                  {cat.items.map((item) => {
                    const isSelected = parsedEmoji?.emoji === item.emoji;
                    return (
                      <button
                        key={`${cat.id}-${item.emoji}`}
                        type="button"
                        onClick={() => handleSelectEmoji(item.emoji)}
                        style={{
                          height: 32,
                          borderRadius: token.borderRadiusSM,
                          border: `1.5px solid ${
                            isSelected ? token.colorPrimary : "transparent"
                          }`,
                          background: isSelected
                            ? token.colorPrimaryBg
                            : "transparent",
                          fontSize: 17,
                          lineHeight: 1,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {item.emoji}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Background color dots */}
          <div
            style={{
              paddingTop: 8,
              borderTop: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            <Text
              type="secondary"
              style={{ fontSize: 11.5, display: "block", marginBottom: 8 }}
            >
              {t("playbooks.form.iconBgColor")}
            </Text>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {BG_PRESETS.map((bg) => {
                const active = selectedBg === bg;
                return (
                  <button
                    key={bg}
                    type="button"
                    aria-label={bg}
                    onClick={() => handleSelectBg(bg)}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      background: bg,
                      border: `2px solid ${
                        active ? token.colorPrimary : token.colorBorderSecondary
                      }`,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  />
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) readImageFile(file);
            }}
            style={{
              width: "100%",
              padding: "24px 14px",
              borderRadius: token.borderRadiusLG,
              border: `1px dashed ${
                dragOver ? token.colorPrimary : token.colorBorder
              }`,
              background: dragOver
                ? token.colorPrimaryBg
                : token.colorFillAlter,
              cursor: "pointer",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 6,
              transition: "border-color 0.15s ease, background 0.15s ease",
            }}
          >
            <CloudUploadOutlined
              style={{ fontSize: 22, color: token.colorTextSecondary }}
            />
            <Text style={{ fontSize: 13 }}>
              {t("playbooks.form.iconDropHint")}
            </Text>
            <Text type="secondary" style={{ fontSize: 11.5 }}>
              {t("playbooks.form.iconHint")}
            </Text>
          </button>
        </div>
      )}

      {value && (
        <div
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: `1px solid ${token.colorBorderSecondary}`,
            display: "flex",
            justifyContent: "flex-end",
          }}
        >
          <Button
            size="small"
            type="text"
            onClick={() => {
              onChange?.(null);
              setOpen(false);
            }}
          >
            {t("playbooks.form.iconReset")}
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!disabled) setOpen(next);
      }}
      trigger="click"
      placement="bottomLeft"
      content={popoverContent}
    >
      <button
        type="button"
        disabled={disabled}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          padding: 0,
          border: "none",
          background: "transparent",
          cursor: disabled ? "not-allowed" : "pointer",
          borderRadius: token.borderRadiusLG,
          outline:
            hovered && !disabled
              ? `2px solid ${token.colorPrimaryBorder}`
              : "none",
          outlineOffset: 1,
          transition: "outline-color 0.15s ease",
          display: "block",
          flexShrink: 0,
        }}
      >
        <PlaybookIconAvatar
          iconUrl={value}
          size={size}
          fallbackIcon={fallbackIcon}
        />
      </button>
    </Popover>
  );
}
