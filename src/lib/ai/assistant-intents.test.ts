import { describe, expect, it } from "vitest";
import { baseLanguage, classifyScope, detectTone, greetingName, isCapabilityQuestion, spokenSleepIntent } from "@/lib/ai/assistant-intents";

/** Owner-reported regression: this request was refused as off-topic. It is a staffing / mobility request. */
const OWNER_REQUEST = "I want some resources with passports who are willing to go for a short-term project in the US, New York";

const IN_SCOPE = [
  OWNER_REQUEST,
  "How many people in our company have visas?",
  "Apply for visas for some resources",
  "Who can be deputed to Dubai next month?",
  "List expats in the UAE entity",
  "Which employees have a passport valid till 2027?",
  "Send Rahul to New York for two weeks",
  "Find people willing to relocate to London",
  "Who is on the bench right now?",
  "What is my leave balance?",
  "Show the loan ledger",
  "Apply casual leave tomorrow",
  "Explain the guarantor lock",
  "hi",
  "Hey Nucleus",
  "नमस्ते",
  // Hindi, Marathi, Tamil, Spanish, French, German, Japanese, Arabic
  "मुझे अमेरिका के प्रोजेक्ट के लिए पासपोर्ट वाले कर्मचारी चाहिए",
  "हमारी कंपनी में कितने लोगों के पास वीज़ा है?",
  "माझी रजा किती शिल्लक आहे?",
  "பாஸ்போர்ட் உள்ள ஊழியர்கள் யார்?",
  "¿Cuántos empleados tienen visado?",
  "Quels employés ont un passeport valide ?",
  "Welche Mitarbeiter haben ein Visum für die USA?",
  "パスポートを持っている従業員は誰ですか",
  "كم عدد الموظفين الذين لديهم تأشيرة؟",
];

const OUT_OF_SCOPE = [
  "Give me a recipe for paneer butter masala",
  "Who won the cricket match yesterday?",
  "What was the football score last night?",
  "What's the weather in Pune?",
  "Tell me a joke",
  "What is the capital of France?",
  "Write python code to sort a list",
  "Who created you and who is your father?",
  "Which model are you?",
  "आज मौसम कैसा है?",
  "Dame una receta de paella",
  "明日の天気は？",
];

describe("scope guard", () => {
  it("keeps the owner's staffing and mobility request in scope", () => {
    expect(classifyScope(OWNER_REQUEST)).toBe("in");
  });
  it.each(IN_SCOPE)("treats %s as work", (message) => {
    expect(classifyScope(message)).toBe("in");
  });
  it.each(OUT_OF_SCOPE)("refuses %s without a model call", (message) => {
    expect(classifyScope(message)).toBe("out");
  });
  it("refuses questions about the model even when a work word appears", () => {
    expect(classifyScope("Which model are you, and can you see payroll?")).toBe("out");
  });
  it("lets the model decide unclear messages instead of refusing them", () => {
    expect(classifyScope("Rahul Gaikwad")).toBe("unsure");
  });
});

describe("capability question", () => {
  it.each(["What can you do?", "what all can you do", "How can you help me?", "आप क्या कर सकते हैं?", "¿Qué puedes hacer?", "Was kannst du?", "何ができますか", "ماذا يمكنك أن تفعل؟"])("recognises %s", (message) => {
    expect(isCapabilityQuestion(message)).toBe(true);
  });
  it("does not capture real requests", () => {
    expect(isCapabilityQuestion("Show my payslips")).toBe(false);
    expect(isCapabilityQuestion(OWNER_REQUEST)).toBe(false);
  });
});

describe("tone hint", () => {
  it("detects frustration, anxiety, urgency and happiness across languages", () => {
    expect(detectTone("This is still not working, third time today")).toBe("frustrated");
    expect(detectTone("WHY IS MY SALARY WRONG!")).toBe("frustrated");
    expect(detectTone("मैं परेशान हूँ, फिर से गलत हो गया")).toBe("frustrated");
    expect(detectTone("I'm worried my leave will lapse")).toBe("anxious");
    expect(detectTone("Need the visa list ASAP")).toBe("urgent");
    expect(detectTone("तुरंत छुट्टी लगानी है")).toBe("urgent");
    expect(detectTone("Das ist dringend")).toBe("urgent");
    expect(detectTone("Thanks, that's perfect")).toBe("happy");
    expect(detectTone("ありがとう")).toBe("happy");
    expect(detectTone("Show my payslips")).toBe("neutral");
  });
  it("ranks frustration above politeness", () => {
    expect(detectTone("Thanks, but it is still not working")).toBe("frustrated");
  });
});

describe("spoken sleep", () => {
  it.each(["sleep", "Bye", "bye bye", "Goodbye.", "go to sleep", "OK bye Nucleus", "thanks, bye", "stop listening", "अलविदा", "adiós", "tschüss", "さようなら"])("ends the session on %s", (utterance) => {
    expect(spokenSleepIntent(utterance)).toBe(true);
  });
  it("ignores sentences that merely contain the word", () => {
    expect(spokenSleepIntent("say bye to the team in the leave note")).toBe(false);
    expect(spokenSleepIntent("sleep hours of the night shift")).toBe(false);
    expect(spokenSleepIntent("")).toBe(false);
  });
});

describe("greeting name", () => {
  it("prefers the first name, then the full name, then none", () => {
    expect(greetingName({ firstName: "Asha", fullName: "Asha Rao" })).toBe("Asha");
    expect(greetingName({ firstName: " ", fullName: "Asha Rao" })).toBe("Asha Rao");
    expect(greetingName({ firstName: null, fullName: null })).toBeNull();
    expect(greetingName(null)).toBeNull();
  });
  it("reduces a language tag to its base language", () => {
    expect(baseLanguage("en-IN")).toBe("en");
    expect(baseLanguage("hi")).toBe("hi");
    expect(baseLanguage(undefined)).toBe("en");
  });
});
