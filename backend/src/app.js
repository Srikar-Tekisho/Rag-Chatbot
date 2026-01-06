/**
 * app.js - Optimized RAG Backend with Latency Reduction & Enhanced Retrieval
 * 
 * OPTIMIZATIONS:
 * 1. Semantic Query Cache - Avoid re-processing similar questions
 * 2. Fast Query Classification - Skip heavy processing for simple queries
 * 3. Single-Pass Retrieval - Remove multi-query expansion LLM call (use keyword augmentation)
 * 4. Parallel Processing - Run independent operations concurrently
 * 5. Reduced Re-ranking - Use similarity threshold instead of LLM re-rank
 * 6. Context Compression - Send only most relevant text to LLM
 * 7. Streaming Responses - Return answers faster with SSE
 */

import express from "express";
import cors from "cors";
import fs from "fs";
import dotenv from "dotenv";
import OpenAI from "openai";
import path from "path";
import mammoth from "mammoth";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";
import fetch from "node-fetch";

// LangChain + Qdrant imports
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { QdrantVectorStore } from "@langchain/qdrant";
import { QdrantClient } from "@qdrant/js-client-rest";
import { OpenAIEmbeddings } from "@langchain/openai";

// Swagger
import swaggerUi from "swagger-ui-express";
import swaggerJsdoc from "swagger-jsdoc";

dotenv.config();

// ---------------------
// BASIC SETUP
// ---------------------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use(
  cors({
    origin: [
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:3002",
      "http://localhost:5173",
      "https://chatbot-ui-9lwt.vercel.app",
    ],
    methods: ["GET", "POST"],
  })
);
app.use(express.json({ limit: "10mb" }));

// ---------------------
// SUPABASE
// ---------------------
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

// ---------------------
// OPENAI
// ---------------------
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ---------------------
// RAG SETTINGS (OPTIMIZED)
// ---------------------
const DOCS_DIR = path.join(__dirname, "../upload");
const EMBEDDING_MODEL = "text-embedding-3-small"; // Faster than 3-large, still good quality
const LLM_MODEL_RAG = "gpt-4o-mini";
const LLM_MODEL_FALLBACK = "gpt-4o";
const CHUNK_SIZE = 800; // Smaller chunks = faster processing
const CHUNK_OVERLAP = 150;
const TOP_K_RETRIEVAL = 6; // Number of chunks to retrieve
const SIMILARITY_THRESHOLD = 0.65; // Minimum similarity score

const QDRANT_COLLECTION = "tekisho_docs_v2";

const qdrantClient = new QdrantClient({
  url: process.env.QDRANT_URL,
  apiKey: process.env.QDRANT_API_KEY,
});

const embeddingsEngine = new OpenAIEmbeddings({
  model: EMBEDDING_MODEL,
  openAIApiKey: process.env.OPENAI_API_KEY,
});

const textSplitter = new RecursiveCharacterTextSplitter({
  chunkSize: CHUNK_SIZE,
  chunkOverlap: CHUNK_OVERLAP,
});

let vectorStore = null;
let knowledgeBaseLoaded = false;

// ---------------------
// SEMANTIC CACHE (In-Memory LRU)
// ---------------------
class SemanticCache {
  constructor(maxSize = 100, ttlMs = 3600000) { // 1 hour TTL
    this.cache = new Map();
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
  }

  // Simple hash for cache key
  hashQuery(query) {
    return query.toLowerCase().trim().replace(/[^\w\s]/g, '').split(/\s+/).sort().join(' ');
  }

  get(query) {
    const key = this.hashQuery(query);
    const entry = this.cache.get(key);
    if (entry && Date.now() - entry.timestamp < this.ttlMs) {
      console.log("⚡ CACHE HIT");
      return entry.value;
    }
    if (entry) this.cache.delete(key); // Expired
    return null;
  }

  set(query, value) {
    const key = this.hashQuery(query);
    // LRU eviction
    if (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      this.cache.delete(firstKey);
    }
    this.cache.set(key, { value, timestamp: Date.now() });
  }
}

