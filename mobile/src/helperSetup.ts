// Installing the ShareKodi helper on Kodi: the same steps, checks and commands as the
// extension's setup wizard (options.js). Kodi has no remote "install add-on" command, so each
// step opens the right screen on the TV and the user confirms there; steps tick themselves off.
import { KodiSettings, kodiRpc } from './kodi';

export const REPO_URL = 'https://mrskygodz.github.io/ShareKodi/';
const HELPER_ID = 'plugin.video.sharekodi';
const REPO_ID = 'repository.sharekodi';
// Kodi's on-screen keyboard dialog
const KEYBOARD_WINDOW = 10103;

export type StepId = 'unknown' | 'source' | 'repo' | 'helper';
export const STEPS: StepId[] = ['unknown', 'source', 'repo', 'helper'];

// available: the repository's index has been read, so Kodi can be asked to install the helper
export type SetupState = Record<StepId, boolean> & { installed: boolean; available: boolean; version: string };

const ok = (p: Promise<unknown>) => p.then(() => true, () => false);

export async function setupState(s: KodiSettings): Promise<SetupState> {
  const [unknown, sources, repo, helper] = await Promise.all([
    kodiRpc(s, 'Settings.GetSettingValue', { setting: 'addons.unknownsources' }).then(r => r?.value === true, () => false),
    kodiRpc(s, 'Files.GetSources', { media: 'files' }).then(
      r => (r?.sources || []).some((x: { file: string }) => /mrskygodz\.github\.io\/sharekodi/i.test(x.file)),
      () => false,
    ),
    ok(kodiRpc(s, 'Addons.GetAddonDetails', { addonid: REPO_ID })),
    kodiRpc(s, 'Addons.GetAddonDetails', { addonid: HELPER_ID, properties: ['enabled', 'version'] }).then(
      r => r?.addon as { enabled: boolean; version: string } | undefined,
      () => undefined,
    ),
  ]);
  // asked only while it matters: the list of everything installable is long
  const available =
    repo && !helper
      ? await kodiRpc(s, 'Addons.GetAddons', { type: 'xbmc.python.pluginsource', installed: false, properties: ['name'] }).then(
          r => (r?.addons || []).some((a: { addonid: string }) => a.addonid === HELPER_ID),
          () => false,
        )
      : false;
  return {
    // once the helper is installed only enabling it is left; a source isn't needed once the repo is in
    unknown: unknown || !!helper,
    source: sources || repo || !!helper,
    repo: repo || !!helper,
    helper: !!helper?.enabled,
    installed: !!helper,
    available,
    version: helper?.version || '',
  };
}

export const setup = {
  // Kodi shows its own warning on the TV before turning this on, and answers only once the
  // user has chosen there: don't wait for it, the step ticks itself off when it is on.
  allowUnknown: async (s: KodiSettings) => {
    kodiRpc(s, 'Settings.SetSettingValue', { setting: 'addons.unknownsources', value: true }).catch(() => {});
  },
  openFiles: (s: KodiSettings) => kodiRpc(s, 'GUI.ActivateWindow', { window: 'filemanager' }),
  // Types the repository address, only into Kodi's keyboard.
  typeAddress: async (s: KodiSettings) => {
    const r = await kodiRpc(s, 'GUI.GetProperties', { properties: ['currentwindow'] });
    if (r?.currentwindow?.id !== KEYBOARD_WINDOW) return false;
    await kodiRpc(s, 'Input.SendText', { text: REPO_URL, done: true });
    return true;
  },
  // "Install from zip file" is the first item there.
  openInstall: (s: KodiSettings) => kodiRpc(s, 'GUI.ActivateWindow', { window: 'addonbrowser', parameters: ['addons://install/'] }),
  // Opening the helper's plugin:// address when it isn't installed makes Kodi ask "download
  // this add-on?" on the TV. Only once it is installable (setupState's available): before
  // Kodi has read the repository this ends in an error dialog. Kodi may answer only after
  // the user has chosen, so don't wait for it; the step ticks itself off.
  install: async (s: KodiSettings) => {
    kodiRpc(s, 'GUI.ActivateWindow', { window: 'videos', parameters: [`plugin://${HELPER_ID}/`, 'return'] }).catch(() => {});
  },
  // Fallback when the helper doesn't show up: the list of installed repositories, not the
  // ShareKodi one itself, which can crash Kodi 21 before its index is read.
  openRepo: (s: KodiSettings) =>
    kodiRpc(s, 'GUI.ActivateWindow', { window: 'addonbrowser', parameters: ['addons://repos/'] }),
  enable: (s: KodiSettings) => kodiRpc(s, 'Addons.SetAddonEnabled', { addonid: HELPER_ID, enabled: true }),
};
