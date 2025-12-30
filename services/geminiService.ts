import { GoogleGenAI, Type } from "@google/genai";
import { StockData, StrategyAnalysis, SignalType } from "../types";

// In a real app, history would be accumulated. Here we pass the current snapshot
// and ask the AI to infer based on "recent market context" it might know or just the provided metrics.
export const analyzeStock = async (history: StockData[]): Promise<StrategyAnalysis> => {
  if (!process.env.API_KEY) {
    console.warn("API_KEY not set. Returning mock analysis.");
    return {
      signal: SignalType.WAIT,
      confidence: 0,
      reasoning: "API Key missing. Cannot perform AI analysis.",
      timestamp: Date.now()
    };
  }

  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

  // Prepare data for the prompt
  const dataString = history.slice(-10).map(d => 
    `Time: ${new Date(d.timestamp).toLocaleTimeString()}, Price: ${d.price}, Vol: ${d.volume}`
  ).join('\n');

  const prompt = `
    You are an expert intraday algorithmic trader. Analyze the following recent simulated price data points (ordered oldest to newest) for a scalping strategy.
    
    Data:
    ${dataString}

    Task:
    Determine if we should ENTER LONG (BUY), ENTER SHORT (SELL), or WAIT based on momentum and volatility.
    
    Output JSON format only:
    {
      "signal": "BUY" | "SELL" | "WAIT",
      "confidence": number (0-100),
      "reasoning": "Short concise technical explanation (max 1 sentence)"
    }
  `;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-pro",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                signal: { type: Type.STRING, enum: ["BUY", "SELL", "WAIT"] },
                confidence: { type: Type.NUMBER },
                reasoning: { type: Type.STRING }
            }
        }
      }
    });

    const result = JSON.parse(response.text || '{}');
    
    // Map string to Enum
    let signalEnum = SignalType.WAIT;
    if (result.signal === 'BUY') signalEnum = SignalType.BUY;
    if (result.signal === 'SELL') signalEnum = SignalType.SELL;

    return {
      signal: signalEnum,
      confidence: result.confidence || 50,
      reasoning: result.reasoning || "Analysis inconclusive.",
      timestamp: Date.now()
    };

  } catch (error) {
    console.error("Gemini analysis failed:", error);
    return {
      signal: SignalType.WAIT,
      confidence: 0,
      reasoning: "AI Service Unavailable",
      timestamp: Date.now()
    };
  }
};