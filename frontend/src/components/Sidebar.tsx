import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { chatPath, navigate, useRoute } from "../lib/router";
import { cls, fmtMoney } from "../lib/format";
import { toggleTheme, useThemeValue } from "../lib/theme";
import { toast, useApp } from "../store";
import type { Chat, Group } from "../types";
import { Logo } from "./Logo";
import { ShareDialog } from "./ShareDialog";
import { InstallGuideDialog } from "./InstallGuideDialog";
import { ConfirmDialog, Dialog, MenuItem, PopMenu, Spinner } from "./ui";
import { promptInstall, useInstallWay } from "../lib/install";
import {
  IconBell, IconBook, IconBookOpen, IconCards, IconCheck, IconCheckCircle, IconChevronDown, IconChevronRight, IconFolder, IconFolderPlus,
  IconInstall, IconLogout, IconMoon, IconMore, IconPanelLeft, IconPencil, IconPlus, IconSearch, IconSettings,
  IconShare, IconShot, IconSun, IconTrash, IconX,
} from "./icons";

export function SidebarNav({ inDrawer, onCloseDrawer }: { inDrawer?: boolean; onCloseDrawer?: () => void }) {
  const user = useApp((s) => s.user)!;
  const chats = useApp((s) => s.chats);
  const groups = useApp((s) => s.groups);
  const memory = useApp((s) => s.memory);
  const notices = useApp((s) => s.notices);
  const setUi = useApp((s) => s.setUi);
  const setSidebarCollapsed = useApp((s) => s.setSidebarCollapsed);
  const loadChats = useApp((s) => s.loadChats);
  const upsertChat = useApp((s) => s.upsertChat);
  const removeChatLocal = useApp((s) => s.removeChatLocal);
  const setLongShot = useApp((s) => s.setLongShot);
  const installWay = useInstallWay();
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const rechargeEnabled = useApp((s) => !!s.site?.recharge?.enabled);
  const terms = useApp((s) => s.site?.terms || "");
  const route = useRoute();
  const theme = useThemeValue();

  const [query, setQuery] = useState("");
  const [searchHits, setSearchHits] = useState<Chat[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [deleting, setDeleting] = useState<Chat | null>(null);
  const [sharing, setSharing] = useState<Chat | null>(null);
  const [moving, setMoving] = useState<Chat | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [doneOpen, setDoneOpen] = useState(() => {
    try {
      return localStorage.getItem("study-agent:done-open") === "1";
    } catch {
      return false;
    }
  });
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const searchTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!query.trim()) {
      setSearchHits(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(async () => {
      try {
        const data = await api<{ hits: Chat[] }>(`/api/chats/search?q=${encodeURIComponent(query.trim())}`);
        setSearchHits(data.hits || []);
      } catch {
        setSearchHits([]);
      }
      setSearching(false);
    }, 250);
    return () => {
      if (searchTimer.current) window.clearTimeout(searchTimer.current);
    };
  }, [query]);

  const activeChatId = route.name === "chat" ? route.chatId : null;

  const startNew = () => {
    navigate("/");
    if (onCloseDrawer) onCloseDrawer();
  };

  const renameSubmit = async (chat: Chat) => {
    const title = editTitle.trim();
    setEditingId(null);
    if (!title || title === chat.title) return;
    try {
      const updated = await api<Chat>(`/api/chats/${chat.id}`, { method: "PATCH", body: { title } });
      upsertChat(updated);
    } catch (e: any) {
      toast("改名失败：" + (e?.message || e), { danger: true });
    }
  };

  const toggleDone = async (chat: Chat) => {
    try {
      const updated = await api<Chat>(`/api/chats/${chat.id}`, { method: "PATCH", body: { done: !chat.doneAt } });
      upsertChat(updated);
    } catch (e: any) {
      toast(e?.message || "操作失败", { danger: true });
    }
  };

  const doDelete = async () => {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    try {
      await api(`/api/chats/${target.id}`, { method: "DELETE" });
      removeChatLocal(target.id);
      if (activeChatId === target.id) navigate("/");
      toast("已删除对话");
    } catch (e: any) {
      toast(e?.message || "删除失败", { danger: true });
    }
  };

  const moveToGroup = async (chat: Chat, groupId: string | null) => {
    try {
      const updated = await api<Chat>(`/api/chats/${chat.id}`, { method: "PATCH", body: { groupId } });
      upsertChat(updated);
      setMoving(null);
    } catch (e: any) {
      toast(e?.message || "操作失败", { danger: true });
    }
  };

  const createGroupWith = async (chat: Chat, title: string) => {
    try {
      const g = await api<Group>("/api/groups", { body: { title: title || "新分组", chatIds: [chat.id] } });
      upsertChat({ ...chat, groupId: g.id });
      await loadChats();
      setMoving(null);
    } catch (e: any) {
      toast(e?.message || "新建分组失败", { danger: true });
    }
  };

  const createProject = async () => {
    try {
      const g = await api<Group>("/api/groups", { body: { title: `项目 ${groups.filter((x) => x.isProject).length + 1}` } });
      await api(`/api/groups/${g.id}`, { method: "PATCH", body: { isProject: true } });
      await loadChats();
      toast("已新建项目");
    } catch (e: any) {
      toast(e?.message || "新建项目失败", { danger: true });
    }
  };

  const doneChats = chats.filter((c) => c.doneAt);
  const liveChats = chats.filter((c) => !c.doneAt);
  const groupIds = new Set(groups.map((g) => g.id));
  const ungrouped = liveChats.filter((c) => !c.groupId || !groupIds.has(c.groupId));

  const renderChatItem = (chat: Chat, inGroup?: boolean) => {
    const active = activeChatId === chat.id;
    const isEditing = editingId === chat.id;
    return (
      <li key={chat.id}>
        <div
          className={cls(
            "group flex min-h-0 min-w-0 items-center rounded-lg",
            active ? "bg-canvas font-medium text-ink shadow-sm" : "text-ink-2 hover:bg-wash"
          )}
        >
          {isEditing ? (
            <input
              autoFocus
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onBlur={() => setEditingId(null)}
              onKeyDown={(e) => {
                if (e.key === "Enter") renameSubmit(chat);
                if (e.key === "Escape") setEditingId(null);
              }}
              maxLength={40}
              aria-label="对话标题"
              className="mx-1 min-w-0 flex-1 rounded-md border bg-canvas px-2 py-1.5 text-[15px] text-ink outline-none"
              style={{ borderColor: "var(--accent)" }}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                navigate(chatPath(chat.id));
                if (onCloseDrawer) onCloseDrawer();
              }}
              className="flex min-h-10 min-w-0 flex-1 items-center gap-1.5 px-2.5 py-1.5 text-left text-[15px]"
              title={chat.title || "新对话"}
            >
              {chat.working && <Spinner size={13} />}
              <span className="min-w-0 flex-1 truncate">{chat.title || "新对话"}</span>
            </button>
          )}
          {!isEditing && !chat.working && (
            <button
              type="button"
              aria-label={chat.doneAt ? `恢复「${chat.title || "新对话"}」` : `完成「${chat.title || "新对话"}」`}
              title={chat.doneAt ? "恢复至对话列表" : "移至「已完成」"}
              onClick={(e) => {
                e.stopPropagation();
                toggleDone(chat);
              }}
              className="mr-0.5 flex size-7 shrink-0 items-center justify-center rounded-md text-ink-4 opacity-0 hover:bg-selected hover:text-ink-2 group-hover:opacity-100"
            >
              {chat.doneAt ? <IconCheckCircle size={16} /> : <IconCheck size={16} />}
            </button>
          )}
          <PopMenu
            side="bottom"
            align="right"
            menuLabel={`「${chat.title || "新对话"}」的操作`}
            button={
              <button
                type="button"
                aria-label={`「${chat.title || "新对话"}」的操作`}
                className="mr-1 flex size-8 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-selected md:opacity-0 md:group-hover:opacity-100"
              >
                <IconMore size={18} />
              </button>
            }
            panelClassName="min-w-[9rem]"
          >
            <MenuItem
              onClick={() => {
                setEditTitle(chat.title || "");
                setEditingId(chat.id);
              }}
            >
              <IconPencil size={16} /> 重命名
            </MenuItem>
            {!chat.doneAt && (
              <MenuItem onClick={() => setMoving(chat)}>
                <IconFolder size={16} /> {chat.groupId ? "移到分组…" : "移到分组…"}
              </MenuItem>
            )}
            {chat.groupId && (
              <MenuItem onClick={() => moveToGroup(chat, null)}>
                <IconFolder size={16} /> 移出分组
              </MenuItem>
            )}
            <MenuItem onClick={() => setSharing(chat)}>
              <IconShare size={16} /> 分享…
            </MenuItem>
            <MenuItem
              onClick={() => {
                navigate(chatPath(chat.id));
                setLongShot(chat.id);
                if (onCloseDrawer) onCloseDrawer();
              }}
            >
              <IconShot size={16} /> 长截图
            </MenuItem>
            <MenuItem danger onClick={() => setDeleting(chat)}>
              <IconTrash size={16} /> 删除
            </MenuItem>
          </PopMenu>
        </div>
      </li>
    );
  };

  return (
    <nav aria-label="侧栏" className="flex h-full min-h-0 flex-col bg-panel" style={{ paddingTop: "var(--safe-top)" }}>
      {/* header */}
      <div className="flex h-14 items-center gap-2 px-4 pr-2 md:h-[60px]">
        <span className="inline-flex items-center gap-2 text-ink">
          <Logo size={28} />
          <span className="max-w-[9rem] truncate text-[17px] font-semibold">{brandName}</span>
        </span>
        <span className="ml-auto flex items-center gap-0.5">
          <button
            type="button"
            aria-label={notices.unread ? `通知（${notices.unread} 条未读）` : "通知"}
            title="通知"
            className="relative flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken hover:text-ink"
            onClick={() => {
              setUi({ noticesOpen: true });
            }}
          >
            <IconBell size={19} />
            {notices.unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-danger" />}
          </button>
          <button
            type="button"
            aria-label={theme === "dark" ? "换成亮色" : "换成暗色"}
            title={theme === "dark" ? "换成亮色" : "换成暗色"}
            className="flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken hover:text-ink"
            onClick={(e) => toggleTheme(e)}
          >
            {theme === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />}
          </button>
          <button
            type="button"
            aria-label={inDrawer ? "关闭侧栏" : "收起侧栏"}
            title={inDrawer ? "关闭侧栏" : "收起侧栏"}
            className="flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken hover:text-ink"
            onClick={() => {
              if (inDrawer) onCloseDrawer?.();
              else setSidebarCollapsed(true);
            }}
          >
            <IconPanelLeft size={18} />
          </button>
        </span>
      </div>

      {/* new chat */}
      <div role="group" aria-label="新对话" className="px-3">
        <button
          type="button"
          title="新建对话"
          aria-label="新建对话"
          onClick={startNew}
          className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-canvas text-[15px] font-medium text-ink shadow-sm transition-[translate,box-shadow] duration-200 hover:-translate-y-px hover:shadow-float"
        >
          <IconPlus size={19} className="text-ink-2" />
          <span>新对话</span>
        </button>
      </div>

      {/* quick nav */}
      <div className="mt-2 flex gap-1 px-3">
        <button
          type="button"
          onClick={() => {
            navigate("/notebook");
            onCloseDrawer?.();
          }}
          className={cls(
            "flex min-h-10 flex-1 items-center gap-1.5 rounded-xl px-2.5 text-[14.5px]",
            route.name === "notebook" ? "bg-selected font-medium text-ink" : "text-ink-2 hover:bg-wash"
          )}
        >
          <IconPencil size={17} /> 笔记本
          {memory.highlights + memory.notes > 0 && (
            <span className="ml-auto rounded-full bg-sunken px-1.5 text-[12px] text-ink-3">{memory.highlights + memory.notes}</span>
          )}
        </button>
        <button
          type="button"
          title={memory.due > 0 ? `今日还有 ${memory.due} 张待复习` : "记忆空间"}
          onClick={() => {
            navigate("/memory");
            onCloseDrawer?.();
          }}
          className={cls(
            "flex min-h-10 flex-1 items-center gap-1.5 rounded-xl px-2.5 text-[14.5px]",
            route.name === "memory" || route.name === "cards" ? "bg-selected font-medium text-ink" : "text-ink-2 hover:bg-wash"
          )}
        >
          <IconCards size={17} /> 记忆空间
          {memory.due > 0 && (
            <span className="ml-auto rounded-full bg-accent px-1.5 text-[12px] font-medium text-on-accent">{memory.due}</span>
          )}
        </button>
      </div>

      {/* search + new project */}
      <div className="mt-2 flex items-center gap-1.5 px-3">
        <div className="relative min-w-0 flex-1">
          <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索对话的标题和内容"
            aria-label="搜索对话"
            className="min-h-10 w-full rounded-xl border-0 bg-canvas pl-9 pr-8 text-[14.5px] text-ink shadow-sm outline-none placeholder:text-ink-3 focus:ring-1"
            style={{ boxShadow: "var(--depth-lift)" }}
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 hover:bg-wash"
            >
              <IconX size={14} />
            </button>
          )}
        </div>
        <button
          type="button"
          title="新建项目"
          aria-label="新建项目"
          onClick={createProject}
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-canvas text-ink-2 shadow-sm hover:text-accent"
        >
          <IconFolderPlus size={19} />
        </button>
      </div>

      {/* scrollable list */}
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto scroll-thin px-2">
        {searchHits !== null ? (
          <div>
            <div className="px-2 pb-1 pt-1.5 text-[13px] font-medium text-ink-3">
              {searching ? "正在搜索…" : "搜索结果"}
            </div>
            {!searching && searchHits.length === 0 && (
              <p className="px-2 py-3 text-[14px] text-ink-3">未找到「{query.trim()}」</p>
            )}
            <ul className="flex flex-col gap-0.5">
              {searchHits.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      navigate(chatPath(c.id));
                      if (onCloseDrawer) onCloseDrawer();
                    }}
                    className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left hover:bg-wash"
                  >
                    <span className="truncate text-[15px] text-ink">{c.title || "新对话"}</span>
                    {c.snippet && (
                      <span className="truncate text-[13px] text-ink-3">
                        {c.snippet.role === "user" ? "你：" : `${brandName}：`}
                        {c.snippet.text}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            {ungrouped.length === 0 && groups.length === 0 && doneChats.length === 0 && (
              <p className="px-2 py-3 text-[14px] text-ink-3">暂无对话</p>
            )}
            <ul className="flex flex-col gap-0.5">{ungrouped.map((c) => renderChatItem(c))}</ul>
            {groups.map((g) => {
              const items = liveChats.filter((c) => c.groupId === g.id);
              const collapsed = collapsedGroups[g.id] ?? g.collapsed;
              return (
                <div key={g.id} className="mt-1">
                  <div
                    className="group flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-medium text-ink-3 hover:bg-wash"
                  >
                    <button
                      type="button"
                      className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 text-left"
                      onClick={() => setCollapsedGroups((s) => ({ ...s, [g.id]: !collapsed }))}
                    >
                      <IconChevronRight size={14} className={cls("transition-transform", !collapsed && "rotate-90")} />
                      {g.isProject ? <IconFolder size={15} /> : <IconFolder size={15} />}
                      <span className="truncate">{g.title}</span>
                      <span className="text-ink-4">{items.length}</span>
                    </button>
                    <PopMenu
                      side="bottom"
                      align="right"
                      button={
                        <button type="button" aria-label={`${g.title} 的操作`} className="flex size-7 items-center justify-center rounded-md text-ink-3 hover:bg-selected">
                          <IconMore size={16} />
                        </button>
                      }
                    >
                      <MenuItem
                        onClick={async () => {
                          const title = window.prompt("重命名分组", g.title);
                          if (title && title.trim()) {
                            await api(`/api/groups/${g.id}`, { method: "PATCH", body: { title: title.trim() } });
                            await loadChats();
                          }
                        }}
                      >
                        <IconPencil size={16} /> 重命名分组
                      </MenuItem>
                      <MenuItem
                        danger
                        onClick={async () => {
                          await api(`/api/groups/${g.id}`, { method: "DELETE" });
                          await loadChats();
                          toast("已解散分组");
                        }}
                      >
                        <IconTrash size={16} /> 解散分组
                      </MenuItem>
                    </PopMenu>
                  </div>
                  {!collapsed && (
                    <ul className="flex flex-col gap-0.5 pl-3">
                      {items.length === 0 ? (
                        <li className="px-2 py-1 text-[13px] text-ink-4">暂无对话</li>
                      ) : (
                        items.map((c) => renderChatItem(c, true))
                      )}
                    </ul>
                  )}
                </div>
              );
            })}

            {/* done tray */}
            {doneChats.length > 0 && (
              <section aria-label="已完成" className="mt-3 border-t pb-2 pt-2" style={{ borderColor: "var(--line)" }}>
                <button
                  type="button"
                  className="flex min-h-9 w-full items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-medium text-ink-3 hover:bg-wash"
                  onClick={() => {
                    setDoneOpen((v) => {
                      try {
                        localStorage.setItem("study-agent:done-open", !v ? "1" : "0");
                      } catch {}
                      return !v;
                    });
                  }}
                >
                  <IconChevronRight size={14} className={cls("transition-transform", doneOpen && "rotate-90")} />
                  已完成 ({doneChats.length})
                </button>
                {doneOpen && (
                  <ul className="max-h-[38dvh] flex-col gap-0.5 overflow-y-auto scroll-thin">
                    {doneChats.map((c) => renderChatItem(c))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </div>

      {/* footer */}
      <div className="px-2 pt-2" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        <button
          type="button"
          onClick={() => setUi({ billingOpen: true })}
          className="mb-1 flex min-h-9 w-full items-center justify-between rounded-lg px-2.5 text-[14px] hover:bg-wash"
        >
          <span className="text-ink-3">余额</span>
          <span
            className={cls(
              "font-medium tabular-nums",
              user.balance <= 0 ? "text-danger" : user.balance < 1_000_000 ? "text-warn" : "text-ink"
            )}
          >
            {fmtMoney(user.balance)}
          </span>
        </button>
        <PopMenu
          side="top"
          align="left"
          menuLabel="账号菜单"
          panelClassName="w-[15rem]"
          button={
            <button
              type="button"
              aria-label="账号菜单"
              className="flex min-h-12 w-full items-center gap-2.5 rounded-xl px-2 py-1 text-left hover:bg-wash"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-[15px] font-semibold text-on-accent">
                {(user.displayName || user.username).slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium text-ink">{user.displayName || user.username}</span>
                <span className="block truncate text-[12.5px] text-ink-3">
                  {user.role === "admin" ? "管理员" : "同学"} · {user.username}
                </span>
              </span>
              <IconChevronDown size={16} className="shrink-0 text-ink-3" />
            </button>
          }
        >
          <MenuItem onClick={() => setUi({ billingOpen: true })}>
            <IconCards size={16} /> 余额与明细
          </MenuItem>
          {rechargeEnabled && (
            <MenuItem onClick={() => setUi({ rechargeOpen: true })}>
              <IconCards size={16} /> 充值
            </MenuItem>
          )}
          <MenuItem onClick={() => setUi({ accountOpen: true })}>
            <IconSettings size={16} /> 账号设置
          </MenuItem>
          {installWay !== "installed" && (
            <MenuItem
              onClick={async () => {
                if (installWay === "prompt") {
                  const accepted = await promptInstall();
                  if (accepted) toast("已添加到桌面");
                } else {
                  setInstallGuideOpen(true);
                }
              }}
            >
              <IconInstall size={16} /> 添加到桌面
            </MenuItem>
          )}
          {user.role === "admin" && (
            <MenuItem onClick={() => navigate("/admin")}>
              <IconShieldIcon /> 账号管理
            </MenuItem>
          )}
          <MenuItem onClick={() => setUi({ manualOpen: true, manualTab: 0 })}>
            <IconBook size={16} /> 使用手册
          </MenuItem>
          {terms.trim() && (
            <MenuItem onClick={() => setUi({ termsOpen: true })}>
              <IconBookOpen size={16} /> 用户协议
            </MenuItem>
          )}
          <MenuItem
            danger
            onClick={async () => {
              await useApp.getState().logout();
              navigate("/");
            }}
          >
            <IconLogout size={16} /> 退出登录
          </MenuItem>
        </PopMenu>
      </div>

      {/* move-to-group modal */}
      {moving && (
        <Dialog open onClose={() => setMoving(null)} label="移到分组">
          <div className="flex flex-col gap-3 p-1">
            <h2 className="text-[17px] font-semibold text-ink">移到分组</h2>
            <p className="text-[14px] text-ink-3">「{moving.title || "新对话"}」</p>
            <div className="flex max-h-[40dvh] flex-col gap-1 overflow-y-auto scroll-thin">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => moveToGroup(moving, g.id)}
                  className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-left text-[15px] text-ink hover:bg-wash"
                >
                  <IconFolder size={17} className="text-ink-3" /> {g.title}
                </button>
              ))}
              {moving.groupId && (
                <button
                  type="button"
                  onClick={() => moveToGroup(moving, null)}
                  className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-left text-[15px] text-ink-2 hover:bg-wash"
                >
                  <IconX size={17} /> 移出分组
                </button>
              )}
            </div>
            <div className="mt-1 border-t pt-3" style={{ borderColor: "var(--line)" }}>
              <label className="xz-label" htmlFor="new-group-name">新建分组</label>
              <div className="flex gap-2">
                <input
                  id="new-group-name"
                  className="xz-input"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="分组名称"
                  maxLength={30}
                />
                <button
                  type="button"
                  className="min-h-11 shrink-0 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent"
                  onClick={() => {
                    const t = newGroupName.trim() || "新分组";
                    createGroupWith(moving, t);
                    setNewGroupName("");
                  }}
                >
                  新建并移入
                </button>
              </div>
            </div>
          </div>
        </Dialog>
      )}

      <ConfirmDialog
        open={!!deleting}
        title="删除对话？"
        message={deleting ? `「${deleting.title || "新对话"}」的聊天记录将被删除，无法恢复。` : ""}
        confirmText="删除"
        danger
        onCancel={() => setDeleting(null)}
        onConfirm={doDelete}
      />

      {sharing && <ShareDialog chat={sharing} onClose={() => setSharing(null)} />}
      <InstallGuideDialog open={installGuideOpen} way={installWay} brandName={brandName} onClose={() => setInstallGuideOpen(false)} />
    </nav>
  );
}

function IconShieldIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.5 19.5 6v6c0 4.4-3 7.7-7.5 9-4.5-1.3-7.5-4.6-7.5-9V6z" />
    </svg>
  );
}
