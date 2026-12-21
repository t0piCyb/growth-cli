import { Command } from "commander";
import { client } from "../lib/client.js";
import { globalFlags } from "../lib/config.js";
import { CliError, handleError } from "../lib/errors.js";
import { readJsonDocument } from "../lib/jsonFile.js";
import { output, print } from "../lib/output.js";
import { readCopy, readTextFile } from "../lib/textInput.js";
import { splitList } from "../lib/values.js";
import {
  getSnippet,
  listSnippets,
  snippetPreview,
  updateSnippet,
  withCopy,
} from "./snippets.js";

/**
 * How the organization's emails look and sign: `signature`, `branding` and
 * `settings`. The last two are views on the same `/email/settings` document;
 * a PATCH writes only the keys sent, and "" clears a text value.
 */

type Settings = {
  branding: Record<string, string | null>;
  writingStyle: Record<string, string | null>;
  support: Record<string, string | null>;
  testRecipients: string[];
  storeSentEmails: boolean;
};

const wantsJson = (opts: { json?: boolean }) => opts.json ?? globalFlags.json;

const loadSettings = async () =>
  ((await client.get("/email/settings")) as { settings: Settings }).settings;

const patchSettings = async (body: Record<string, unknown>) =>
  ((await client.patch("/email/settings", body)) as { settings: Settings })
    .settings;

/** Drops the flags that were not passed; "" stays, it clears the value. */
const defined = (values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  );

const orEmpty = (value: string | null | undefined) => value ?? "(not set)";

/* ------------------------------------------------------------------ */
/* signature                                                           */
/* ------------------------------------------------------------------ */

type SignatureOpts = {
  json?: boolean;
  snippet?: string;
  support?: boolean;
  text?: string;
  markdown?: string;
};

/**
 * Nothing marks a snippet as the signature, so it is found by name. Zero or
 * several matches is an error listing the ids: guessing would rewrite the
 * wrong block in every email.
 */
const findSignature = async (id?: string) => {
  if (id) return getSnippet(id);
  const snippets = await listSnippets();
  const matches = snippets.filter((entry) => /signature/i.test(entry.name));
  if (matches.length === 1) return matches[0]!;

  const candidates = matches.length > 1 ? matches : snippets;
  const listed = candidates
    .map((entry) => `${entry.id} "${entry.name}"`)
    .join(", ");
  throw new CliError(
    matches.length > 1 ? 409 : 404,
    matches.length > 1
      ? `Several snippets are named like a signature: ${listed}`
      : `No snippet has "signature" in its name${listed ? `. Snippets: ${listed}` : ""}`,
    candidates.length > 0
      ? "Pass --snippet <id> to choose one."
      : 'Create one: growth-cli snippets create --name Signature --text "..."',
  );
};

export const signatureResource = new Command("signature").description(
  "The signature closing the organization's emails, and the support one",
);

