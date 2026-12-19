import fs from "node:fs/promises";
import path from "node:path";

/** Resolve browser requests only inside the freshly built renderer, including after symlinks. */
export async function shotAsset(root: string, url: URL) {
  try {
    const name = decodeURIComponent(url.pathname);
    const target = await fs.realpath(
      path.resolve(root, "." + name + (name.endsWith("/") ? "index.html" : "")),
    );
    if (
      !target.startsWith(root + path.sep) ||
      !(await fs.stat(target)).isFile()
    )
      return { status: 403 };
    return { path: target };
  } catch (error) {
    if (
      error instanceof URIError ||
      (error as NodeJS.ErrnoException).code === "ENOENT"
    )
      return { status: 404 };
    throw error;
  }
}
