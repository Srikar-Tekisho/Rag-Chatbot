import React, { useState, useRef, useEffect } from "react";
import { Mic, MicOff } from "lucide-react";

const LiveCallTab = () => {
  const [isCalling, setIsCalling] = useState(false);
  const [status, setStatus] = useState("Tap microphone to talk with Veda 🎤");
  const pcRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const dataChannelRef = useRef(null);

  const startCall = async () => {
    try {
      setStatus("Connecting to Veda...");

      // Request realtime session from backend
      // Request realtime session from backend
      let API_URL = process.env.REACT_APP_API_URL;
      if (!API_URL) {
        if (typeof window !== "undefined" && window.location.hostname === "localhost") {
          API_URL = "http://localhost:5000";
        } else {
          API_URL = "https://chatbot-backend-mj37.onrender.com";
        }
      }
      const resp = await fetch(`${API_URL}/realtime-session`);
      const session = await resp.json();

      console.log("Session received:", session);

      const secret = session.client_secret?.value;
      if (!secret) {
        console.error("Missing client_secret:", session);
        setStatus("No access token from server ❌");
        return;
      }

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });

      // Create data channel for sending events to OpenAI Realtime API
      // Must be ordered and have the correct label for OpenAI
      const dataChannel = pc.createDataChannel("oai-events", { ordered: true });
      dataChannelRef.current = dataChannel;

      dataChannel.onopen = () => {
        console.log("📡 Data channel opened - triggering Veda greeting");
        
        // Small delay to ensure connection is stable
        setTimeout(() => {
          // Trigger Veda to proactively greet the user
          const greetingEvent = {
            type: "response.create",
            response: {
              modalities: ["audio", "text"],
              instructions: "Greet the user briefly. Say: 'Hi, I'm Veda from Tekisho. How can I help you?' Keep it short and professional."
            }
          };
          dataChannel.send(JSON.stringify(greetingEvent));
          setStatus("🎙️ Veda is greeting you...");
        }, 500);
      };

      dataChannel.onerror = (error) => {
        console.error("❌ Data channel error:", error);
      };

      dataChannel.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          console.log("📨 Received event:", msg.type);
          
          // Update status based on conversation state
          if (msg.type === "response.done") {
            setStatus("🎤 Listening… Speak now!");
          } else if (msg.type === "response.audio.started" || msg.type === "response.audio_transcript.delta") {
            setStatus("🔊 Veda is speaking...");
          } else if (msg.type === "error") {
            console.error("❌ OpenAI error:", msg.error);
            setStatus("⚠️ Error: " + (msg.error?.message || "Unknown error"));
          }
        } catch (e) {
          // Non-JSON message, ignore
        }
      };

      // Monitor connection state
      pc.onconnectionstatechange = () => {
        console.log("🔗 Connection state:", pc.connectionState);
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          setStatus("❌ Connection lost. Please try again.");
          setIsCalling(false);
        }
      };

      pc.oniceconnectionstatechange = () => {
        console.log("🧊 ICE state:", pc.iceConnectionState);
      };

      pc.ontrack = (event) => {
        console.log("🔊 Audio received from AI");

        // Start wave animation when AI speaks
        document.querySelectorAll(".wave-bar").forEach((bar) => {
          bar.style.animationPlayState = "running";
        });

        remoteAudioRef.current.srcObject = event.streams[0];
      };

      // Get microphone access with noise suppression
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 48000
        }
      });
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Send WebRTC offer through backend proxy to avoid CORS
      const sdpResp = await fetch(`${API_URL}/realtime-session/sdp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sdp: offer.sdp, token: secret }),
      });

      if (!sdpResp.ok) {
        const errorText = await sdpResp.text();
        console.error("SDP response error:", sdpResp.status, errorText);
        throw new Error(`SDP exchange failed: ${errorText}`);
      }

      const answer = await sdpResp.text();
      console.log("📝 SDP answer received, length:", answer.length);
      await pc.setRemoteDescription({ type: "answer", sdp: answer });

      pcRef.current = pc;
      setIsCalling(true);
      setStatus("🎙️ Connected! Veda will greet you...");
    } catch (error) {
      console.error("Realtime error:", error);
      setStatus(`Failed to connect: ${error.message} ❌`);
    }
  };

  // Cleanup on unmount
  useEffect(() => {
    const localPcRef = pcRef;
    const localAudioRef = remoteAudioRef;
    const localDataChannelRef = dataChannelRef;

    return () => {
      if (localDataChannelRef.current) {
        localDataChannelRef.current.close();
        localDataChannelRef.current = null;
      }
      if (localPcRef.current) {
        console.log("Cleaning up live call on unmount");
        localPcRef.current.close();
        localPcRef.current = null;
      }
      if (localAudioRef.current) {
        localAudioRef.current.pause();
        localAudioRef.current.srcObject = null;
      }
    };
  }, []);

  const endCall = () => {
    if (dataChannelRef.current) {
      dataChannelRef.current.close();
      dataChannelRef.current = null;
    }

    if (pcRef.current) {
      pcRef.current.getSenders().forEach((sender) => sender.track?.stop());
      pcRef.current.close();
      pcRef.current = null;
    }

    // Stop animation when call ends
    document.querySelectorAll(".wave-bar").forEach((bar) => {
      bar.style.animationPlayState = "paused";
    });

    setIsCalling(false);
    setStatus("📴 Call ended. Tap mic to talk again.");
  };

  return (
    <div
      style={{
        padding: "30px",
        textAlign: "center",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <p style={{ marginBottom: "20px", fontSize: "1.1rem", color: "#444" }}>
        {status}
      </p>

      {/* Wave Animation */}
      {isCalling && (
        <div
          id="voice-wave"
          style={{
            width: "120px",
            height: "50px",
            margin: "0 auto 20px",
            display: "flex",
            alignItems: "flex-end",
            gap: "4px",
          }}
        >
          {[...Array(5)].map((_, i) => (
            <div key={i} className="wave-bar"></div>
          ))}
        </div>
      )}

      <button
        onClick={isCalling ? endCall : startCall}
        style={{
          background: isCalling ? "#dc2626" : "#22c55e",
          color: "white",
          border: "none",
          padding: "18px 30px",
          fontSize: "18px",
          borderRadius: "100px",
          cursor: "pointer",
          display: "flex",
          gap: "10px",
          justifyContent: "center",
          alignItems: "center",
          boxShadow: "0 8px 20px rgba(0,0,0,0.15)",
          transition: "0.2s",
        }}
      >
        {isCalling ? <MicOff size={20} /> : <Mic size={20} />}
        {isCalling ? "End Call" : "Tap to Talk"}
      </button>

      {/* Audio received from AI */}
      <audio ref={remoteAudioRef} autoPlay style={{ display: "none" }} />
    </div>
  );
};

export default LiveCallTab;
