import {
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { create } from "zustand";
import { cls } from "../lib/format";
import { useToast } from "../store";
import { IconCheck, IconX } from "./icons";

export function Spinner({ size = 16, className, stroke = 2 }: { size?: number; className?: string; stroke?: number }) {
  return (
    <span
      className={cls("spin inline-block shrink-0 rounded-full border-current border-t-transparent", className)}
      style={{ width: size, height: size, borderWidth: stroke, borderStyle: "solid" }}
      aria-hidden="true"
    />
  );
}

// ---------------- Dialog ----------------

export function Dialog({
  open,
  onClose,
  variant = "center",
  label,
  children,
  className,
  panelRef,
}: {
  open: boolean;
  onClose: () => void;
  variant?: "center" | "wide" | "right" | "page";
  label?: string;
  children: ReactNode;
  className?: string;
  panelRef?: React.Ref<any>;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const panelCls =
    variant === "wide"
      ? "relative z-10 m-auto flex h-dvh max-h-dvh w-screen flex-col bg-canvas shadow-pop xz-pop sm:h-[min(46rem,calc(100dvh-3rem))] sm:w-[min(46rem,calc(100%-3rem))] sm:rounded-3xl"
      : variant === "right"
      ? "relative z-10 ml-auto flex h-dvh w-full flex-col bg-canvas shadow-pop xz-from-right sm:w-[min(40rem,100vw)]"
      : variant === "page"
      ? "relative z-10 m-0 flex h-dvh w-full flex-col overflow-hidden bg-canvas shadow-pop xz-pop sm:m-auto sm:h-[calc(100dvh-3rem)] sm:w-[min(46rem,calc(100%-3rem))] sm:rounded-3xl"
      : "relative z-10 m-auto max-h-[min(86dvh,calc(100dvh-2rem))] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto scroll-thin rounded-3xl bg-canvas p-5 shadow-pop xz-pop";
  return (
    <div className="fixed inset-0 z-50 flex" role="presentation">
      <div className="xz-fade absolute inset-0" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} className={cls(panelCls, className)}>
        {children}
      </div>
    </div>
  );
}

// ---------------- Popover menu ----------------

export function PopMenu({
  button,
  children,
  side = "bottom",
  align = "left",
  panelClassName,
  menuLabel,
  disabled,
  title,
}: {
  button: ReactNode;
  children: ReactNode;
  side?: "top" | "bottom";
  align?: "left" | "right" | "center";
  panelClassName?: string;
  menuLabel?: string;
  disabled?: boolean;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const trigger =
    isValidElement(button) && !disabled
      ? cloneElement(button as any, {
          onClick: (e: any) => {
            (button as any).props?.onClick?.(e);
            setOpen((v) => !v);
          },
          "aria-expanded": open,
        })
      : button;
  return (
    <div ref={wrapRef} className="relative inline-flex" title={title}>
      {trigger}
      {open && (
        <div
          role="menu"
          aria-label={menuLabel}
          className={cls(
            "xz-pop absolute z-40 min-w-[11rem] rounded-2xl bg-canvas p-1 shadow-pop",
            side === "top" ? "bottom-full mb-2" : "top-full mt-1",
            align === "right" ? "right-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "left-0",
            panelClassName
          )}
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("[data-keep-open]")) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  danger,
  disabled,
  className,
  keepOpen,
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
  keepOpen?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-label={ariaLabel}
      data-keep-open={keepOpen ? "" : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cls(
        "flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-[15px] hover:bg-wash disabled:opacity-50 disabled:hover:bg-transparent",
        danger ? "text-danger" : "text-ink",
        className
      )}
    >
      {children}
    </button>
  );
}

// ---------------- Checkbox / Switch ----------------

export function CheckCircle({ checked, size = 20, className }: { checked?: boolean; size?: number; className?: string }) {
  return (
    <span
      className={cls(
        "inline-flex shrink-0 items-center justify-center rounded-full border",
        checked ? "border-solid bg-solid text-on-solid" : "border-[color:var(--ink-4)] text-transparent",
        className
      )}
      style={{ width: size, height: size }}
    >
      <IconCheck size={size - 6} strokeWidth={2.6} />
    </span>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cls(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
        checked ? "bg-accent" : "bg-selected"
      )}
    >
      <span
        className={cls(
          "inline-block size-5 rounded-full bg-canvas shadow-sm transition-transform",
          checked ? "translate-x-[22px]" : "translate-x-[2px]"
        )}
      />
    </button>
  );
}

// ---------------- Toast host ----------------

export function ToastHost() {
  const toasts = useToast((s) => s.toasts);
  const dismiss = useToast((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[80] flex flex-col items-center gap-2 px-4">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cls(
            "xz-pop pointer-events-auto flex max-w-[92vw] items-center gap-3 rounded-2xl px-4 py-2.5 text-[14.5px] shadow-pop",
            t.danger ? "bg-danger text-on-danger" : "bg-solid text-on-solid"
          )}
        >
          <span className="break-words">{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="shrink-0 underline underline-offset-2 opacity-90 hover:opacity-100"
              onClick={() => {
                t.action!.onClick();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------------- Confirm ----------------

export function ConfirmDialog({
  open,
  title,
  message,
  confirmText = "确定",
  cancelText = "取消",
  danger,
  onCancel,
  onConfirm,
  children,
  busy,
}: {
  open: boolean;
  title?: string;
  message?: ReactNode;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
  busy?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onCancel} label={title}>
      <div className="flex flex-col gap-3 p-1">
        {title && <h2 className="text-[17px] font-semibold text-ink">{title}</h2>}
        {message && <div className="text-[15px] leading-relaxed text-ink-2 whitespace-pre-wrap">{message}</div>}
        {children}
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected"
            onClick={onCancel}
          >
            {cancelText}
          </button>
          <button
            type="button"
            disabled={busy}
            className={cls(
              "min-h-11 rounded-[10px] px-4 text-[15px] shadow-sm disabled:opacity-60",
              danger ? "bg-danger text-on-danger" : "bg-accent text-on-accent hover:bg-accent-hover"
            )}
            onClick={onConfirm}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------- Lightbox ----------------

interface LightboxState {
  src: string | null;
  alt?: string;
  show: (src: string, alt?: string) => void;
  close: () => void;
}
export const useLightbox = create<LightboxState>((set) => ({
  src: null,
  alt: undefined,
  show: (src, alt) => set({ src, alt }),
  close: () => set({ src: null, alt: undefined }),
}));

export function LightboxHost() {
  const src = useLightbox((s) => s.src);
  const alt = useLightbox((s) => s.alt);
  const close = useLightbox((s) => s.close);
  useEffect(() => {
    if (!src) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [src, close]);
  if (!src) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center" role="dialog" aria-label="查看图片">
      <div className="xz-fade absolute inset-0 bg-black/80" onClick={close} />
      <img src={src} alt={alt || "图片"} className="xz-pop relative z-10 max-h-[88dvh] max-w-[92vw] rounded-2xl object-contain shadow-pop" />
      <button
        type="button"
        aria-label="关闭图片"
        onClick={close}
        className="absolute right-4 top-4 z-20 flex size-11 items-center justify-center rounded-full bg-canvas text-ink shadow-pop hover:bg-wash"
      >
        <IconX size={20} />
      </button>
    </div>
  );
}
