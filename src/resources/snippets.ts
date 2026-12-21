import { Command } from "commander";
import { client } from "../lib/client.js";
import { globalFlags } from "../lib/config.js";
import { CliError, handleError } from "../lib/errors.js";
import { readJsonDocument } from "../lib/jsonFile.js";
import { output, print } from "../lib/output.js";
import { readCopy } from "../lib/textInput.js";

/**
 * Snippets: blocks shared by campaigns, workflows, transactionals and
 * templates, resolved when an email is sent. `signature` is the shortcut for
 * the one that signs the organization's emails.
 */

export type Block = { type: string; props: Record<string, unknown> };
export type Snippet = {
  id: string;
  name: string;
  description: string | null;
  contentBlocks: Block[];
  updatedAt: number;
};

type ActionOpts = {
  json?: boolean;
  format?: string;
  fields?: string;
  file?: string;
  export?: boolean;
  name?: string;
  description?: string;
  text?: string;
  markdown?: string;
  force?: boolean;
};

const wantsJson = (opts: { json?: boolean }) => opts.json ?? globalFlags.json;

const snippetPath = (id: string) => `/email/snippets/${encodeURIComponent(id)}`;

export const listSnippets = async () =>
  ((await client.get("/email/snippets")) as { snippets: Snippet[] }).snippets;

export const getSnippet = async (id: string) =>
  ((await client.get(snippetPath(id))) as { snippet: Snippet }).snippet;

export const updateSnippet = async (
  id: string,
  body: Record<string, unknown>,
) =>
  ((await client.patch(snippetPath(id), body)) as { snippet: Snippet }).snippet;

/** Markdown of the text blocks; other blocks show as `[type]`. */
export const snippetPreview = (snippet: Snippet) =>
  snippet.contentBlocks
    .map((block) =>
      typeof block.props.markdown === "string"
        ? block.props.markdown
        : `[${block.type}]`,
    )
    .join("\n\n");

const snippetRow = (snippet: Snippet) => ({
  id: snippet.id,
  name: snippet.name,
  preview: snippetPreview(snippet).replace(/\s+/g, " ").slice(0, 60),
  updatedAt: snippet.updatedAt,
});

/**
 * Swaps the copy of the single text block and keeps the rest (logo, divider,
 * social links). With several text blocks there is no telling which one is
 * meant, so the caller is sent to the JSON round-trip.
 */
export const withCopy = (snippet: Snippet, markdown: string): Block[] => {
  const textBlocks = snippet.contentBlocks.filter(
    (block) => block.type === "text",
  );
  if (textBlocks.length !== 1) {
    throw new CliError(
      400,
      `Snippet "${snippet.name}" has ${textBlocks.length} text blocks, so its copy cannot be replaced in one go`,
      `Edit the blocks: growth-cli snippets get ${snippet.id} --export > snippet.json, then growth-cli snippets update ${snippet.id} --file snippet.json`,
    );
  }
  return snippet.contentBlocks.map((block) =>
    block === textBlocks[0]
      ? { ...block, props: { ...block.props, markdown } }
      : block,
  );
};

/** Flags and `--file` merged into an API body; flags win. */
const toBody = (opts: ActionOpts) => ({
  ...(opts.file ? readJsonDocument(opts.file) : {}),
  ...(opts.name !== undefined ? { name: opts.name } : {}),
  ...(opts.description !== undefined ? { description: opts.description } : {}),
});

const requireCopy = (copy: string) => {
  if (!copy) throw new CliError(400, "The text is empty");
  return copy;
};

export const snippetsResource = new Command("snippets").description(
  "Shared email blocks (signature, header, footer) reused across emails",
);

