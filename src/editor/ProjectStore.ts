import type { SavedScene } from "../engine/SceneSerializer";
export interface ProjectBackup {
  version: 1;
  updatedAt: number;
  scene: SavedScene;
  code: string;
  camera: { position: number[]; target: number[] };
}
const DB_NAME = "editor-unity-projects";
const STORE = "backups";
let database: Promise<IDBDatabase> | undefined;
function openDB(): Promise<IDBDatabase> {
  if (!database)
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          database = undefined;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        database = undefined;
        reject(request.error);
      };
      request.onblocked = () => {
        database = undefined;
        reject(
          new Error(
            "Закройте другую вкладку редактора, чтобы открыть хранилище."
          )
        );
      };
    });
  return database;
}
async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest
): Promise<T> {
  const db = await openDB();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = operation(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result as T);
    tx.onerror = tx.onabort = () =>
      reject(tx.error || request.error || new Error("Хранилище недоступно"));
  });
}
export const readBackup = () =>
  transaction<ProjectBackup | undefined>("readonly", (store) =>
    store.get("current")
  );
export const writeBackup = (data: ProjectBackup) =>
  transaction<void>("readwrite", (store) => store.put(data, "current"));
export const deleteBackup = () =>
  transaction<void>("readwrite", (store) => store.delete("current"));
