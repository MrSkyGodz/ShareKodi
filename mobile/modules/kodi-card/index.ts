import { requireOptionalNativeModule } from 'expo';

// Android only, and absent in Expo Go: then nothing happens.
const Native = requireOptionalNativeModule<{
  start(base: string, auth: string, file: string, labels: Record<string, string>): void;
}>('KodiCard');

// Shows what Kodi plays on the lock screen and in the notification shade, with its own controls.
// The card follows Kodi by itself and goes away when Kodi stops.
export function showKodiCard(base: string, auth: string, file: string, labels: Record<string, string>) {
  Native?.start(base, auth, file, labels);
}
