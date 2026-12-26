import { isKnownGloss, type Dataset, type Sample } from "./dataset";

/**
 * Recordings that are not exported yet, kept in IndexedDB on this device only, so a closed tab does not lose an
 * hour of work. This is the only thing ClassBridge stores in the browser. It holds landmark numbers, no images.
 */
const DB = "classbridge-recordings";
const STORE = "samples";

const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB failed"));
  });

let opened: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opened ??= (async () => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    return wait(request);
  })().catch((err: unknown) => {
    opened = null;
    throw err;
  });
  return opened;
}

async function change(work: (store: IDBObjectStore) => void): Promise<void> {
  const transaction = (await open()).transaction(STORE, "readwrite");
  work(transaction.objectStore(STORE));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB failed"));
  });
}

export async function loadLocal(): Promise<Dataset> {
  const all = await wait((await open()).transaction(STORE).objectStore(STORE).getAll() as IDBRequest<Sample[]>);
  // The vocabulary may have changed since these were recorded.
  return { version: 1, samples: all.filter((s) => isKnownGloss(s.kind, s.gloss)) };
}
export const saveLocal = (samples: readonly Sample[]) => change((store) => samples.forEach((s) => store.put(s)));
export const removeLocal = (id: string) => change((store) => store.delete(id));
export const clearLocal = () => change((store) => store.clear());