snippetsResource
  .command("list")
  .description("List snippets, newest first")
  .option("--fields <cols>", "Comma-separated columns to display")
  .option("--json", "Output as JSON")
  .option("--format <fmt>", "Output format: text, json, csv, yaml")
  .action(async (opts: ActionOpts) => {
    try {
      const snippets = await listSnippets();
      output(wantsJson(opts) ? { snippets } : snippets.map(snippetRow), {
        json: opts.json,
        format: opts.format,
        fields: opts.fields?.split(","),
      });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

snippetsResource
  .command("get")
  .description("Show one snippet with its content")
  .argument("<id>", "Snippet id")
  .option("--export", "Print the authoring JSON (feeds --file)")
  .option("--json", "Output as JSON")
  .option("--format <fmt>", "Output format: text, json, csv, yaml")
  .action(async (id: string, opts: ActionOpts) => {
    try {
      const snippet = await getSnippet(id);
      if (opts.export) {
        const { name, description, contentBlocks } = snippet;
        print(
          JSON.stringify(
            { name, ...(description ? { description } : {}), contentBlocks },
            null,
            2,
          ),
        );
        return;
      }
      output(wantsJson(opts) ? { snippet } : snippet, {
        json: opts.json,
        format: opts.format,
      });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

snippetsResource
  .command("create")
  .description("Create a snippet from text or a JSON document")
  .option("--name <name>", "Snippet name")
  .option("--description <text>", "Internal note")
  .option("--text <markdown>", "Content, inline")
  .option("--markdown <path>", 'Content, from a markdown file ("-" reads stdin)')
  .option("--file <path>", 'Snippet JSON file ("-" reads stdin)')
  .option("--json", "Output as JSON")
  .addHelpText(
    "after",
    `\nExamples:\n  growth-cli snippets create --name Signature --text "Jane Doe\\nFounder, Acme"\n  growth-cli snippets create --file header.json\n\nDocument:\n  { "name": "Signature", "contentBlocks": [\n      { "type": "text", "props": { "markdown": "Jane Doe, founder" } } ] }`,
  )
  .action(async (opts: ActionOpts) => {
    try {
      const copy = readCopy(opts);
      const data = (await client.post("/email/snippets", {
        ...toBody(opts),
        ...(copy !== undefined
          ? {
              contentBlocks: [
                { type: "text", props: { markdown: requireCopy(copy) } },
              ],
            }
          : {}),
      })) as { snippet: Snippet };
      output(wantsJson(opts) ? data : snippetRow(data.snippet), {
        json: opts.json,
      });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

snippetsResource
  .command("update")
  .description("Update a snippet; every unsent email using it changes too")
  .argument("<id>", "Snippet id")
  .option("--name <name>", "Snippet name")
  .option("--description <text>", 'Internal note ("" clears it)')
  .option("--text <markdown>", "New copy for its text block, inline")
  .option("--markdown <path>", 'New copy, from a file ("-" reads stdin)')
  .option("--file <path>", 'Snippet JSON file ("-" reads stdin)')
  .option("--json", "Output as JSON")
  .addHelpText(
    "after",
    `\n--text and --markdown replace the single text block and keep the others.\nRound-trip for anything else:\n  growth-cli snippets get <id> --export > snippet.json\n  growth-cli snippets update <id> --file snippet.json`,
  )
  .action(async (id: string, opts: ActionOpts) => {
    try {
      const copy = readCopy(opts);
      if (copy !== undefined && opts.file) {
        throw new CliError(400, "Pass either --file or new copy, not both");
      }
      const snippet = await updateSnippet(id, {
        ...toBody(opts),
        ...(copy !== undefined
          ? { contentBlocks: withCopy(await getSnippet(id), requireCopy(copy)) }
          : {}),
      });
      output(wantsJson(opts) ? { snippet } : snippetRow(snippet), {
        json: opts.json,
      });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

snippetsResource
  .command("delete")
  .description("Delete a snippet; emails using it lose that block silently")
  .argument("<id>", "Snippet id")
  .option("--force", "Confirm the deletion")
  .option("--json", "Output as JSON")
  .action(async (id: string, opts: ActionOpts) => {
    try {
      if (!opts.force) {
        const snippet = await getSnippet(id);
        throw new CliError(
          400,
          `Deleting "${snippet.name}" removes it from every email that uses it, with no undo`,
          "Pass --force to confirm.",
        );
      }
      output(await client.delete(snippetPath(id)), { json: wantsJson(opts) });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });
