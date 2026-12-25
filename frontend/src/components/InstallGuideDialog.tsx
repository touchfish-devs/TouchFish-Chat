import type { ReactNode } from "react";
import type { InstallWay } from "../lib/install";
import { Dialog } from "./ui";

function ShareGlyph() {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="mx-0.5 inline-block -translate-y-px align-middle"
    >
      <path d="M8.5 9.5H7A1.5 1.5 0 0 0 5.5 11v8A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 17 9.5h-1.5M12 14V3.5M8.5 7 12 3.5 15.5 7" />
    </svg>
  );
}

interface Guide {
  lead: string;
  steps: ReactNode[];
  after?: string;
}

function guideFor(way: InstallWay, brandName: string): Guide {
  if (way === "ios") {
    return {
      lead: "在 Safari 中",
      steps: [
        <>
          点「分享」按钮
          <ShareGlyph />
          （iPhone 在屏幕下方，iPad 在右上角）
        </>,
        "下滑选「添加到主屏幕」",
        "点右上角「添加」",
      ],
      after: `从主屏幕打开「${brandName}」时不显示地址栏。首次打开可能需要重新登录。`,
    };
  }
  if (way === "inapp") {
    return {
      lead: "微信、QQ 内无法添加，请先在浏览器中打开。",
      steps: ["点右上角「···」", "选「在浏览器打开」", "在浏览器的账号菜单中选择「添加到桌面」"],
    };
  }
  if (way === "oppo") {
    return {
      lead: "OPPO 自带浏览器不支持直接安装，可添加桌面书签。",
      steps: ["点屏幕底部中央的「≡」", "点「添加书签」", "选「桌面书签」"],
      after:
        "如无「桌面书签」选项，先添加书签，再在「书签」中长按并选择「添加到桌面」。首次操作可能需要允许「创建桌面快捷方式」。桌面书签仍在浏览器中打开。如需无地址栏的独立窗口，可用 Chrome 或 Edge 打开本站，选择「添加到桌面」。",
    };
  }
  return {
    lead: "打开浏览器右上角或底部的菜单（「⋮」或「≡」）",
    steps: ["选「添加到桌面」「添加到主屏幕」或「安装应用」", "按提示确认"],
    after:
      "华为、小米、OPPO、vivo 自带浏览器首次添加时，可能需要允许「创建桌面快捷方式」。电脑上可点击 Chrome 或 Edge 地址栏右侧的安装图标。",
  };
}

export function InstallGuideDialog({
  open,
  way,
  brandName,
  onClose,
}: {
  open: boolean;
  way: InstallWay;
  brandName: string;
  onClose: () => void;
}) {
  const guide = guideFor(way === "installed" || way === "prompt" ? "menu" : way, brandName);
  return (
    <Dialog open={open} onClose={onClose} label="添加到桌面">
      <div className="p-1">
        <h2 className="text-[17px] font-semibold text-ink">添加到桌面</h2>
        <p className="mt-2 text-[15px] text-ink-2">{guide.lead}</p>
        <ol className="mt-3 flex flex-col gap-2.5">
          {guide.steps.map((step, i) => (
            <li key={i} className="flex gap-3 text-[15px] leading-relaxed text-ink">
              <span
                aria-hidden="true"
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sunken text-[13px] font-medium text-ink-2 tabular-nums"
              >
                {i + 1}
              </span>
              <span className="min-w-0 pt-px">{step}</span>
            </li>
          ))}
        </ol>
        {guide.after ? <p className="mt-4 text-[14px] leading-relaxed text-ink-3">{guide.after}</p> : null}
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] font-medium text-on-accent hover:bg-accent-hover"
          >
            知道了
          </button>
        </div>
      </div>
    </Dialog>
  );
}
