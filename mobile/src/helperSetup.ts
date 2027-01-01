// Installing the ShareKodi helper from the app: the extension's setup calls and checks
// (helperSetupCore.ts, from helpersetup.js) bound to the saved Kodi.
import { HELPER_STEPS, REPO_URL, helperSetup } from './helperSetupCore';
import { KodiSettings, kodiRpc } from './kodi';

export { REPO_URL };
export type StepId = 'unknown' | 'source' | 'repo' | 'helper';
export const STEPS = HELPER_STEPS as StepId[];

// available: the repository's index has been read, so Kodi can be asked to install the helper
export type SetupState = Record<StepId, boolean> & { installed: boolean; available: boolean; version: string };

const rpcFor = (s: KodiSettings) => (method: string, params?: object) => kodiRpc(s, method, params);

export async function setupState(s: KodiSettings): Promise<SetupState> {
  const state = await helperSetup.state(rpcFor(s));
  const available = state.repo && !state.installed && !!(await helperSetup.available(rpcFor(s)));
  return { ...state, available };
}

export const setup = {
  // Kodi answers only once the user has chosen in its warning on the TV: don't wait for it,
  // the step ticks itself off when it is on.
  allowUnknown: async (s: KodiSettings) => {
    helperSetup.allowUnknown(rpcFor(s)).catch(() => {});
  },
  openFiles: (s: KodiSettings) => helperSetup.openFiles(rpcFor(s)),
  typeAddress: (s: KodiSettings) => helperSetup.typeAddress(rpcFor(s)),
  openInstall: (s: KodiSettings) => helperSetup.openInstall(rpcFor(s)),
  // Only once setupState says available. Kodi may answer only after the user has chosen on
  // the TV, so don't wait for it; the step ticks itself off.
  install: async (s: KodiSettings) => {
    helperSetup.install(rpcFor(s)).catch(() => {});
  },
  openRepo: (s: KodiSettings) => helperSetup.openRepos(rpcFor(s)),
  enable: (s: KodiSettings) => helperSetup.enable(rpcFor(s)),
};
