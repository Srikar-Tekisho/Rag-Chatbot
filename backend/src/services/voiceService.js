import multer from "multer";
import { openai } from "../providers/openaiProvider.js";
import fetch from "node-fetch";

// File handler for receiving audio
export const upload = multer({ storage: multer.memoryStorage() });

export async function processVoice(audioBuffer) {
  try {
    // Create a File-like object for OpenAI API
    const audioFile = new File([audioBuffer], "audio.webm", {
      type: "audio/webm",
    });

    // Convert speech -> text
    const transcription = await openai.audio.transcriptions.create({
      file: audioFile,
      model: "whisper-1",
    });

    const text = transcription.text || "Sorry, I didn't catch that.";
    console.log("🎤 Transcribed:", text);

    // Call the /ask endpoint internally
    const response = await fetch("http://localhost:5000/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: text }),
    });

    const result = await response.json();

    // Convert text -> speech
    const ttsVoice = process.env.TTS_VOICE || "alloy";

    const ttsResponse = await openai.audio.speech.create({
      model: "tts-1",
      voice: ttsVoice,
      input: result.answer || "I couldn't process that.",
      format: "mp3",
    });

    const audioOut = Buffer.from(await ttsResponse.arrayBuffer());

    return {
      text: result.answer,
      audio: audioOut.toString("base64"),
      followUps: result.followUps || [],
    };
  } catch (error) {
    console.error("Voice processing error:", error);
    return {
      text: "⚠️ Voice processing failed",
      audio: null,
      followUps: [],
    };
  }
}
