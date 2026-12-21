import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { MarkdownHtml } from "../components/AssistantBlocks";
import { ConfirmDialog, CheckCircle, Dialog, PopMenu, Spinner } from "../components/ui";
import { IconChevronRight, IconEdit, IconPlus, IconTag, IconTrash, IconX, IconCards, IconComment, IconBookOpen } from "../components/icons";
import { cls, fmtDate } from "../lib/format";
import { chatPath, navigate } from "../lib/router";
import { toast, useApp } from "../store";
import type { Tag } from "../types";

interface HighlightItem {
  id: string;
  chatId: string;
  messageId: string;
  text: string;
  note: string;
  tags: string[];
  createdAt: number;
  memory?: { cardId: string; mastered: boolean; left: boolean; tier: number } | null;
}

interface NoteItem {
  id: string;
  title: string;
  preview: string;
  body?: string;
  tags: string[];
  chatId: string;
  tutorMade: boolean;
  studentAt: number | null;
  deletedAt: number | null;
  rev: number;
  cardCount: number;
  createdAt: number;
  updatedAt: number;
  sources?: any[];
  cards?: any[];
}

const TABS = [
  { id: "all", label: "全部" },
  { id: "marks", label: "划线" },
  { id: "notes", label: "笔记" },
  { id: "deleted", label: "最近删除" },
] as const;

