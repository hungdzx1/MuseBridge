import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openPath } from '@tauri-apps/plugin-opener';

export const api = {
  getSettings: () => invoke('get_settings'),
  saveSettings: (settings) => invoke('save_settings', { settings }),
  checkHealth: (bridgeUrl) => invoke('check_health', { bridgeUrl }),
  previewBootstrap: (bridgeUrl) => invoke('preview_bootstrap', { bridgeUrl }),

  listCommands: (status = null) => invoke('list_commands', { status }),
  submitBatch: (items) => invoke('submit_batch', { items }),
  downloadOutput: (downloadUrl, filename) =>
    invoke('download_output', { downloadUrl, filename }),

  listAccounts: () => invoke('list_accounts'),
  addAccount: (payload) => invoke('add_account', { payload }),
  markAccountBootstrapped: (accountId, done) =>
    invoke('mark_account_bootstrapped', { accountId, done }),
  updateAccountCookie: (accountId, cookieInput) =>
    invoke('update_account_cookie', { accountId, cookieInput }),
  deleteAccount: (accountId) => invoke('delete_account', { accountId }),

  openMuseLogin: (accountId, portalUrl, cookieInput = '') =>
    invoke('open_muse_login', { accountId, portalUrl, cookieInput }),
  sendBootstrapMessage: (accountId, text, autoSubmit = false) =>
    invoke('send_bootstrap_message', { accountId, text, autoSubmit }),
  closeMuseLogin: (accountId) => invoke('close_muse_login', { accountId }),
  wakeAccountPoll: (accountId, portalUrl, cookieInput, wakeMessage) =>
    invoke('wake_account_poll', { accountId, portalUrl, cookieInput, wakeMessage }),

  bridgeStatus: () => invoke('bridge_status'),
  bridgeHeartbeat: () => invoke('bridge_heartbeat'),
  bridgePause: () => invoke('bridge_pause'),
  bridgeStopAll: () => invoke('bridge_stop_all'),

  listPrompts: () => invoke('list_prompts'),
  addPrompt: (payload) => invoke('add_prompt', { payload }),
  deletePrompt: (promptId) => invoke('delete_prompt', { promptId }),

  onBatchProgress: (cb) => listen('batch:progress', (e) => cb(e.payload)),

  pickMediaFiles: () =>
    openDialog({
      multiple: true,
      filters: [
        {
          name: 'Ảnh & Video',
          extensions: ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'mov', 'webm'],
        },
      ],
    }),

  pickOutputFolder: () =>
    openDialog({
      directory: true,
      multiple: false,
    }),

  openLocalPath: (path) => openPath(path),
  toAssetUrl: (filePath) => convertFileSrc(filePath),
};
