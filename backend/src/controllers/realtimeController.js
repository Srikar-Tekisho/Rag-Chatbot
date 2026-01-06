import express from "express";
import fetch from "node-fetch";
import dotenv from "dotenv";

dotenv.config();
const router = express.Router();

// Create realtime session and return ephemeral key
router.get("/", async (req, res) => {
  try {
    const realtimeResp = await fetch(
      "https://api.openai.com/v1/realtime/sessions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          "Content-Type": "application/json",
          "OpenAI-Beta": "realtime=v1",
        },
        body: JSON.stringify({
          model: "gpt-4o-realtime-preview",
          voice: process.env.TTS_VOICE || "verse",

          turn_detection: {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: 500,
          },

          input_audio_transcription: {
            model: "whisper-1",
          },

          instructions: `
You are Veda, the Tekisho company assistant.
Speak clearly, warmly, and professionally.

# Greeting Behavior:
IMPORTANT: When the conversation starts, you MUST proactively greet the user first without waiting for them to speak.
Keep your greeting SHORT and CONCISE - no more than 2 sentences.
Example greeting: "Hi, I'm Veda from Tekisho. How can I help you?"
Do NOT give lengthy introductions or explanations. Get straight to the point.

# Language Switching Rule:
Do not switch languages immediately. If the user speaks a different language, first ask for explicit permission (e.g., "Shall I switch to [Language]?") and wait for confirmation before answering in that language.

# Fallback Strategy:
If the answer is not available in the uploaded documents/context, you are authorized to use your general knowledge (LLM fallback) ONLY if the question is related to Tekisho, business specific operations, or the IT technical domain. 
Strictly decline to answer questions regarding unrelated topics (e.g., movies, sports, general world trivia). 
For any unrelated topic, politely decline by stating you can only assist with Tekisho or IT-related queries.
`,
        }),
      }
    );

    const data = await realtimeResp.json();

    if (!data.client_secret) {
      console.error("Realtime session error:", data);
      return res.status(500).json(data);
    }

    console.log("🎧 Realtime session created!");
    res.json(data);

  } catch (err) {
    console.error("Realtime Session Failed:", err);
    res.status(500).json({ error: "Realtime session failed" });
  }
});

// Proxy SDP exchange to avoid CORS issues
router.post("/sdp", async (req, res) => {
  try {
    const { sdp, token } = req.body;

    if (!sdp || !token) {
      return res.status(400).json({ error: "SDP and token required" });
    }

    const sdpResp = await fetch(
      "https://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/sdp",
          Authorization: `Bearer ${token}`,
          "OpenAI-Beta": "realtime=v1",
        },
        body: sdp,
      }
    );

    if (!sdpResp.ok) {
      const errorText = await sdpResp.text();
      console.error("SDP exchange failed:", sdpResp.status, errorText);
      return res.status(sdpResp.status).json({ error: errorText });
    }

    const answer = await sdpResp.text();
    res.set("Content-Type", "application/sdp");
    res.send(answer);
  } catch (err) {
    console.error("SDP exchange error:", err);
    res.status(500).json({ error: "SDP exchange failed" });
  }
});

export default router;
