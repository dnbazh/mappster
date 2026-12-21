import { contextBridge, ipcRenderer } from 'electron';

export interface ElectronSaveFilePayload {
  defaultName: string;
  data: Uint8Array;
  filters?: Array<{ name: string; extensions: string[] }>;
}

contextBridge.exposeInMainWorld('mappsterElectron', {
  isElectron: true,
  platform: process.platform,
  saveFile: (payload: ElectronSaveFilePayload): Promise<{ saved: boolean; filePath?: string }> =>
    ipcRenderer.invoke('mappster:save-file', payload),
});
