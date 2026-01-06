// src/views/ChatWidget.jsx
import React, { useState, useEffect } from "react";
import { X } from "lucide-react";

import ChatTab from "./ChatTab";
import ExplorerTab from "./ExplorerTab";
import LiveCallTab from "./LiveCallTab";
import { useChatViewModel } from "../viewmodels/chatViewModel";

export default function ChatWidget() {
  const {
    isOpen,
    setIsOpen,
    messages,
    input,
    setInput,
    isTyping,
    isSpeaking,
    showSuggestions,
    activeTab,
    setActiveTab,
    feedback,
    setFeedback,

    suggestedQuestions,
    messagesEndRef,
    handleSend,
    handleTextToSpeech,
    handleFeedbackSubmit,
  } = useChatViewModel();

  // Show popup after closing
  const [showFeedbackPopup, setShowFeedbackPopup] = useState(false);
  const [selectedRating, setSelectedRating] = useState(null);

  // Floating message state
  const [showFloatingMessage, setShowFloatingMessage] = useState(true);
  const [currentMessageIndex, setCurrentMessageIndex] = useState(0);

  const floatingMessages = [
    "Hi there! I'm Veda, your assistant",
    "Need help? I'm here for you!",
    "Hey! Got any questions?",
    "Hello! Let me assist you today",
    "Hi! Looking for something?",
    "Welcome! How can I help?",
  ];

  // Rotate messages every 5 minutes and show/hide the bubble
  useEffect(() => {
    if (isOpen) {
      setShowFloatingMessage(false);
      return;
    }

    // Show message when chat is closed
    setShowFloatingMessage(true);

    // Change message every 3 minutes (180000ms)
    const messageInterval = setInterval(() => {
      setCurrentMessageIndex((prev) => (prev + 1) % floatingMessages.length);
    }, 180000);

    return () => {
      clearInterval(messageInterval);
    };
  }, [isOpen, floatingMessages.length]);

  // When user clicks X in the header
  const handleClose = () => {
    if (typeof window !== "undefined") window.speechSynthesis.cancel();
    setIsOpen(false);
    setShowFeedbackPopup(true);
  };

  return (
    <>
      {/* FEEDBACK POPUP AFTER CLOSING */}
      {showFeedbackPopup && (
        <div
          style={{
            position: "fixed",
            bottom: "32px",
            right: "32px",
            width: "380px",
            padding: "20px",
            background: "linear-gradient(145deg, #ffffff 0%, #f8fafc 100%)",
            borderRadius: "20px",
            boxShadow: "0 20px 40px rgba(0,0,0,0.15), 0 8px 16px rgba(99, 102, 241, 0.1)",
            zIndex: 9999,
            border: "1px solid rgba(99, 102, 241, 0.1)",
          }}
        >
          <style>
            {`
              @keyframes pulse-emoji {
                0% { transform: scale(1); }
                50% { transform: scale(1.15); }
                100% { transform: scale(1); }
              }
              @keyframes bounce-emoji {
                0%, 100% { transform: translateY(0); }
                50% { transform: translateY(-5px); }
              }
              @keyframes glow-selected {
                0%, 100% { box-shadow: 0 0 10px rgba(99, 102, 241, 0.5); }
                50% { box-shadow: 0 0 20px rgba(99, 102, 241, 0.8); }
              }
            `}
          </style>

          {/* Close Button */}
          <button
            onClick={() => {
              setShowFeedbackPopup(false);
              setSelectedRating(null);
              setFeedback("");
            }}
            style={{
              position: "absolute",
              top: "12px",
              right: "12px",
              width: "28px",
              height: "28px",
              borderRadius: "50%",
              background: "linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)",
              border: "none",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "16px",
              color: "#64748b",
              transition: "all 0.2s ease",
              boxShadow: "0 2px 4px rgba(0,0,0,0.1)",
            }}
            onMouseEnter={(e) => {
              e.target.style.background = "linear-gradient(135deg, #fee2e2 0%, #fecaca 100%)";
              e.target.style.color = "#ef4444";
              e.target.style.transform = "scale(1.1)";
            }}
            onMouseLeave={(e) => {
              e.target.style.background = "linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)";
              e.target.style.color = "#64748b";
              e.target.style.transform = "scale(1)";
            }}
          >
            ✕
          </button>

          <div style={{ display: "flex", justifyContent: "center", alignItems: "center", marginBottom: "16px" }}>
            <span style={{ fontSize: "24px", marginRight: "8px" }}>👑</span>
            <h4 style={{ margin: 0, fontWeight: "700", fontSize: "18px", color: "#1e293b" }}>Rate your experience</h4>
          </div>

          <style>
            {`
              @keyframes gentle-float {
                0%, 100% { transform: translateY(0); }
                50% { transform: translateY(-3px); }
              }
              @keyframes celebrate-bounce {
                0% { transform: scale(1); }
                30% { transform: scale(1.3) rotate(-5deg); }
                60% { transform: scale(1.2) rotate(5deg); }
                100% { transform: scale(1.2); }
              }
            `}
          </style>

          {/* Main Rating Card */}
          <div style={{
            background: "linear-gradient(135deg, #87CEEB 0%, #98D8F0 100%)",
            borderRadius: "16px",
            padding: "24px 20px",
            position: "relative",
            boxShadow: "0 4px 15px rgba(0,0,0,0.1)",
            border: "4px solid #4a5568",
          }}>
            
            {/* 3 Emoji Faces - Left, Center (selected), Right */}
            <div style={{ 
              display: "flex", 
              justifyContent: "center", 
              alignItems: "center",
              gap: "16px",
              marginBottom: "24px",
            }}>
              {(() => {
                const allEmojis = [
                  { id: 1, emoji: "😠", bgColor: "#ef4444" },
                  { id: 2, emoji: "😟", bgColor: "#f97316" },
                  { id: 3, emoji: "😐", bgColor: "#facc15" },
                  { id: 4, emoji: "😊", bgColor: "#facc15" },
                  { id: 5, emoji: "😍", bgColor: "#facc15" },
                ];
                
                const currentIndex = selectedRating ? selectedRating - 1 : 2;
                const leftIndex = currentIndex > 0 ? currentIndex - 1 : null;
                const rightIndex = currentIndex < 4 ? currentIndex + 1 : null;
                
                return (
                  <>
                    {/* Left emoji (small) */}
                    {leftIndex !== null ? (
                      <button
                        onClick={() => setSelectedRating(allEmojis[leftIndex].id)}
                        style={{
                          background: allEmojis[leftIndex].bgColor,
                          border: "none",
                          outline: "none",
                          borderRadius: "50%",
                          width: "50px",
                          height: "50px",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "28px",
                          transition: "all 0.3s ease",
                        }}
                      >
                        {allEmojis[leftIndex].emoji}
                      </button>
                    ) : (
                      <div style={{ width: "50px", height: "50px" }}></div>
                    )}
                    
                    {/* Center emoji (large with ring) */}
                    <button
                      onClick={() => setSelectedRating(allEmojis[currentIndex].id)}
                      style={{
                        background: allEmojis[currentIndex].bgColor,
                        border: "4px solid #5a9fd4",
                        outline: "none",
                        borderRadius: "50%",
                        width: "90px",
                        height: "90px",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "52px",
                        transition: "all 0.3s ease",
                        boxShadow: "0 0 0 4px rgba(255,255,255,0.8)",
                      }}
                    >
                      {allEmojis[currentIndex].emoji}
                    </button>
                    
                    {/* Right emoji (small) */}
                    {rightIndex !== null ? (
                      <button
                        onClick={() => setSelectedRating(allEmojis[rightIndex].id)}
                        style={{
                          background: allEmojis[rightIndex].bgColor,
                          border: "none",
                          outline: "none",
                          borderRadius: "50%",
                          width: "50px",
                          height: "50px",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "28px",
                          transition: "all 0.3s ease",
                        }}
                      >
                        {allEmojis[rightIndex].emoji}
                      </button>
                    ) : (
                      <div style={{ width: "50px", height: "50px" }}></div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Plain Yellow Stars Row */}
            <div style={{ 
              display: "flex", 
              justifyContent: "center", 
              gap: "8px",
            }}>
              {[1, 2, 3, 4, 5].map((star) => {
                const isFilled = selectedRating >= star;
                return (
                  <button
                    key={star}
                    onClick={() => setSelectedRating(star)}
                    style={{
                      background: "transparent",
                      border: "none",
                      outline: "none",
                      cursor: "pointer",
                      padding: "2px",
                      transition: "all 0.2s ease",
                    }}
                  >
                    <svg viewBox="0 0 24 24" style={{ width: "36px", height: "36px" }}>
                      <path 
                        d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"
                        fill={isFilled ? "#facc15" : "transparent"}
                        stroke={isFilled ? "#eab308" : "#94a3b8"}
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Gap between rating box and description */}
          <div style={{ height: "16px" }}></div>

          {/* Celebratory message */}
          {selectedRating && (
            <div style={{ 
              textAlign: "center", 
              marginBottom: "12px",
              animation: "celebrate-bounce 0.4s ease-out",
            }}>
              <span style={{
                fontSize: "20px",
                marginRight: "6px",
              }}>
                {selectedRating === 5 ? "🎉" : selectedRating === 4 ? "💖" : selectedRating === 3 ? "👍" : selectedRating === 2 ? "💙" : "🙏"}
              </span>
              <span style={{
                color: [null, "#ff6b6b", "#ffa94d", "#ffd43b", "#a9e34b", "#51cf66"][selectedRating],
                fontWeight: "700",
                fontSize: "15px",
              }}>
                {selectedRating === 5 ? "You're amazing! Thank you!" : 
                 selectedRating === 4 ? "Yay! Thanks so much!" : 
                 selectedRating === 3 ? "Thanks for your feedback!" : 
                 selectedRating === 2 ? "We'll do better!" : 
                 "We're sorry! We'll improve!"}
              </span>
              <span style={{
                fontSize: "20px",
                marginLeft: "6px",
              }}>
                {selectedRating === 5 ? "✨" : selectedRating === 4 ? "😊" : selectedRating === 3 ? "💬" : selectedRating === 2 ? "💪" : "❤️"}
              </span>
            </div>
          )}

          <textarea
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder="Tell us more about your experience... (optional)"
            rows={3}
            style={{
              width: "100%",
              padding: "12px",
              borderRadius: "12px",
              border: "2px solid #e2e8f0",
              resize: "none",
              fontSize: "14px",
              fontFamily: "inherit",
              transition: "border-color 0.2s ease",
              outline: "none",
              boxSizing: "border-box",
            }}
            onFocus={(e) => e.target.style.borderColor = "#8b5cf6"}
            onBlur={(e) => e.target.style.borderColor = "#e2e8f0"}
          />

          <button
            disabled={!selectedRating}
            onClick={() => {
              handleFeedbackSubmit(selectedRating);
              setShowFeedbackPopup(false);
              setSelectedRating(null);
              setFeedback("");
            }}
            style={{
              marginTop: "16px",
              width: "100%",
              background: !selectedRating 
                ? "linear-gradient(135deg, #cbd5e1 0%, #94a3b8 100%)" 
                : "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
              color: "white",
              padding: "12px",
              border: "none",
              borderRadius: "12px",
              cursor: !selectedRating ? "not-allowed" : "pointer",
              transition: "all 0.3s ease",
              fontSize: "15px",
              fontWeight: "600",
              boxShadow: !selectedRating ? "none" : "0 4px 15px rgba(99, 102, 241, 0.4)",
            }}
          >
            {selectedRating ? "Submit Feedback ✨" : "Select a rating above"}
          </button>
        </div>
      )}

      {/* FLOATING CHAT BUTTON */}
      {!isOpen && !showFeedbackPopup && (
        <div
          style={{
            position: "fixed",
            bottom: "32px",
            right: "32px",
            zIndex: 9999,
            display: "flex",
            flexDirection: "column-reverse",
            alignItems: "center",
          }}
        >
          <style>
            {`
              @keyframes chatbot-pulse {
                0% {
                  box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.7), 0 25px 50px -12px rgba(0,0,0,0.25);
                }
                50% {
                  box-shadow: 0 0 0 15px rgba(37, 99, 235, 0), 0 25px 50px -12px rgba(0,0,0,0.25);
                }
                100% {
                  box-shadow: 0 0 0 0 rgba(37, 99, 235, 0), 0 25px 50px -12px rgba(0,0,0,0.25);
                }
              }
              @keyframes chatbot-glow {
                0%, 100% {
                  border-color: rgba(255, 255, 255, 1);
                  transform: scale(1);
                }
                50% {
                  border-color: rgba(37, 99, 235, 1);
                  transform: scale(1.05);
                }
              }
              @keyframes message-slide-up {
                0% {
                  opacity: 0;
                  transform: translateY(10px);
                }
                100% {
                  opacity: 1;
                  transform: translateY(0);
                }
              }
              @keyframes emoji-wave {
                0%, 100% { transform: rotate(0deg); }
                25% { transform: rotate(20deg); }
                75% { transform: rotate(-10deg); }
              }
              @keyframes emoji-bounce {
                0%, 100% { transform: translateY(0); }
                50% { transform: translateY(-3px); }
              }
              @keyframes gradient-shift {
                0% { background-position: 0% 50%; }
                50% { background-position: 100% 50%; }
                100% { background-position: 0% 50%; }
              }
            `}
          </style>

          <button
            onClick={() => setIsOpen(true)}
            style={{
              width: "96px",
              height: "96px",
              borderRadius: "50%",
              backgroundColor: "transparent",
              border: "4px solid white",
              padding: 0,
              cursor: "pointer",
              overflow: "hidden",
              animation: "chatbot-pulse 2s infinite ease-in-out, chatbot-glow 2s infinite ease-in-out",
            }}
          >
            <video
              src="/welcome_video.mp4"
              autoPlay
              loop
              muted
              playsInline
              disablePictureInPicture
              controlsList="nodownload nofullscreen noremoteplayback"
              style={{
                width: "150%",
                height: "150%",
                objectFit: "cover",
                objectPosition: "center center",
                marginLeft: "-25%",
                marginTop: "-25%",
              }}
            />
          </button>

          {/* Floating Message Above Chatbot */}
          {showFloatingMessage && (
            <div
              onClick={() => setIsOpen(true)}
              style={{
                marginBottom: "8px",
                background: "linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #a855f7 100%)",
                backgroundSize: "200% 200%",
                animation: "message-slide-up 0.5s ease-out, gradient-shift 4s ease infinite",
                padding: "6px 14px",
                borderRadius: "20px",
                cursor: "pointer",
                boxShadow: "0 4px 15px rgba(99, 102, 241, 0.35)",
                whiteSpace: "nowrap",
              }}
            >
              <div style={{ 
                display: "flex", 
                alignItems: "center", 
                justifyContent: "center",
                gap: "6px",
              }}>
                <span style={{ 
                  fontSize: "14px",
                  animation: "emoji-wave 1s ease-in-out infinite",
                  display: "inline-block",
                }}>
                  👋
                </span>
                <span style={{ 
                  color: "white",
                  fontSize: "13px",
                  fontWeight: "600",
                  textShadow: "0 1px 2px rgba(0,0,0,0.2)",
                }}>
                  {floatingMessages[currentMessageIndex]}
                </span>
                <span style={{ 
                  fontSize: "13px",
                  animation: "emoji-bounce 1.5s ease-in-out infinite",
                  display: "inline-block",
                }}>
                  ✨
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MAIN CHAT WIDGET */}
      {isOpen && (
        <div
          style={{
            position: "fixed",
            bottom: "34px",
            right: "30px",
            width: "425px",
            height: "580px",
            backgroundColor: "rgb(49, 121, 224)",
            borderRadius: "16px",
            boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            zIndex: 9999,
          }}
        >
          {/* HEADER */}
          <div
            style={{
              position: "relative",
              padding: "14px 18px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              boxShadow: "0 4px 10px rgba(0,0,0,0.2)",
              overflow: "hidden",
            }}
          >
            {/* BACKGROUND VIDEO */}
            <video
              src="/header-bg.mp4"
              autoPlay
              loop
              muted
              playsInline
              preload="auto"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
                zIndex: 0,
                opacity: 0.4,
                filter: "blur(1px) brightness(0.9)",
                pointerEvents: "none",
              }}
            />

            <div style={{ display: "flex", alignItems: "center", gap: "12px", position: "relative", zIndex: 2 }}>
              <div
                style={{
                  width: "65px",
                  height: "65px",
                  borderRadius: "50%",
                  border: "2px solid rgba(147, 51, 234, 0.6)",
                  overflow: "hidden",
                  flexShrink: 0,
                }}
              >
                <video
                  src="/welcome_video.mp4"
                  autoPlay
                  loop
                  muted
                  playsInline
                  disablePictureInPicture
                  controlsList="nodownload nofullscreen noremoteplayback"
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    transform: "scale(1.15)",
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: "20px", fontWeight: "700" }}>Veda</div>
                <div style={{ fontSize: "13px", color: "#475569" }}>
                  Company Assistant
                </div>
              </div>
            </div>

            {/* X → Close widget + show popup */}
            <button
              onClick={handleClose}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                position: "relative",
                zIndex: 2,
              }}
            >
              <X size={25} color="blue" />
            </button>
          </div>

          {/* BODY */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "16px",
              background: "#f8fafc",
            }}
          >
            {activeTab === "chat" && (
              <ChatTab
                messages={messages}
                isTyping={isTyping}
                showSuggestions={showSuggestions}
                suggestedQuestions={suggestedQuestions}
                input={input}
                setInput={setInput}
                onSend={handleSend}
                handleTextToSpeech={handleTextToSpeech}
                isSpeaking={isSpeaking}
                messagesEndRef={messagesEndRef}
              />
            )}

            {activeTab === "livecall" && <LiveCallTab />}

            {activeTab === "explore" && <ExplorerTab />}

            <div ref={messagesEndRef} />
          </div>

          {/* BOTTOM TABS - UPDATED ICONS */}
          <div
            style={{
              borderTop: "1px solid #e2e8f0",
              background: "white",
              display: "flex",
              justifyContent: "space-around",
              padding: "10px 0",
            }}
          >
            {/* Chat */}
            <button
              onClick={() => {
                setActiveTab("chat");
                if (typeof window !== "undefined") window.speechSynthesis.cancel();
              }}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: activeTab === "chat" ? "#2563eb" : "#64748b",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                transition: "color 0.2s"
              }}
            >
              <span style={{
                fontSize: "24px",
                transform: activeTab === "chat" ? "scale(1.25)" : "scale(1)",
                transition: "transform 0.2s",
                filter: activeTab === "chat" ? "drop-shadow(0 2px 4px rgba(37, 99, 235, 0.3))" : "none"
              }}>
                🤖
              </span>
              <span style={{ fontSize: "12px", marginTop: "2px", fontWeight: activeTab === "chat" ? "600" : "500" }}>Chat</span>
            </button>

            {/* Live Call */}
            <button
              onClick={() => {
                setActiveTab("livecall");
                if (typeof window !== "undefined") window.speechSynthesis.cancel();
              }}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: activeTab === "livecall" ? "#2563eb" : "#64748b",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                transition: "color 0.2s"
              }}
            >
              <span style={{
                fontSize: "24px",
                transform: activeTab === "livecall" ? "scale(1.25)" : "scale(1)",
                transition: "transform 0.2s",
                filter: activeTab === "livecall" ? "drop-shadow(0 2px 4px rgba(37, 99, 235, 0.3))" : "none"
              }}>
                🎙️
              </span>
              <span style={{ fontSize: "12px", marginTop: "2px", fontWeight: activeTab === "livecall" ? "600" : "500" }}>Voice</span>
            </button>

            {/* Explore */}
            <button
              onClick={() => {
                setActiveTab("explore");
                if (typeof window !== "undefined") window.speechSynthesis.cancel();
              }}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: activeTab === "explore" ? "#2563eb" : "#64748b",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                transition: "color 0.2s"
              }}
            >
              <span style={{
                fontSize: "24px",
                transform: activeTab === "explore" ? "scale(1.25)" : "scale(1)",
                transition: "transform 0.2s",
                filter: activeTab === "explore" ? "drop-shadow(0 2px 4px rgba(37, 99, 235, 0.3))" : "none"
              }}>
                🧭
              </span>
              <span style={{ fontSize: "12px", marginTop: "2px", fontWeight: activeTab === "explore" ? "600" : "500" }}>Explore</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
