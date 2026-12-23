import { useApp } from "../store";
import { MarkdownHtml } from "./AssistantBlocks";
import { IconX } from "./icons";
import { Dialog } from "./ui";

export function TermsDialog() {
  const open = useApp((s) => s.termsOpen);
  const setUi = useApp((s) => s.setUi);
  const terms = useApp((s) => s.site?.terms || "");
  if (!terms.trim()) return null;
  return (
    <Dialog open={open} onClose={() => setUi({ termsOpen: false })} variant="page" label="用户协议">
      <div className="flex shrink-0 items-center gap-2 border-b px-5 py-3" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-[18px] font-semibold text-ink">用户协议</h2>
        <button
          type="button"
          aria-label="关闭"
          title="关闭"
          onClick={() => setUi({ termsOpen: false })}
          className="ml-auto flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
        >
          <IconX size={19} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 py-4 text-[15px] leading-relaxed text-ink">
        <MarkdownHtml text={terms} />
      </div>
    </Dialog>
  );
}
