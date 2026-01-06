console.log("?? Server process started...");
import express from "express";
import cors from "cors";
import fs from "fs";
import dotenv from "dotenv";
import OpenAI from "openai";
import path from "path";
import mammoth from "mammoth";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps or curl requests)
    if (!origin) return callback(null, true);

    const allowedOrigins = [
      "https://chatbot-ui-9lwt.vercel.app",
      "http://localhost:3000"
    ];

    // Allow any localhost origin for development or verified domains
    if (allowedOrigins.includes(origin) || origin.startsWith("http://localhost:")) {
      return callback(null, true);
    }

    callback(new Error("Not allowed by CORS"));
  },
  methods: ["GET", "POST", "OPTIONS", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: true
}));

// ?? VERY IMPORTANT � handle preflight
app.options("*", cors());

app.use(express.json());

// === SUPABASE ===
const supabase = process.env.SUPABASE_URL && process.env.SUPABASE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY)
  : null;

// === OPENAI CONFIG ===
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// === SETTINGS ===
const DOCS_DIR = path.join(__dirname, "upload");
const EMBEDDING_MODEL = "text-embedding-3-small"; // Faster than 3-large, still good quality
const LLM_MODEL_RAG = "gpt-4o-mini";
const LLM_MODEL_FALLBACK = "gpt-4o";

// === QUERY EMBEDDING CACHE ===
const queryEmbeddingCache = new Map();
const CACHE_MAX_SIZE = 100;

let documentChunks = [];
let chunkEmbeddings = [];
let knowledgeBaseLoaded = false;

// =======================
// UTILITIES
// =======================
function cosineSimilarity(a, b) {
  const dot = a.reduce((sum, ai, i) => sum + ai * b[i], 0);
  const magA = Math.sqrt(a.reduce((sum, ai) => sum + ai * ai, 0));
  const magB = Math.sqrt(b.reduce((sum, bi) => sum + bi * bi, 0));
  return dot / (magA * magB);
}

// ? Semantic chunking for better context retention
function chunkText(text, file, maxWords = 180) {
  const sentences = text.split(/(?<=[.?!])\s+/);
  const chunks = [];
  let current = [];
  let wordCount = 0;

  for (let sentence of sentences) {
    const words = sentence.split(" ");
    if (wordCount + words.length > maxWords) {
      chunks.push({ text: current.join(" ").trim(), source: file });
      current = [];
      wordCount = 0;
    }
    current.push(sentence);
    wordCount += words.length;
  }

  if (current.length > 0) chunks.push({ text: current.join(" ").trim(), source: file });

  // Add overlap for continuity
  for (let i = 1; i < chunks.length; i++) {
    const prev = chunks[i - 1].text.split(" ").slice(-25).join(" ");
    chunks[i].text = prev + " " + chunks[i].text;
  }

  return chunks;
}

// =======================
// LOAD DOCUMENTS + BUILD EMBEDDINGS
// =======================
async function loadDocuments() {
  try {
    console.log("?? Loading Tekisho documents...");
    const files = fs.readdirSync(DOCS_DIR).filter((f) => f.match(/\.(pdf|docx|doc)$/i));

    if (files.length === 0) {
      console.warn("?? No documents found in /upload folder.");
      return;
    }

    let allChunks = [];
    for (const file of files) {
      const filePath = path.join(DOCS_DIR, file);
      let text = "";

      if (file.endsWith(".pdf")) {
        const pdfParse = (await import("pdf-parse")).default;
        const data = await pdfParse(fs.readFileSync(filePath));
        text = data.text || "";
      } else {
        const result = await mammoth.extractRawText({ path: filePath });
        text = result.value || "";
      }

      console.log(`? Loaded ${file} (${text.length} chars)`);
      allChunks.push(...chunkText(text, file));
    }

    documentChunks = allChunks;
    console.log(`?? Split into ${documentChunks.length} semantic chunks.`);

    const cachePath = path.join(__dirname, "embeddings_cache.json");
    if (fs.existsSync(cachePath)) {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
      if (cached.chunks?.length === documentChunks.length) {
        console.log("? Using cached embeddings...");
        chunkEmbeddings = cached.embeddings;
        knowledgeBaseLoaded = true;
        return;
      }
    }

    console.log("?? Creating embeddings...");
    const responses = await openai.embeddings.create({
      model: EMBEDDING_MODEL,
      input: documentChunks.map((c) => c.text),
    });

    chunkEmbeddings = responses.data.map((d) => d.embedding);
    knowledgeBaseLoaded = true;

    fs.writeFileSync(
      path.join(__dirname, "embeddings_cache.json"),
      JSON.stringify({ chunks: documentChunks, embeddings: chunkEmbeddings }, null, 2)
    );
    console.log("?? Knowledge base ready and cached!");
  } catch (err) {
    console.error("? Error loading documents:", err);
  }
}

