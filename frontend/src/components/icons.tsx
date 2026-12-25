import type { CSSProperties } from "react";

interface IconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
  strokeWidth?: number;
}

function make(path: React.ReactNode, opts: { fill?: boolean } = {}) {
  return function Icon({ size = 20, className, style, strokeWidth = 1.9 }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={opts.fill ? "currentColor" : "none"}
        stroke={opts.fill ? "none" : "currentColor"}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        style={style}
        aria-hidden="true"
        focusable="false"
      >
        {path}
      </svg>
    );
  };
}

export const IconPanelLeft = make(<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>);
export const IconPanelLeftOpen = make(<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16M12.5 9.5 15 12l-2.5 2.5" /></>);
export const IconSearch = make(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>);
export const IconPlus = make(<path d="M12 5v14M5 12h14" />);
export const IconX = make(<path d="M6 6l12 12M18 6 6 18" />);
export const IconCheck = make(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const IconCheckCircle = make(<><circle cx="12" cy="12" r="9" /><path d="m8.5 12.3 2.4 2.4 4.6-5" /></>);
export const IconCircle = make(<circle cx="12" cy="12" r="8.5" />);
export const IconArrowUp = make(<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />);
export const IconArrowRight = make(<path d="M5 12h14M13 6l6 6-6 6" />);
export const IconArrowLeft = make(<path d="M19 12H5M11 6l-6 6 6 6" />);
export const IconChevronRight = make(<path d="m9 5 7 7-7 7" />);
export const IconChevronDown = make(<path d="m5 9 7 7 7-7" />);
export const IconChevronLeft = make(<path d="m15 5-7 7 7 7" />);
export const IconArrowDown = make(<path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" />);
export const IconStop = make(<rect x="6" y="6" width="12" height="12" rx="2.5" />, { fill: true });
export const IconPaperclip = make(<path d="m20 11.5-7.8 7.8a5 5 0 0 1-7.1-7.1l8.2-8.2a3.4 3.4 0 0 1 4.8 4.8l-8.2 8.2a1.8 1.8 0 0 1-2.5-2.5l7.4-7.4" />);
export const IconImage = make(<><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="m4 17 4.5-4.5 3.5 3.5 3-2.5 5 4.5" /></>);
export const IconCamera = make(<><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.2-1.8h5.4L15.9 6h1.6A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" /><circle cx="12" cy="12.3" r="3.2" /></>);
export const IconFolder = make(<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6l2 2.2H18a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19.2H6a2.5 2.5 0 0 1-2.5-2.5z" />);
export const IconFolderPlus = make(<><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6l2 2.2H18a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19.2H6a2.5 2.5 0 0 1-2.5-2.5z" /><path d="M12 11v5M9.5 13.5h5" /></>);
export const IconBook = make(<><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v15.5H6.5A2.5 2.5 0 0 0 4 22z" /><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /></>);
export const IconNotebook = make(<><rect x="4.5" y="3.5" width="15" height="17" rx="2.5" /><path d="M8.5 3.5v17M12 8h4M12 12h4" /></>);
export const IconCards = make(<><rect x="3.5" y="7" width="12.5" height="13" rx="2.5" /><path d="M8 4h9a3 3 0 0 1 3 3v9" /></>);
export const IconBell = make(<><path d="M6 10a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6z" /><path d="M10 19.5a2.2 2.2 0 0 0 4 0" /></>);
export const IconSun = make(<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19" /></>);
export const IconMoon = make(<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />);
export const IconCopy = make(<><rect x="8.5" y="8.5" width="11" height="12" rx="2.5" /><path d="M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5" /></>);
export const IconTrash = make(<><path d="M4.5 6.5h15M9.5 6.5V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7M6.5 6.5l.8 12.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8l.8-12.2M10 10.5v6M14 10.5v6" /></>);
export const IconPencil = make(<><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8.5 18.5z" /><path d="m14 6.5 3.5 3.5" /></>);
export const IconTag = make(<><path d="M3.5 12.2V5.5A2 2 0 0 1 5.5 3.5h6.7L21 12.3 12.3 21z" /><circle cx="8.3" cy="8.3" r="1.4" /></>);
export const IconClock = make(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const IconShare = make(<><circle cx="6" cy="12" r="2.5" /><circle cx="17.5" cy="5.5" r="2.5" /><circle cx="17.5" cy="18.5" r="2.5" /><path d="m8.2 10.8 7.1-4M8.2 13.2l7.1 4" /></>);
export const IconSettings = make(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>);
export const IconLogout = make(<><path d="M9 4.5H6A2.5 2.5 0 0 0 3.5 7v10A2.5 2.5 0 0 0 6 19.5h3" /><path d="M14.5 7.5 19 12l-4.5 4.5M19 12H9" /></>);
export const IconMore = make(<><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" /></>);
export const IconDownload = make(<><path d="M12 4v11M7 10.5l5 5 5-5M4.5 19.5h15" /></>);
export const IconRefresh = make(<><path d="M20 11.5A8 8 0 0 0 6.2 6.2L4 8.5" /><path d="M4 4v4.5h4.5M4 12.5a8 8 0 0 0 13.8 5.3L20 15.5" /><path d="M20 20v-4.5h-4.5" /></>);
export const IconQuote = make(<><path d="M9.5 6.5c-2.8.9-4.5 3.2-4.5 6.3V18h5.4v-5.4H7.6c.1-1.6.9-2.7 2.5-3.4zM18.9 6.5c-2.8.9-4.5 3.2-4.5 6.3V18h5.4v-5.4H17c.1-1.6.9-2.7 2.5-3.4z" /></>);
export const IconHighlighter = make(<><path d="m14.5 4.5 5 5L10 19H5v-5z" /><path d="M12 7l5 5M4 21h16" /></>);
export const IconComment = make(<><path d="M4 6A2.5 2.5 0 0 1 6.5 3.5h11A2.5 2.5 0 0 1 20 6v8a2.5 2.5 0 0 1-2.5 2.5H12l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 14z" /></>);
export const IconThumbUp = make(<><path d="M7.5 10.5 11 4.5a2 2 0 0 1 3.7 1.2l-.6 3.8h4.2a2 2 0 0 1 2 2.4l-1.2 6a2 2 0 0 1-2 1.6H7.5z" /><rect x="3.5" y="10.5" width="4" height="9.5" rx="1.2" /></>);
export const IconThumbDown = make(<><path d="M16.5 13.5 13 19.5a2 2 0 0 1-3.7-1.2l.6-3.8H5.7a2 2 0 0 1-2-2.4l1.2-6a2 2 0 0 1 2-1.6h9.6z" /><rect x="16.5" y="4" width="4" height="9.5" rx="1.2" /></>);
export const IconGlobe = make(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5z" /></>);
export const IconCode = make(<><path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5M13.5 4l-3 16" /></>);
export const IconSpark = make(<path d="M12 3.5 13.8 9l5.7 1.5-5.7 1.5L12 17.5 10.2 12 4.5 10.5 10.2 9zM19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7z" />);
export const IconPraise = make(<><path d="M12 3.5c1 2.6.7 4.6-.7 6.3-1.2 1.4-1.8 2.8-1.3 4.7L12 16l2-1.5c.5-1.9-.1-3.3-1.3-4.7-1.4-1.7-1.7-3.7-.7-6.3z" /><path d="M5.5 13.5c1.8 1 2.6 2 2.8 3.6M18.5 13.5c-1.8 1-2.6 2-2.8 3.6M4 19.5c2.4-1 5.2-1.4 8-1.4s5.6.4 8 1.4" /></>);
export const IconFolderOpen = make(<path d="M3.5 6.5A2 2 0 0 1 5.5 4.5h3.8l2 2.2h6.2a2 2 0 0 1 2 2V10H6.8a2 2 0 0 0-1.9 1.4L3.5 16.5zM6.6 10h14l-2.2 7.4a2 2 0 0 1-1.9 1.4H4.4z" />);
export const IconWarn = make(<><path d="M12 4 21 19.5H3z" /><path d="M12 10v4.5M12 17.2v.1" /></>);
export const IconMonitor = make(<><rect x="3.5" y="4.5" width="17" height="12" rx="2.5" /><path d="M8.5 20h7M12 16.5V20" /></>);
export const IconFullscreen = make(<><path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15" /></>);
export const IconMinimize = make(<><path d="M9 4.5V9H4.5M19.5 9H15V4.5M15 19.5V15h4.5M4.5 15H9v4.5" /></>);
export const IconShot = make(<><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" /><path d="M4 12h16" /></>);
export const IconPause = make(<><rect x="6.5" y="5" width="4" height="14" rx="1.2" /><rect x="13.5" y="5" width="4" height="14" rx="1.2" /></>);
export const IconEye = make(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>);
export const IconLayers = make(<><path d="m12 3.5 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>);
export const IconBookOpen = make(<><path d="M12 6c-2-1.5-4.5-2-8-2v14c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V4c-3.5 0-6 .5-8 2z" /><path d="M12 6v14" /></>);
export const IconCpu = make(<><rect x="6" y="6" width="12" height="12" rx="2.5" /><path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5" /></>);
export const IconShield = make(<><path d="M12 3.5 19.5 6v6c0 4.4-3 7.7-7.5 9-4.5-1.3-7.5-4.6-7.5-9V6z" /><path d="m9 12 2.2 2.2L15.4 10" /></>);
export const IconSend = make(<path d="M4 12 20 4l-4.5 16-4-6.5z" />);
export const IconInstall = make(<><rect x="5.5" y="2.5" width="13" height="19" rx="2.5" /><path d="M12 6.5v7M9.2 10.8 12 13.6l2.8-2.8M9.5 18h5" /></>);

export const IconEdit = IconPencil;
