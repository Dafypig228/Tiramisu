const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "GEMINI_API_KEY missing in Secrets" }), {
        status: 500, headers: { ...CORS, "Content-Type": "application/json" }
      });
    }

    const { imageDataUrl, questionText, choices, typedText, gridPoints, pickedChoice, mode } = await req.json();

    const m = /^data:(image\/[a-zA-Z+]+);base64,(.+)$/.exec(imageDataUrl || "");
    if (!m) {
      return new Response(JSON.stringify({ error: "Invalid image data" }), {
        status: 400, headers: { ...CORS, "Content-Type": "application/json" }
      });
    }

    const systemPrompt = `You are Tiramisu AI, a human NUET Math & Problem-Solving tutor (NO calculator allowed).
Look at the user's whiteboard image. User handwriting/work blocks are labeled with purple badges [1], [2], [3]...
Explain like a sharp test-taker (fast tricks, sign checks, Vieta's, symmetry, plugging in options).

Return ONLY valid JSON:
{
  "target": number | null,
  "say": string,
  "fix": string,
  "steps": [
    {
      "say": string,
      "draw": [
        { "kind": "text", "text": string, "color": "#2A1D16" },
        { "kind": "arrow", "x1": number, "y1": number, "x2": number, "y2": number }
      ]
    }
  ]
}`;

    const userPrompt = [
      `Mode: ${mode || "check"}`,
      questionText ? `Question text: ${questionText}` : "Question is shown in the photo inside the card.",
      choices ? `Choices: ${JSON.stringify(choices)}` : "",
      pickedChoice ? `User picked choice: ${pickedChoice}` : "",
      typedText?.length ? `Exact typed text on board: ${JSON.stringify(typedText)}` : "",
      gridPoints?.length ? `Grid points plotted: ${JSON.stringify(gridPoints)}` : ""
    ].filter(Boolean).join("\n");

    const model = "gemini-3.5-flash-lite"; // Use gemini-3.8-flash if you want deeper reasoning
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{
            role: "user",
            parts: [
              { text: userPrompt },
              { inlineData: { mimeType: m[1], data: m[2] } }
            ]
          }],
          generationConfig: {
            responseMimeType: "application/json"
          }
        })
      }
    );

    const data = await res.json();
    if (!res.ok || data.error) {
      return new Response(JSON.stringify({
        error: data?.error?.message || `Gemini HTTP ${res.status}`
      }), {
        status: 502, headers: { ...CORS, "Content-Type": "application/json" }
      });
    }

    let raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    raw = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    if (!raw) {
      return new Response(JSON.stringify({ error: "Gemini returned an empty response" }), {
        status: 502, headers: { ...CORS, "Content-Type": "application/json" }
      });
    }

    return new Response(raw, { headers: { ...CORS, "Content-Type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500, headers: { ...CORS, "Content-Type": "application/json" }
    });
  }
});