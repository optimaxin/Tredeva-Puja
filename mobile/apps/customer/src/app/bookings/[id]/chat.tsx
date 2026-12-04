import { Stack, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, View } from "react-native";
import { useTheme } from "@tredeva/app-kit";
import { spacing } from "@tredeva/shared";
import { Body, Button, ErrorState, Field, Loading, Screen } from "../../../components/ui";
import { errorMessage, useT } from "../../../hooks/use-customer";
import { useBooking } from "../../../hooks/use-booking";
import { useChat } from "../../../hooks/use-chat";
import { CHAT_BODY_MAX, canSend } from "../../../lib/chat";
import type { BookingDetail } from "../../../lib/types";

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useT();
  const q = useBooking(String(id));
  if (q.loading && !q.data) return <Screen><Loading /></Screen>;
  if (!q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  return <Chat booking={q.data} />;
}

function Chat({ booking }: { booking: BookingDetail }) {
  const theme = useTheme();
  const { t } = useT();
  const chat = useChat(booking.id, booking.chatOpen);
  const [text, setText] = useState("");
  const list = useRef<FlatList>(null);
  const name = booking.pandit?.firstName ?? t("booking.detail.panditFallback");

  async function submit() {
    if (!canSend(text)) return;
    if (await chat.send(text)) setText("");
  }
  const notice = chat.messages.find((m) => m.notice)?.notice;
  return (
    <Screen scroll={false} padded={false}>
      <Stack.Screen options={{ title: t("live.chat.title", { name }) }} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }} keyboardVerticalOffset={90}>
        {chat.loading ? <Loading /> : null}
        {chat.error && !chat.messages.length ? <ErrorState message={t("live.chat.loadError")} onRetry={chat.reload} /> : null}
        <FlatList
          ref={list}
          data={chat.messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={!chat.loading ? <Body muted>{t("live.chat.empty")}</Body> : undefined}
          renderItem={({ item }) => (
            <View style={{ alignSelf: item.mine ? "flex-end" : "flex-start", maxWidth: "80%", backgroundColor: item.mine ? theme.primary : theme.surface, borderColor: theme.border, borderWidth: item.mine ? 0 : 1, borderRadius: 16, padding: spacing.md }}>
              <Body small style={{ color: item.mine ? theme.onPrimary : theme.text }}>
                {item.purged || item.body === null ? t("live.chat.removed") : item.body}
              </Body>
              {item.masked ? <Body small style={{ color: item.mine ? theme.onPrimary : theme.textMuted, fontSize: 11 }}>{t("live.chat.maskedNote")}</Body> : null}
            </View>
          )}
        />
        {!chat.live && chat.open ? <Body small muted style={{ paddingHorizontal: spacing.lg }}>{t("m.chat.offline")}</Body> : null}
        {notice || chat.sendError ? (
          <View style={{ paddingHorizontal: spacing.lg }}>
            <Body small>{notice ? t("live.chat.contactNotice") : errorMessage(t, chat.sendError)}</Body>
          </View>
        ) : null}
        {chat.open ? (
          <View style={{ padding: spacing.lg, gap: spacing.sm }}>
            <Field label={t("live.chat.label")} placeholder={t("live.chat.placeholder")} value={text} onChangeText={setText} maxLength={CHAT_BODY_MAX} multiline />
            <Button title={chat.sending ? t("live.chat.sending") : t("live.chat.send")} busy={chat.sending} disabled={!canSend(text)} onPress={() => void submit()} />
          </View>
        ) : (
          <Body small muted style={{ padding: spacing.lg }}>{t("live.chat.closed")}</Body>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}
