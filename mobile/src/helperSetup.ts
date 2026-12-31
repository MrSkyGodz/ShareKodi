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

export type SetupState = Record<StepId, boolean> & { installed: boolean; version: string };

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
  return {
    // once the helper is installed only enabling it is left; a source isn't needed once the repo is in
    unknown: unknown || !!helper,
    source: sources || repo || !!helper,
    repo: repo || !!helper,
    helper: !!helper?.enabled,
    installed: !!helper,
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
  // The list of installed repositories, not the ShareKodi one itself: right after the repository
  // is installed Kodi may not have read its index yet, and opening it then ends in an error
  // dialog that crashes Kodi 21 when it is closed.
  openRepo: (s: KodiSettings) =>
    kodiRpc(s, 'GUI.ActivateWindow', { window: 'addonbrowser', parameters: ['addons://repos/'] }),
  enable: (s: KodiSettings) => kodiRpc(s, 'Addons.SetAddonEnabled', { addonid: HELPER_ID, enabled: true }),
};
