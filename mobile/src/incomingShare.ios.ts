// shortcut: iOS has no share extension yet, and expo-sharing throws without one; add it with the iPhone share menu.
export const useIncomingShare = () => ({ sharedPayloads: [] as never[], clearSharedPayloads: () => {} });
