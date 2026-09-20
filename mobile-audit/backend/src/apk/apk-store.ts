export interface ParsedApk {
  id: string;
  filePath: string;
  originalName: string;
  sizeBytes: number;
  uploadedAt: string;
  manifest: Record<string, any>;
  architectures: string[];
  embeddedUrls: string[];
}

class ApkStore {
  private items = new Map<string, ParsedApk>();

  set(item: ParsedApk) {
    this.items.set(item.id, item);
  }

  get(id: string): ParsedApk | undefined {
    return this.items.get(id);
  }

  list(): ParsedApk[] {
    return Array.from(this.items.values());
  }
}

export const apkStore = new ApkStore();