await loadDocuments();

// =======================
// GREETING + FILTERS
// =======================
function isGreetingOrNameMention(text) {
  const lower = text.toLowerCase();
  return /^(hi|hello|hey|hiya|howdy)\b/.test(lower) || /\baria\b/.test(lower);
}
function isIrrelevantQuestion(text) {
  const irrelevant = ["movie", "actor", "song", "sports", "joke", "weather", "travel", "politics"];
  return irrelevant.some((kw) => text.toLowerCase().includes(kw));
}

// =======================
// RETRIEVAL
// =======================
async function retrieveRelevantChunks(query, topK = 6) {
  let expandedQuery = query;
  if (/\bproducts?\b/i.test(query)) {
    expandedQuery += " AI products platforms AVA AVI ZPOS Frontlyne";
  } else if (/\bservices?\b/i.test(query)) {
    expandedQuery += " SAP integration cloud cybersecurity";
  }
  const cacheKey = expandedQuery.toLowerCase().trim();
  let embedding;
  if (queryEmbeddingCache.has(cacheKey)) {
    console.log("⚡ Cache hit");
    embedding = queryEmbeddingCache.get(cacheKey);
  } else {
    embedding = (await openai.embeddings.create({ model: EMBEDDING_MODEL, input: expandedQuery })).data[0].embedding;
    if (queryEmbeddingCache.size >= CACHE_MAX_SIZE) {
      queryEmbeddingCache.delete(queryEmbeddingCache.keys().next().value);
    }
    queryEmbeddingCache.set(cacheKey, embedding);
  }
  const sims = chunkEmbeddings.map((emb, i) => ({ i, sim: cosineSimilarity(embedding, emb) }));
  sims.sort((a, b) => b.sim - a.sim);
  const filtered = sims.filter((s) => s.sim > 0.5).slice(0, topK);
  console.log(`📊 Retrieved ${filtered.length} chunks`);
  return filtered.map((s) => documentChunks[s.i]);
}