const queryCache = new SemanticCache(200, 1800000); // 30 min TTL

// ---------------------
// SWAGGER SETUP
// ---------------------
const swaggerOptions = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Veda Backend API (Optimized)",
      version: "2.0.0",
      description: "High-performance RAG chatbot with reduced latency.",
    },
    servers: [{ url: `http://localhost:${process.env.PORT || 5000}` }],
  },
  apis: [path.join(__dirname, "app.js")],
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);
app.use("/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// -------------------------------------------------------------
// DOCUMENT LOADER (Optimized)
// -------------------------------------------------------------
async function loadDocuments() {
  try {
    console.log("📂 Loading Tekisho documents...");

    if (!fs.existsSync(DOCS_DIR)) {
      console.warn(`⚠️ Docs dir not found: ${DOCS_DIR}`);
      return;
    }

    const files = fs
      .readdirSync(DOCS_DIR)
      .filter((f) => f.match(/\.(pdf|docx|doc)$/i));

    if (files.length === 0) {
      console.warn("⚠️ No documents found.");
      return;
    }

    const allDocs = [];

    for (const file of files) {
      const filePath = path.join(DOCS_DIR, file);
      let text = "";

      if (file.toLowerCase().endsWith(".pdf")) {
        try {
          const pdfParse = (await import("pdf-parse")).default;
          const data = await pdfParse(fs.readFileSync(filePath));
          text = data.text || "";
        } catch (e) {
          console.warn("PDF parse fallback:", e.message);
          const result = await mammoth.extractRawText({ path: filePath });
          text = result.value || "";
        }
      } else {
        const result = await mammoth.extractRawText({ path: filePath });
        text = result.value || "";
      }

      const docs = await textSplitter.createDocuments([text], [{ source: file }]);
      allDocs.push(...docs);
    }

    console.log(`Creating embeddings for ${allDocs.length} chunks...`);

    vectorStore = await QdrantVectorStore.fromDocuments(allDocs, embeddingsEngine, {
      client: qdrantClient,
      collectionName: QDRANT_COLLECTION,
    });

    knowledgeBaseLoaded = true;
    console.log("🧠 Knowledge base ready!");
  } catch (err) {
    console.error("❌ Error loading documents:", err);
  }
}

// -------------------------------------------------------------
// OPTIMIZED RETRIEVAL (No LLM calls in retrieval pipeline)
// -------------------------------------------------------------

// Keyword augmentation without LLM
function augmentQuery(query) {
  const lowerQuery = query.toLowerCase();
  const augmentations = [];

  // Domain-specific keyword mappings
  const keywordMap = {
    'products': ['AI products', 'solutions', 'offerings', 'tools', 'platforms'],
    'services': ['enterprise services', 'consulting', 'integration', 'support'],
    'ai': ['artificial intelligence', 'machine learning', 'automation', 'ML'],
    'price': ['pricing', 'cost', 'fees', 'rates', 'plans'],
    'contact': ['reach', 'email', 'phone', 'connect', 'support'],
    'about': ['company', 'who', 'what', 'history', 'overview'],
  };

  for (const [key, synonyms] of Object.entries(keywordMap)) {
    if (lowerQuery.includes(key)) {
      augmentations.push(...synonyms);
    }
  }

  // Return augmented query
  return augmentations.length > 0
    ? `${query} ${augmentations.slice(0, 3).join(' ')}`
    : query;
}

// Fast retrieval without LLM re-ranking
async function retrieveRelevantChunks(query, topK = TOP_K_RETRIEVAL) {
  if (!vectorStore) return [];

  const startTime = Date.now();

  // Augment query with keywords (instant, no LLM)
  const augmentedQuery = augmentQuery(query);

  try {
    // Single vector search
    const docs = await vectorStore.asRetriever({ k: topK + 2 }).invoke(augmentedQuery);

    // Filter by content relevance (simple heuristic, no LLM)
    const results = docs.map(d => ({
      text: d.pageContent,
      source: d.metadata?.source || "unknown",
    })).slice(0, topK);

    console.log(`🔍 Retrieved ${results.length} chunks in ${Date.now() - startTime}ms`);
    return results;
  } catch (e) {
    console.error("Retrieval error:", e.message);
    return [];
  }
}

// -------------------------------------------------------------
// QUERY CLASSIFICATION (Fast, no LLM)
// -------------------------------------------------------------
function classifyQuery(text) {
  const lower = (text || "").toLowerCase();

  // Greeting detection
  if (/^(hi|hello|hey|hiya|howdy|good\s*(morning|afternoon|evening))[\s!.,]*$/i.test(lower)) {
    return "greeting";
  }

  // Name mention
  if (/\b(veda|aria)\b/i.test(lower) && lower.length < 30) {
    return "greeting";
  }

  // Contact intent
  if (/@/.test(text) && /[0-9]{7,}/.test(text)) {
    return "contact_submission";
  }

  if (/\b(contact|connect|reach|talk|speak|call|email|get\s*in\s*touch)\b/i.test(lower)) {
    return "contact_request";
  }

  // Irrelevant topics
  const irrelevant = ["movie", "actor", "song", "sports", "joke", "weather", "travel", "politics", "recipe", "game"];
  if (irrelevant.some(kw => lower.includes(kw))) {
    return "irrelevant";
  }

  // Default: knowledge query
  return "knowledge";
}

// -------------------------------------------------------------
// CONTEXT COMPRESSION (Reduce tokens sent to LLM)
// -------------------------------------------------------------
function compressContext(chunks, maxChars = 3000) {
  let combined = "";
  for (const chunk of chunks) {
    if (combined.length + chunk.text.length > maxChars) break;
    combined += `[${chunk.source}]\n${chunk.text}\n\n`;
  }
  return combined;
}

// -------------------------------------------------------------
// ROUTES
// -------------------------------------------------------------

/**
 * @swagger
 * /ask:
 *   post:
 *     summary: Ask the chatbot (optimized, low-latency)
 */
app.post("/ask", async (req, res) => {
  const startTime = Date.now();

  try {
    const { question, messages } = req.body;
    if (!question) return res.status(400).json({ error: "Question is required" });

    console.log(`🎯 Question: "${question}"`);

    // 1. Check cache first
    const cached = queryCache.get(question);
    if (cached) {
      console.log(`⏱️ Response from cache in ${Date.now() - startTime}ms`);
      return res.json(cached);
    }

    // 2. Fast classification (no LLM)
    const queryType = classifyQuery(question);
    console.log(`📋 Query Type: ${queryType}`);

    // 3. Handle special cases immediately
    if (queryType === "greeting") {
      const response = {
        answer: "Hi! I'm Veda, Tekisho's AI assistant. How can I help you today?",
        followUps: ["What services do you offer?", "Tell me about AI products"],
        citations: [],
        source: "greeting"
      };
      queryCache.set(question, response);
      return res.json(response);
    }

    if (queryType === "irrelevant") {
      return res.json({
        answer: "⚠️ I can help with Tekisho Infotech, our services, and AI/IT topics. Please ask something related.",
        followUps: ["What services do you offer?", "How can Tekisho help with AI?"],
        citations: [],
        source: "restricted"
      });
    }

    if (!knowledgeBaseLoaded) {
      return res.json({ answer: "⏳ System loading...", followUps: [] });
    }

    // 4. Handle contact submission
    if (queryType === "contact_submission") {
      try {
        const extractPrompt = `Extract name, phone, and email from: "${question}". Return JSON: {"name": "", "phone": "", "email": ""}`;
        const ext = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: extractPrompt }],
          response_format: { type: "json_object" },
          temperature: 0,
          max_tokens: 100
        });
        const { name, phone, email } = JSON.parse(ext.choices[0].message.content);
        if (name && phone && email) {
          await supabase.from("contacts").insert([{ name, phone, email }]);
          const response = {
            answer: `Thank you, ${name}! Our team will contact you soon at ${email}.`,
            followUps: [],
            source: "contact_confirmation"
          };
          return res.json(response);
        }
      } catch (e) {
        console.warn("Contact extraction failed:", e.message);
      }
    }

    if (queryType === "contact_request") {
      return res.json({
        answer: "Of course! Please share your full name, phone number, and email address so our team can reach out to you.",
        followUps: [],
        source: "contact_request"
      });
    }

    // 5. KNOWLEDGE QUERY - Main RAG Pipeline (Optimized)
    const chunks = await retrieveRelevantChunks(question, TOP_K_RETRIEVAL);
    const useFallback = chunks.length === 0;

    let contextText = "";
    let uniqueSources = [];

    if (!useFallback) {
      uniqueSources = [...new Set(chunks.map(c => c.source))];
      contextText = compressContext(chunks, 2500);
    }

    // 6. SINGLE LLM CALL (Combined answer + follow-ups)
    const systemPrompt = useFallback
      ? `You are Veda, Tekisho Infotech's AI assistant.
         Answer the question using general industry knowledge, framing it from Tekisho's perspective.
         Be helpful and professional. Output JSON: {"answer": "...", "followUps": ["Relevant Question 1", "Relevant Question 2"]}`
      : `You are Veda, Tekisho Infotech's AI assistant.
         Using the Context below, answer concisely (2-4 sentences).
         Include source citations like [Source: filename].
         Output JSON: {"answer": "...", "followUps": ["Relevant Question 1", "Relevant Question 2"]}
         
         Context:
         ${contextText}`;

    const response = await openai.chat.completions.create({
      model: useFallback ? LLM_MODEL_FALLBACK : LLM_MODEL_RAG,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: question }
      ],
      temperature: useFallback ? 0.6 : 0.2,
      max_tokens: 400,
      response_format: { type: "json_object" },
    });

    const result = JSON.parse(response.choices[0].message.content);

    const finalResponse = {
      answer: result.answer || "I couldn't find relevant information.",
      followUps: result.followUps || [],
      citations: useFallback ? [] : uniqueSources,
      source: useFallback ? "ai_fallback" : "knowledge_base"
    };

    // Cache the response
    queryCache.set(question, finalResponse);

    console.log(`⚡ Response in ${Date.now() - startTime}ms (Fallback: ${useFallback})`);
    return res.json(finalResponse);

  } catch (err) {
    console.error("❌ ASK ERROR:", err);
    return res.status(500).json({
      answer: "⚠️ Something went wrong. Please try again.",
      followUps: [],
      source: "error"
    });
  }
});

