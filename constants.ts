// Configuration for IBKR Gateway
// Assuming local gateway is running. If not, the service falls back to simulation.
export const IBKR_API_BASE = 'https://localhost:5000/v1/api'; 
export const ACCOUNT_ID = 'DU123456'; // Replace with real account ID or fetch dynamically

// App Config
export const POLLING_INTERVAL_MS = 2000; // 2 seconds for "real-time" feel
export const AI_ANALYSIS_INTERVAL_MS = 10000; // Analyze every 10 seconds to save tokens

export const DEFAULT_SYMBOL = 'NVDA';
