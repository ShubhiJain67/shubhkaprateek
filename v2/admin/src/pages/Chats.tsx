// A deal / brand / agency history with its chats merged in, so first message → deal → content → paid reads as one timeline.
import { History } from "../ui/ui";
import { mergeHistory, useChatLines } from "./Leads";
export function ChatHistory({ q, entity, lines, note }: { q: string; entity: string; lines: any[]; note?: string }) {
  const chat = useChatLines(q);
  return <History entity={entity} lines={mergeHistory(lines, chat)} note={note} />;
}
