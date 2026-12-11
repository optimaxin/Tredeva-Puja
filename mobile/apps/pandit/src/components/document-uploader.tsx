import { CameraView, useCameraPermissions } from "expo-camera";
import { useRef, useState } from "react";
import { Modal, View } from "react-native";
import { isApiError, spacing } from "@tredeva/shared";
import { useAuth } from "@tredeva/app-kit";
import { useMemo } from "react";
import { panditApi, type DocumentKind, type DocumentSummary } from "../api";
import { useCat } from "../hooks/use-cat";
import { checkFile } from "../lib/portal/application";
import { MAX_MULTI_DOCUMENTS, SINGLE_DOCUMENT_KINDS } from "../lib/portal/constants";
import { formatBytes } from "../lib/portal/format";
import { fileSize, uploadApplicationDocument } from "../native/upload";
import { useStrings } from "../strings";
import { Banner, BigButton, Body, Card, Pill } from "./ui";

/**
 * Upload, replace and remove one kind of KYC document (web DocumentUploader). The phone has no installed file picker, so
 * the document is captured with the camera (JPEG); a PDF must be uploaded on the website (a hint says so).
 */
export function DocumentUploader({
  kind,
  documents,
  disabled,
  required,
  onUploaded,
  onDeleted,
}: {
  kind: DocumentKind;
  documents: DocumentSummary[];
  disabled?: boolean;
  required?: boolean;
  onUploaded: (doc: DocumentSummary) => void;
  onDeleted: (documentId: string) => void;
}) {
  const { c, err } = useCat();
  const { t } = useStrings();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [permission, requestPermission] = useCameraPermissions();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const camera = useRef<CameraView>(null);
  const mine = documents.filter((d) => d.kind === kind);
  const single = (SINGLE_DOCUMENT_KINDS as readonly string[]).includes(kind);
  const canAdd = single ? true : mine.length < MAX_MULTI_DOCUMENTS;

  async function start() {
    setError(null);
    if (!permission?.granted) {
      const r = await requestPermission();
      if (!r.granted) return setError(t("cameraDenied"));
    }
    setOpen(true);
  }

  async function snap() {
    if (!camera.current) return;
    setBusy(true);
    setError(null);
    try {
      const photo = await camera.current.takePictureAsync({ quality: 0.6 });
      setOpen(false);
      const size = await fileSize(photo.uri);
      const problem = checkFile({ type: "image/jpeg", size });
      if (problem) return setError(c(`pandit.documents.problem.${problem}`));
      const doc = await uploadApplicationDocument(kind, photo.uri, "image/jpeg");
      onUploaded(doc);
    } catch (e) {
      setOpen(false);
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      await api.deleteDocument(id);
      onDeleted(id);
    } catch (e) {
      setError(isApiError(e) ? err(e) : err(null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Body style={{ fontWeight: "700" }}>
        {c(`pandit.documents.kind.${kind}`)}
        {required ? ` * ${c("pandit.documents.requiredMark")}` : ""}
      </Body>
      {mine.length === 0 ? <Body muted>{c("pandit.documents.none")}</Body> : null}
      {mine.map((doc) => (
        <View key={doc.id} style={{ marginVertical: spacing.sm }}>
          <Body>{c("pandit.documents.fileMeta", { type: doc.mimeType === "application/pdf" ? "PDF" : "Image", size: formatBytes(doc.sizeBytes) })}</Body>
          <View style={{ flexDirection: "row", gap: spacing.sm, marginVertical: spacing.xs }}>
            <Pill tone={doc.review === "accepted" ? "ok" : doc.review === "rejected" ? "error" : "info"}>{c(`pandit.documents.review.${doc.review}`)}</Pill>
          </View>
          {doc.review === "rejected" && doc.reviewNote ? <Banner tone="error">{c("pandit.documents.rejectedNote", { note: doc.reviewNote })}</Banner> : null}
          {!disabled ? <BigButton variant="secondary" label={t("remove")} disabled={busy} onPress={() => void remove(doc.id)} /> : null}
        </View>
      ))}
      <Body muted>{c("pandit.documents.hint")}</Body>
      <Body muted>{t("pdfWeb")}</Body>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {!disabled && canAdd ? <BigButton variant="secondary" label={busy ? t("uploading") : single && mine[0] ? c("pandit.documents.replace") : t("takePhoto")} busy={busy} onPress={() => void start()} /> : null}
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: "#000" }}>
          <CameraView ref={camera} style={{ flex: 1 }} facing="back" />
          <View style={{ padding: spacing.lg, backgroundColor: "#000" }}>
            <BigButton label={t("takePhoto")} busy={busy} onPress={() => void snap()} />
            <BigButton variant="secondary" label={t("cancel")} onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </Card>
  );
}
