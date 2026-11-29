
export const OPENAI_FINISH = {
  STOP: "stop",
  LENGTH: "length",
  TOOL_CALLS: "tool_calls",
  CONTENT_FILTER: "content_filter",
};

export const CLAUDE_STOP = {
  END_TURN: "end_turn",
  MAX_TOKENS: "max_tokens",
  TOOL_USE: "tool_use",
  STOP_SEQUENCE: "stop_sequence",
  REFUSAL: "refusal",
};

export const RESPONSES_STATUS = {
  COMPLETED: "completed",
  INCOMPLETE: "incomplete",
  FAILED: "failed",
};
export const RESPONSES_INCOMPLETE_REASON = {
  MAX_OUTPUT_TOKENS: "max_output_tokens",
  CONTENT_FILTER: "content_filter",
};

export const GEMINI_FINISH = {
  STOP: "STOP",
  MAX_TOKENS: "MAX_TOKENS",
  SAFETY: "SAFETY",
  RECITATION: "RECITATION",
  BLOCKLIST: "BLOCKLIST",
  PROHIBITED_CONTENT: "PROHIBITED_CONTENT",
  MALFORMED_FUNCTION_CALL: "MALFORMED_FUNCTION_CALL",
  UNEXPECTED_TOOL_CALL: "UNEXPECTED_TOOL_CALL",
  OTHER: "OTHER",
};

export const NO_RETRY_EMPTY_FINISH = new Set([OPENAI_FINISH.CONTENT_FILTER]);