// =======================
// ASK ENDPOINT (CLEAN OUTPUT)
// =======================
app.post("/ask", async (req, res) => {
  try {
    const { question } = req.body;
    if (!question) return res.status(400).json({ error: "Question is required" });

    console.log(`?? User Question: "${question}"`);

    if (isGreetingOrNameMention(question)) {
      return res.json({
        answer: "Hi, I�m Aria � your AI assistant at Tekisho Infotech. How can I assist you today?",
        source: "greeting",
      });
    }

    if (isIrrelevantQuestion(question)) {
      return res.json({
        answer: "?? I can only answer questions related to Tekisho Infotech�s products, services, and AI solutions.",
        source: "restricted",
      });
    }

    if (!knowledgeBaseLoaded) {
      return res.json({
        answer: "?? Knowledge base is not yet ready. Please try again shortly.",
        source: "system",
      });
    }

    // =======================
    // CONTACT INTENT HANDLING  
    // =======================
    const contactIntent = /contact|connect|reach|talk|speak|call|email|get in touch|join/i.test(question);

    // Step 1??: User asks to connect but hasn't shared details yet
    if (contactIntent && !question.match(/@|[0-9]{7,}/)) {
      return res.json({
        answer:
          "Of course! Could you please share your full name, phone number, and email address so our team can reach out to you?",
        source: "contact_request",
      });
    }

    // Step 2??: User provides their contact details
    if (/@/.test(question) && /[0-9]{7,}/.test(question)) {
      const extractPrompt = `
You are a strict data extractor. Extract the following fields from the given message and return them as JSON.

Examples:
Input: "m.divya,9987654321,divya123@gmail.com"
Output: {"name": "m.divya", "phone": "9987654321", "email": "divya123@gmail.com"}

Input: "My name is John Doe, you can call me at 9876543210 or email me at john@gmail.com"
Output: {"name": "John Doe", "phone": "9876543210", "email": "john@gmail.com"}

Text: "${question}"
If any field is missing, leave it as an empty string. Return the result as a JSON object.
`;

      let parsed = {};

      try {
        const extractResponse = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: extractPrompt }],
          temperature: 0,
          response_format: { type: "json_object" }, // structured JSON output
        });

        const raw = extractResponse.choices?.[0]?.message?.content;
        if (raw) {
          parsed = JSON.parse(raw);
        } else {
          console.warn("?? Empty OpenAI response for contact extraction");
        }
      } catch (err) {
        console.error("?? OpenAI extraction error:", err);
      }

      const { name, phone, email } = parsed;

      if (!name || !phone || !email) {
        return res.json({
          answer:
            "I couldn�t catch all your details. Could you please share your full name, phone number, and email together?",
          source: "contact_retry",
        });
      }

      // ? Save to Supabase
      try {
        const { error } = await supabase.from("contacts").insert([{ name, phone, email }]);
        if (error) {
          console.error("?? Supabase insert error:", error.message);
          return res.status(500).json({ answer: "?? Internal server error while saving contact.", source: "error" });
        }
      } catch (err) {
        console.error("?? Unexpected Supabase error:", err);
        return res.status(500).json({ answer: "?? Internal server error while saving contact.", source: "error" });
      }

      return res.json({
        answer: `Thank you${name ? `, ${name}` : ""}! Our team will reach out to you soon at ${email}.`,
        source: "contact_confirmation",
      });
    }

    const relevantChunks = await retrieveRelevantChunks(question, 8);

    // =======================
    // UNIVERSAL TOPIC REDIRECTION (For ALL Topics)
    // =======================
    const stopWords = new Set([
      "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "has", "had", "have",
      "our", "your", "their", "its", "but", "not", "you", "we", "they", "she", "him", "her", "his",
      "can", "may", "will", "shall", "could", "would", "should", "a", "an", "in", "of", "on", "at",
      "to", "is", "as", "by", "it", "or", "be", "us", "about", "more", "into", "also", "tekisho", "infotech",
      "what", "how", "why", "when", "where", "which", "who", "does", "do", "did", "can", "will", "would",
      "tell", "me", "i", "am", "my", "you", "your", "get", "give", "know", "need", "want", "like", "use",
      "service", "services", "company", "companies", "business", "businesses", "technology", "technologies"
    ]);

    // NEW APPROACH: Find question words that appear in knowledge base
    const questionWords = question.toLowerCase().split(/\W+/).filter(w => w.length >= 3 && !stopWords.has(w));

    const topicCandidates = {};
    for (const qWord of questionWords) {
      let totalCount = 0;
      for (const chunk of relevantChunks) {
        const chunkText = chunk.text.toLowerCase();
        const wordCount = (chunkText.match(new RegExp(`\\b${qWord}\\b`, 'g')) || []).length;
        totalCount += wordCount;
      }
      if (totalCount > 0) {
        topicCandidates[qWord] = totalCount;
      }
    }

    // Also get frequent words from chunks that match question context
    const chunkWords = {};
    for (const chunk of relevantChunks) {
      const words = chunk.text.toLowerCase().split(/\W+/);
      for (const w of words) {
        if (w.length < 3 || stopWords.has(w)) continue;
        chunkWords[w] = (chunkWords[w] || 0) + 1;
      }
    }

    // Combine and prioritize question words
    const combinedTopics = { ...chunkWords };
    for (const [word, count] of Object.entries(topicCandidates)) {
      combinedTopics[word] = (combinedTopics[word] || 0) + count * 3; // Boost question words
    }

    const sortedTopics = Object.entries(combinedTopics)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    const mainTopic = sortedTopics[0]?.[0] || null;

    // Enhanced matching logic
    const topicMatch = mainTopic && questionWords.includes(mainTopic.toLowerCase());
    const partialMatch = mainTopic && question.toLowerCase().includes(mainTopic.toLowerCase());

    console.log(`?? Topic Analysis: questionWords=[${questionWords.join(', ')}], mainTopic="${mainTopic}", topicMatch=${topicMatch}, partialMatch=${partialMatch}`);

    if (mainTopic && (topicMatch || partialMatch) && relevantChunks.length > 0) {
      console.log(`? Topic redirection triggered for: ${mainTopic}`);

      // Short 1-line real definition
      const defResponse = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "user",
            content: `Give a short one-line definition for "${mainTopic}" in under 20 words. No extra text, just the definition.`,
          },
        ],
        temperature: 0.2
      });

      const topicDefinition = defResponse.choices[0].message.content.trim();

      // Create exactly 5 subtopics
      const subtopics = sortedTopics
        .map(t => t[0])
        .filter(t => t !== mainTopic && t.length > 2)
        .slice(0, 5)
        .map(t => `${mainTopic.toUpperCase()} ${t.charAt(0).toUpperCase() + t.slice(1)}`);

      // Ensure we have at least some subtopics
      if (subtopics.length === 0) {
        subtopics.push(
          `${mainTopic.toUpperCase()} Services`,
          `${mainTopic.toUpperCase()} Solutions`,
          `${mainTopic.toUpperCase()} Implementation`,
          `${mainTopic.toUpperCase()} Support`,
          `${mainTopic.toUpperCase()} Strategy`
        );
      }

      return res.json({
        answer:
          `${topicDefinition}\n` +
          `${mainTopic.toUpperCase()} is one of Tekisho's key focus areas. ` +
          `Would you like to explore more about:\n${subtopics.slice(0, 5).join(", ")}?`,
        source: "topic_redirect"
      });
    }

    const combinedContext = relevantChunks.map((c) => `${c.source}:\n${c.text}`).join("\n\n");

    const ragPrompt = `
You are Veda, an AI assistant for Tekisho Infotech.
Respond ONLY to questions related to AI and Tekisho.

Context:
${combinedContext}

Question:
${question}

Answering rules:
1. If the question is about Tekisho and the answer exists in the context, respond strictly using that information.
2. If the question is about Tekisho but NOT in the context, provide a response using general knowledge but CLEARLY state: "This information is based on general knowledge, not specific Tekisho documentation."
3. If the question is NOT related to Tekisho and it is related to IT technology then answer how Tekisho can be used in that particular context using llm,if the given is not realted to tekisho or IT field thenpolitely decline: "I can only assist with Tekisho-related topics."
4. Do NOT speculate or hallucinate.
5. Keep responses concise, factual, and professional.

Instructions for Output:
- Answer clearly in 2�4 sentences.
- Generate 3 short, relevant follow-up questions that the user would naturally ask next (specific to the answer).
- Return strict JSON:
  {
    "answer": "...",
    "followUpQuestions": ["...", "...", "..."]
  }
- If NO relevant info exists and you cannot answer even with general knowledge (e.g., highly specific company data missing), return:
  {
    "answer": "FALLBACK",
    "followUpQuestions": []
  }
`;

    const ragResponse = await openai.chat.completions.create({
      model: LLM_MODEL_RAG,
      messages: [{ role: "user", content: ragPrompt }],
      temperature: 0.1,
      response_format: { type: "json_object" },
      max_tokens: 450
    });

    const content = ragResponse.choices?.[0]?.message?.content;
    let parsedData = {};

    try {
      parsedData = JSON.parse(content);
    } catch (e) {
      console.error("JSON Parse Error:", e);
      parsedData = { answer: content, followUpQuestions: [] };
    }

    let { answer: ragAnswer, followUpQuestions } = parsedData;

    // ??? Filter out placeholders if LLM hallucinates them
    if (Array.isArray(followUpQuestions)) {
      followUpQuestions = followUpQuestions.filter(q =>
        q &&
        !q.toLowerCase().match(/^(q\d|question \d)/) &&
        q.length > 5
      );
    }

    // ?? Cleanup Answer
    if (ragAnswer && ragAnswer !== "FALLBACK") {
      ragAnswer = ragAnswer
        .replace(/\*\*/g, "")
        .replace(/\*/g, "")
        .replace(/```/g, "")
        .trim();
    }

    if (!ragAnswer || ragAnswer === "FALLBACK") {
      console.log("?? Using fallback model due to empty context.");
      const fallback = await openai.chat.completions.create({
        model: LLM_MODEL_FALLBACK,
        messages: [
          {
            role: "user",
            content: `You are Aria, Tekisho Infotech�s assistant. Please answer briefly and clearly: "${question}"`,
          },
        ],
        temperature: 0.4,
      });

      ragAnswer =
        fallback.choices?.[0]?.message?.content?.trim().replace(/\*\*/g, "").replace(/\*/g, "") ||
        "Sorry, I couldn�t find relevant information.";

      // Fallback usually doesn't have specific gathered follow-ups, but we could add generic ones if needed.
      followUpQuestions = ["What services do you offer?", "How can I contact us?", "Tell me about AI products"];
      return res.json({ answer: ragAnswer, followUps: followUpQuestions, source: "fallback" });
    }

    // Extract citations (filenames)
    const uniqueSources = [...new Set(relevantChunks.map(c => c.source))];

    res.json({
      answer: ragAnswer,
      followUps: followUpQuestions || [],
      citations: uniqueSources,
      source: "knowledge_base"
    });

  } catch (err) {
    console.error("? Error:", err);
    res.status(500).json({ answer: "?? Internal server error.", source: "error" });
  }
});

// =======================
// STREAMING ASK ENDPOINT (ULTRA LOW LATENCY)
// =======================
app.post("/ask-stream", async (req, res) => {
  const startTime = Date.now();
  
  // Set SSE headers immediately - CRITICAL for streaming
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.flushHeaders();

  // Helper to write and flush immediately
  const sendChunk = (data) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
    if (res.flush) res.flush();
  };

  try {
    const { question } = req.body;
    if (!question) {
      sendChunk({ error: "Question required" });
      return res.end();
    }

    console.log(`🎯 [STREAM] "${question}"`);

    // Instant greeting response
    if (isGreetingOrNameMention(question)) {
      const greeting = "Hi! I'm Veda, your AI assistant at Tekisho. How can I help you today?";
      // Stream greeting word by word for effect
      const words = greeting.split(' ');
      for (const word of words) {
        sendChunk({ content: word + ' ' });
        await new Promise(r => setTimeout(r, 30)); // Small delay between words
      }
      sendChunk({ done: true, followUps: ["What services do you offer?", "Tell me about AI products"] });
      console.log(`⚡ Greeting: ${Date.now() - startTime}ms`);
      return res.end();
    }

    // Instant irrelevant response
    if (isIrrelevantQuestion(question)) {
      sendChunk({ content: "I can only answer questions about Tekisho's products and services.", done: true });
      return res.end();
    }

    if (!knowledgeBaseLoaded) {
      sendChunk({ content: "Knowledge base loading. Please wait...", done: true });
      return res.end();
    }

    // Get context (main latency) - use cached embeddings
    const relevantChunks = await retrieveRelevantChunks(question, 2);
    const context = relevantChunks.map(c => c.text).join("\n").substring(0, 1500);
    
    console.log(`📊 Context: ${Date.now() - startTime}ms`);

    // Stream from OpenAI immediately
    const stream = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        { 
          role: "system", 
          content: `You are Veda, Tekisho's AI assistant. Be concise (1-2 sentences). Context:\n${context}`
        },
        { role: "user", content: question }
      ],
      stream: true,
      max_tokens: 120,
      temperature: 0.1
    });

    let firstToken = false;
    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content;
      if (content) {
        if (!firstToken) {
          console.log(`⚡ First token: ${Date.now() - startTime}ms`);
          firstToken = true;
        }
        sendChunk({ content });
      }
    }

    sendChunk({ done: true, followUps: ["Tell me more", "What else?", "Contact support"] });
    console.log(`✅ Total: ${Date.now() - startTime}ms`);
    res.end();

  } catch (err) {
    console.error("❌ Stream Error:", err.message);
    sendChunk({ error: "Something went wrong", done: true });
    res.end();
  }
});

