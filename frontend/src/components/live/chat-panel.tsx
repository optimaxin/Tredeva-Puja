"use client";

import { SendIcon, ShieldAlertIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/field";
import {
  CHAT_BODY_MAX,
  type ChatMessage,
  type ConversationApi,
} from "@/lib/api/conversation";
import { formatTimeIst } from "@/lib/bookings/time";
import { cn } from "@/lib/utils";
import { useChat } from "./use-chat";

/** True for the sender's own flagged message: they see it unmasked, plus the gentle notice. */
export const showsContactNotice = (m: ChatMessage): boolean =>
  m.mine && (m.flagged || m.notice !== undefined);

function Bubble({ message, partyName }: { message: ChatMessage; partyName: string }) {
  const t = useTranslations("live.chat");
  const locale = useLocale();
  return (
    <li
      className={cn("flex flex-col gap-1", message.mine ? "items-end" : "items-start")}
      data-testid={`chat-message-${message.id}`}
    >
      <span className="type-body-sm text-ctx-muted">
        {message.mine ? t("you") : partyName} · {formatTimeIst(message.createdAt, locale)}
      </span>
      <p
        className={cn(
          "max-w-[85%] rounded-lg border px-4 py-2 type-body [overflow-wrap:anywhere] whitespace-pre-wrap",
          message.mine
            ? "border-gold/40 bg-gold/15 text-ctx-heading"
            : "border-ctx-line bg-cream text-ctx-body",
          message.purged && "text-ctx-muted italic",
        )}
      >
        {message.purged || message.body === null ? t("removed") : message.body}
      </p>
      {!message.mine && message.masked ? (
        <span className="type-body-sm text-ctx-muted">{t("maskedNote")}</span>
      ) : null}
      {showsContactNotice(message) ? (
        <p
          role="note"
          className="flex max-w-[85%] items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink"
        >
          <ShieldAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t("contactNotice")}
        </p>
      ) : null}
    </li>
  );
}

function Composer({
  onSend,
  sending,
}: {
  onSend: (text: string) => Promise<boolean>;
  sending: boolean;
}) {
  const t = useTranslations("live.chat");
  const [text, setText] = useState("");
  const left = CHAT_BODY_MAX - text.length;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!text.trim() || sending) return;
    if (await onSend(text)) setText("");
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor="chat-input" className="sr-only">
        {t("label")}
      </label>
      <Textarea
        id="chat-input"
        value={text}
        maxLength={CHAT_BODY_MAX}
        rows={2}
        className="min-h-20"
        placeholder={t("placeholder")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="flex items-center justify-between gap-3">
        <span className="type-body-sm text-ctx-muted">
          {left <= 100 ? t("charsLeft", { count: left }) : t("rules")}
        </span>
        <Button
          type="submit"
          size="sm"
          variant="primary-light"
          loading={sending}
          loadingLabel={t("sending")}
          disabled={!text.trim()}
        >
          <SendIcon aria-hidden="true" className="size-4" />
          {t("send")}
        </Button>
      </div>
    </form>
  );
}

/**
 * In-booking chat, shared by the customer and the pandit (only `api` and `partyName` differ).
 * Messages sit in a polite live region; the recipient's copy of a message with contact details
 * arrives masked from the server, the sender sees theirs plus a gentle notice. Once the
 * conversation closes it stays readable and the composer is replaced by a closed note.
 */
export function ChatPanel({
  bookingId,
  api,
  chatOpen,
  partyName,
}: {
  bookingId: string;
  api: Pick<ConversationApi, "messages" | "send">;
  chatOpen: boolean;
  /** Who the other person is (first name, or a role label). */
  partyName: string;
}) {
  const t = useTranslations("live.chat");
  const describe = useIdentityErrorMessage();
  const chat = useChat(bookingId, api, chatOpen);
  const logRef = useRef<HTMLDivElement>(null);
  const count = chat.messages.length;

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  return (
    <Card className="flex flex-col gap-4" data-testid="chat-panel">
      <h2 className="type-h3 text-ctx-heading">{t("title", { name: partyName })}</h2>
      {chat.loadError ? (
        <ErrorNotice>
          {t("loadError")} {describe(chat.loadError)}
        </ErrorNotice>
      ) : null}
      {chat.hasMore ? (
        <Button
          variant="secondary-light"
          size="sm"
          className="self-center"
          onClick={() => void chat.loadMore()}
          loading={chat.loadingMore}
          loadingLabel={t("loadingEarlier")}
        >
          {t("loadEarlier")}
        </Button>
      ) : null}
      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={t("logLabel")}
        className="max-h-96 min-h-24 overflow-y-auto"
      >
        <ul className="flex flex-col gap-3">
          {chat.messages.map((m) => (
            <Bubble key={m.id} message={m} partyName={partyName} />
          ))}
        </ul>
      </div>
      {!chat.loading && count === 0 ? (
        <p className="type-body-sm text-ctx-muted">{t("empty")}</p>
      ) : null}
      {chat.sendError ? <ErrorNotice>{describe(chat.sendError)}</ErrorNotice> : null}
      {chat.open ? (
        <Composer onSend={chat.send} sending={chat.sending} />
      ) : (
        <p
          role="status"
          className="rounded-lg border border-ctx-line bg-cream p-3 type-body-sm text-ctx-body"
          data-testid="chat-closed"
        >
          {t("closed")}
        </p>
      )}
    </Card>
  );
}
