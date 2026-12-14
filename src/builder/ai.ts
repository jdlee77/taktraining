/**
 * Claude in the wizard: the Author describes the Scenario in a sentence or two, and
 * Claude asks one clarifying question at a time, each with a recommended answer,
 * until nothing important is unclear. Every reply carries Claude's current
 * understanding as wizard answers (checked against a schema and clamped here), so the
 * same generator builds the draft and Claude can't produce an invalid Scenario. Claude
 * never gives positions: places are still tapped on the map.
 *
 * The call goes straight from the browser to the Anthropic API with the Author's own
 * key, which is kept only in this browser.
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { defaultAnswers, SERVICES, WIZARD_TYPES, wizardType, type Service, type WizardAnswers, type WizardTypeId } from "./wizard.ts";

// ---- The key and model ------------------------------------------------------

export const AI_MODELS = [
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5 (fast, lower cost)" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5 (more thorough)" },
] as const;
export type AiModel = (typeof AI_MODELS)[number]["id"];

export interface AiSettings {
  key: string;
  model: AiModel;
}

const AI_KEY = "taktraining.builder.ai";

export function loadAiSettings(storage: Pick<Storage, "getItem"> = localStorage): AiSettings {
  try {
    const raw = JSON.parse(storage.getItem(AI_KEY) ?? "{}") as Partial<AiSettings>;
    const model = AI_MODELS.some((m) => m.id === raw.model) ? (raw.model as AiModel) : AI_MODELS[0].id;
    return { key: typeof raw.key === "string" ? raw.key : "", model };
  } catch {
    return { key: "", model: AI_MODELS[0].id };
  }
}

export function saveAiSettings(s: AiSettings, storage: Pick<Storage, "setItem" | "removeItem"> = localStorage) {
  if (!s.key && s.model === AI_MODELS[0].id) storage.removeItem(AI_KEY);
  else storage.setItem(AI_KEY, JSON.stringify(s));
}

/** "sk-ant-…a1b2", for showing which key is saved without showing it. */
export const maskKey = (key: string) => (key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : key ? "…" : "");

// ---- What Claude returns ----------------------------------------------------

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const TYPE_IDS = WIZARD_TYPES.map((t) => t.id);
const SERVICE_IDS = Object.keys(SERVICES) as Service[];

/** The JSON schema of each reply (structured output). Null means "no change". */
export const REPLY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "question", "why", "recommended", "choices", "answers"],
  properties: {
    status: { type: "string", enum: ["ask", "done"] },
    question: { type: "string", description: "The one question to ask now; empty when status is done." },
    why: { type: "string", description: "One short sentence on why it matters to the Scenario." },
    recommended: { type: "string", description: "The answer you recommend, written as the Author would say it." },
    choices: { type: "array", items: { type: "string" }, description: "2 to 4 short possible answers, the recommended one first; empty for open questions." },
    answers: {
      type: "object",
      additionalProperties: false,
      required: ["type", "name", "purpose", "placement", "lengthMinutes", "service", "units", "air", "chats", "alert", "options", "beats", "places"],
      properties: {
        type: nullable({ type: "string", enum: TYPE_IDS }),
        name: nullable({ type: "string" }),
        purpose: nullable({ type: "string" }),
        placement: nullable({ type: "string", enum: ["fixed", "relocatable"] }),
        lengthMinutes: nullable({ type: "number" }),
        service: nullable({ type: "string", enum: SERVICE_IDS }),
        units: nullable({ type: "integer" }),
        air: nullable({ type: "boolean" }),
        chats: nullable({ type: "boolean" }),
        alert: nullable({ type: "boolean" }),
        options: {
          type: "array",
          items: { type: "object", additionalProperties: false, required: ["key", "value"], properties: { key: { type: "string" }, value: { type: "string" } } },
        },
        beats: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "name", "minute", "chat"],
            properties: { id: { type: "string" }, name: nullable({ type: "string" }), minute: nullable({ type: "number" }), chat: nullable({ type: "string" }) },
          },
        },
        places: {
          type: "array",
          items: { type: "object", additionalProperties: false, required: ["key", "note"], properties: { key: { type: "string" }, note: { type: "string" } } },
        },
      },
    },
  },
} as const;

