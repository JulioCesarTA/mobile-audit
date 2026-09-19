// Almacén en memoria de los APKs analizados durante la sesión del servidor.
// Para producción real esto se reemplaza por una base de datos (Postgres/SQLite),
// pero para correr y probar el flujo completo alcanza con memoria de proceso.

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
