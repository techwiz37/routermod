
export function parseSearchQuery(rawQuery) {
  if (!rawQuery || typeof rawQuery !== "string") {
    return {
      raw: "",
      isEmpty: true,
      isRegex: false,
      regex: null,
      positiveTerms: [],
      negativeTerms: [],
    };
  }

  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return {
      raw: "",
      isEmpty: true,
      isRegex: false,
      regex: null,
      positiveTerms: [],
      negativeTerms: [],
    };
  }

  if (trimmed.startsWith("/")) {
    const fullRegexMatch = trimmed.match(/^\/(.+)\/([a-z]*)$/i);
    if (fullRegexMatch) {
      try {
        const flags = fullRegexMatch[2] || "i";
        const regex = new RegExp(fullRegexMatch[1], flags);
        return {
          raw: trimmed,
          isEmpty: false,
          isRegex: true,
          regex,
          positiveTerms: [],
          negativeTerms: [],
        };
      } catch {
      }
    } else if (trimmed.length > 1) {
      try {
        const regex = new RegExp(trimmed.slice(1), "i");
        return {
          raw: trimmed,
          isEmpty: false,
          isRegex: true,
          regex,
          positiveTerms: [],
          negativeTerms: [],
        };
      } catch {
      }
    }
  }

  const tokens = trimmed.split(/\s+/);
  const positiveTerms = [];
  const negativeTerms = [];

  for (const token of tokens) {
    if (!token) continue;
    if ((token.startsWith("!") || token.startsWith("-")) && token.length > 1) {
      negativeTerms.push(token.slice(1).toLowerCase());
    } else {
      positiveTerms.push(token.toLowerCase());
    }
  }

  return {
    raw: trimmed,
    isEmpty: positiveTerms.length === 0 && negativeTerms.length === 0,
    isRegex: false,
    regex: null,
    positiveTerms,
    negativeTerms,
  };
}

export function matchesSearch(target, queryOrParsed) {
  const parsed = typeof queryOrParsed === "string" || !queryOrParsed
    ? parseSearchQuery(queryOrParsed)
    : queryOrParsed;

  if (parsed.isEmpty) {
    return true;
  }

  let candidates = [];
  if (typeof target === "string") {
    candidates = [target];
  } else if (Array.isArray(target)) {
    candidates = target.filter((t) => typeof t === "string");
  } else if (target && typeof target === "object") {
    candidates = [
      target.name,
      target.id,
      target.value,
      target.alias,
      target.provider,
    ].filter((t) => typeof t === "string");
  }

  if (candidates.length === 0) {
    return false;
  }

  if (parsed.isRegex && parsed.regex) {
    const fullText = candidates.join(" ");
    const hasNegativeAssertion = /\(\?!|\(\?<!/.test(parsed.raw);
    if (hasNegativeAssertion) {
      return parsed.regex.test(fullText);
    }
    return candidates.some((text) => parsed.regex.test(text)) || parsed.regex.test(fullText);
  }

  const lowerCandidates = candidates.map((c) => c.toLowerCase());

  if (parsed.negativeTerms.length > 0) {
    for (const neg of parsed.negativeTerms) {
      if (lowerCandidates.some((c) => c.includes(neg))) {
        return false;
      }
    }
  }

  if (parsed.positiveTerms.length > 0) {
    for (const pos of parsed.positiveTerms) {
      if (!lowerCandidates.some((c) => c.includes(pos))) {
        return false;
      }
    }
  }

  return true;
}

export function filterModelsByQuery(items, query) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const parsed = typeof query === "string" || !query ? parseSearchQuery(query) : query;
  if (parsed.isEmpty) return items;
  return items.filter((item) => matchesSearch(item, parsed));
}