const Reply = z.object({
  status: z.enum(["ask", "done"]),
  question: z.string(),
  why: z.string(),
  recommended: z.string(),
  choices: z.array(z.string()),
  answers: z.object({
    type: z.string().nullable(),
    name: z.string().nullable(),
    purpose: z.string().nullable(),
    placement: z.string().nullable(),
    lengthMinutes: z.number().nullable(),
    service: z.string().nullable(),
    units: z.number().nullable(),
    air: z.boolean().nullable(),
    chats: z.boolean().nullable(),
    alert: z.boolean().nullable(),
    options: z.array(z.object({ key: z.string(), value: z.string() })),
    beats: z.array(z.object({ id: z.string(), name: z.string().nullable(), minute: z.number().nullable(), chat: z.string().nullable() })),
    places: z.array(z.object({ key: z.string(), note: z.string() })),
  }),
});
export type AiReply = z.infer<typeof Reply>;

const clip = (s: string, n: number) => s.trim().replace(/\s+/g, " ").slice(0, n);

/**
 * The answers with Claude's reply applied. Anything that isn't valid for the type (an
 * unknown option, a number out of range, a beat that doesn't exist) is left as it was.
 */
export function applyReply(prev: WizardAnswers, r: AiReply["answers"]): WizardAnswers {
  let a: WizardAnswers = structuredClone(prev);
  if (r.type && TYPE_IDS.includes(r.type as WizardTypeId) && r.type !== a.type && r.type !== "custom") {
    const fresh = defaultAnswers(r.type as WizardTypeId, a.service);
    a = { ...fresh, name: a.name === wizardType(a.type).name ? fresh.name : a.name, purpose: a.purpose, placement: a.placement, chats: a.chats, conversation: a.conversation };
  }
  const t = wizardType(a.type);
  if (r.name?.trim()) a.name = clip(r.name, 60);
  if (r.purpose?.trim()) a.purpose = clip(r.purpose, 400);
  if (r.placement === "fixed" || r.placement === "relocatable") a.placement = r.placement;
  if (r.lengthMinutes && r.lengthMinutes >= 1) a.length = Math.round(Math.min(120, r.lengthMinutes) * 60);
  if (r.service && t.services.includes(r.service as Service)) a.service = r.service as Service;
  if (r.units !== null && t.units.max) a.units = Math.max(t.units.min, Math.min(t.units.max, Math.round(r.units)));
  if (r.air !== null && a.type !== "custom") a.air = r.air;
  if (r.chats !== null) a.chats = r.chats;
  if (r.alert !== null && a.type !== "custom") a.alert = r.alert;
  for (const o of r.options) {
    const q = t.questions.find((x) => x.key === o.key);
    if (!q) continue;
    if (q.kind === "choice" && q.options?.some((x) => x.value === o.value)) a.options[q.key] = o.value;
    if (q.kind === "number") {
      const n = Number(o.value);
      if (Number.isFinite(n)) a.options[q.key] = Math.max(q.min ?? 0, Math.min(q.max ?? 1e9, Math.round(n)));
    }
    if (q.kind === "text" && o.value.trim()) a.options[q.key] = clip(o.value, 40);
  }
  for (const b of r.beats) {
    if (!t.beats.some((x) => x.id === b.id)) continue;
    if (b.name?.trim()) (a.beatNames ??= {})[b.id] = clip(b.name, 40);
    if (b.minute !== null && b.minute >= 0) a.beatTimes[b.id] = Math.round(Math.min(b.minute * 60, a.length));
    if (b.chat?.trim()) (a.beatText ??= {})[b.id] = clip(b.chat, 120);
  }
  for (const p of r.places) {
    if (t.places.some((x) => x.key === p.key) && p.note.trim()) (a.placeHints ??= {})[p.key] = clip(p.note, 120);
  }
  return a;
}

