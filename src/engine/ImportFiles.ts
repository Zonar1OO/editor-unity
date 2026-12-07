import { proxy, wrap } from "comlink";
import { isMobileLayout } from "../platform/Device";

export interface AssetFile {
  path: string;
  file: File;
}
export const MODEL_EXTENSIONS = [
  "glb",
  "gltf",
  "obj",
  "fbx",
  "stl",
  "ply",
  "dae",
];
export const extension = (name: string) =>
  name.split(/[?#]/)[0].split(".").pop()!.toLowerCase();
export const isModelPath = (name: string) =>
  MODEL_EXTENSIONS.includes(extension(name));
export const isArchivePath = (name: string) =>
  /\.(7z|zip|rar|tar|gz|tgz)$/i.test(name.split(/[?#]/)[0]);
export const MAX_INPUT_BYTES = 128 * 1024 * 1024;
export const getInputLimit = () => (isMobileLayout() ? 64 : 128) * 1024 * 1024;
const getExpandedLimit = () => (isMobileLayout() ? 128 : 256) * 1024 * 1024;

/** Resolve resource paths without ever touching the host filesystem. */
export function cleanPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    if (["__proto__", "prototype", "constructor"].includes(part))
      throw new Error("Небезопасный путь в архиве.");
    parts.push(part);
  }
  return parts.join("/");
}

interface ArchiveEntry {
  path: string;
  fileName: string;
  size: number;
  type: string;
  fileData: Uint8Array;
}

/**
 * Use libarchive's flat worker API rather than its nested-object wrapper:
 * untrusted archive paths must not become JS object property chains.
 * Worker + wasm are served locally by Vite in development and production.
 */
export async function unpackArchive(
  file: File,
  progress: (message: string) => void,
  signal?: AbortSignal
): Promise<AssetFile[]> {
  if (file.size > getInputLimit())
    throw new Error(
      `Архив больше ${
        getInputLimit() / 1024 / 1024
      } МБ. Распакуйте его на устройстве и выберите нужную модель с ресурсами.`
    );
  const worker = new Worker(
    new URL(
      `${import.meta.env.BASE_URL}archive/worker-bundle.js`,
      document.baseURI
    ),
    { type: "module" }
  );
  let timer: ReturnType<typeof setTimeout>;
  let abort: (() => void) | undefined;
  const canceled = new Promise<never>((_, reject) => {
    abort = () => reject(new DOMException("Импорт отменён", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              "Распаковка заняла больше 90 секунд. Попробуйте распаковать архив на устройстве."
            )
          ),
        90_000
      );
      worker.onerror = () =>
        reject(
          new Error(
            "Не удалось запустить распаковщик. Проверьте поддержку WebAssembly в браузере."
          )
        );
    });
    const work = async () => {
      // This is the constructor exported by libarchive.js/dist/worker-bundle.js.
      const Client = wrap(worker) as unknown as new (
        ready: () => void
      ) => Promise<any>;
      let ready!: () => void;
      const initialized = new Promise<void>((resolve) => {
        ready = resolve;
      });
      const client = await new Client(proxy(() => ready()));
      await initialized;
      await new Promise<void>((resolve, reject) => {
        client.open(file, proxy(resolve)).catch(reject);
      });
      if (await client.hasEncryptedData())
        throw new Error(
          "Архив защищён паролем. Сначала распакуйте его на устройстве."
        );
      progress("Проверка содержимого архива…");
      const entries = (await client.listFiles()) as ArchiveEntry[];
      if (entries.length > 5000)
        throw new Error(
          "В архиве больше 5000 записей. Выберите меньший архив."
        );
      let total = 0;
      const paths = new Set<string>();
      for (const entry of entries) {
        if (entry.type !== "FILE") continue;
        const path = cleanPath(entry.path);
        if (
          !path ||
          entry.path.replace(/\\/g, "/").split("/").includes("..") ||
          entry.path.startsWith("/")
        )
          throw new Error("Небезопасный путь в архиве.");
        if (paths.has(path.toLowerCase()))
          throw new Error("В архиве есть повторяющиеся пути файлов.");
        paths.add(path.toLowerCase());
        if (!Number.isFinite(entry.size) || entry.size < 0)
          throw new Error("Архив содержит некорректный размер файла.");
        total += entry.size;
      }
      if (total > getExpandedLimit())
        throw new Error(
          `После распаковки архив превышает ${
            getExpandedLimit() / 1024 / 1024
          } МБ. Выберите только нужные ресурсы.`
        );
      progress("Распаковка архива…");
      const extracted = (await client.extractFiles()) as ArchiveEntry[];
      return extracted
        .filter((e) => e.type === "FILE")
        .map((entry) => ({
          path: cleanPath(entry.path),
          file: new File([new Uint8Array(entry.fileData)], entry.fileName),
        }));
    };
    return await Promise.race([work(), timeout, canceled]);
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new Error(
      "Не удалось распаковать архив. " +
        ((error as Error).message ||
          "Файл повреждён или метод сжатия не поддерживается.")
    );
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    clearTimeout(timer!);
    worker.terminate();
  }
}
