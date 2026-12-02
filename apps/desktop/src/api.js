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

  // 2-stage workflow & history cleanup
  regenerateTaskImages: ({
    commandId,
    imagePrompt,
    imageCount,
    aspectRatio,
    imageProvider,
    rawPrompt,
  }) =>
    invoke('regenerate_task_images', {
      commandId,
      imagePrompt: imagePrompt ?? null,
      imageCount: imageCount ?? null,
      aspectRatio: aspectRatio ?? null,
      imageProvider: imageProvider ?? null,
      rawPrompt: rawPrompt ?? null,
    }),
  approveTaskVideo: ({
    commandId,
    selectedFileIds,
    videoPrompt,
    videoDuration,
    aspectRatio,
    videoProvider,
    rawPrompt,
  }) =>
    invoke('approve_task_video', {
      commandId,
      selectedFileIds,
      videoPrompt: videoPrompt ?? null,
      videoDuration: videoDuration ?? null,
      aspectRatio: aspectRatio ?? null,
      videoProvider: videoProvider ?? null,
      rawPrompt: rawPrompt ?? null,
    }),
  batchApproveTaskVideos: (items) => invoke('batch_approve_task_videos', { items }),
  retryTask: (commandId) => invoke('retry_task', { commandId }),
  deleteTask: (commandId) => invoke('delete_task', { commandId }),
  deleteTaskFile: (commandId, fileId) => invoke('delete_task_file', { commandId, fileId }),
  clearTaskHistory: (statuses = ['done', 'failed']) =>
    invoke('clear_task_history', { statuses }),

  // Runtime execution mode & muse2api / flow2api proxy
  getRuntimeSettings: () => invoke('get_runtime_settings'),
  updateRuntimeSettings: (payload) => invoke('update_runtime_settings', { payload }),
  muse2apiRequest: (method, path, body = null) =>
    invoke('muse2api_request', { method, path, body }),
  flow2apiRequest: (method, path, body = null) =>
    invoke('flow2api_request', { method, path, body }),
  downloadMuse2ApiExtension: () => invoke('download_muse2api_extension'),

  // Legacy local accounts (Agent Poll fallback)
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

  // Local services (Bridge Server + Muse2API + Flow2API) & realtime logs
  getLocalServicesStatus: () => invoke('get_local_services_status'),
  getServiceLogs: (service) => invoke('get_service_logs', { service }),
  clearServiceLogs: (service) => invoke('clear_service_logs', { service }),
  startLocalService: (service) => invoke('start_local_service', { service }),
  stopLocalService: (service) => invoke('stop_local_service', { service }),
  restartLocalService: (service) => invoke('restart_local_service', { service }),
  startAllLocalServices: () => invoke('start_all_local_services'),
  stopAllLocalServices: () => invoke('stop_all_local_services'),

  onBatchProgress: (cb) => listen('batch:progress', (e) => cb(e.payload)),
  onServiceLog: (cb) => listen('service:log', (e) => cb(e.payload)),
  onServiceStatus: (cb) => listen('service:status', (e) => cb(e.payload)),

  pickMediaFiles: () =>
    openDialog({
      multiple: true,
      filters: [
        {
          name: 'Ảnh, Video, Audio & Tài liệu',
          extensions: [
            'jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif',
            'mp4', 'mov', 'webm', '3gp',
            'mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'opus',
            'pdf', 'doc', 'docx',
          ],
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
  prepareLocalVideoThumb: (path) => invoke('prepare_local_video_thumb', { path }),
};