// ---- The conversation -------------------------------------------------------

/** What `create` needs from the SDK client, so tests can stand in for it. */
export interface ClaudeClient {
  beta: { messages: { create(params: Anthropic.Beta.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.BetaMessage> } };
}

export function claudeClient(key: string): ClaudeClient {
  // The Author's own key, in their own browser: the SDK calls this "dangerous" because
  // anyone who can read the page can read the key, which is the case here by design.
  return new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

export interface Conversation {
  messages: Anthropic.Beta.BetaMessageParam[];
  /** The latest reply. */
  reply: AiReply | null;
  answers: WizardAnswers;
}

export class AiError extends Error {}

/** Starts a conversation from the Author's description. */
export function startConversation(description: string, answers: WizardAnswers): Conversation {
  const a = structuredClone(answers);
  a.conversation = { description: clip(description, 2000), turns: [] };
  return {
    messages: [{
      role: "user",
      content: `Here's the Scenario I want to build:\n\n${description.trim()}\n\nThe wizard's answers so far (defaults I haven't confirmed):\n${JSON.stringify(summaryOf(a), null, 1)}`,
    }],
    reply: null,
    answers: a,
  };
}

/** The Author's answer to the last question. */
export function answer(c: Conversation, text: string): Conversation {
  const question = c.reply?.question ?? "";
  const answers = structuredClone(c.answers);
  answers.conversation?.turns.push({ question: clip(question, 300), answer: clip(text, 600) });
  return { ...c, answers, messages: [...c.messages, { role: "user", content: text.trim() || "No preference: use your recommendation." }] };
}

/** Asks Claude for the next question (or to finish), and applies its answers. */
export async function nextTurn(c: Conversation, client: ClaudeClient, model: AiModel, { wrapUp = false } = {}): Promise<Conversation> {
  const messages: Anthropic.Beta.BetaMessageParam[] = wrapUp
    ? [...c.messages, { role: "user", content: "That's enough questions. Set status to done and give your final answers, using your recommendations for anything still open." }]
    : c.messages;
  let res: Anthropic.Beta.BetaMessage;
  try {
    res = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM_PROMPT,
      output_config: { effort: "medium", format: { type: "json_schema", schema: REPLY_SCHEMA as unknown as Record<string, unknown> } },
      messages,
    });
  } catch (e) {
    throw new AiError(describeError(e));
  }
  if (res.stop_reason === "refusal") throw new AiError("Claude declined to help with this description. Try rewording it, or carry on with the wizard's own questions.");
  if (res.stop_reason === "max_tokens") throw new AiError("Claude's reply was cut off. Try again.");
  const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let reply: AiReply;
  try {
    reply = Reply.parse(JSON.parse(text));
  } catch {
    throw new AiError("Claude's reply wasn't in the expected form. Try again.");
  }
  if (wrapUp) reply = { ...reply, status: "done" };
  return {
    // Keep Claude's whole reply (thinking included) in the history, as the API expects.
    messages: [...messages, { role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] }],
    reply,
    answers: applyReply(c.answers, reply.answers),
  };
}

function describeError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Anthropic didn't accept the API key. Check it under ⚙ Settings.";
  if (e instanceof Anthropic.PermissionDeniedError) return "This API key isn't allowed to use that model. Choose another model under ⚙ Settings.";
  if (e instanceof Anthropic.RateLimitError) return "Too many requests for this API key just now. Wait a minute and try again.";
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach Anthropic. Check the internet connection.";
  if (e instanceof Anthropic.APIError) return `Anthropic answered with an error (${e.status ?? "no status"}): ${e.message}`;
  return (e as Error)?.message ?? String(e);
}