signatureResource
  .command("show")
  .description("Show the email signature")
  .option("--snippet <id>", "Snippet to read, when its name is not Signature")
  .option("--support", "Show the support inbox signature instead")
  .option("--json", "Output as JSON")
  .action(async (opts: SignatureOpts) => {
    try {
      if (opts.support) {
        const { signature } = (await loadSettings()).support;
        if (wantsJson(opts)) output({ signature }, { json: true });
        else print(orEmpty(signature));
        return;
      }
      const snippet = await findSignature(opts.snippet);
      if (wantsJson(opts)) output({ snippet }, { json: true });
      else print(snippetPreview(snippet));
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

signatureResource
  .command("set")
  .description("Replace the signature text; unsent emails pick it up too")
  .option("--text <markdown>", "New signature, inline")
  .option("--markdown <path>", 'New signature, from a file ("-" reads stdin)')
  .option("--snippet <id>", "Snippet to write, when its name is not Signature")
  .option("--support", 'Set the support inbox signature instead ("" clears it)')
  .option("--json", "Output as JSON")
  .addHelpText(
    "after",
    `\nExamples:\n  growth-cli signature set --text "**Jane Doe**\\nFounder, [Acme](https://acme.com)"\n  growth-cli signature set --markdown signature.md\n  growth-cli signature set --support --text "The Acme team"\n\nOnly the text changes: a logo, divider or link block in the snippet stays.\nThe support signature is used when no support reply template is set.`,
  )
  .action(async (opts: SignatureOpts) => {
    try {
      const copy = readCopy(opts);
      if (copy === undefined) {
        throw new CliError(400, "Pass --text or --markdown");
      }
      if (opts.support) {
        const { support } = await patchSettings({
          support: { signature: copy },
        });
        if (wantsJson(opts)) {
          output({ signature: support.signature }, { json: true });
        } else print(orEmpty(support.signature));
        return;
      }
      if (!copy) {
        throw new CliError(
          400,
          "The signature is empty",
          "To drop it from every email, delete the snippet: growth-cli snippets delete <id>",
        );
      }
      const current = await findSignature(opts.snippet);
      const snippet = await updateSnippet(current.id, {
        contentBlocks: withCopy(current, copy),
      });
      if (wantsJson(opts)) output({ snippet }, { json: true });
      else print(snippetPreview(snippet));
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

/* ------------------------------------------------------------------ */
/* branding                                                            */
/* ------------------------------------------------------------------ */

type BrandingOpts = {
  json?: boolean;
  primaryColor?: string;
  backgroundColor?: string;
  cardColor?: string;
  textColor?: string;
  font?: string;
  radius?: string;
  unsubscribeLabel?: string;
  css?: string;
  clearCss?: boolean;
};

export const brandingResource = new Command("branding").description(
  "Colors, font, corners and unsubscribe label of every email",
);

brandingResource
  .command("show")
  .description("Show the email branding")
  .option("--json", "Output as JSON")
  .action(async (opts: BrandingOpts) => {
    try {
      const { branding } = await loadSettings();
      output(wantsJson(opts) ? { branding } : branding, { json: opts.json });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

brandingResource
  .command("set")
  .description('Change the values passed, keep the others ("" resets one)')
  .option("--primary-color <hex>", "Buttons and links, e.g. #0f766e")
  .option("--background-color <hex>", "Around the email card")
  .option("--card-color <hex>", "Email card background")
  .option("--text-color <hex>", "Body text")
  .option(
    "--font <key>",
    "system, arial, helvetica, georgia, times, verdana, trebuchet, courier",
  )
  .option("--radius <key>", "Corners: none, small, medium, large")
  .option("--unsubscribe-label <text>", "Footer unsubscribe link text")
  .option("--css <path>", 'Custom CSS file ("-" reads stdin)')
  .option("--clear-css", "Remove the custom CSS")
  .option("--json", "Output as JSON")
  .action(async (opts: BrandingOpts) => {
    try {
      if (opts.css && opts.clearCss) {
        throw new CliError(400, "Pass either --css or --clear-css, not both");
      }
      const patch = defined({
        primaryColor: opts.primaryColor,
        secondaryColor: opts.backgroundColor,
        containerColor: opts.cardColor,
        textColor: opts.textColor,
        fontFamily: opts.font,
        radius: opts.radius,
        unsubscribeLabel: opts.unsubscribeLabel,
        globalCss: opts.clearCss
          ? ""
          : opts.css
            ? readTextFile(opts.css)
            : undefined,
      });
      if (Object.keys(patch).length === 0) {
        throw new CliError(400, "Nothing to change", "See branding set --help");
      }
      const { branding } = await patchSettings({ branding: patch });
      output(wantsJson(opts) ? { branding } : branding, { json: opts.json });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

/* ------------------------------------------------------------------ */
/* settings                                                            */
/* ------------------------------------------------------------------ */

type SettingsOpts = {
  json?: boolean;
  export?: boolean;
  file?: string;
  testRecipients?: string;
  storeSentEmails?: string;
  tone?: string;
  audience?: string;
  sample?: string;
  supportEmail?: string;
  supportKnowledge?: string;
};

const parseSwitch = (value: string) => {
  if (value === "on") return true;
  if (value === "off") return false;
  throw new CliError(400, "--store-sent-emails must be on or off");
};

/** One flat row per setting; long texts are cut, `--json` has them whole. */
const settingsRows = (settings: Settings) => {
  const short = (value: string | null | undefined) =>
    orEmpty(value).replace(/\s+/g, " ").slice(0, 80);
  return {
    testRecipients: settings.testRecipients.join(", ") || "(not set)",
    storeSentEmails: settings.storeSentEmails ? "on" : "off",
    tone: short(settings.writingStyle.tone),
    audience: short(settings.writingStyle.audience),
    sample: short(settings.writingStyle.sample),
    supportEmail: short(settings.support.supportEmail),
    supportSignature: short(settings.support.signature),
    supportKnowledge: short(settings.support.projectKnowledge),
  };
};

export const settingsResource = new Command("settings").description(
  "Test recipients, sent-email storage, AI writing style and support inbox",
);

settingsResource
  .command("show")
  .description("Show the email settings")
  .option("--export", "Print the whole document, branding included, for --file")
  .option("--json", "Output as JSON")
  .action(async (opts: SettingsOpts) => {
    try {
      const settings = await loadSettings();
      if (opts.export) {
        print(JSON.stringify(settings, null, 2));
        return;
      }
      output(wantsJson(opts) ? { settings } : settingsRows(settings), {
        json: opts.json,
      });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });

settingsResource
  .command("set")
  .description('Change the values passed, keep the others ("" clears a text)')
  .option("--test-recipients <emails>", "Replace the list, comma-separated")
  .option("--store-sent-emails <on|off>", "Archive the HTML of sent emails")
  .option("--tone <text>", "AI writing: brand voice")
  .option("--audience <text>", "AI writing: who reads the emails")
  .option("--sample <path>", 'AI writing: sample email file ("-" reads stdin)')
  .option("--support-email <address>", "Support inbox sender address")
  .option("--support-knowledge <path>", "Product context file for AI replies")
  .option("--file <path>", 'Settings JSON file ("-" reads stdin)')
  .option("--json", "Output as JSON")
  .addHelpText(
    "after",
    `\nCopy an organization's settings to another:\n  growth-cli --profile a settings show --export > settings.json\n  growth-cli --profile b settings set --file settings.json`,
  )
  .action(async (opts: SettingsOpts) => {
    try {
      const writingStyle = defined({
        tone: opts.tone,
        audience: opts.audience,
        sample: opts.sample ? readTextFile(opts.sample) : opts.sample,
      });
      const support = defined({
        supportEmail: opts.supportEmail,
        projectKnowledge: opts.supportKnowledge
          ? readTextFile(opts.supportKnowledge)
          : opts.supportKnowledge,
      });
      const flags = {
        ...(Object.keys(writingStyle).length > 0 ? { writingStyle } : {}),
        ...(Object.keys(support).length > 0 ? { support } : {}),
        ...(opts.testRecipients !== undefined
          ? { testRecipients: splitList(opts.testRecipients) }
          : {}),
        ...(opts.storeSentEmails !== undefined
          ? { storeSentEmails: parseSwitch(opts.storeSentEmails) }
          : {}),
      };
      if (opts.file && Object.keys(flags).length > 0) {
        throw new CliError(400, "Pass either --file or flags, not both");
      }
      const body = opts.file ? readJsonDocument(opts.file) : flags;
      if (Object.keys(body).length === 0) {
        throw new CliError(400, "Nothing to change", "See settings set --help");
      }
      const settings = await patchSettings(body);
      output(wantsJson(opts) ? { settings } : settingsRows(settings), {
        json: opts.json,
      });
    } catch (err) {
      handleError(err, wantsJson(opts));
    }
  });
