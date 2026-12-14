import { describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import {
  AiError, answer, applyReply, loadAiSettings, maskKey, nextTurn, REPLY_SCHEMA, saveAiSettings, startConversation, SYSTEM_PROMPT,
  type AiReply, type ClaudeClient,
} from "../src/builder/ai.ts";
import { buildDraft, defaultAnswers, plan, summarize } from "../src/builder/wizard.ts";

const none: AiReply["answers"] = {
  type: null, name: null, purpose: null, placement: null, lengthMinutes: null, service: null, units: null,
  air: null, chats: null, alert: null, options: [], beats: [], places: [],
};

function reply(r: Partial<Omit<AiReply, "answers">> & { answers?: Partial<AiReply["answers"]> }): AiReply {
  return { status: "ask", question: "", why: "", recommended: "", choices: [], ...r, answers: { ...none, ...r.answers } };
}

/** A stand-in for the SDK client that answers with these replies in turn and keeps the requests. */
function fakeClient(replies: (AiReply | Error | { stop: "refusal" })[]) {
  const requests: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const client: ClaudeClient = {
    beta: {
      messages: {
        async create(params) {
          requests.push(structuredClone(params));
          const next = replies.shift();
          if (next instanceof Error) throw next;
          const stop = next && "stop" in next ? next.stop : "end_turn";
          return {
            id: "msg_1", type: "message", role: "assistant", model: params.model, stop_reason: stop, stop_sequence: null,
            content: [
              { type: "thinking", thinking: "", signature: "sig" },
              { type: "text", text: next && !("stop" in next) ? JSON.stringify(next) : "", citations: null },
            ],
            usage: { input_tokens: 1, output_tokens: 1 },
          } as unknown as Anthropic.Beta.BetaMessage;
        },
      },
    },
  };
  return { client, requests };
}

describe("Claude in the wizard", () => {
  it("asks one question at a time, keeps the whole conversation, and applies its answers", async () => {
    const { client, requests } = fakeClient([
      reply({ question: "Who's chasing the suspect?", why: "Sets the units' symbols.", recommended: "Police", choices: ["Police", "Military"], answers: { type: "pursuit", name: "Stolen car pursuit", lengthMinutes: 7 } }),
      reply({
        status: "done",
        answers: {
          service: "law", units: 3, air: true, alert: true,
          options: [{ key: "ending", value: "foot" }, { key: "headStart", value: "20" }, { key: "nonsense", value: "x" }],
          beats: [{ id: "stop", name: "Car stops at the mall", minute: 4, chat: "Vehicle stopped in the mall car park." }, { id: "made-up", name: "x", minute: 1, chat: null }],
          places: [{ key: "end", note: "The mall car park on Dale Mabry" }],
        },
      }),
    ]);
    let c = startConversation("A stolen car is chased across town until the driver bails out at a mall.", defaultAnswers("pursuit"));
    c = await nextTurn(c, client, "claude-sonnet-5-5");
    expect(c.reply?.question).toBe("Who's chasing the suspect?");
    expect(c.answers.name).toBe("Stolen car pursuit");
    expect(c.answers.length).toBe(420);
    c = answer(c, "Police, three cars");
    c = await nextTurn(c, client, "claude-sonnet-5-5");
    expect(c.reply?.status).toBe("done");
    expect(c.answers).toMatchObject({ service: "law", units: 3, air: true, alert: true, options: { ending: "foot", headStart: 20 } });
    expect(c.answers.options).not.toHaveProperty("nonsense");
    expect(c.answers.beatTimes).toEqual({ stop: 240 });
    expect(c.answers.beatNames).toEqual({ stop: "Car stops at the mall" });
    expect(c.answers.placeHints).toEqual({ end: "The mall car park on Dale Mabry" });
    expect(c.answers.conversation?.turns).toEqual([{ question: "Who's chasing the suspect?", answer: "Police, three cars" }]);

    // The request: the chosen model, structured output, fallbacks, and the history with Claude's whole reply.
    const last = requests[1];
    expect(last.model).toBe("claude-sonnet-5-5");
    expect(last.output_config?.format).toEqual({ type: "json_schema", schema: REPLY_SCHEMA });
    expect(last.fallbacks).toBe("default");
    expect(last.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(last.system).toBe(SYSTEM_PROMPT);
    expect(last.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect((last.messages[1].content as { type: string }[]).map((b) => b.type)).toEqual(["thinking", "text"]);
  });

  it("puts Claude's beat names and chat lines into the Scenario it builds", async () => {
    const { client } = fakeClient([reply({ status: "done", answers: { type: "pursuit", beats: [{ id: "stop", name: "Car stops at the mall", minute: null, chat: "Vehicle stopped in the mall car park." }] } })]);
    const c = await nextTurn(startConversation("A pursuit.", defaultAnswers("pursuit")), client, "claude-opus-5-5");
    const a = { ...c.answers, places: { start: { lat: 27.94, lon: -82.46 }, end: { lat: 27.96, lon: -82.45 } } };
    const chats = summarize(plan(a), a).filter((x) => x.group === "Chat Messages").map((x) => x.text);
    expect(chats).toContain("Vehicle stopped in the mall car park.");
    const { draft } = await buildDraft(a);
    expect(draft.cues.map((q) => q.name)).toContain("Car stops at the mall");
    expect(draft.wizard?.answers.conversation?.description).toBe("A pursuit.");
  });

  it("switches type when Claude decides it's a different kind of Scenario, keeping the name and purpose", () => {
    const start = { ...defaultAnswers("pursuit"), name: "Night exercise", purpose: "Practise a cordon." };
    const a = applyReply(start, { ...none, type: "incident", units: 99, service: "sar", options: [{ key: "radius", value: "250" }] });
    expect(a).toMatchObject({ type: "incident", name: "Night exercise", purpose: "Practise a cordon.", units: 8, service: "sar", options: { radius: 250 } });
    // A service the type doesn't allow is ignored.
    expect(applyReply(defaultAnswers("wildfire"), { ...none, service: "law" }).service).toBe("fire");
  });

  it("wraps up when the Author has had enough", async () => {
    const { client, requests } = fakeClient([reply({ status: "ask", question: "Anything else?" })]);
    const c = await nextTurn(startConversation("A search.", defaultAnswers("search")), client, "claude-sonnet-5-5", { wrapUp: true });
    expect(c.reply?.status).toBe("done");
    expect(requests[0].messages.at(-1)?.content).toMatch(/enough questions/);
  });

  it("explains failures in plain words", async () => {
    const auth = new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, "invalid x-api-key", new Headers());
    await expect(nextTurn(startConversation("x", defaultAnswers("pursuit")), fakeClient([auth]).client, "claude-sonnet-5-5")).rejects.toThrow(/didn't accept the API key/);
    await expect(nextTurn(startConversation("x", defaultAnswers("pursuit")), fakeClient([{ stop: "refusal" }]).client, "claude-sonnet-5-5")).rejects.toThrow(AiError);
  });

  it("keeps the key only in this browser, and can forget it", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    expect(loadAiSettings(storage)).toEqual({ key: "", model: "claude-sonnet-5-5" });
    saveAiSettings({ key: "sk-ant-api03-abcdefghijklmnop", model: "claude-opus-5-5" }, storage);
    expect(loadAiSettings(storage)).toEqual({ key: "sk-ant-api03-abcdefghijklmnop", model: "claude-opus-5-5" });
    expect(maskKey("sk-ant-api03-abcdefghijklmnop")).toBe("sk-ant-…mnop");
    saveAiSettings({ key: "", model: "claude-sonnet-5-5" }, storage);
    expect(store.size).toBe(0);
  });
});