// =======================
// VOICE AGENT SESSION
// =======================
app.get("/realtime-session", async (req, res) => {
  try {
    const response = await fetch("https://api.openai.com/v1/realtime/sessions", {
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
    });

    const data = await response.json();
    if (!data?.client_secret?.value) {
      console.error("OpenAI Error:", data);
      return res.status(500).json({ error: "OpenAI did not return client_secret", raw: data });
    }
    console.log("?? Realtime session created!");
    res.json({ client_secret: data.client_secret });
  } catch (err) {
    console.error("Realtime Session Error:", err);
    res.status(500).json({ error: "Failed to create realtime session" });
  }
});

// Proxy SDP exchange to avoid CORS issues
app.post("/realtime-session/sdp", async (req, res) => {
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

// =======================
// FEEDBACK ENDPOINT
// =======================
app.post("/feedback", async (req, res) => {
  const { message } = req.body;
  if (!message) return res.status(400).json({ error: "Feedback message required" });

  try {
    await supabase.from("feedback").insert([{ message }]);
    res.json({ success: true, message: "Thanks for your feedback!" });
  } catch (err) {
    console.error("? Feedback error:", err);
    res.status(500).json({ error: "Failed to save feedback" });
  }
});

// =======================
// HEALTH CHECK
// =======================
app.get("/health", (req, res) => {
  res.json({
    status: "? Aria RAG System Running",
    loadedChunks: documentChunks.length,
    embeddings: chunkEmbeddings.length,
  });
});

// =======================
// START SERVER
// =======================
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`?? Aria backend live at http://localhost:${PORT}`));
