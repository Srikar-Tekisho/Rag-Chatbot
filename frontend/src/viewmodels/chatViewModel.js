// src/viewmodels/chatViewModel.js
import { useState, useEffect, useRef } from "react";

export function useChatViewModel() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [preferredVoice, setPreferredVoice] = useState(null);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [activeTab, setActiveTab] = useState("chat");
  const [feedback, setFeedback] = useState("");
  const [emotion, setEmotion] = useState("neutral");

  const messagesEndRef = useRef(null);

  const suggestedQuestions = [
    "What services does your company offer?",
    "Can you tell me about AI products?",
    "What are your company values?",
    "What Industries do you serve?",
    "How can I contact support?",
  ];

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "☀️ Good morning!";
    if (hour < 18) return "🌤️ Good afternoon!";
    return "🌙 Good evening!";
  };

  // Initial welcome message
  useEffect(() => {
    setMessages([
      {
        id: "welcome",
        type: "assistant",
        content: `${getGreeting()} I'm Veda, your Tekisho assistant. 🤖 How can I help you today?`,
      },
    ]);
  }, []);

  // Keep browser voices warm
  useEffect(() => {
    if (typeof window !== "undefined" && window.speechSynthesis) {
      const pickPreferred = () => {
        const voices = window.speechSynthesis.getVoices() || [];
        const preferredNames = [
          "Samantha", "Victoria", "Emma", "Zira",
          "Alloy", "verse", "Google UK English Female", "Google US English"
        ];
        let found = voices.find(v => preferredNames.includes(v.name));
        if (!found) found = voices.find(v => /en-(US|GB)|English/i.test(v.lang || v.name));
        if (found) setPreferredVoice(found);
      };
      window.speechSynthesis.onvoiceschanged = pickPreferred;
      pickPreferred();
    }
  }, []);

  // Auto scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Stop any speaking on unmount
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // --- ACTIONS ---

  const handleSend = async (customQuestion = null) => {
    const messageToSend = customQuestion || input;
    if (!messageToSend.trim()) return;

    // 1. Add User Message
    const userMessage = {
      id: Date.now(),
      type: "user",
      content: messageToSend,
    };
    setMessages((prev) => [...prev, userMessage]);

    // 2. Clear state
    setInput("");
    setIsTyping(true);
    setShowSuggestions(false);

    // 3. Create Placeholder for AI
    const botMessageId = Date.now() + 1;
    const initialBotMessage = {
      id: botMessageId,
      type: "assistant",
      content: "", // will stream in
      followUps: [],
      citations: []
    };
    setMessages((prev) => [...prev, initialBotMessage]);

    try {
      // 4. Start Stream
      let API_URL = process.env.REACT_APP_API_URL;
      if (!API_URL) {
        if (typeof window !== "undefined" && window.location.hostname === "localhost") {
          API_URL = "http://localhost:5000";
        } else {
          API_URL = "https://chatbot-backend-mj37.onrender.com";
        }
      }
      
      // Use streaming endpoint for real-time responses
      const response = await fetch(`${API_URL}/ask-stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: messageToSend }),
      });

      if (!response.ok) throw new Error("Stream request failed");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let fullResponse = "";
      let followUps = [];
      let buffer = "";

      const updateMessage = (content, extras = {}) => {
        // Use flushSync pattern via setTimeout to force immediate render
        setMessages((prev) => prev.map(m =>
          m.id === botMessageId ? { ...m, content, ...extras } : m
        ));
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || ""; // Keep incomplete line in buffer

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));
              
              if (data.content) {
                fullResponse += data.content;
                updateMessage(fullResponse);
              }
              
              if (data.followUps) {
                followUps = data.followUps;
              }
              
              if (data.done) {
                updateMessage(fullResponse, { followUps });
              }
              
              if (data.error) {
                throw new Error(data.error);
              }
            } catch (e) {
              // Skip invalid JSON lines (not JSON parse errors for SSE)
              if (!(e instanceof SyntaxError)) throw e;
            }
          }
        }
      }

      // Speak the result after streaming completes
      if (fullResponse && typeof window !== "undefined" && "speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(fullResponse);
        utterance.lang = "en-US";
        if (preferredVoice) utterance.voice = preferredVoice;
        window.speechSynthesis.speak(utterance);
      }

    } catch (error) {
      console.error("Chat Error:", error);
      setMessages((prev) => prev.map(m =>
        m.id === botMessageId ? { ...m, content: "⚠️ Sorry, I encountered an error. Please try again." } : m
      ));
    } finally {
      setIsTyping(false);
    }
  };

  const handleTextToSpeech = (text) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    } else {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      if (preferredVoice) utterance.voice = preferredVoice;
      utterance.onend = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utterance);
      setIsSpeaking(true);
    }
  };

  const handleFeedbackSubmit = async (rating = null) => {
    if (!feedback.trim() && !rating) {
      alert("⚠️ Please enter feedback or select a rating.");
      return;
    }
    try {
      const API_URL = process.env.REACT_APP_API_URL || "https://chatbot-backend-mj37.onrender.com";
      await fetch(`${API_URL}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: feedback, rating }),
      });
      setFeedback("");
      alert("✅ Thank you! Your feedback has been submitted.");
    } catch (err) {
      console.error(err);
      alert("❌ Could not send feedback. Check your backend.");
    }
  };

  return {
    isOpen, setIsOpen,
    messages, input, setInput,
    isTyping, isSpeaking,
    showSuggestions, setShowSuggestions,
    activeTab, setActiveTab,
    feedback, setFeedback,
    emotion, setEmotion,
    suggestedQuestions,
    messagesEndRef,
    handleSend,
    handleTextToSpeech,
    preferredVoice, setPreferredVoice,
    handleFeedbackSubmit,
  };
}
