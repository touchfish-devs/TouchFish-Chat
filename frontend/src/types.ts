export interface User {
  username: string;
  displayName: string;
  role: "admin" | "student";
  balance: number;
  createdAt: number;
  guideRead: number;
  email?: string;
  emailVerified?: boolean;
}

export interface ModelInfo {
  id: string;
  label: string;
  defaultEffort?: string;
  lockedEffort?: string;
  supportsReasoning?: boolean;
}

export interface ModePolicy {
  defaultModel: string;
  defaultEffort: string;
  lockedModel?: string;
  lockedEffort?: string;
}

export interface Chat {
  id: string;
  title: string;
  mode: string;
  groupId?: string | null;
  doneAt?: number | null;
  model?: string;
  effort?: string;
  createdAt: number;
  updatedAt: number;
  working?: boolean;
  snippet?: { role: string; text: string };
}

export interface Group {
  id: string;
  title: string;
  collapsed: boolean;
  isProject: boolean;
  projectNotes?: string;
}

export interface MsgPart {
  type: string;
  [key: string]: any;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  parts: MsgPart[];
  metadata?: any;
  parentId?: string | null;
  createdAt?: number;
}

export interface ChatDetail {
  chat: Chat;
  messages: Message[];
  branches: Record<string, string[]>;
  usage?: UsageTotals;
}

export interface UsageTotals {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cache_miss_tokens: number;
  cost_micro: number;
  charged_micro: number;
  calls: number;
}

export interface Tag {
  id: string;
  title: string;
}

export interface ManualBlock {
  type: "para" | "card" | "cards";
  text?: string;
  title?: string;
  items?: { title: string; text: string }[];
}

export interface ManualTab {
  title: string;
  blocks: ManualBlock[];
}

export interface SiteInfo {
  brandName: string;
  brandIconUrl: string;
  manual: { tabs: ManualTab[] };
  terms?: string;
  recharge?: { enabled: boolean; note: string };
}
