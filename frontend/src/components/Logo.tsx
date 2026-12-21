import { useEffect, useState } from "react";
import { cls } from "../lib/format";
import { useApp } from "../store";

export function Logo({
  size = 28,
  className,
  blinkOnHover = true,
  thinking = false,
}: {
  size?: number;
  className?: string;
  blinkOnHover?: boolean;
  thinking?: boolean;
}) {
  const iconUrl = useApp((s) => s.site?.brandIconUrl || "");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [iconUrl]);
  if (iconUrl && !failed) {
    return (
      <img
        src={iconUrl}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={cls("shrink-0 object-contain", className)}
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={cls(className)}
    >
      <rect x="1.5" y="1.5" width="29" height="29" rx="7.5" fill="currentColor" fillOpacity="0.08" />
      <circle cx="16" cy="16" r="10.2" fill="none" stroke="currentColor" strokeWidth="2.4" />
      <circle cx="16" cy="11.4" r="1.75" fill="currentColor" />
      <path d="M16 15.4v7.8" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}
