export interface MappsterElectronApi {
  isElectron: boolean;
  platform: string;
  saveFile: (payload: {
    defaultName: string;
    data: Uint8Array;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<{ saved: boolean; filePath?: string }>;
}

declare global {
  interface Window {
    mappsterElectron?: MappsterElectronApi;
  }
}
