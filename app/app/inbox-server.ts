import { inboxInfo } from "@research-desk/candidates/inbox";
import { NO_INBOX, type InboxInfo } from "./inbox-view";

/** 受信箱の情報。読めなくても（設定がまだ無いなど）、論文とニュースの画面は出す */
export function loadInboxInfo(): InboxInfo {
  try {
    return inboxInfo();
  } catch (e) {
    console.warn(`[inbox] 受信箱を読めませんでした: ${(e as Error).message}`);
    return NO_INBOX;
  }
}