export function NotebookPage() {
  const chats = useApp((s) => s.chats);
  const memoryMeta = useApp((s) => s.memory);
  const loadMemorySummary = useApp((s) => s.loadMemorySummary);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("all");
  const [query, setQuery] = useState("");
  const [highlights, setHighlights] = useState<HighlightItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [deletedNotes, setDeletedNotes] = useState<NoteItem[]>([]);
  const [tags, setTags] = useState<Tag[]>(memoryMeta.tags || []);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagTitle, setNewTagTitle] = useState("");

  const [annotationFor, setAnnotationFor] = useState<HighlightItem | null>(null);
  const [annotationText, setAnnotationText] = useState("");
  const [deletingHl, setDeletingHl] = useState<HighlightItem | null>(null);
  const [deletingNote, setDeletingNote] = useState<NoteItem | null>(null);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [expandedText, setExpandedText] = useState<Record<string, boolean>>({});
  const [noteEditor, setNoteEditor] = useState<{ open: boolean; isNew: boolean; note?: NoteItem } | null>(null);

  const reload = () => setReloadTick((t) => t + 1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api<Tag[]>("/api/tags"),
      api<HighlightItem[]>("/api/highlights"),
      api<NoteItem[]>("/api/notes"),
      api<NoteItem[]>("/api/notes?deleted=1"),
    ])
      .then(([tg, hl, nt, dl]) => {
        if (cancelled) return;
        setTags(tg || []);
        setHighlights(hl || []);
        setNotes(nt || []);
        setDeletedNotes(dl || []);
      })
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const tagTitle = (id: string) => tags.find((t) => t.id === id)?.title || "标签";
  const chatTitle = (id: string) => chats.find((c) => c.id === id)?.title || "对话";
  const q = query.trim().toLowerCase();

  const filteredHl = useMemo(
    () => highlights.filter((h) => !q || h.text.toLowerCase().includes(q) || h.note.toLowerCase().includes(q)),
    [highlights, q]
  );
  const filteredNotes = useMemo(
    () => notes.filter((n) => !q || n.title.toLowerCase().includes(q) || (n.preview || "").toLowerCase().includes(q)),
    [notes, q]
  );

  const createTag = async () => {
    const title = newTagTitle.trim();
    if (!title) return;
    try {
      const t = await api<Tag>("/api/tags", { body: { title } });
      setTags((prev) => [...prev, t]);
      setNewTagTitle("");
      setNewTagOpen(false);
      loadMemorySummary().catch(() => {});
    } catch (e: any) {
      toast("创建标签失败：" + (e?.message || e), { danger: true });
    }
  };

  const patchHighlightTags = async (h: HighlightItem, tagId: string, add: boolean) => {
    const tags2 = add ? [...h.tags.filter((t) => t !== tagId), tagId] : h.tags.filter((t) => t !== tagId);
    try {
      await api(`/api/highlights/${h.id}`, { method: "PATCH", body: { tags: tags2 } });
      setHighlights((prev) => prev.map((x) => (x.id === h.id ? { ...x, tags: tags2 } : x)));
    } catch (e: any) {
      toast("修改标签失败：" + (e?.message || e), { danger: true });
    }
  };

  const saveAnnotation = async () => {
    if (!annotationFor) return;
    try {
      await api(`/api/highlights/${annotationFor.id}`, { method: "PATCH", body: { note: annotationText.trim() } });
      toast("批注已保存");
      setAnnotationFor(null);
      reload();
    } catch (e: any) {
      toast("保存失败：" + (e?.message || e), { danger: true });
    }
  };

  const toggleMemory = async (h: HighlightItem) => {
    try {
      if (h.memory && !h.memory.left) {
        await api(`/api/highlights/${h.id}/memory`, { method: "DELETE" });
        toast("已移出记忆");
      } else {
        await api(`/api/highlights/${h.id}/memory`, { method: "POST" });
        toast("已加入记忆，明天开始复习");
      }
      reload();
      loadMemorySummary().catch(() => {});
    } catch (e: any) {
      toast((h.memory && !h.memory.left ? "移出记忆失败：" : "加入记忆失败：") + (e?.message || e), { danger: true });
    }
  };

  const doDeleteHighlight = async () => {
    if (!deletingHl) return;
    const target = deletingHl;
    setDeletingHl(null);
    try {
      await api(`/api/highlights/${target.id}`, { method: "DELETE" });
      toast("已取消划线");
      reload();
      loadMemorySummary().catch(() => {});
    } catch (e: any) {
      toast("取消划线失败：" + (e?.message || e), { danger: true });
    }
  };

  const toggleCardMaster = async (cardId: string, mastered: boolean) => {
    try {
      await api(`/api/cards/${cardId}/master`, { body: { mastered } });
      toast(mastered ? "已标记为「已掌握」" : "已恢复每日复习");
      reload();
    } catch (e: any) {
      toast("标记失败：" + (e?.message || e), { danger: true });
    }
  };

  const removeCard = async (cardId: string) => {
    try {
      await api(`/api/cards/${cardId}`, { method: "DELETE" });
      toast("已移出记忆");
      reload();
      loadMemorySummary().catch(() => {});
    } catch (e: any) {
      toast("移出记忆失败：" + (e?.message || e), { danger: true });
    }
  };

  const doDeleteNote = async () => {
    if (!deletingNote) return;
    const target = deletingNote;
    setDeletingNote(null);
    try {
      await api(`/api/notes/${target.id}`, { method: "DELETE" });
      toast("已删除，一天内可从「最近删除」恢复");
      reload();
      loadMemorySummary().catch(() => {});
    } catch (e: any) {
      toast("删除失败：" + (e?.message || e), { danger: true });
    }
  };

  const restoreNote = async (n: NoteItem) => {
    try {
      await api(`/api/notes/${n.id}/restore`, { method: "POST" });
      toast("已恢复笔记");
      reload();
      loadMemorySummary().catch(() => {});
    } catch (e: any) {
      toast("恢复失败：" + (e?.message || e), { danger: true });
    }
  };

  const goOriginal = (h: HighlightItem) => {
    if (!h.chatId) {
      toast("原对话已不存在");
      return;
    }
    navigate(chatPath(h.chatId));
  };

  const renderHighlight = (h: HighlightItem) => {
    const inMemory = h.memory && !h.memory.left;
    const long = h.text.length > 160;
    const expanded = expandedText[h.id];
    const cardOpen = expandedCards[h.id];
    return (
      <li key={h.id} className="rounded-2xl bg-panel px-4 py-3">
        <div className={cls("md text-[15.5px] leading-relaxed text-ink", long && !expanded && "xz-clamp-4")}>
          <MarkdownHtml text={h.text} />
        </div>
        {long && (
          <button type="button" className="mt-1 text-[13.5px] text-ink-3 hover:text-ink-2" onClick={() => setExpandedText((s) => ({ ...s, [h.id]: !expanded }))}>
            {expanded ? "收起" : "展开"}
          </button>
        )}
        {h.note && (
          <div className="mt-2 border-l-2 pl-2.5 text-[14px] text-ink-2" style={{ borderColor: "var(--line-strong)" }}>
            批注：{h.note}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
          <span>出自「{chatTitle(h.chatId)}」 · {fmtDate(h.createdAt)}</span>
          {inMemory && h.memory?.mastered && <span className="rounded-full bg-ok-soft px-2 py-0.5 text-ok-text">已掌握</span>}
          {inMemory && !h.memory?.mastered && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-accent-text">记忆中</span>}
          {h.memory?.left && <span className="rounded-full bg-sunken px-2 py-0.5">已移出</span>}
          {h.tags.map((t) => (
            <span key={t} className="rounded-full bg-sunken px-2 py-0.5 text-ink-2">{tagTitle(t)}</span>
          ))}
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1">
          <button type="button" className="min-h-9 rounded-lg px-2.5 text-[13.5px] text-ink-2 hover:bg-wash hover:text-ink" onClick={() => goOriginal(h)}>
            回到原文
          </button>
          <button
            type="button"
            className="min-h-9 rounded-lg px-2.5 text-[13.5px] text-ink-2 hover:bg-wash hover:text-ink"
            onClick={() => {
              setAnnotationFor(h);
              setAnnotationText(h.note || "");
            }}
          >
            {h.note ? "改批注" : "批注"}
          </button>
          <PopMenu
            side="bottom"
            align="left"
            menuLabel="划线的标签"
            button={
              <button type="button" className="min-h-9 rounded-lg px-2.5 text-[13.5px] text-ink-2 hover:bg-wash hover:text-ink">
                <IconTag size={14} className="mr-1 inline" />
                {h.tags.length ? h.tags.map(tagTitle).join("、") : "标签"}
              </button>
            }
          >
            <div className="max-h-64 overflow-y-auto scroll-thin">
              {tags.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-keep-open=""
                  onClick={() => patchHighlightTags(h, t.id, !h.tags.includes(t.id))}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[14px] text-ink hover:bg-wash"
                >
                  <CheckCircle checked={h.tags.includes(t.id)} size={16} /> {t.title}
                </button>
              ))}
              {tags.length === 0 && <div className="px-2.5 py-2 text-[13px] text-ink-3">暂无标签。可按科目或专题创建。</div>}
            </div>
          </PopMenu>
          <button type="button" className="min-h-9 rounded-lg px-2.5 text-[13.5px] text-ink-2 hover:bg-wash hover:text-ink" onClick={() => toggleMemory(h)}>
            {inMemory ? "移出记忆" : "加入记忆"}
          </button>
          {h.memory && (
            <button
              type="button"
              className="min-h-9 rounded-lg px-2.5 text-[13.5px] text-ink-2 hover:bg-wash hover:text-ink"
              onClick={() => setExpandedCards((s) => ({ ...s, [h.id]: !s[h.id] }))}
            >
              {cardOpen ? "收起卡片" : "卡片"}
            </button>
          )}
          <button
            type="button"
            aria-label="取消划线"
            title="取消划线"
            className="ml-auto flex size-9 items-center justify-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger"
            onClick={() => setDeletingHl(h)}
          >
            <IconTrash size={15} />
          </button>
        </div>
        {cardOpen && h.memory && (
          <div aria-label="复习卡片" className="mt-2 rounded-xl bg-canvas px-3 py-2.5 text-[13.5px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-sunken px-2 py-0.5 text-ink-2">
                {h.memory.mastered ? "已掌握" : `记忆中 · tier ${h.memory.tier}`}
              </span>
              <button type="button" className="rounded-lg px-2 py-1 text-ink-2 hover:bg-wash" onClick={() => toggleCardMaster(h.memory!.cardId, !h.memory!.mastered)}>
                {h.memory.mastered ? "放回每日复习" : "不用再复习"}
              </button>
              <button type="button" className="rounded-lg px-2 py-1 text-ink-2 hover:bg-wash" onClick={() => removeCard(h.memory!.cardId)}>
                移出记忆
              </button>
              <button
                type="button"
                className="rounded-lg px-2 py-1 text-ink-2 hover:bg-wash"
                onClick={() => navigate("/memory/cards")}
              >
                去全部卡片改卡
              </button>
            </div>
          </div>
        )}
      </li>
    );
  };

  const renderNote = (n: NoteItem, isDeleted = false) => (
    <li key={n.id} className="rounded-2xl bg-panel px-4 py-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[16px] font-semibold text-ink">{n.title}</h3>
            {n.tutorMade && !n.studentAt && (
              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-medium text-accent-text">{`${brandName}整理`}</span>
            )}
            {n.cardCount > 0 && <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] text-ink-2">{n.cardCount} 张卡片</span>}
          </div>
          <p className="mt-1 xz-clamp-2 whitespace-pre-wrap text-[14px] leading-relaxed text-ink-2">{(n.preview || "").replace(/[#*`$]/g, "")}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
            <span>{fmtDate(n.updatedAt)}</span>
            {n.tags.map((t) => (
              <span key={t} className="rounded-full bg-sunken px-2 py-0.5 text-ink-2">{tagTitle(t)}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1">
        {isDeleted ? (
          <button type="button" className="min-h-9 rounded-lg px-2.5 text-[13.5px] text-accent-text hover:bg-wash" onClick={() => restoreNote(n)}>
            恢复笔记
          </button>
        ) : (
          <>
            <button type="button" className="min-h-9 rounded-lg px-2.5 text-[13.5px] text-ink-2 hover:bg-wash hover:text-ink" onClick={() => setNoteEditor({ open: true, isNew: false, note: n })}>
              编辑
            </button>
            <button
              type="button"
              aria-label="删除笔记"
              title="删除笔记"
              className="ml-auto flex size-9 items-center justify-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger"
              onClick={() => setDeletingNote(n)}
            >
              <IconTrash size={15} />
            </button>
          </>
        )}
      </div>
    </li>
  );

  const showMarks = tab === "all" || tab === "marks";
  const showNotes = tab === "all" || tab === "notes";
  const emptyAll = !loading && filteredHl.length === 0 && filteredNotes.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="relative z-10 flex h-14 shrink-0 items-center gap-2 px-4 sm:px-6 md:h-[60px]">
        <button
          type="button"
          aria-label="打开侧栏"
          className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken md:hidden"
          onClick={() => navigate("/")}
          title="返回对话"
        >
          <IconChevronRight size={18} className="rotate-180" />
        </button>
        <h1 className="text-[16px] font-semibold text-ink">笔记本</h1>
        <button
          type="button"
          onClick={() => setNoteEditor({ open: true, isNew: true })}
          className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-[14.5px] font-medium text-on-accent hover:bg-accent-hover"
        >
          <IconEdit size={16} /> 写笔记
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-[48rem] px-4 pb-16 sm:px-6">
          {/* tabs + search */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="xz-seg" role="tablist" aria-label="笔记本分类">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索划线和笔记"
              aria-label="搜索划线和笔记"
              className="xz-input ml-auto min-h-10 max-w-[16rem] flex-1 py-1.5 text-[14px]"
            />
          </div>

          {/* tags */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[12.5px] text-ink-3">标签</span>
            {tags.map((t) => (
              <span key={t.id} className="inline-flex min-h-7 items-center rounded-full bg-panel px-2.5 text-[13px] text-ink-2">{t.title}</span>
            ))}
            {tags.length === 0 && <span className="text-[12.5px] text-ink-4">暂无标签。可按科目或专题创建，同一条目可添加多个标签。</span>}
            {newTagOpen ? (
              <span className="inline-flex items-center gap-1">
                <input
                  autoFocus
                  className="min-h-8 w-28 rounded-lg border-0 bg-panel px-2 text-[13px] text-ink outline-none"
                  placeholder="新标签，如「物理」"
                  value={newTagTitle}
                  maxLength={20}
                  onChange={(e) => setNewTagTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") createTag();
                    if (e.key === "Escape") setNewTagOpen(false);
                  }}
                />
                <button type="button" className="rounded-lg bg-accent px-2 py-1 text-[12.5px] text-on-accent" onClick={createTag}>添加</button>
                <button type="button" aria-label="取消" className="rounded-lg p-1 text-ink-3 hover:bg-wash" onClick={() => setNewTagOpen(false)}><IconX size={14} /></button>
              </span>
            ) : (
              <button type="button" className="min-h-7 rounded-full border border-dashed px-2.5 text-[13px] text-ink-3 hover:bg-wash" style={{ borderColor: "var(--line-strong)" }} onClick={() => setNewTagOpen(true)}>
                <IconPlus size={13} className="mr-0.5 inline" /> 新建标签
              </button>
            )}
          </div>

          {loading ? (
            <div className="flex justify-center py-14 text-ink-3"><Spinner size={22} /></div>
          ) : tab === "deleted" ? (
            <ul className="mt-4 flex flex-col gap-2">
              {deletedNotes.length === 0 ? (
                <p className="py-8 text-center text-[14px] text-ink-3">没有最近删除的笔记。一天内可从「最近删除」恢复。</p>
              ) : (
                deletedNotes.map((n) => renderNote(n, true))
              )}
            </ul>
          ) : emptyAll ? (
            <div className="flex flex-col items-center gap-2 py-14 text-center">
              <IconBookOpen size={36} className="text-ink-4" />
              <p className="text-[15px] font-medium text-ink-2">暂无划线和笔记</p>
              <p className="max-w-[26rem] text-[13.5px] leading-relaxed text-ink-3">
                {`在对话中选中${brandName}的回答，点「划线」保存，可加批注、标签并随时回到原文。也可点「写笔记」自行整理。`}
              </p>
            </div>
          ) : (
            <>
              {showMarks && filteredHl.length > 0 && (
                <section className="mt-4">
                  {tab === "all" && <h2 className="mb-2 text-[13.5px] font-medium text-ink-3">划线 ({filteredHl.length})</h2>}
                  <ul className="flex flex-col gap-2">{filteredHl.map(renderHighlight)}</ul>
                </section>
              )}
              {showNotes && filteredNotes.length > 0 && (
                <section className="mt-5">
                  {tab === "all" && <h2 className="mb-2 text-[13.5px] font-medium text-ink-3">笔记 ({filteredNotes.length})</h2>}
                  <ul className="flex flex-col gap-2">{filteredNotes.map((n) => renderNote(n))}</ul>
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {/* annotation dialog */}
      <Dialog open={!!annotationFor} onClose={() => setAnnotationFor(null)} label="划线的批注">
        <div className="flex flex-col gap-3 p-1">
          <h2 className="text-[17px] font-semibold text-ink">{annotationFor?.note ? "改批注" : "批注"}</h2>
          <div className="xz-clamp-2 rounded-xl bg-panel px-3 py-2 text-[13.5px] text-ink-3">{annotationFor?.text}</div>
          <textarea
            autoFocus
            aria-label="批注"
            className="xz-input"
            rows={4}
            maxLength={500}
            placeholder="写下你的批注…"
            value={annotationText}
            onChange={(e) => setAnnotationText(e.target.value.slice(0, 500))}
          />
          <div className="text-right text-[12px] text-ink-3">{annotationText.length} / 500</div>
          <div className="flex justify-end gap-2">
            <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={() => setAnnotationFor(null)}>取消</button>
            <button type="button" className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent" onClick={saveAnnotation}>保存</button>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={!!deletingHl}
        title="取消这段划线？"
        message="划线的批注和标签会一起删除；由它加入记忆的卡片仍保留在记忆空间。"
        confirmText="取消划线"
        cancelText="保留"
        danger
        onCancel={() => setDeletingHl(null)}
        onConfirm={doDeleteHighlight}
      />
      <ConfirmDialog
        open={!!deletingNote}
        title={`删除笔记「${deletingNote?.title || ""}」？`}
        message={
          deletingNote?.cardCount
            ? `笔记中的 ${deletingNote.cardCount} 张卡片仍保留在记忆空间。一天内可从「最近删除」恢复。`
            : "一天内可从「最近删除」恢复。"
        }
        confirmText="删除"
        danger
        onCancel={() => setDeletingNote(null)}
        onConfirm={doDeleteNote}
      />

      {noteEditor?.open && (
        <NoteEditorDialog
          key={noteEditor.note?.id || "new"}
          note={noteEditor.isNew ? undefined : noteEditor.note}
          tags={tags}
          setTags={setTags}
          onClose={() => setNoteEditor(null)}
          onSaved={() => {
            setNoteEditor(null);
            reload();
            loadMemorySummary().catch(() => {});
          }}
        />
      )}
    </div>
  );
}

function NoteEditorDialog({
  note,
  tags,
  setTags,
  onClose,
  onSaved,
}: {
  note?: NoteItem;
  tags: Tag[];
  setTags: React.Dispatch<React.SetStateAction<Tag[]>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(note?.title || "");
  const [body, setBody] = useState("");
  const [rev, setRev] = useState<number>(note?.rev || 1);
  const [sources, setSources] = useState<any[]>(note?.sources || []);
  const [noteTags, setNoteTags] = useState<string[]>(note?.tags || []);
  const [showPreview, setShowPreview] = useState(false);
  const [loading, setLoading] = useState(!!note);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const chats = useApp((s) => s.chats);

  useEffect(() => {
    if (!note) return;
    api<NoteItem>(`/api/notes/${note.id}`)
      .then((full) => {
        setTitle(full.title);
        setBody(full.body || "");
        setRev(full.rev);
        setSources(full.sources || []);
        setNoteTags(full.tags || []);
      })
      .catch((e: any) => toast(e?.message || "加载笔记失败", { danger: true }))
      .finally(() => setLoading(false));
  }, [note?.id]);

  const toggleTag = (id: string) => setNoteTags((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));

  const save = async () => {
    if (!title.trim()) {
      toast("标题不能为空", { danger: true });
      return;
    }
    setBusy(true);
    try {
      if (note) {
        const res = await api<NoteItem>(`/api/notes/${note.id}`, {
          method: "PUT",
          body: { title: title.trim(), body, tags: noteTags, sources, expect_rev: rev },
        });
        if ((res as any).conflict) {
          setConflict(true);
          setRev(res.rev);
          setBody(res.body || body);
          return;
        }
      } else {
        await api("/api/notes", { body: { title: title.trim(), body, tags: noteTags, sources } });
      }
      toast("笔记已保存");
      onSaved();
    } catch (e: any) {
      toast("保存失败：" + (e?.message || e), { danger: true });
    } finally {
      setBusy(false);
    }
  };

  const sourceLabel = (s: any) => {
    if (s?.kind === "mark") return `划线：${String(s.text || s.markId || "").slice(0, 36)}`;
    if (s?.kind === "chat") {
      const t = s.chatTitle || chats.find((c) => c.id === s.chatId)?.title || "对话";
      return `对话：${t}`;
    }
    return JSON.stringify(s).slice(0, 40);
  };

  return (
    <Dialog open onClose={onClose} variant="wide" label="编辑笔记">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4 sm:px-5" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-[16px] font-semibold text-ink">{note ? "编辑笔记" : "写笔记"}</h2>
        <button type="button" aria-label="关闭" onClick={onClose} className="ml-auto flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash">
          <IconX size={19} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-4 py-4 sm:px-5">
        {loading ? (
          <div className="flex justify-center py-10 text-ink-3"><Spinner size={22} /></div>
        ) : (
          <div className="flex flex-col gap-3">
            {conflict && (
              <div role="alert" className="rounded-2xl bg-warn-soft px-3.5 py-2.5 text-[14px] text-warn-text">
                {`${useApp.getState().site?.brandName || "TF AI"}或其他页面已修改笔记。上方保留了你的草稿。`}
                <button type="button" className="ml-2 underline" onClick={() => setConflict(false)}>用当前版本继续编辑</button>
              </div>
            )}
            <div>
              <label className="xz-label" htmlFor="note-title">标题</label>
              <input id="note-title" className="xz-input" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="笔记标题（最多 60 字）" />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="xz-label !mb-0" htmlFor="note-body">正文</label>
                <button type="button" className="rounded-lg px-2.5 py-1 text-[13px] text-ink-2 hover:bg-wash" onClick={() => setShowPreview((v) => !v)}>
                  {showPreview ? "继续编辑" : "笔记预览"}
                </button>
              </div>
              {showPreview ? (
                <div className="min-h-[16rem] rounded-xl bg-panel px-4 py-3">
                  <MarkdownHtml text={body || "（空）"} />
                </div>
              ) : (
                <textarea
                  id="note-body"
                  className="xz-input font-mono text-[14px]"
                  rows={12}
                  maxLength={5000}
                  placeholder="支持 Markdown 和公式"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              )}
              <div className="text-right text-[12px] text-ink-3">{body.length} / 5000</div>
            </div>
            <div>
              <div className="xz-label">标签</div>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <button key={t.id} type="button" className="xz-chip" aria-pressed={noteTags.includes(t.id)} onClick={() => toggleTag(t.id)}>
                    {t.title}
                  </button>
                ))}
                {tags.length === 0 && <span className="text-[13px] text-ink-3">暂无标签，可先在笔记本页新建。</span>}
              </div>
            </div>
            {sources.length > 0 && (
              <div>
                <div className="xz-label">出处</div>
                <ul className="flex flex-col gap-1">
                  {sources.map((s, i) => (
                    <li key={i} className="flex items-center gap-2 rounded-lg bg-panel px-3 py-1.5 text-[13.5px] text-ink-2">
                      <span className="min-w-0 flex-1 truncate">{sourceLabel(s)}</span>
                      <button type="button" className="rounded px-1.5 py-0.5 text-ink-3 hover:bg-wash" onClick={() => setSources((prev) => prev.filter((_, j) => j !== i))}>
                        移除
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t px-5 py-3" style={{ borderColor: "var(--line)" }}>
        <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
        <button type="button" disabled={busy || loading} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] text-on-accent disabled:opacity-50" onClick={save}>
          {busy ? "正在保存…" : "保存"}
        </button>
      </div>
    </Dialog>
  );
}
