// Tiramisu: photo -> text for NUET questions.
//   POST { image: "data:image/jpeg;base64,..." | "<base64>", mime?: "image/jpeg", hint?: { section?: string } }
//   -> { passage, text, options: {A..E}, has_math, lang, flags, model }
// The Gemini key lives only here (secret GEMINI_API_KEY), never in the site.
// Optional secret GEMINI_MODEL overrides the model without a redeploy.
// Only signed-in users (anonymous or Google) may call it: the JWT is checked with supabase-js.
// Deploy:  npx supabase functions deploy transcribe --project-ref jyyountqklmywrzqsqzp
// Secret:  npx supabase secrets set GEMINI_API_KEY=... --project-ref jyyountqklmywrzqsqzp

import { createClient } from "npm:@supabase/supabase-js@2";

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.6-flash"; // "Stable" on https://aistudio.google.com/docs/models
const MAX_BYTES = 4 * 1024 * 1024; // decoded image
const MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

const PROMPT = `You transcribe a photo of one exam question (NUET: Nazarbayev University entrance test). Copy what is printed. Do NOT solve it, do NOT explain it, do NOT paraphrase, do NOT fix the author's mistakes.

Return JSON with these fields:
- passage: the shared text the question refers to (a reading passage, an argument, a data description), copied exactly, paragraphs separated by a blank line. Empty string if the photo has none.
- text: the question stem itself (the part that asks), copied exactly. If the stem has several paragraphs keep a line break between them.
- options: the answer options keyed A to E, each copied exactly without the letter or its bracket. Use an empty string for an option that is not on the photo.
- has_math: true if anything in passage, text or options is mathematics: formulas, equations, fractions, powers, roots, pi, inequalities, or a numeric figure/table/graph. false for pure prose.
- lang: "en", "ru" or "kk", the language of the question.
- flags: short English notes about anything you are unsure of or could not transcribe: an unreadable or cut-off word, a figure, graph or table you could not put in text, options you could not find, handwriting or marks over the print. An empty list when you are sure of everything.

Rules:
- Write mathematics in LaTeX between single dollar signs, like $\\frac{3}{4}$ or $x^2+1$. Write everything that is not mathematics as plain text, never in LaTeX.
- Keep the original language and spelling. Do not translate.
- Ignore pen marks, circles and scribbles a student made on the photo; mention them in flags only if they hide print.
- Never guess a word you cannot read: write what you can and add a flag.`;

const SCHEMA = {
  type: "object",
  properties: {
    passage: { type: "string" },
    text: { type: "string" },
    options: {
      type: "object",
      properties: {
        A: { type: "string" }, B: { type: "string" }, C: { type: "string" },
        D: { type: "string" }, E: { type: "string" },
      },
      required: ["A", "B", "C", "D", "E"],
    },
    has_math: { type: "boolean" },
    lang: { type: "string", enum: ["en", "ru", "kk"] },
    flags: { type: "array", items: { type: "string" } },
  },
  required: ["passage", "text", "options", "has_math", "lang", "flags"],
};

/** "data:image/png;base64,XXXX" or bare base64 -> { mime, b64 } */
function parseImage(image: string, mimeIn?: string) {
  let mime = (mimeIn || "").toLowerCase();
  let b64 = image;
  const m = /^data:([^;,]+);base64,/i.exec(image);
  if (m) { mime = m[1].toLowerCase(); b64 = image.slice(m[0].length); }
  if (!mime) mime = "image/jpeg";
  b64 = b64.replace(/\s+/g, "");
  return { mime, b64 };
}

async function callGemini(mime: string, b64: string, section: string, legacy: boolean) {
  const generationConfig = legacy
    ? { responseMimeType: "application/json", responseJsonSchema: SCHEMA, temperature: 0 }
    // the shape the current REST docs show: generationConfig.responseFormat.text
    : { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: SCHEMA } }, temperature: 0 };
  const body = {
    contents: [{
      parts: [
        { text: PROMPT + (section ? `\n\nThe student filed this under the section: ${section}.` : "") },
        { inline_data: { mime_type: mime, data: b64 } },
      ],
    }],
    generationConfig,
  };
  return await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (!GEMINI_KEY) return json({ error: "no_key", detail: "GEMINI_API_KEY is not set for this function" }, 503);

  // ---- who is calling: any signed-in user (anonymous or Google), nobody else ----
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "unauthorized" }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: u, error: ue } = await sb.auth.getUser(token);
  if (ue || !u || !u.user) return json({ error: "unauthorized" }, 401);

  // ---- the request ----
  let input: any;
  try { input = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  if (!input || typeof input.image !== "string" || !input.image) return json({ error: "no_image" }, 400);
  const { mime, b64 } = parseImage(input.image, typeof input.mime === "string" ? input.mime : undefined);
  if (!MIMES.has(mime)) return json({ error: "bad_mime", detail: mime }, 415);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return json({ error: "bad_base64" }, 400);
  if (Math.floor(b64.length * 3 / 4) > MAX_BYTES) return json({ error: "too_big", detail: "image over 4 MB" }, 413);
  const section = typeof input.hint?.section === "string" ? input.hint.section.slice(0, 40) : "";

  // ---- Gemini ----
  let r: Response;
  try {
    r = await callGemini(mime, b64, section, false);
    if (r.status === 400) { // an older/newer API that does not know responseFormat: try the other spelling once
      const alt = await callGemini(mime, b64, section, true);
      if (alt.ok) r = alt;
    }
  } catch (e) {
    return json({ error: "upstream_unreachable", detail: String(e) }, 502);
  }
  if (!r.ok) {
    const detail = (await r.text()).slice(0, 400);
    return json({ error: r.status === 429 ? "rate_limited" : "upstream_error", status: r.status, detail }, r.status === 429 ? 429 : 502);
  }
  const data = await r.json();
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const raw = parts.filter((p: any) => typeof p.text === "string" && !p.thought).map((p: any) => p.text).join("");
  let out: any;
  try { out = JSON.parse(raw); } catch { return json({ error: "bad_model_output", detail: raw.slice(0, 200) }, 502); }
  return json({ ...out, model: MODEL });
});