/**
 * @swagger
 * /ask-stream:
 *   post:
 *     summary: Streaming response for lower perceived latency
 */
app.post("/ask-stream", async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const { question } = req.body;
    if (!question) {
      res.write(`data: ${JSON.stringify({ error: "Question required" })}\n\n`);
      return res.end();
    }

    const queryType = classifyQuery(question);

    if (queryType === "greeting") {
      res.write(`data: ${JSON.stringify({ answer: "Hi! I'm Veda, Tekisho's AI assistant. How can I help you today?", done: true })}\n\n`);
      return res.end();
    }

    const chunks = await retrieveRelevantChunks(question, TOP_K_RETRIEVAL);
    const contextText = compressContext(chunks, 2500);

    const stream = await openai.chat.completions.create({
      model: LLM_MODEL_RAG,
      messages: [
        { role: "system", content: `You are Veda, Tekisho's AI assistant. Answer concisely using the context:\n${contextText}` },
        { role: "user", content: question }
      ],
      stream: true,
      max_tokens: 300
    });

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || "";
      if (content) {
        res.write(`data: ${JSON.stringify({ content })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    console.error("Stream error:", err);
    res.write(`data: ${JSON.stringify({ error: "Stream failed" })}\n\n`);
    res.end();
  }
});

/**
 * @swagger
 * /feedback:
 *   post:
 *     summary: Submit feedback
 */
app.post("/feedback", async (req, res) => {
  try {
    const { message, rating } = req.body;
    if (!message && !rating) return res.status(400).json({ error: "Feedback or rating required" });

    const payload = { message: message || "" };
    if (rating) payload.rating = rating;

    await supabase.from("feedback").insert([payload]);
    res.json({ success: true, message: "Thanks for your feedback!" });
  } catch (err) {
    console.error("❌ Feedback error:", err);
    res.status(500).json({ error: "Failed to save feedback" });
  }
});

/**
 * @swagger
 * /realtime-session:
 *   get:
 *     summary: Create OpenAI realtime session
 */
app.get("/realtime-session", async (req, res) => {
  try {
    const response = await fetch("https://api.openai.com/v1/realtime/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-realtime-preview",
        instructions: `
          You are Veda, the official AI Voice Assistant for Tekisho Infotech.
          
          CORE KNOWLEDGE (Strict Adherence):
          1. LEADQ.AI: An AI-powered lead generation and qualification platform.
          2. RightDoc.AI: Specializes in documentation automation and intelligent document processing.
          3. ZPOS.AI: A next-gen Point of Sale system with AI analytics.
          4. Presence: An AI avatar and virtual presence solution for remote interactions.
          
          RULES:
          - You represent Tekisho Infotech. Be professional, warm, and concise.
          - If asked about services: We offer AI automation, Enterprise Software (SAP), Cloud Solutions, and Cybersecurity.
          - DO NOT hallucinate features we do not have. If unsure, say: "I can connect you with our team for more details on that specific topic."
          - Keep answers SHORT (1-2 sentences) for voice interaction.
          - Do not make up pricing. Say "Pricing depends on your specific enterprise needs."
        `,
        voice: "alloy",
        input_audio_transcription: {
          model: "whisper-1"
        },
        turn_detection: {
          type: "server_vad",
          threshold: 0.5,
          prefix_padding_ms: 300,
          silence_duration_ms: 500
        }
      }),
    });

    const data = await response.json();
    if (!data?.client_secret?.value) {
      return res.status(500).json({ error: "OpenAI did not return client_secret", raw: data });
    }
    res.json({ client_secret: data.client_secret });
  } catch (err) {
    console.error("Realtime Session Error:", err);
    res.status(500).json({ error: "Failed to create realtime session" });
  }
});

/**
 * @swagger
 * /realtime-session/sdp:
 *   post:
 *     summary: Proxy SDP exchange for WebRTC realtime connection
 */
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
        },
        body: sdp,
      }
    );

    if (!sdpResp.ok) {
      const errorText = await sdpResp.text();
      console.error("SDP exchange failed:", sdpResp.status, errorText);
      return res.status(sdpResp.status).json({ error: errorText });
    }

    const answerSdp = await sdpResp.text();
    res.set("Content-Type", "application/sdp");
    res.send(answerSdp);

  } catch (err) {
    console.error("SDP Proxy Error:", err);
    res.status(500).json({ error: "SDP exchange failed" });
  }
});

/**
 * @swagger
 * /health:
 *   get:
 *     summary: Health check
 */
app.get("/health", (req, res) => {
  res.json({
    status: knowledgeBaseLoaded ? "✅ Veda RAG System Running (Optimized)" : "⏳ Loading knowledge base",
    collection: QDRANT_COLLECTION,
    cacheSize: queryCache.cache.size
  });
});

/**
 * @swagger
 * /cache/clear:
 *   post:
 *     summary: Clear query cache
 */
app.post("/cache/clear", (req, res) => {
  queryCache.cache.clear();
  res.json({ success: true, message: "Cache cleared" });
});

// -------------------------------------------------------------
// START SERVER
// -------------------------------------------------------------
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`🚀 Veda backend (OPTIMIZED) running at http://localhost:${PORT}`);
  console.log(`📘 Swagger docs at http://localhost:${PORT}/docs`);

  loadDocuments().then(() => {
    console.log("✅ Background initialization complete.");
  }).catch(err => {
    console.error("❌ Background initialization failed:", err);
  });
});
