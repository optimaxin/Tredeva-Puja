# Phase 13 contract: close the Phase 12 gaps

Not in EXECUTION_PLAN.md; scoped with the user on 2026-12-05 as "close Phase 12 gaps".

1. **Regional locales stored.** `LOCALES` (backend/src/db/schema/enums.ts) = en, hi, te, ta, bn, mr, gu. Migration `0030_regional_locales.sql` widens `users_locale_check`. The profile language select lists only locales enabled by `NEXT_PUBLIC_ENABLED_LOCALES` (plus the user's current one). WhatsApp templates exist for en/hi only: other locales get the English template.
2. **Account deletion erases WhatsApp consent.** `whatsapp_consents` and `whatsapp_consent_events` rows are deleted in the anonymise transaction (the user row is tombstoned, so ON DELETE CASCADE never fires).
3. **Web `/account/notifications` WhatsApp toggle.** `WhatsappCard` over GET/PUT `/me/whatsapp`. Hidden while the channel is off; opting out always allowed; opting in needs a verified phone. en + hi strings under `notifications.whatsapp`.

Not done: mobile WhatsApp toggle and the Phase 11 skipped screens (library, chadawa, subscriptions, review form, etc.).
