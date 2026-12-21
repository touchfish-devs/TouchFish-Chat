import { useEffect, useMemo, useState } from "react";
import { api, downloadFile, fileUrl } from "../api/client";
import { cls, fmtDate, fmtSize } from "../lib/format";
import { toast, useApp } from "../store";
import { ConfirmDialog, Dialog, Spinner } from "./ui";
import { IconDownload, IconFolder, IconRefresh, IconTrash, IconX } from "./icons";

interface FileEntry {
  path: string;
  size: number;
  updatedAt: number;
  mimeType?: string;
}

const GROUPS: { key: string; title: string; desc: string; prefix: string }[] = [
  { key: "docs", title: "学习文档", desc: "讲解、笔记整理", prefix: "docs/" },
  { key: "print", title: "打印件", desc: "练习题面", prefix: "output/print/" },
  { key: "exports", title: "导出", desc: "PDF、压缩包、对照件", prefix: "output/exports/" },
  { key: "uploads", title: "上传", desc: "发给助手的照片和 PDF", prefix: "uploads/" },
  { key: "projects", title: "项目资料", desc: "项目里的共享文件", prefix: "projects/" },
];

export function FilesPanel() {
  const open = useApp((s) => s.filesOpen);
  const setUi = useApp((s) => s.setUi);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState<FileEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");

  const load = async () => {
    setLoading(true);
    try {
      const data = await api<FileEntry[]>("/api/files?dir=&recursive=1");
      setFiles((data || []).filter((f) => f.path && !f.path.split("/").some((s) => s.startsWith("."))));
    } catch (e: any) {
      toast(e?.message || "加载文件失败", { danger: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) load();
  }, [open]);

  const grouped = useMemo(() => {
    const buckets: Record<string, FileEntry[]> = {};
    for (const f of files) {
      const g = GROUPS.find((x) => f.path.startsWith(x.prefix));
      const key = g ? g.key : "other";
      (buckets[key] ||= []).push(f);
    }
    return buckets;
  }, [files]);

  const totalSize = files.reduce((a, f) => a + (f.size || 0), 0);

  const doDelete = async () => {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    try {
      await api(`/api/files?path=${encodeURIComponent(target.path)}`, { method: "DELETE" });
      setFiles((prev) => prev.filter((f) => f.path !== target.path));
    } catch (e: any) {
      toast(e?.message || "删除失败", { danger: true });
    }
  };

  const exportPdf = async (f: FileEntry) => {
    setBusy(f.path);
    try {
      const res = await api<{ path: string }>("/api/export", { body: { path: f.path, format: "pdf" } });
      toast("已导出 PDF");
      downloadFile(res.path);
      await load();
    } catch (e: any) {
      toast(e?.message || "导出失败", { danger: true });
    } finally {
      setBusy(null);
    }
  };

  if (!open) return null;
  const renderRow = (f: FileEntry, i: number) => {
    const name = f.path.split("/").pop() || f.path;
    const isMd = /\.(md|markdown)$/i.test(name);
    return (
      <li key={f.path} className="flex items-center gap-2 rounded-xl px-2 py-2 hover:bg-wash">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-panel text-[10px] font-bold uppercase text-ink-3">
          {(name.split(".").pop() || "file").slice(0, 4)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] text-ink">{name}</span>
          <span className="block truncate text-[12.5px] text-ink-3">/{f.path} · {fmtSize(f.size)} · {fmtDate(f.updatedAt)}</span>
        </span>
        <a
          href={fileUrl(f.path, true)}
          download={name}
          title={`下载 ${name}`}
          aria-label={`下载 ${name}`}
          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-selected"
        >
          <IconDownload size={17} />
        </a>
        {isMd && (
          <button
            type="button"
            title="导出 PDF"
            onClick={() => exportPdf(f)}
            disabled={busy === f.path}
            className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-[13px] text-ink-2 hover:bg-selected"
          >
            {busy === f.path ? <Spinner size={13} /> : null} 导出 PDF
          </button>
        )}
        <button
          type="button"
          title="删除文件"
          aria-label={`删除文件 ${name}`}
          onClick={() => setDeleting(f)}
          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger"
        >
          <IconTrash size={16} />
        </button>
      </li>
    );
  };

  return (
    <Dialog open onClose={() => setUi({ filesOpen: false })} variant="right" label="我的文件">
      <div className="flex h-14 shrink-0 items-center gap-1 border-b px-3" style={{ borderColor: "var(--line)" }}>
        <IconFolder size={19} className="ml-1 text-ink-2" />
        <h2 className="text-[16px] font-semibold text-ink">我的文件</h2>
        <span className="ml-2 text-[13px] text-ink-3">已用 {fmtSize(totalSize)}</span>
        <button type="button" title="刷新" aria-label="刷新" onClick={load} className="ml-auto flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash">
          {loading ? <Spinner size={16} /> : <IconRefresh size={18} />}
        </button>
        <button
          type="button"
          title="关闭"
          aria-label="关闭"
          onClick={() => setUi({ filesOpen: false })}
          className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
        >
          <IconX size={19} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-3 py-3">
        {files.length === 0 && !loading ? (
          <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
            <IconFolder size={34} className="text-ink-4" />
            <p className="mt-2 text-[15px] text-ink-2">这里还没有文件。</p>
            <p className="text-[13.5px] text-ink-3">{`${brandName}生成的讲义、打印件和导出的 PDF 会出现在这里。`}</p>
          </div>
        ) : (
          <>
            {GROUPS.map((g) => {
              const list = grouped[g.key];
              if (!list || !list.length) return null;
              return (
                <section key={g.key} className="mb-3">
                  <div className="flex items-baseline gap-2 px-2 pb-1 pt-1.5">
                    <h3 className="text-[13.5px] font-medium text-ink-2">{g.title}</h3>
                    <span className="text-[12px] text-ink-3">{g.desc} · {list.length}</span>
                  </div>
                  <ul className="flex flex-col">{list.map(renderRow)}</ul>
                </section>
              );
            })}
            {grouped.other && grouped.other.length > 0 && (
              <section className="mb-3">
                <div className="px-2 pb-1 pt-1.5">
                  <h3 className="text-[13.5px] font-medium text-ink-2">其他</h3>
                </div>
                <ul className="flex flex-col">{grouped.other.map(renderRow)}</ul>
              </section>
            )}
          </>
        )}
      </div>
      <ConfirmDialog
        open={!!deleting}
        title="删除这个文件？"
        message={deleting ? `/${deleting.path}\n删除后你和模型都将无法再访问这个文件。删除不可撤销。` : ""}
        confirmText="删除"
        danger
        onCancel={() => setDeleting(null)}
        onConfirm={doDelete}
      />
    </Dialog>
  );
}
