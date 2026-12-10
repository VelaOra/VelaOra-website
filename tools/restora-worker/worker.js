/**
 * Restora API Worker (hardened) — VelaOra
 *
 * The browser can no longer choose the model, the system prompt or the
 * token limit. Those are fixed here, on the server. The browser only sends
 * structured data for one of three features:
 *
 *   { mode: "assessment", answers: { onset: "...", type: "...", ... } }
 *   { mode: "tip",        module: "Sleep Restriction" }
 *   { mode: "coach",      messages: [{role, content}], context?: "..." }
 *
 * For a smooth switch-over it also understands the payloads sent by the
 * current live restora.html (no "mode" field), maps them to the modes
 * above and ignores any model / system / max_tokens they contain.
 *
 * Required settings (Cloudflare dashboard → Worker → Settings):
 *   - Secret      ANTHROPIC_API_KEY   (already exists — keep it as a Secret)
 *   - Rate limit  RESTORA_LIMITER     (binding; see deployment notes)
 */

const MODEL = "claude-haiku-4-5"; // cheapest current model; was claude-sonnet-4-6

const ALLOWED_ORIGINS = [
  "https://velaora.co.nz",
  "https://www.velaora.co.nz",
];
// Netlify deploy previews / branch deploys of the VelaOra site, e.g.
// https://deploy-preview-3--SITENAME.netlify.app — set SITENAME below.
const NETLIFY_SITE = "velaora";
const PREVIEW_ORIGIN = new RegExp(
  "^https://[a-z0-9-]+--" + NETLIFY_SITE + "\\.netlify\\.app$"
);

const MAX_BODY_BYTES = 20000;
const MAX_TURNS = 20;          // coach: messages kept per request
const MAX_MSG_CHARS = 1500;    // coach: per message
const MAX_CONTEXT_CHARS = 600; // coach: assessment summary passed back in

const SAFETY = `Safety: You are not a doctor, therapist or crisis service and must not present yourself as one, diagnose any condition, or recommend starting, stopping or changing medication. If the person mentions thoughts of suicide or self-harm, feeling unsafe, or being in danger, respond with warmth, encourage them to get support now, and give these numbers: in New Zealand call 111 in an emergency, or free call or text 1737 any time to talk with a trained counsellor; in Australia call 000 in an emergency or Lifeline on 13 11 14. Suggest seeing a GP for sleep problems lasting more than a few weeks, loud snoring or pauses in breathing, very low mood, or symptoms that worry them. Sleep restriction is not suitable for everyone (for example people with epilepsy, bipolar disorder, or jobs where sleepiness is dangerous) — suggest checking with a GP first.`;

const QUESTIONS = {
  onset: ["Less than 3 months", "3–6 months", "6–12 months", "Over a year"],
  type: ["Can't fall asleep", "Wake during the night", "Wake too early", "Unrefreshing sleep", "All of the above"],
  worry: ["Rarely", "Sometimes", "Often", "Almost every night"],
  anxiety: ["Not at all", "Mildly", "Moderately", "Very anxious"],
  screen: ["None", "Under 15 mins", "15–30 mins", "Over 30 mins"],
  caffeine: ["Not at all", "Before noon", "Afternoon", "Evening"],
  routine: ["Yes, always", "Mostly", "Rarely", "No"],
  naps: ["Never", "Occasionally", "Most days", "Daily, over an hour"],
  hormones: ["Not applicable / unsure", "Rarely", "Sometimes", "Yes, noticeably"],
  mood: ["Good", "Somewhat low", "Persistently low", "Anxious or overwhelmed"],
};

const MODULES = [
  "Sleep Restriction", "Stimulus Control", "Cognitive Restructuring",
  "Sleep Hygiene", "Worry Time", "Progressive Muscle Relaxation",
];

// ── Prompt builders (server-side only) ─────────────────────────────────────
function assessmentRequest(answers) {
  return {
    max_tokens: 700,
    system: `You are Restora's sleep coach, a supportive guide for women with sleep difficulties, drawing on CBT-I (cognitive behavioural therapy for insomnia) principles. You give general information only, not a diagnosis. ${SAFETY}`,
    messages: [{
      role: "user",
      content: `A woman completed Restora's sleep questionnaire. Write a warm, plain-English summary (2–3 sentences) of the sleep pattern her answers suggest and the factors that may be contributing, including relevant hormonal or lifestyle factors. Do not call it a diagnosis and do not name a medical condition as certain. Then give 4 specific, practical, evidence-based suggestions. If her answers suggest persistently low mood, gently suggest talking to her GP. Respond ONLY as valid JSON: {"diagnosis":"<the summary>","type":"<short pattern label, e.g. 'Trouble falling asleep'>","recommendations":["...","...","...","..."]}. Answers: ${JSON.stringify(answers)}`,
    }],
  };
}

function tipRequest(module) {
  return {
    max_tokens: 300,
    system: `You are Restora's sleep coach. ${SAFETY}`,
    messages: [{
      role: "user",
      content: `Give one warm, specific, practical tip for a woman starting "${module}" as part of a CBT-I-based approach to sleep. 2–3 sentences. Be encouraging, concrete and compassionate.`,
    }],
  };
}

