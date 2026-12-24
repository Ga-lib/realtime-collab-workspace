import { api, ApiError } from "./api";
import type { Account } from "./app/Workspace";

/** A small key-value store in the browser, so the app opens without a connection. */
const APP = "boithok-app";
const DOCUMENT = "boithok-doc:";
const STORE = "kept";

/** Set at logout, so a late save cannot bring anything back. */
let stopped = false;
let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(APP, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      // Another tab may ask to delete everything at logout.
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

/** Storage can be full or blocked, for example in a private window. The app then works online only. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  try {
    const db = await database();
    return await new Promise((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return undefined;
  }
}

export const keep = async (key: string, value: unknown) => void (stopped || (await run("readwrite", (s) => s.put(value, key))));
export const recall = <T>(key: string) => run<T>("readonly", (s) => s.get(key));
export const forget = (key: string) => run("readwrite", (s) => s.delete(key));

export const documentStore = (workspaceId: string, pageId: string) => `${DOCUMENT}${workspaceId}/${pageId}`;

/** Removes everything this browser kept. Runs at logout, so the next person on this device finds nothing. */
export async function forgetEverything(): Promise<void> {
  stopped = true;
  try {
    const all = (await indexedDB.databases?.()) ?? [];
    for (const { name } of all) if (name === APP || name?.startsWith(DOCUMENT)) indexedDB.deleteDatabase(name);
  } catch {
    // Nothing was kept if storage is blocked.
  }
}

/** Loads the account, or the kept copy when there is no connection. */
export async function loadAccount(): Promise<Account> {
  try {
    const fresh = await api.me();
    const kept = await recall<Account>("account");
    if (kept && kept.me.id !== fresh.me.id) await forgetEverything();
    stopped = false;
    void keep("account", fresh);
    return fresh;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.status === 401) await forgetEverything();
    const kept = error.status === 0 ? await recall<Account>("account") : undefined;
    if (kept) return kept;
    throw error;
  }
}

/** Keeps the app itself in the browser. Only people who open a workspace download it. */
export function keepApp() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
