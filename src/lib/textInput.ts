import { readFileSync } from "node:fs";
import { CliError } from "./errors.js";

/** Reads a text file, or stdin when path is "-". */
export const readTextFile = (path: string): string => {
  try {
    return readFileSync(path === "-" ? 0 : path, "utf8");
  } catch (err) {
    throw new CliError(400, `Cannot read ${path}: ${(err as Error).message}`);
  }
};

/**
 * Copy given inline (`--text`) or as a file (`--markdown`). Returns undefined
 * when neither flag is passed. A literal `\n` in `--text` becomes a line break,
 * since a shell does not expand it.
 */
export const readCopy = (opts: {
  text?: string;
  markdown?: string;
}): string | undefined => {
  if (opts.text !== undefined && opts.markdown !== undefined) {
    throw new CliError(400, "Pass either --text or --markdown, not both");
  }
  if (opts.markdown !== undefined) return readTextFile(opts.markdown).trim();
  return opts.text?.replaceAll("\\n", "\n").trim();
};
