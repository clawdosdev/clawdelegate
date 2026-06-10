// Venice AI client — privacy-first inference, OpenAI-compatible endpoint.
// Used as the agent's brain. Falls back to canned output when no key is set
// so the permission/delegation flow stays demoable offline.
const VENICE_KEY = process.env.VENICE_API_KEY;
const VENICE_MODEL = process.env.VENICE_MODEL || "llama-3.3-70b";
const VENICE_URL = "https://api.venice.ai/api/v1/chat/completions";

export const veniceStatus = () => ({ hasKey: Boolean(VENICE_KEY), model: VENICE_MODEL });

const OFFLINE = [
  "[VENICE OFFLINE] No VENICE_API_KEY on the firmware bus — running canned cognition. Set the key to give this agent a real brain.",
  "[VENICE OFFLINE] Budget verified via ERC-7710, but inference is dark. Add VENICE_API_KEY and re-run.",
];
let offlineIdx = 0;

export async function think({ system, prompt, timeoutMs = 45000 }) {
  if (!VENICE_KEY) {
    return { text: OFFLINE[offlineIdx++ % OFFLINE.length], offline: true };
  }
  try {
    return await thinkOnline({ system, prompt, timeoutMs });
  } catch (e) {
    const msg = e?.message || String(e);
    if (/insufficient/i.test(msg)) {
      return {
        text: "[VENICE LOW BALANCE] Key is valid but the Venice account has no USD/Diem credits — top up at venice.ai/settings/api (or stake VVV for daily Diem) and re-run.",
        offline: true,
      };
    }
    return { text: `[VENICE ERROR] ${msg.slice(0, 180)} — falling back to canned cognition.`, offline: true };
  }
}

async function thinkOnline({ system, prompt, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(VENICE_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${VENICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: VENICE_MODEL,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
        temperature: 0.7,
        max_tokens: 700,
      }),
    });
    if (!res.ok) throw new Error(`venice ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content?.trim() || "";
    if (!text) throw new Error("venice: empty completion");
    return { text, offline: false, usage: json.usage };
  } finally {
    clearTimeout(timer);
  }
}