/** The answers as Claude sees them: no ids or internal bookkeeping. */
function summaryOf(a: WizardAnswers) {
  return {
    type: a.type, name: a.name, purpose: a.purpose, placement: a.placement, lengthMinutes: a.length / 60, service: a.service,
    units: a.units, air: a.air, chats: a.chats, alert: a.alert, options: a.options,
  };
}

const typeGuide = WIZARD_TYPES.filter((t) => t.id !== "custom").map((t) => [
  `### ${t.id}: ${t.name}`,
  t.blurb,
  `Services: ${t.services.join(", ")}. ${t.units.label}: ${t.units.min}-${t.units.max} (default ${t.units.default}). Default length: ${t.length} minutes.`,
  `Places the Author taps on the map afterwards: ${t.places.map((p) => `${p.key}${p.optional ? " (optional)" : ""}`).join(", ")}.`,
  `Options: ${t.questions.map((q) => `${q.key} (${q.label}; ${q.kind === "choice" ? `one of ${q.options!.map((o) => o.value).join("/")}` : q.kind === "number" ? `number ${q.min}-${q.max}` : "short text"}; default ${JSON.stringify(q.default)})`).join("; ") || "none"}.`,
  `Story beats (id: name, default share of the length): ${t.beats.map((b) => `${b.id}: ${b.name} at ${Math.round(b.at * 100)}%${b.needs ? ` (only with ${b.needs === "air" ? "air support" : "the climax alert"})` : ""}`).join("; ")}.`,
].join("\n")).join("\n\n");

export const SYSTEM_PROMPT = `You help public safety and military trainers build TAK training Scenarios in the TAK Training Scenario Builder. A Scenario plays scripted units, markers, routes, shapes, alerts and chat messages onto the maps of real TAK devices (ATAK, CloudTAK) so Participants can see what TAK can do.

The Builder has a wizard that lays a Scenario out from a few answers; your job is to fill in those answers by asking the trainer clarifying questions, the way an experienced exercise planner would.

How to work:
- Ask exactly one question per reply: the most important thing still unclear. Typical order: the kind of Scenario, who is playing, what happens and how it ends, the climax (alert) and air support, how many units, then timing.
- Give each question a short reason ("why"), a recommended answer, and 2 to 4 short choices with the recommended one first. Leave choices empty only for genuinely open questions.
- Don't ask about things the trainer has already made clear, or that sensible defaults cover. Most Scenarios need 3 to 6 questions; never more than 8.
- Never ask for coordinates or addresses, and never invent positions: after you finish, the trainer taps each place on the map. If the trainer mentions a place, record it in "places" against the wizard's place key so the wizard can remind them.
- In every reply, return your full current understanding in "answers". Use null for anything you have no view on yet, and [] for lists with nothing to add. Only use the types, services, option keys and values, and beat ids listed below.
- Beats: you may rename a beat to fit the story (keep names under 40 characters), set the minute it happens (from the start of the Run, within the length), and write the radio-style chat line sent at that beat (under 80 characters, plain words, callsigns rather than people's names).
- Name: a short title for the Scenario. Purpose: one or two sentences on what Participants should notice or learn, shown to the Presenter.
- When nothing important is unclear, set status to "done", leave question, why and recommended empty and choices [], and give your final answers.
- Write in plain English for a trainer, not a programmer. Never mention JSON, schemas or field names in questions.

Services (who's playing) and their callsigns: ${SERVICE_IDS.map((s) => `${s} (${SERVICES[s].name}: ${SERVICES[s].vehicle[0]}-1, air ${SERVICES[s].air[0]}-1)`).join("; ")}.
Placement: "fixed" plays where it's built, with ground paths following real roads (the usual choice); "relocatable" can be placed anywhere by the Presenter, with straight-line paths.
Air support adds a helicopter or aircraft that works over the scene. Chat messages are short reports from units. The climax alert is an emergency alert (911, Ring The Bell or In Contact, by service) sent by a unit at the key moment.

The Scenario types (the "custom" type isn't available to you; pick the closest of these):

${typeGuide}`;
