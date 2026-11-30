import type { SearchResult } from "./search-results";

type SearchDocument = SearchResult & { text?: string; keywords?: string[] };
type Posting = [document: number, score: number];

export interface SearchIndex {
  documents: SearchResult[];
  terms: Record<string, Posting[]>;
}

export function tokenize(text: string) {
  return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function buildSearchIndex(documents: SearchDocument[]): SearchIndex {
  const frequencies = new Map<string, Posting[]>();
  const lengths = documents.map(({ title, description = "", text = "", keywords = [] }, document) => {
    const titleAndKeywords = tokenize([title, ...keywords].join(" "));
    const body = tokenize(`${description} ${text}`);
    const counts = new Map<string, number>();

    for (const word of titleAndKeywords) counts.set(word, (counts.get(word) ?? 0) + 3);
    for (const word of body) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const [word, count] of counts) {
      const postings = frequencies.get(word);
      if (postings) postings.push([document, count]);
      else frequencies.set(word, [[document, count]]);
    }
    return titleAndKeywords.length * 3 + body.length;
  });

  // Precompute each term's BM25 contribution so queries only need the postings.
  const avgLength = lengths.reduce((total, length) => total + length, 0) / lengths.length || 1;
  const k1 = 1.2;
  const b = 0.75;
  for (const postings of frequencies.values()) {
    const idf = Math.log1p((documents.length - postings.length + 0.5) / (postings.length + 0.5));
    for (const posting of postings) {
      const [document, count] = posting;
      const normalization = k1 * (1 - b + b * lengths[document] / avgLength);
      posting[1] = idf * count * (k1 + 1) / (count + normalization);
    }
  }

  return {
    documents: documents.map(({ id, title, href, kind, description }) => ({
      id, title, href, kind, description,
    })),
    terms: Object.fromEntries(frequencies),
  };
}

export function searchIndex(index: SearchIndex, words: string[], completeLastWord: boolean) {
  const scores = new Map<number, number>();
  const lastWord = words.at(-1);
  for (const word of new Set(words)) {
    const matches = new Map<number, number>();
    if (Object.hasOwn(index.terms, word)) {
      for (const [document, score] of index.terms[word]) matches.set(document, score);
    }
    if (completeLastWord && word === lastWord) {
      // Keep single-character completions focused on titles.
      const titleTerms = word.length === 1
        ? index.documents.map(({ title }) => tokenize(title).filter((term) => term.startsWith(word)))
        : undefined;
      const terms = titleTerms ? new Set(titleTerms.flat()) : Object.keys(index.terms);
      for (const term of terms) {
        if (term === word || !term.startsWith(word)) continue;
        for (const [document, score] of index.terms[term]) {
          if (titleTerms && !titleTerms[document].includes(term)) continue;
          matches.set(document, Math.max(matches.get(document) ?? 0, score * 0.35));
        }
      }
    }
    for (const [document, score] of matches) {
      scores.set(document, (scores.get(document) ?? 0) + score);
    }
  }
  return [...scores]
    .sort(([a, aScore], [b, bScore]) => bScore - aScore || a - b)
    .slice(0, 12)
    .map(([document]) => index.documents[document]);
}
