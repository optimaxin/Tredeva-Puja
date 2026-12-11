import * as Crypto from "expo-crypto";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, KeyboardAvoidingView, Platform, Text, TextInput, View } from "react-native";
import { isApiError, radii, spacing } from "@tredeva/shared";
import { RealtimeError, useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type ChatMessage } from "../../api";
import { formatWhen } from "../../components/offer-card";
import { Banner, BigButton, Body, Loading } from "../../components/ui";
import { useCat } from "../../hooks/use-cat";
import { useBookingRoom, useIsLive, useRealtimeClient, useRealtimeEvent } from "../../hooks/use-realtime";
import { identityErrorKey } from "../../lib/portal/errors";
import { CHAT_BODY_MAX, CHAT_PAGE, CHAT_POLL_MS, canSend, charsLeft, isTransportFailureCode, mergeMessages, showsContactNotice } from "../../lib/portal/chat";

/**
 * Booking chat with the customer (parity with the web ChatPanel/useChat): history over HTTP, live messages over the
 * socket (HTTP polling every 8 s while it is down), send over the socket with an HTTP fallback that reuses the same
 * clientId so a retry never duplicates. A closed conversation stays readable.
 */
export default function ChatScreen() {
  const { bookingId = "", name = "" } = useLocalSearchParams<{ bookingId: string; name?: string }>();
  const theme = useTheme();
  const { c, err, locale } = useCat();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const client = useRealtimeClient();
  const live = useIsLive();
  useBookingRoom(bookingId);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [serverOpen, setServerOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendCode, setSendCode] = useState<string | null>(null);
  const [text, setText] = useState("");
  const loadedOnce = useRef(false);
  const list = useRef<FlatList<ChatMessage>>(null);
  const party = name || c("jobs.detail.customer");

  const readFirstPage = useCallback(async () => {
    const page = await api.chatMessages(bookingId, { limit: CHAT_PAGE });
    setMessages((m) => mergeMessages(m, page.items));
    setServerOpen(page.open);
    if (!loadedOnce.current) setCursor(page.nextCursor);
    loadedOnce.current = true;
  }, [api, bookingId]);

  useEffect(() => {
    let cancelled = false;
    loadedOnce.current = false;
    readFirstPage().then(
      () => !cancelled && (setLoading(false), setLoadError(null)),
      (e: unknown) => !cancelled && (setLoading(false), setLoadError(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [readFirstPage]);

  // Polling fallback while the socket is down, plus one catch-up read when it comes back after a gap.
  const wasLive = useRef(live);
  useEffect(() => {
    if (!serverOpen || loading) return;
    if (live) {
      if (!wasLive.current) void readFirstPage().catch(() => undefined);
      wasLive.current = true;
      return;
    }
    wasLive.current = false;
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void readFirstPage().catch(() => undefined);
    }, CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [live, serverOpen, loading, readFirstPage]);

  useRealtimeEvent("chat.message", (m) => {
    if (m.bookingId === bookingId) setMessages((all) => mergeMessages(all, [m]));
  });
  useRealtimeEvent("chat.closed", (e) => {
    if (e.bookingId === bookingId) setServerOpen(false);
  });

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await api.chatMessages(bookingId, { cursor, limit: CHAT_PAGE });
      setMessages((m) => mergeMessages(m, page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      setLoadError(e);
    } finally {
      setLoadingMore(false);
    }
  }

  async function submit() {
    const body = text.trim();
    if (!canSend(text) || sending) return;
    const clientId = Crypto.randomUUID();
    setSending(true);
    setSendCode(null);
    try {
      let stored: ChatMessage;
      try {
        stored = live ? await client.sendChat<ChatMessage>(bookingId, body, clientId) : await api.chatSend(bookingId, body, clientId);
      } catch (e) {
        if (!(e instanceof RealtimeError) || !isTransportFailureCode(e.code)) throw e;
        stored = await api.chatSend(bookingId, body, clientId);
      }
      setMessages((m) => mergeMessages(m, [stored]));
      setText("");
    } catch (e) {
      // Socket acks carry { error: { code } }: show them with the same identityErrors table as HTTP errors.
      const code = e instanceof RealtimeError ? e.code : isApiError(e) ? e.code : undefined;
      if (code === "CHAT_CLOSED") setServerOpen(false);
      setSendCode(code ?? "UNKNOWN");
    } finally {
      setSending(false);
    }
  }

  const sendMessage = sendCode ? c(identityErrorKey(sendCode)) : null;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90} style={{ flex: 1, backgroundColor: theme.background }}>
      <Stack.Screen options={{ title: c("live.chat.title", { name: party }) }} />
      {loading ? <Loading label={c("pandit.loading")} /> : null}
      <FlatList
        ref={list}
        accessibilityLabel={c("live.chat.logLabel")}
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: spacing.lg, flexGrow: 1 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        ListHeaderComponent={
          <View>
            {loadError ? <Banner tone="error">{`${c("live.chat.loadError")} ${err(loadError)}`}</Banner> : null}
            {cursor ? <BigButton variant="secondary" label={c("live.chat.loadEarlier")} busy={loadingMore} onPress={() => void loadMore()} /> : null}
          </View>
        }
        ListEmptyComponent={loading ? undefined : <Body muted>{c("live.chat.empty")}</Body>}
        renderItem={({ item: m }) => (
          <View style={{ alignItems: m.mine ? "flex-end" : "flex-start", marginBottom: spacing.md }}>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>
              {m.mine ? c("live.chat.you") : party} · {formatWhen(m.createdAt, locale)}
            </Text>
            <View
              style={{
                maxWidth: "85%",
                borderRadius: radii.lg,
                borderWidth: 1,
                borderColor: m.mine ? theme.accent : theme.border,
                backgroundColor: m.mine ? theme.surface : "transparent",
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.sm,
              }}
            >
              <Text style={{ color: m.purged || m.body === null ? theme.textMuted : theme.text, fontSize: 17, fontStyle: m.purged ? "italic" : "normal" }}>
                {m.purged || m.body === null ? c("live.chat.removed") : m.body}
              </Text>
            </View>
            {!m.mine && m.masked ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{c("live.chat.maskedNote")}</Text> : null}
            {showsContactNotice(m) ? <Banner tone="info">{c("live.chat.contactNotice")}</Banner> : null}
          </View>
        )}
      />
      <View style={{ padding: spacing.lg, borderTopWidth: 1, borderTopColor: theme.border, backgroundColor: theme.surface }}>
        {sendMessage ? <Banner tone="error">{sendMessage}</Banner> : null}
        {serverOpen ? (
          <>
            <TextInput
              accessibilityLabel={c("live.chat.label")}
              placeholder={c("live.chat.placeholder")}
              placeholderTextColor={theme.textMuted}
              value={text}
              onChangeText={setText}
              maxLength={CHAT_BODY_MAX}
              multiline
              style={{ minHeight: 56, maxHeight: 140, fontSize: 18, color: theme.text, borderColor: theme.border, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.lg, backgroundColor: theme.background, marginBottom: spacing.sm }}
            />
            <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.sm }}>
              {charsLeft(text) <= 100 ? c("live.chat.charsLeft", { count: charsLeft(text) }) : c("live.chat.rules")}
            </Text>
            <BigButton label={c("live.chat.send")} busy={sending} disabled={!canSend(text)} onPress={() => void submit()} />
          </>
        ) : (
          <Banner tone="info">{c("live.chat.closed")}</Banner>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