function coachRequest(messages, context) {
  const ctx = context ? ` Context from her questionnaire (general summary, not a diagnosis): ${context}` : "";
  return {
    max_tokens: 500,
    system: `You are Restora's sleep coach, a warm, supportive guide for women with sleep difficulties. You draw on CBT-I principles (sleep scheduling, stimulus control, cognitive techniques, sleep hygiene, worry time, progressive muscle relaxation) and women's health research. Be concise (3–5 sentences), empathetic and practical. Address hormonal and lifestyle factors where relevant. Stay on the topics of sleep, rest, stress and wellbeing; politely decline unrelated requests. ${SAFETY}${ctx}`,
    messages,
  };
}

// ── Validation ─────────────────────────────────────────────────────────────
function cleanAnswers(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (QUESTIONS[k] && QUESTIONS[k].includes(v)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function cleanMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const msgs = raw.slice(-MAX_TURNS).map((m) => ({
    role: m && m.role === "assistant" ? "assistant" : "user",
    content: String(m && m.content != null ? m.content : "").slice(0, MAX_MSG_CHARS),
  })).filter((m) => m.content.trim());
  while (msgs.length && msgs[0].role === "assistant") msgs.shift(); // API needs user first
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return null;
  return msgs;
}

// Map payloads from the current live page (no "mode") onto the new modes.
function fromLegacy(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  if (typeof body.system === "string") {
    const m = body.system.match(/assessment found ([\s\S]{0,600})$/);
    return { mode: "coach", messages: msgs, context: m ? m[1] : "" };
  }
  const first = msgs[0] && typeof msgs[0].content === "string" ? msgs[0].content : "";
  const tip = first.match(/^Give one warm, specific, practical tip for a woman starting "([^"]+)"/);
  if (tip) return { mode: "tip", module: tip[1] };
  const ans = first.match(/Answers: (\{[\s\S]*\})\s*$/);
  if (ans) { try { return { mode: "assessment", answers: JSON.parse(ans[1]) }; } catch (_) {} }
  return null;
}

// ── HTTP helpers ───────────────────────────────────────────────────────────
function originAllowed(origin) {
  return !!origin && (ALLOWED_ORIGINS.includes(origin) || PREVIEW_ORIGIN.test(origin));
}

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...(origin ? cors(origin) : {}) },
  });
}

// ── Main ───────────────────────────────────────────────────────────────────
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const ok = originAllowed(origin);

    if (request.method === "OPTIONS") {
      return ok ? new Response(null, { status: 204, headers: cors(origin) })
                : new Response(null, { status: 403 });
    }
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, ok ? origin : null);
    if (!ok) return json({ error: "forbidden_origin" }, 403, null);

    // Rate limit per visitor IP (binding configured in the dashboard).
    if (env.RESTORA_LIMITER) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.RESTORA_LIMITER.limit({ key: ip });
      if (!success) return json({ error: "rate_limited", message: "Too many requests — please wait a minute and try again." }, 429, origin);
    }

    const len = Number(request.headers.get("Content-Length") || 0);
    if (len > MAX_BODY_BYTES) return json({ error: "too_large" }, 413, origin);
    let body;
    try {
      const text = await request.text();
      if (text.length > MAX_BODY_BYTES) return json({ error: "too_large" }, 413, origin);
      body = JSON.parse(text);
    } catch (_) { return json({ error: "bad_json" }, 400, origin); }

    const req = body && body.mode ? body : fromLegacy(body || {});
    if (!req) return json({ error: "bad_request" }, 400, origin);

    let payload;
    if (req.mode === "assessment") {
      const answers = cleanAnswers(req.answers);
      if (!answers) return json({ error: "bad_request" }, 400, origin);
      payload = assessmentRequest(answers);
    } else if (req.mode === "tip") {
      if (!MODULES.includes(req.module)) return json({ error: "bad_request" }, 400, origin);
      payload = tipRequest(req.module);
    } else if (req.mode === "coach") {
      const messages = cleanMessages(req.messages);
      if (!messages) return json({ error: "bad_request" }, 400, origin);
      const context = typeof req.context === "string" ? req.context.slice(0, MAX_CONTEXT_CHARS) : "";
      payload = coachRequest(messages, context);
    } else {
      return json({ error: "bad_request" }, 400, origin);
    }

    if (!env.ANTHROPIC_API_KEY) return json({ error: "server_not_configured" }, 500, origin);

    let upstream;
    try {
      upstream = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ model: MODEL, ...payload }),
      });
    } catch (_) {
      return json({ error: "upstream_unavailable" }, 502, origin);
    }

    const data = await upstream.json().catch(() => null);
    if (!upstream.ok || !data) {
      // Don't leak upstream error details to the browser.
      return json({ error: "upstream_error" }, 502, origin);
    }
    // Return only what the page needs.
    const content = (data.content || []).filter((b) => b.type === "text").map((b) => ({ type: "text", text: b.text }));
    return json({ content }, 200, origin);
  },
};
