import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { Vibration } from "react-native";

let player: AudioPlayer | null = null;

/** Loops the bell and vibrates until stopOfferAlert(). Silent mode on iOS is overridden on purpose (playsInSilentMode). */
export async function startOfferAlert(): Promise<void> {
  try {
    if (!player) {
      await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false });
      player = createAudioPlayer(require("../../assets/sounds/offer.wav"));
      player.loop = true;
    }
    player.volume = 1;
    await player.seekTo(0);
    player.play();
  } catch {
    /* no sound is better than a crash; vibration below still fires */
  }
  Vibration.vibrate([0, 600, 300, 600, 300, 600], true);
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
}

export function stopOfferAlert(): void {
  Vibration.cancel();
  try {
    player?.pause();
  } catch {
    /* already released */
  }
}
