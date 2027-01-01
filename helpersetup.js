// Installing the ShareKodi helper on Kodi: the remote calls and state checks, shared by the
// extension's options page (options.js) and the phone app (copied by mobile/scripts/sync-hook.mjs).
// Kodi has no remote "install add-on" command, so each step opens the right screen on the TV and
// the user confirms there; the steps tick themselves off. The UI is each side's own.
// rpc(method, params) resolves to the call's result and rejects on Kodi's error.

const REPO_URL = 'https://mrskygodz.github.io/ShareKodi/';
const HELPER_STEPS = ['unknown', 'source', 'repo', 'helper'];

const helperSetup = (() => {
  const HELPER_ID = 'plugin.video.sharekodi';
  const REPO_ID = 'repository.sharekodi';
  const KEYBOARD_WINDOW = 10103; // Kodi's on-screen keyboard dialog
  const openWindow = (rpc, window, parameters) => rpc('GUI.ActivateWindow', parameters ? { window, parameters } : { window });

  return {
    // which steps are done; installed: the helper is there, enabled or not
    async state(rpc) {
      const [unknown, sources, repo, helper] = await Promise.all([
        rpc('Settings.GetSettingValue', { setting: 'addons.unknownsources' }).then(r => r?.value === true, () => false),
        rpc('Files.GetSources', { media: 'files' }).then(
          r => (r?.sources || []).some(x => /mrskygodz\.github\.io\/sharekodi/i.test(x.file)), () => false),
        rpc('Addons.GetAddonDetails', { addonid: REPO_ID }).then(() => true, () => false),
        rpc('Addons.GetAddonDetails', { addonid: HELPER_ID, properties: ['enabled', 'version'] }).then(r => r?.addon, () => undefined)
      ]);
      return {
        // once the helper is installed only enabling it is left; a source isn't needed once the repo is in
        unknown: unknown || !!helper,
        source: sources || repo || !!helper,
        repo: repo || !!helper,
        helper: !!helper?.enabled,
        installed: !!helper,
        version: helper?.version || ''
      };
    },
    // Has Kodi read the repository's index, so it can be asked to install the helper?
    // null: Kodi couldn't be asked. The list of everything installable is long: ask only while it matters.
    available: rpc => rpc('Addons.GetAddons', { type: 'xbmc.python.pluginsource', installed: false, properties: ['name'] })
      .then(r => (r?.addons || []).some(a => a.addonid === HELPER_ID), () => null),
    // Kodi shows its own warning on the TV and answers only once the user has chosen there.
    allowUnknown: rpc => rpc('Settings.SetSettingValue', { setting: 'addons.unknownsources', value: true }),
    openFiles: rpc => openWindow(rpc, 'filemanager'),
    // Types the repository address, only into Kodi's keyboard: false if that isn't open.
    async typeAddress(rpc) {
      const r = await rpc('GUI.GetProperties', { properties: ['currentwindow'] });
      if (r?.currentwindow?.id !== KEYBOARD_WINDOW) return false;
      await rpc('Input.SendText', { text: REPO_URL, done: true });
      return true;
    },
    // "Install from zip file" is the first item there.
    openInstall: rpc => openWindow(rpc, 'addonbrowser', ['addons://install/']),
    // Opening the helper's plugin:// address when it isn't installed makes Kodi ask "download this
    // add-on?" on the TV. Only once it is available: before that this ends in an error dialog.
    // Kodi may answer only after the user has chosen there: don't wait for it.
    install: rpc => openWindow(rpc, 'videos', [`plugin://${HELPER_ID}/`, 'return']),
    // Fallback when the helper doesn't show up: the list of installed repositories, not the
    // ShareKodi one itself, which can crash Kodi 21 before its index is read.
    openRepos: rpc => openWindow(rpc, 'addonbrowser', ['addons://repos/']),
    enable: rpc => rpc('Addons.SetAddonEnabled', { addonid: HELPER_ID, enabled: true })
  };
})();
