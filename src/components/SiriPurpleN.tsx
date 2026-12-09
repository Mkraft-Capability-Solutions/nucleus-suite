"use client";

import React from "react";
import { motion } from "framer-motion";
import styles from './SiriPurpleN.module.css';

interface SiriPurpleNProps {
  isListening: boolean;
  onClick?: () => void;
  className?: string;
}

export default function SiriPurpleN({ isListening, onClick, className = "" }: SiriPurpleNProps) {
  // SVG Path definition for a stylized capital "N"
  const nPath = "M 30,75 L 30,25 L 70,75 L 70,25";
  
  // SVG Path definition for a perfect resting circle
  const circlePath = "M 50,50 A 25,25 0 1,1 49.9,50 Z";

  // Configuration for 3 distinct glowing neon layers (all in varying shades of Purple/Violet)
  const purpleWaves = [
    { tone: styles.waveCore, delay: 0, scale: 1, width: 4.5 },    // Core Violet
    { tone: styles.waveMid, delay: 0.15, scale: 1.04, width: 3.5 }, // Mid Purple
    { tone: styles.waveOuter, delay: 0.3, scale: 0.96, width: 2.5 },  // Outer Lavender
  ];

  return (
    // The main outer frame handles centering, dimensions, and theme-adaptive background
    <div
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={`${styles.dynPositionDisplay} ${onClick ? styles.clickable : ''}`}
      title={isListening ? "Listening... (Click to stop)" : "Click to speak"}
    >
      {/* Ambient background mesh glow that reacts to light/dark contexts */}
      <div
        className={styles.dynPositionWidth} 
      />

      {/* SVG Canvas for the main high-fidelity vector animation */}
      <svg
        viewBox="0 0 100 100"
        className={styles.dynWidthHeight} 
      >
        <defs>
          {/* Neon Purple linear gradient across the 'N' path stroke */}
          <linearGradient id="purpleSiriGradient" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" className={styles.stopViolet} />   {/* Deep Violet */}
            <stop offset="50%" className={styles.stopPurple} />  {/* Vibrant Purple */}
            <stop offset="100%" className={styles.stopLavender} /> {/* Soft Lavender */}
          </linearGradient>
        </defs>

        {/* Dynamic Wave Layers */}
        {purpleWaves.map((wave, index) => (
          <motion.path
            key={index}
            fill="none"
            stroke={isListening ? "url(#purpleSiriGradient)" : undefined}
            className={isListening ? undefined : wave.tone}
            strokeWidth={isListening ? wave.width : 2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ d: circlePath }}
            animate={{
              // Flawlessly morphs between the circle shape and the capital "N"
              d: isListening ? nPath : circlePath,
              scale: wave.scale,
            }}
            transition={{
              type: "spring",
              stiffness: 65,
              damping: 11,
              delay: wave.delay,
            }}
          />
        ))}

        {/* Active Oscillating Siri Noise Layer (Only runs when listening) */}
        {isListening && (
          <motion.path
            d={nPath}
            fill="none"
            className={`mix-blend-overlay ${styles.noise}`}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            animate={{
              // Real-time micro vibrations traveling down the legs of the N
              transform: [
                "translate(0px, 0px) scale(1)",
                "translate(-1px, 1.5px) scale(1.01)",
                "translate(1.5px, -1.5px) scale(0.99)",
                "translate(-1.5px, -0.5px) scale(1.005)",
                "translate(0px, 0px) scale(1)",
              ],
            }}
            transition={{
              repeat: Infinity,
              duration: 0.45,
              ease: "linear",
            }}
          />
        )}
      </svg>
    </div>
  );
}
