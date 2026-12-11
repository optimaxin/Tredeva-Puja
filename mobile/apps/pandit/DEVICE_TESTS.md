# Pandit app: manual device test checklist

Everything below needs a real phone and a **development build** (`eas build --profile development`), not Expo Go:
background location, the foreground service, the notification channel sound and Firebase push do not work in Expo Go.
Nothing here has been run yet. Mark each line with date + device when done.

Setup: `.env` with `EXPO_PUBLIC_API_URL` (staging), the `EXPO_PUBLIC_FIREBASE_*` values, a pandit account created by an admin
(temporary password), a test customer booking assigned to that pandit, and a second phone or the web app as the customer.
Backend prerequisites (docs/PHASE11_CONTRACT.md gaps): `POST /pandit/jobs/:bookingId/locations`, non-web push platforms, `DELETE /me`.

## Android (test at least one Samsung/Xiaomi/Oppo: they kill background apps hardest)

### Sign-in and password
- [ ] Sign in with the temporary password: app goes to "नया पासवर्ड बनाएँ", not the home tabs.
- [ ] Short password / mismatch show the Hindi errors. A valid one lands on Home.
- [ ] Kill and reopen: still signed in.
- [ ] A non-pandit account sees "यह खाता पंडित खाता नहीं है".

### Offers and the alarm
- [ ] Online toggle flips and survives a refresh.
- [ ] Create an offer (admin dispatch) with the app **open**: bell loops, phone vibrates, full-screen alert shows with a live countdown.
- [ ] Same with the app **in the background** and **screen locked**: a heads-up notification with the bell on the "Job offers" channel (check channel importance is "Urgent" in system settings). Tap opens the app and the alert.
- [ ] Silent / Do-not-disturb: note what happens (expected: notification honours DND; in-app alert still plays when open).
- [ ] Accept: lands on the job screen. Two pandits racing for one offer: loser sees "किसी और पंडित को मिल गई".
- [ ] Decline asks a reason and clears the offer. Let an offer expire: the alert closes by itself.
- [ ] Push registration: with the backend change deployed, the Account tab shows "चालू". Before it, "सर्वर अभी ... नहीं लेता" (expected) and offers still arrive by the 15 s poll while the app is open.

### Job flow
- [ ] "मैं निकल गया": status becomes en route; location permission prompt appears; after granting "While in use", the Android 11+ flow asks again for "Allow all the time" in Settings (the app does not deep-link there on its own: check the Account tab shows "सीमित" until you do and that "सेटिंग खोलें" works).
- [ ] A persistent "त्रेदेवा पंडित" foreground-service notification is shown while sharing.
- [ ] "रास्ता खोलें" opens Google Maps turn-by-turn to the address (and to the right pin when coordinates exist).
- [ ] "मैं पहुँच गया" then OTP entry: wrong code shows attempts left, five wrong codes show the locked message, the right code starts the puja. Location sharing stops at start.
- [ ] "पूजा पूरी हुई" asks to confirm, then completes; the Home list updates.

### Background location (the main risk)
- [ ] Lock the screen, walk or drive 15 minutes en route: the customer's map (web) keeps moving about every 10 s (20 s if battery saver is on).
- [ ] Swipe the app away from recents while en route: pings keep arriving (foreground service) or resume within a minute of reopening. Note per-OEM behaviour.
- [ ] Battery saver on / under 20% battery: interval slows (see src/lib/tracking/policy.ts); under 8%: about once a minute.
- [ ] Airplane mode for 5 minutes while moving, then back online: the queued trail is uploaded newest-first (current position appears first), no duplicates, and the Account/job screen's "भेजने बाकी लोकेशन" returns to 0.
- [ ] Reboot the phone mid-job and open the app: sharing restarts (only if permission was already granted).
- [ ] Revoke location permission mid-job: the job screen keeps working, banner shows the limited/off state, nothing crashes.

### Offline tolerance
- [ ] Airplane mode, tap "मैं निकल गया": screen advances with "इंटरनेट आते ही भेज दिया जाएगा"; turn network on: the step reaches the server in order (check booking status in admin) and the banner clears.
- [ ] Same for "मैं पहुँच गया" and "पूजा पूरी हुई" queued back to back: sent in order.
- [ ] Starting a puja (OTP) and accepting an offer while offline show the network error and are **not** queued.

### Kit scan
- [ ] Camera permission prompt, then a genuine kit QR: success message and haptic. Re-scan of the same kit by the same pandit is also success.
- [ ] A kit already taken by another pandit, a kit for another booking, a forged/garbled QR: each shows its own Hindi message.
- [ ] Poor light / glare / cracked-sticker QR: note the scan success rate.

### Earnings and account
- [ ] Earnings tab matches the admin view for that pandit (pending vs paid, deductions, next payout, UTR on processed payouts). Pagination "और दिखाएँ" works.
- [ ] Language toggle switches every screen between Hindi and English, and the choice survives a restart.
- [ ] "खाता हटाएँ": with `DELETE /me` deployed the account is removed and you are signed out; before it, the honest "contact support" message shows.
- [ ] Sign out stops location sharing, unregisters the push token and clears queued pings.

## iOS
Repeat the above, plus:
- [ ] "Always" location: iOS first grants "While Using", then shows the "Change to Always Allow" prompt a day later or via Settings; the blue status-bar pill shows while sharing in the background.
- [ ] Silent switch on: the in-app offer alert still plays the bell (playsInSilentMode); the push notification follows the silent switch (expected iOS behaviour: note it).
- [ ] Google Maps not installed: "रास्ता खोलें" falls back to the browser/Apple Maps.
- [ ] Push needs the APNs key uploaded to Firebase and the Push capability in the build.

## Store readiness (not code)
- [ ] Google Play background-location declaration + demo video (permission rationale text is in app.config.ts).
- [ ] Hindi copy reviewed by a native speaker (src/lib/strings-data.ts is model-drafted).
- [ ] Replace the generated placeholder bell (assets/sounds/offer.wav, built by scripts/make-offer-sound.mjs) with a licensed recording if wanted.
- [ ] Replace template icon/splash; real bundle ids.

## Web-parity additions (portal screens)

Device checks for the screens ported from the web pandit portal (none were run on a device; logic is unit-tested in `src/lib/portal`):

- Chat (job > Chat): messages arrive live; with the socket off (airplane mode on the server side) they arrive within 8 s by polling; sending a phone number shows the contact notice on your copy and a masked copy on the customer's; a closed chat is read-only.
- Call / live video: both open the website (`EXPO_PUBLIC_WEB_URL`); no in-app LiveKit module is installed. Check the link opens `/<locale>/pandit/jobs/<id>` and `/live`.
- Offers: an offer created while the app is open rings within a second (socket `offer.new`), not only on the 15 s poll; "Decline" sends the optional note (<= 200 chars).
- Availability: add up to 3 windows a day, overlapping/zero-length windows are rejected with the web messages; blocked dates reject past and duplicate days; both save and reload identically.
- Bank: wrong IFSC / account number lengths are rejected; saved account shows "ending in NNNN" and its verification status; leaving the number blank keeps it only while holder and IFSC are unchanged.
- Training: Open video leaves the app; "I've watched" unlocks the quiz; failing shows the score and allows a retake; policies must be acknowledged.
- Application (More > Application): documents are captured with the camera (JPEG up to 5 MB); PDFs must be uploaded on the website.
- Notifications: tapping a row marks it read and opens the job; "Mark all as read" clears the badge on More.
- Password: More > Change password asks for the current password, needs >= 10 chars with a letter and a digit.
